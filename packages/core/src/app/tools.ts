/**
 * The tools chunk: capture, the bar and tray, grouping, eraser, lasso, history
 * and the commands. Loaded on a pen touch or the draw toggle.
 */
import { describe, describeRange } from '../anchor/describe';
import { recognizeTextMark } from '../anchor/mark';
import { createCapture } from '../capture/capture';
import { clampEraser, ERASER_DEFAULT, ERASER_MAX, ERASER_MIN } from '../eraser';
import { idxKey, newId } from '../hash';
import { createHistory } from '../notes/history';
import { joinNotes, lassoSelect, moveNote, pickNote, splitNote } from '../notes/index';
import { svgToPng } from '../render/png';
import { toMarkdown } from '../store/markdown';
import { erasePatch, showsInk } from '../store/patch';
import { decodePts } from '../strokes/codec';
import { splitStroke } from '../strokes/erase';
import { hitStroke, makeStroke, reach, strokeBBox } from '../strokes/stroke';
import type {
  AttachTools,
  Described,
  EraserMode,
  Gesture,
  GroupCandidate,
  InkColor,
  InkCommands,
  InkConfig,
  LassoItem,
  Note,
  Patch,
  Placed,
  Point,
  PointerKind,
  Rect,
  Sample,
  Stroke,
  StrokeTool,
  Tool,
} from '../types';
import { createUi, OFFER } from '../ui/ui';
import { fingersDraw } from './fingers';
import type { Share } from './share';

/** Eraser reach around the pointer until the reader picks another, CSS px. */
export const ERASER_R = ERASER_DEFAULT;
/** A tap may move this far and still be a tap. */
const TAP_PX = 6;
/** Notes stay grouping candidates this long after their last stroke. */
const RECENT_MS = 3000;
/** The parts of a stroke that crossed into another document follow each other closer than this. */
const PART_MS = 50;
/** The one-line hint after the reader's first ink. Shown once, ever. */
export const FIRST_HINT = 'Your ink stays on this page. Tap the tray to see moved notes.';
/**
 * On a touch screen, shown as Draw turns on to a reader who uses a finger or a pen: fingers scroll,
 * and the bar's finger button lets one write. Once per page load, and never where the reader has
 * ink on the site or has used the finger button.
 */
export const SCROLL_TIP = `Draw is on. Fingers scroll. ${OFFER}`;
/** A tip the reader did not ask for goes by itself this long after it shows. */
export const TIP_MS = 4000;

/**
 * The brief code (targets, gestures, pictures, text) is a chunk of its own. It loads the first
 * time "Copy for agent" needs it, so a pen down loads only the drawing tools.
 */
const loadBrief = (): Promise<typeof import('../brief')> => import('../brief');
/** Pictures, files, the clipboard for chat and thumbnails: a chunk loaded on first use. */
const loadShare = (): Promise<typeof import('./share')> => import('./share');

// Tool and colour choices last for the page session, across viewers.
const session: { tool: Tool; pen: InkColor; hi: InkColor } = { tool: 'pen', pen: 'ink-1', hi: 'hi-1' };

/** Forget the session choices. For tests. */
export const resetToolSession = (): void => {
  session.tool = 'pen';
  session.pen = 'ink-1';
  session.hi = 'hi-1';
};

const isHiColor = (c: InkColor): boolean => c.startsWith('hi');

/** The narrowest and the widest each tool may be set to, as the settings check them. */
const MIN_W = 0.1;
const MAX_W: Record<StrokeTool, number> = { pen: 100, hi: 200 };

function boxOf(samples: Sample[], pad: number): Rect {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const s of samples) {
    x0 = Math.min(x0, s.x);
    y0 = Math.min(y0, s.y);
    x1 = Math.max(x1, s.x);
    y1 = Math.max(y1, s.y);
  }
  return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
}

function unionRect(rs: Rect[]): Rect | null {
  if (!rs.length) return null;
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const r of rs) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w);
    y1 = Math.max(y1, r.y + r.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

const inside = (r: Rect, p: Point, pad = 0): boolean =>
  p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad;

/** Stroke bounding box in document space at a pose. */
function docBox(s: Stroke, pl: Pick<Placed, 'origin' | 'scale'>): Rect {
  const b = strokeBBox(s);
  return {
    x: pl.origin.x + b.x * pl.scale,
    y: pl.origin.y + b.y * pl.scale,
    w: b.w * pl.scale,
    h: b.h * pl.scale,
  };
}

function mergePatch(into: Patch, p: Patch): void {
  if (p.add?.length) into.add = [...(into.add ?? []), ...p.add];
  if (p.addStrokes?.length) into.addStrokes = [...(into.addStrokes ?? []), ...p.addStrokes];
  if (p.update?.length) into.update = [...(into.update ?? []), ...p.update];
  if (p.del?.length) into.del = [...(into.del ?? []), ...p.del];
}

export const attachTools: AttachTools = (v) => {
  const { doc, layer, placer, store, config, ctx } = v;
  const win = (doc.defaultView ?? window) as Window & typeof globalThis;
  const hooks = v.opts.hooks ?? {};
  // In a subframe: no controls of its own. The bar in the top page drives it (ViewerOptions.guest).
  const guest = v.opts.guest;
  const history = createHistory();
  let dead = false;

  // ---- state helpers -----------------------------------------------------------

  /** Settings this chunk writes. The store keeps only the fields given, so defaults stay out. */
  const saveConfig = (patch: Partial<InkConfig>): Promise<unknown> => store.setConfig(patch);

  const colorFor = (t: Tool): InkColor => (t === 'hi' ? session.hi : session.pen);
  const strokeTool = (t: Tool): StrokeTool => (t === 'hi' ? 'hi' : 'pen');
  /** Width of a tool, from the settings. The eraser and the lasso show the pen's. */
  const widthOf = (t: Tool): number => (t === 'hi' ? config.hiW : config.penW);
  /** What the eraser takes and how far it reaches, from the settings. */
  const eraserMode = (): EraserMode => (config.eraserMode === 'whole' ? 'whole' : 'partial');
  const eraserR = (): number => clampEraser(config.eraserR);
  v.setState({
    tool: session.tool,
    color: colorFor(session.tool),
    width: widthOf(session.tool),
    eraserMode: eraserMode(),
    eraserSize: eraserR(),
  });

  const notesById = (): Map<string, Note> => new Map(v.record().notes.map((n) => [n.id, n]));
  /** What ink over this box is written on. The box chunk, once in, ties it to an embedded box. */
  const described = (box: Rect, tool?: StrokeTool): Described => {
    const d = describe(ctx, box, { tool });
    return ctx.boxed?.(d, box, () => describe(ctx, box, { tool })) ?? d;
  };

  const syncHistory = (): void => {
    const canUndo = history.canUndo();
    const canRedo = history.canRedo();
    const s = v.state();
    if (s.canUndo !== canUndo || s.canRedo !== canRedo) v.setState({ canUndo, canRedo });
  };

  /** A change the reader can undo. */
  const commit = (
    patch: Patch,
    known?: Record<string, { origin: Point; scale: number }>,
    into?: string,
  ): void => {
    const before = v.record();
    v.commit(patch, known);
    history.record(patch, before, into);
    syncHistory();
  };

  const clearLiveSoon = (): void => {
    // Two frames: the committed SVG is painted before the live canvas is wiped.
    win.requestAnimationFrame(() => win.requestAnimationFrame(() => capture.clearLive()));
  };

  // ---- selection -----------------------------------------------------------------

  let selNotes: string[] = [];
  let selStrokes = new Set<string>();
  const select = (notes: string[], strokes: Iterable<string>): void => {
    selNotes = notes;
    selStrokes = new Set(strokes);
    layer.setSelected(notes);
    v.setState({ selected: notes });
  };
  const clearSelection = (): void => {
    if (selNotes.length || v.state().selected.length) select([], []);
  };

  // ---- writing ---------------------------------------------------------------------

  /** Notes written lately, for grouping (DESIGN 7.1). lastEnd is performance time. */
  const recent = new Map<string, { lastEnd: number; tool: StrokeTool; t0?: number; part?: true }>();

  const candidates = (now: number): GroupCandidate[] => {
    const out: GroupCandidate[] = [];
    for (const [id, r] of recent) {
      if (now - r.lastEnd > RECENT_MS) {
        recent.delete(id);
        continue;
      }
      const pl = placer.get(id);
      if (pl) out.push({ id, bbox: pl.bbox, lastEnd: r.lastEnd, tool: r.tool });
    }
    return out;
  };

  const write = (g: Gesture): void => {
    const tool = strokeTool(g.tool);
    const color = colorFor(g.tool);
    const w = widthOf(g.tool);
    const samples = g.samples;
    if (!samples.length) return;

    // A straight line over text is a text mark that rewraps with it (DESIGN 7.3).
    const tm = samples.length > 1 ? recognizeTextMark(ctx, samples, tool) : null;
    if (tm) {
      const d = describeRange(ctx, tm.range);
      const now = Date.now();
      const note: Note = {
        id: newId(),
        createdAt: now,
        updatedAt: now,
        device: config.device,
        kind: 'textmark',
        anchor: d.anchor,
        frame: d.frame,
        strokes: [],
        mark: { style: tm.style, color },
      };
      commit({ add: [note] });
      clearLiveSoon();
      firstInk();
      return;
    }

    const bbox = boxOf(samples, w / 2);
    const join = pickNote({ t0: g.t0, bbox, tool }, candidates(g.t0));
    const pl = join ? placer.get(join) : undefined;
    if (join && pl) {
      const stroke = makeStroke(samples, pl.origin, { tool, color, w: w / pl.scale }, { scale: pl.scale });
      // The other part of a stroke that crossed a frame's edge, before or after it: one undo step.
      const r = recent.get(join)!;
      const glue =
        (g.part || r.part) && Math.min(Math.abs(g.t0 - r.lastEnd), Math.abs((r.t0 ?? 0) - g.t1)) < PART_MS;
      commit(
        { addStrokes: [{ note: join, strokes: [stroke] }] },
        { [join]: { origin: pl.origin, scale: pl.scale } },
        glue ? join : undefined,
      );
      recent.set(join, {
        lastEnd: Math.max(g.t1, r.lastEnd),
        tool,
        t0: Math.min(g.t0, r.t0 ?? g.t0),
        ...(g.part || r.part ? { part: true } : {}),
      });
      clearLiveSoon();
      return;
    }

    const d = described(bbox, tool);
    const stroke = makeStroke(samples, d.origin, { tool, color, w });
    const now = Date.now();
    const note: Note = {
      id: newId(),
      createdAt: now,
      updatedAt: now,
      device: config.device,
      kind: 'ink',
      anchor: d.anchor,
      frame: d.frame,
      strokes: [stroke],
    };
    commit({ add: [note] }, { [note.id]: { origin: d.origin, scale: 1 } });
    recent.set(note.id, { lastEnd: g.t1, tool, t0: g.t0, ...(g.part ? { part: true } : {}) });
    clearLiveSoon();
    if (d.anchor.type === 'viewport' && config.thumbs !== false) void addThumb(note.id, bbox);
    firstInk();
  };

  /** The first ink this reader ever writes gets a one-line hint. It is never shown again. */
  let hinted = !!config.hinted || guest;
  const firstInk = (): void => {
    if (hinted) return;
    hinted = true;
    hint(FIRST_HINT);
    void store
      .config()
      .then((c) => (c.hinted ? undefined : saveConfig({ hinted: true })))
      .catch(() => {});
  };

  /** The share chunk with what it needs, on first use. */
  const sh: Share = { v, png: svgToPng, dead: () => dead, base: () => baseName(), stamp: () => stamp() };
  const share = <T>(f: (m: typeof import('./share')) => T): Promise<Awaited<T>> =>
    loadShare().then(f) as Promise<Awaited<T>>;
  const addThumb = (id: string, box: Rect): void =>
    void share((m) => m.addThumb(sh, id, box)).catch(() => {});

  // ---- eraser ----------------------------------------------------------------------

  /**
   * A stroke the eraser came near in this gesture: the eraser's centres and radius in the units of
   * its note, and what is left of it, worked out again when a centre is added.
   */
  interface Cut {
    note: string;
    s: Stroke;
    r: number;
    at: Point[];
    left: Stroke[];
  }
  interface Erase {
    /** The radius, CSS px, and whether the whole stroke goes: both as they were when the gesture began. */
    r: number;
    whole: boolean;
    done: number;
    byId: Map<string, Note>;
    /** Text marks the eraser touched. They go whole. */
    hit: Set<string>;
    marks: Map<string, Rect[]>;
    cuts: Map<string, Cut>;
    /** Cuts with centres not worked out yet. */
    dirty: Set<Cut>;
    /** Stroke boxes in note units, read once per gesture. */
    boxes: Map<string, Rect>;
  }
  let erase: Erase | null = null;
  const startErase = (): Erase => ({
    r: eraserR(),
    whole: eraserMode() === 'whole',
    done: 0,
    byId: notesById(),
    hit: new Set(),
    marks: new Map(),
    cuts: new Map(),
    dirty: new Set(),
    boxes: new Map(),
  });

  const markRects = (n: Note): Rect[] => {
    const r = v.resolver.resolve(n.anchor, n.frame);
    if (!r?.range) return [];
    const out: Rect[] = [];
    for (const c of r.range.getClientRects()) {
      if (c.width > 0 && c.height > 0)
        out.push({ x: c.left + win.scrollX, y: c.top + win.scrollY, w: c.width, h: c.height });
    }
    return out;
  };

  const eraseAt = (p: Point): void => {
    if (!erase) return;
    const reachPx = erase.r;
    for (const pl of placer.all()) {
      if (!inside(pl.bbox, p, reachPx)) continue;
      const n = erase.byId.get(pl.id);
      if (!n) continue;
      if (n.kind === 'textmark') {
        if (erase.hit.has(n.id)) continue;
        let rs = erase.marks.get(n.id);
        if (!rs) {
          rs = markRects(n);
          erase.marks.set(n.id, rs);
        }
        if (rs.some((r) => inside(r, p, reachPx / 2))) erase.hit.add(n.id);
        continue;
      }
      const local = placer.toLocal(pl.id, p);
      if (!local) continue;
      const r = erase.r / pl.scale;
      for (const s of n.strokes) {
        // Whole stroke: a stroke the eraser reaches goes all of it, and nothing is cut.
        if (erase.whole) {
          if (!erase.hit.has(s.id) && hitStroke(s, local, r)) erase.hit.add(s.id);
          continue;
        }
        // Only strokes whose box the eraser reaches are worked out again.
        let box = erase.boxes.get(s.id);
        if (!box) {
          box = strokeBBox(s);
          erase.boxes.set(s.id, box);
        }
        if (!inside(box, local, r + reach(s))) continue;
        let c = erase.cuts.get(s.id);
        if (!c) {
          c = { note: n.id, s, r, at: [], left: [s] };
          erase.cuts.set(s.id, c);
        }
        c.at.push(local);
        erase.dirty.add(c);
      }
    }
  };

  /**
   * Erase along the samples not seen yet. Strokes the new centres reach are cut again from the
   * stroke as written, and the layer shows their pieces in their place. Others are left alone.
   */
  const eraseAlong = (samples: Sample[]): void => {
    if (!erase) return;
    const t0 = performance.now();
    const before = erase.hit.size;
    for (let i = erase.done; i < samples.length; i++) {
      const b = samples[i]!;
      const a = samples[i - 1] ?? b;
      // Fill gaps of fast moves so a thin stroke is not skipped.
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (erase.r / 2)));
      for (let k = 1; k <= steps; k++) {
        const f = k / steps;
        eraseAt({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
      }
    }
    erase.done = samples.length;
    if (erase.hit.size !== before) layer.setHidden([...erase.hit]);
    for (const c of erase.dirty) {
      c.left = splitStroke(c.s, c.at, c.r);
      if (c.left[0] !== c.s)
        layer.setPieces(
          c.s.id,
          c.left.map((x) => x.d),
        );
    }
    erase.dirty.clear();
    hooks.onTiming?.('erase.move', performance.now() - t0);
  };

  /** One change for the whole gesture: the strokes it cut go, their pieces come in their notes. */
  const eraseEnd = (e: Erase): void => {
    const del = [...e.hit];
    const add = new Map<string, Stroke[]>();
    for (const c of e.cuts.values()) {
      if (c.left[0] === c.s) continue;
      del.push(c.s.id);
      if (c.left.length) add.set(c.note, [...(add.get(c.note) ?? []), ...c.left]);
    }
    const addStrokes = [...add].map(([note, strokes]) => ({ note, strokes }));
    if (del.length) commit(addStrokes.length ? { addStrokes, del } : { del });
    // The pieces shown stay until the note is drawn with the strokes that take their place.
    layer.setHidden([]);
  };

  // ---- lasso -------------------------------------------------------------------------

  /**
   * One note in a drag. When only some of its strokes are selected, `part` holds them under a
   * stand-in id and `rest` the strokes that stay, so only the selection moves under the pen.
   */
  interface DragItem {
    note: Note;
    pl: Placed;
    part?: Note;
    rest?: Note;
  }
  let drag: { from: Point; d: Point; notes: DragItem[] } | null = null;

  /** Put a dragged note back the way it was before the drag. */
  const undrag = (it: DragItem): void => {
    if (it.part) {
      layer.removeNote(it.part.id);
      layer.drawNote(it.note, { origin: it.pl.origin, scale: it.pl.scale });
    }
    placer.upsert(it.note);
  };

  const lassoItems = (): LassoItem[] => {
    const byId = notesById();
    const out: LassoItem[] = [];
    for (const pl of placer.all()) {
      const n = byId.get(pl.id);
      if (n?.kind !== 'ink') continue;
      for (const s of n.strokes) {
        const raw = decodePts(s.pts);
        const step = Math.max(1, Math.floor(raw.length / 24));
        const pts: Point[] = [];
        for (let i = 0; i < raw.length; i += step) {
          const q = raw[i]!;
          pts.push({ x: pl.origin.x + q.x * pl.scale, y: pl.origin.y + q.y * pl.scale });
        }
        out.push({ note: n.id, stroke: s.id, bbox: docBox(s, pl), pts });
      }
    }
    return out;
  };

  const lassoEnd = (g: Gesture): void => {
    const sel = lassoSelect(
      g.samples.map((s) => ({ x: s.x, y: s.y })),
      lassoItems(),
    );
    const notes = [...sel.wholeNotes, ...sel.partialNotes];
    select(notes, sel.strokes);
  };

  const startDrag = (at: Point): void => {
    drag = null;
    if (!selNotes.length) return;
    const byId = notesById();
    const list: DragItem[] = [];
    let hit = false;
    for (const id of selNotes) {
      const note = byId.get(id);
      const pl = placer.get(id);
      if (!note || !pl) continue;
      const it: DragItem = { note, pl: { ...pl } };
      const take = note.strokes.filter((s) => selStrokes.has(s.id));
      if (take.length && take.length < note.strokes.length) {
        it.part = { ...note, id: `${note.id}:drag`, strokes: take };
        it.rest = { ...note, strokes: note.strokes.filter((s) => !selStrokes.has(s.id)) };
      }
      list.push(it);
      if (inside(pl.bbox, at, 6)) hit = true;
    }
    if (hit) drag = { from: at, d: { x: 0, y: 0 }, notes: list };
  };

  const dragMove = (g: Gesture): void => {
    if (!drag) return;
    const last = g.samples[g.samples.length - 1];
    if (!last) return;
    drag.d = { x: last.x - drag.from.x, y: last.y - drag.from.y };
    for (const { note, pl, part, rest } of drag.notes) {
      const at = { origin: { x: pl.origin.x + drag.d.x, y: pl.origin.y + drag.d.y }, scale: pl.scale };
      if (part && rest) {
        layer.drawNote(rest, { origin: pl.origin, scale: pl.scale });
        layer.drawNote(part, at);
      } else layer.drawNote(note, at);
    }
  };

  /** Patch that re-anchors the chosen strokes of a note, shifted by d, at the place they land. */
  const relocate = (note: Note, pl: Pick<Placed, 'origin' | 'scale'>, ids: string[], d: Point) => {
    const take = note.strokes.filter((s) => ids.includes(s.id));
    const box = unionRect(take.map((s) => docBox(s, pl)));
    if (!box) return null;
    const moved = { x: box.x + d.x, y: box.y + d.y, w: box.w, h: box.h };
    const to = described(moved, take[0]?.tool ?? 'pen');
    const shift = {
      dx: (pl.origin.x + d.x - to.origin.x) / pl.scale,
      dy: (pl.origin.y + d.y - to.origin.y) / pl.scale,
      scale: pl.scale,
    };
    const whole = take.length === note.strokes.length;
    const patch = whole ? moveNote(note, to, shift) : splitNote(note, ids, to, shift);
    const added = patch.add?.[0];
    return added ? { patch, added, origin: to.origin } : null;
  };

  const dragEnd = (): void => {
    const dr = drag;
    drag = null;
    if (!dr) return;
    if (Math.hypot(dr.d.x, dr.d.y) < TAP_PX) {
      for (const it of dr.notes) undrag(it);
      return;
    }
    const patch: Patch = {};
    const known: Record<string, { origin: Point; scale: number }> = {};
    const fresh: Note[] = [];
    const moved: DragItem[] = [];
    for (const it of dr.notes) {
      const { note, pl } = it;
      const ids = note.strokes.filter((s) => selStrokes.has(s.id)).map((s) => s.id);
      const r = relocate(note, pl, ids, dr.d);
      if (!r) {
        undrag(it);
        continue;
      }
      moved.push(it);
      mergePatch(patch, r.patch);
      known[r.added.id] = { origin: r.origin, scale: 1 };
      fresh.push(r.added);
    }
    commit(patch, known);
    // The strokes that stayed are already drawn where they belong. The stand-ins go.
    for (const it of moved) if (it.part) layer.removeNote(it.part.id);
    select(
      fresh.map((n) => n.id),
      fresh.flatMap((n) => n.strokes.map((s) => s.id)),
    );
  };

  const joinSelected = (): void => {
    const byId = notesById();
    const list = selNotes
      .map((id) => ({ note: byId.get(id), pl: placer.get(id) }))
      .filter((x): x is { note: Note; pl: Placed } => !!x.note && !!x.pl && x.note.kind === 'ink');
    if (list.length < 2) return;
    list.sort((a, b) => a.note.createdAt - b.note.createdAt);
    const target = list[0]!;
    const others = list.slice(1).map(({ note, pl }) => ({
      note,
      dx: (pl.origin.x - target.pl.origin.x) / pl.scale,
      dy: (pl.origin.y - target.pl.origin.y) / pl.scale,
      scale: pl.scale / target.pl.scale,
    }));
    const patch = joinNotes(target.note, others);
    commit(patch, { [target.note.id]: { origin: target.pl.origin, scale: target.pl.scale } });
    const joined = notesById().get(target.note.id);
    select([target.note.id], joined?.strokes.map((s) => s.id) ?? []);
  };

  const splitSelected = (): void => {
    const byId = notesById();
    const patch: Patch = {};
    const known: Record<string, { origin: Point; scale: number }> = {};
    const fresh: Note[] = [];
    for (const id of selNotes) {
      const note = byId.get(id);
      const pl = placer.get(id);
      if (!note || !pl || note.kind !== 'ink') continue;
      const ids = note.strokes.filter((s) => selStrokes.has(s.id)).map((s) => s.id);
      if (!ids.length || ids.length === note.strokes.length) continue;
      const r = relocate(note, pl, ids, { x: 0, y: 0 });
      if (!r) continue;
      mergePatch(patch, r.patch);
      known[r.added.id] = { origin: r.origin, scale: 1 };
      fresh.push(r.added);
    }
    if (!fresh.length) return;
    commit(patch, known);
    select(
      fresh.map((n) => n.id),
      fresh.flatMap((n) => n.strokes.map((s) => s.id)),
    );
  };

  const deleteNotes = (ids: string[]): void => {
    const byId = notesById();
    const del: string[] = [];
    for (const id of ids) {
      const n = byId.get(id);
      if (!n) continue;
      const part = selNotes.includes(id) ? n.strokes.filter((s) => selStrokes.has(s.id)) : [];
      if (part.length && part.length < n.strokes.length) del.push(...part.map((s) => s.id));
      else del.push(id);
    }
    if (del.length) commit({ del });
    clearSelection();
  };

  // ---- place me ------------------------------------------------------------------------

  const placeAt = (p: Point): void => {
    const id = v.state().placing;
    v.setState({ placing: undefined });
    if (!id) return;
    const note = notesById().get(id);
    if (!note) return;
    if (note.kind === 'textmark') {
      const w = Math.max(24, Math.min(note.frame.w || 120, 400));
      const h = Math.max(8, Math.min(note.frame.h || 16, 40));
      const d = described({ x: p.x - 4, y: p.y - h / 2, w, h });
      if (d.anchor.type !== 'text') return;
      commit({ update: [{ ...note, anchor: d.anchor, frame: d.frame }] });
      return;
    }
    const lb = unionRect(note.strokes.map(strokeBBox));
    if (!lb) return;
    const box = { x: p.x - lb.w / 2, y: p.y - lb.h / 2, w: lb.w, h: lb.h };
    const to = described(box, note.strokes[0]?.tool ?? 'pen');
    // Stored strokes keep their size; they are shifted so the ink is centred on the tap.
    const patch = moveNote(note, to, {
      dx: box.x - to.origin.x - lb.x,
      dy: box.y - to.origin.y - lb.y,
      scale: 1,
    });
    const added = patch.add?.[0];
    commit(patch, added ? { [added.id]: { origin: to.origin, scale: 1 } } : undefined);
  };

  /** The kind of pointer the reader last put down, on the page or on the bar. Empty before any. */
  let lastKind = '';
  /**
   * Tips about fingers are for a reader on a touch screen who uses a finger or a pen now, or
   * before any input on a phone or a tablet. Never for one who clicked with a mouse.
   */
  const touchNow = (): boolean => v.touch && (lastKind ? lastKind !== 'mouse' : v.touchFirst);

  // Taps that capture does not take (a mouse or finger with drawing off) still place a note.
  let tapFrom: { id: number; x: number; y: number } | null = null;
  let eatClickUntil = 0;
  // A page script can make pointer events but never trusted ones, so it cannot move a note.
  const real = v.opts.real ?? ((e: Event) => e.isTrusted);
  const onTapDown = (e: PointerEvent): void => {
    if (!real(e)) return;
    // A tap or a scroll on the page or the bar, or a stroke, ends the tip.
    dismissTip();
    lastKind = e.pointerType;
    tapFrom = v.state().placing && !isUi(e.target) ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
  };
  const onTapUp = (e: PointerEvent): void => {
    if (!real(e)) return;
    const t = tapFrom;
    tapFrom = null;
    if (!t || t.id !== e.pointerId || !v.state().placing) return;
    if (Math.hypot(e.clientX - t.x, e.clientY - t.y) > TAP_PX) return;
    eatClickUntil = e.timeStamp + 600;
    placeAt({ x: e.clientX + win.scrollX, y: e.clientY + win.scrollY });
  };
  const onClick = (e: MouseEvent): void => {
    if (!real(e) || !eatClickUntil || e.timeStamp > eatClickUntil) return;
    eatClickUntil = 0;
    e.preventDefault();
    e.stopImmediatePropagation();
  };

  // ---- capture ---------------------------------------------------------------------------

  const isUi = (t: EventTarget | null): boolean => t === layer.host;
  const ignore = v.opts.ignore;

  /**
   * In a frame: a gesture belongs to the page the reader is on, not to the frame. The bar in the top
   * page writes, erases or selects with it (InkCommands.gesture), over the frame's box. The live
   * canvas keeps the ink painted until the top page has every gesture sent, so nothing goes blank
   * while the top page loads its tools.
   */
  let sent = 0;
  const up = (g: Gesture): void => {
    sent++;
    const done = (): void => {
      if (!--sent) capture.clearLive();
    };
    void hooks.onGesture?.(g).then(done, done);
  };
  const on = {
    onStart(g: { tool: Tool; pointerType: PointerKind; at: Point }) {
      lastKind = g.pointerType;
      ui.wake();
      ui.dismiss();
      dismissTip();
      if (v.state().placing) return;
      if (g.tool === 'eraser') erase = startErase();
      else if (g.tool === 'lasso') startDrag(g.at);
      else if (selNotes.length) clearSelection();
    },
    // Pen-down to the first pixel of the live stroke, for the host's timing hook.
    onFirstPaint(t0: number) {
      v.opts.hooks?.onTiming?.('live.first', performance.now() - t0);
    },
    onMove(g: Gesture) {
      if (g.tool === 'eraser') eraseAlong(g.samples);
      else if (g.tool === 'lasso') dragMove(g);
    },
    onEnd(g: Gesture) {
      if (dead) return;
      if (guest) return up(g);
      if (v.state().placing) {
        const s = g.samples[0];
        if (s) placeAt({ x: s.x, y: s.y });
        capture.clearLive();
        return;
      }
      if (g.tool === 'eraser') {
        if (!erase) erase = startErase();
        eraseAlong(g.samples);
        eraseEnd(erase);
        erase = null;
        capture.clearLive();
        return;
      }
      if (g.tool === 'lasso') {
        // The last moves may come in the same frame as the lift, before onMove has run.
        if (drag) {
          dragMove(g);
          dragEnd();
        } else lassoEnd(g);
        capture.clearLive();
        return;
      }
      write(g);
    },
    onCancel() {
      if (erase) {
        layer.setHidden([]);
        for (const id of erase.cuts.keys()) layer.setPieces(id, null);
      }
      erase = null;
      if (drag) for (const it of drag.notes) undrag(it);
      drag = null;
    },
  };

  const capture = createCapture({
    doc,
    screen: guest,
    mount: layer.root,
    enabled: () => !v.state().off,
    draw: () => v.state().draw,
    tool: () => v.state().tool,
    liveStyle: () => {
      const t = v.state().tool;
      const tool = strokeTool(t);
      return {
        tool,
        color: layer.cssColor(colorFor(t), tool),
        w: widthOf(t),
        ...(t === 'eraser' ? { r: eraserR() } : {}),
      };
    },
    modifier: config.modifier,
    isUi,
    penNeedsToggle: !!(v.opts.penNeedsToggle ?? config.penNeedsToggle),
    fingerDraws: () => fingersDraw(config),
    stylusKnown: !!config.stylusSeen,
    onStylus,
    ...(v.opts.front ? { front: v.opts.front } : {}),
    ...(v.opts.real ? { real: v.opts.real } : {}),
    ...(v.opts.hooks?.probe ? { probe: v.opts.hooks.probe } : {}),
    ...(ignore ? { ignore: (el: Element) => ignore(el) } : {}),
    ...on,
    onPenNear: () => ui.wake(),
    ...(hooks.onArrive ? { onArrive: hooks.onArrive } : {}),
  });

  // ---- commands ------------------------------------------------------------------------------

  const viewImage = (): Promise<Blob> => share((m) => m.viewImage(sh));
  const stamp = (): string => new Date().toISOString().slice(0, 10);
  const baseName = (): string =>
    (
      doc.title
        .replace(/[^\p{L}\p{N}]+/gu, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60) || 'page'
    ).toLowerCase();

  /** Notes in this frame that show ink and are on the page now. Read at once, with no wait. */
  const inkHere = (ids: string[] | null): number => {
    const picked = ids ? new Set(ids) : null;
    return v
      .record()
      .notes.filter((n) => showsInk(n) && v.mine(n) && (!picked || picked.has(n.id)) && !!placer.get(n.id))
      .length;
  };

  /**
   * Copy for agent. The clipboard write starts before the first wait, with the brief still
   * being made, so it counts as part of the reader's tap in every browser. One item holds
   * the picture and the text. The brief chunk makes them and handles a refusal.
   */
  const copyForAgent = async (): Promise<void> => {
    const sel = v.state().selected;
    const ids = sel.length ? [...sel] : null;
    const h = {
      v,
      ids,
      toPng: (b: Blob) => share((m) => m.toPng(sh, b)),
      viewImage,
      saveFile: (n: string, d: Blob) => share((m) => m.saveFile(sh, n, d)),
      base: baseName(),
      stamp: stamp(),
      say: (tip: string): void => {
        if (!dead) v.setState({ tip });
      },
    };
    const brief = loadBrief();
    if (!inkHere(ids)) return brief.then((b) => h.say(b.AGENT_SAY.noInk)).catch(() => {});
    const made = brief.then((b) => b.agentCopy(h));
    made.catch(() => {});
    const clip = win.navigator.clipboard as Clipboard | undefined;
    const Item = (win as { ClipboardItem?: typeof ClipboardItem }).ClipboardItem;
    let rich: Promise<void> | null = null;
    if (clip?.write && Item && (Item.supports?.('image/png') ?? true)) {
      try {
        rich = clip.write([
          new Item({
            'text/plain': made.then((m) => new Blob([m.text], { type: 'text/plain' })),
            'image/png': made.then((m) => m.png),
          }),
        ]);
      } catch {
        rich = null;
      }
      rich?.catch(() => {});
    }
    // The brief chunk did not load, so its words did not either.
    const b = await brief.catch(() => null);
    if (!b) return h.say('Could not copy the ink for your agent. Nothing was copied.');
    return b.finishAgentCopy(h, made, rich, clip);
  };

  const setSiteOff = (off: boolean): void => {
    // The host page owns this choice.
    if (v.opts.hideSiteOff) return;
    const host = v.identity().host;
    void store
      .config()
      .then((c) => {
        const list = c.off.filter((h) => h !== host);
        if (off) list.push(host);
        return store.setConfig({ off: list });
      })
      .catch(() => {});
    v.setState({ off });
    if (off) v.destroy?.();
  };

  /** A tip the reader did not ask for. It goes by itself after TIP_MS, if nothing ended it before. */
  let tipT: ReturnType<typeof setTimeout> | undefined;
  function hint(tip: string): void {
    v.setState({ tip });
    clearTimeout(tipT);
    tipT = setTimeout(() => v.state().tip === tip && dismissTip(), TIP_MS);
  }
  /** The tip as Draw turns on was shown, or is not for this reader. */
  let told = guest;

  /**
   * iPad Safari sent a stylus touch. It is kept in the settings, so later pages need no pan
   * guard. It has no say in who writes.
   */
  function onStylus(): void {
    if (config.stylusSeen) return;
    config.stylusSeen = true;
    void saveConfig({ stylusSeen: true }).catch(() => {});
  }

  /** Keep draw mode for this site, or forget it, as the reader leaves it. */
  const rememberDraw = (on: boolean): void => {
    const host = v.identity().host;
    if (!host) return;
    void store
      .config()
      .then((c) => {
        if (c.rememberDraw === false) return;
        const list = c.drawOn ?? [];
        if (list.includes(host) === on) return;
        return saveConfig({ drawOn: on ? [...list, host] : list.filter((h) => h !== host) });
      })
      .catch(() => {});
  };

  const cmd: InkCommands = {
    setDraw(on) {
      const was = v.state().draw;
      v.setState({ draw: on });
      if (on) ui.wake();
      if (on !== was && !guest) rememberDraw(on);
      // Once per page load. The site index says whether the reader has ink on this site, and a
      // saved choice of who writes that they used the finger button or the setting.
      if (on && !was && touchNow() && !told) {
        told = true;
        const k = idxKey(v.identity().host);
        void v.opts.kv.get([k]).then(
          (r) => r[k] || config.touchDraw || !v.state().draw || hint(SCROLL_TIP),
          () => {},
        );
      }
    },
    setTouchDraw(mode) {
      config.touchDraw = mode;
      v.setState({ touchDraw: mode, fingers: fingersDraw(config) });
      if (!guest) void saveConfig({ touchDraw: mode }).catch(() => {});
    },
    setTool(tool) {
      session.tool = tool;
      clearSelectionIfLeaving(tool);
      v.setState({ tool, color: colorFor(tool), width: widthOf(tool) });
    },
    setColor(color) {
      const hi = isHiColor(color);
      if (hi) session.hi = color;
      else session.pen = color;
      // A colour of the other family switches to its tool, like picking up that pen.
      const t = v.state().tool;
      if (hi && t !== 'hi') cmd.setTool('hi');
      else if (!hi && t !== 'pen') cmd.setTool('pen');
      else v.setState({ color });
    },
    setWidth(tool, w) {
      if (tool !== 'pen' && tool !== 'hi') return;
      if (typeof w !== 'number' || !(w >= MIN_W && w <= MAX_W[tool])) return;
      const p: Partial<InkConfig> = tool === 'hi' ? { hiW: w } : { penW: w };
      Object.assign(config, p);
      void saveConfig(p).catch(() => {});
      v.setState({ width: widthOf(v.state().tool) });
    },
    setEraser(o) {
      const p: Partial<InkConfig> = {};
      if (o.mode === 'partial' || o.mode === 'whole') p.eraserMode = o.mode;
      if (typeof o.size === 'number' && o.size >= ERASER_MIN && o.size <= ERASER_MAX) p.eraserR = o.size;
      if (!Object.keys(p).length) return;
      Object.assign(config, p);
      void saveConfig(p).catch(() => {});
      v.setState({ eraserMode: eraserMode(), eraserSize: eraserR() });
    },
    undo() {
      const p = history.undo(v.record());
      clearSelection();
      if (p) v.commit(p);
      syncHistory();
    },
    redo() {
      const p = history.redo(v.record());
      clearSelection();
      if (p) v.commit(p);
      syncHistory();
    },
    place(id) {
      v.setState({ placing: id ?? undefined });
    },
    deleteNotes,
    joinSelected,
    splitSelected,
    clearSelection,
    clearPage() {
      // For good: not an undo step, and the steps before it go too, since they would bring ink back.
      // The store's own erase writes the tombstones, as the library's Delete does. Every note of the
      // page goes, those written over or inside its frames and those waiting in the tray too.
      const patch = erasePatch(v.record());
      clearSelection();
      v.setState({ placing: undefined });
      recent.clear();
      if (patch.del?.length) v.commit(patch);
      history.clear();
      syncHistory();
    },
    exportImage: () => share((m) => m.exportImage(sh)),
    exportMarkdown: () =>
      share((m) =>
        m.saveFile(
          sh,
          `${baseName()}-notes.md`,
          new Blob([toMarkdown([v.record()])], { type: 'text/markdown' }),
        ),
      ),
    copyForChat: () => share((m) => m.copyForChat(sh)),
    copyForAgent,
    print() {
      win.print();
    },
    setSiteOff,
    gesture(g) {
      on.onStart({ ...g, at: g.samples[0]! });
      on.onMove(g);
      on.onEnd(g);
    },
  };

  // The bar's one-line note goes away with anything the reader does.
  const dismissTip = (): void => {
    if (v.state().tip) v.setState({ tip: undefined });
  };
  // A command ends the tip.
  for (const k of Object.keys(cmd) as (keyof InkCommands)[]) {
    const f = cmd[k] as (...a: unknown[]) => unknown;
    (cmd as unknown as Record<string, unknown>)[k] = (...a: unknown[]) => {
      dismissTip();
      return f(...a);
    };
  }
  // Not the reader's doing: the tip stays.
  cmd.away = capture.away;

  function clearSelectionIfLeaving(tool: Tool): void {
    if (tool !== 'lasso') clearSelection();
  }

  const ui = guest
    ? { wake: () => hooks.onWake?.(), openTray() {}, dismiss() {}, destroy() {} }
    : createUi({
        mount: layer.ui,
        state: v.state,
        subscribe: v.subscribe,
        cmd,
        tray: v.tray,
        cssColor: (c, t) => layer.cssColor(c, t),
        barHideMs: config.barHideMs,
        hideSiteOff: !!v.opts.hideSiteOff,
        uiTheme: v.opts.uiTheme,
        front: v.opts.front,
        ...(v.opts.real ? { real: v.opts.real } : {}),
        ...(v.opts.agent ? { agent: v.opts.agent } : {}),
      });

  win.addEventListener('pointerdown', onTapDown, true);
  // A wheel listener on the window is passive in every browser.
  win.addEventListener('wheel', dismissTip, true);
  win.addEventListener('pointerup', onTapUp, true);
  win.addEventListener('click', onClick, true);
  // The same handlers through the front, for pages that stop events at the window.
  // Each one acts once per tap, so seeing an event twice changes nothing.
  const front = v.opts.front;
  const offFront = front
    ? [
        front.on('pointerdown', (e) => onTapDown(e as PointerEvent)),
        front.on('pointerup', (e) => onTapUp(e as PointerEvent)),
        front.on('click', (e) => onClick(e as MouseEvent)),
      ]
    : [];

  const offSwap =
    v.onSwap?.(() => {
      history.clear();
      recent.clear();
      select([], []);
      v.setState({ placing: undefined, canUndo: false, canRedo: false });
    }) ?? (() => {});
  hooks.onTools?.(cmd);

  return {
    cmd,
    adopt: (events) => capture.adopt(events),
    openTray: (id, byKey) => ui.openTray(id, byKey),
    hint,
    destroy() {
      if (dead) return;
      dead = true;
      offSwap();
      clearTimeout(tipT);
      win.removeEventListener('pointerdown', onTapDown, true);
      win.removeEventListener('wheel', dismissTip, true);
      win.removeEventListener('pointerup', onTapUp, true);
      win.removeEventListener('click', onClick, true);
      for (const f of offFront) f();
      capture.destroy();
      ui.destroy();
    },
  };
};
