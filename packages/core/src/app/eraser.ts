/**
 * The eraser: a chunk of its own, which the tools load when the eraser is picked, or at its first
 * stroke. Its samples wait for it in the gesture, so a pass that began before it was in erases
 * along all of them. It takes whole strokes, or with InkConfig.eraserMode `partial` only the part
 * it passes over (app/cut.ts). Text marks go whole. One pass is one change.
 */
import type { HitStroke, InkConfig, Note, Patch, Point, Rect, Sample, ViewerInternals } from '../types';
import { type Cutter, cutter } from './cut';

/** What the tools give the eraser. Code they share comes in here, so this chunk imports none of it. */
export interface EraserHost {
  v: ViewerInternals;
  win: Window;
  config: InkConfig;
  /** The notes of the page by id, as they are now. */
  notes(): Map<string, Note>;
  /** A change the reader can undo, with the poses of notes drawn at once. */
  commit(p: Patch, known?: Record<string, { origin: Point; scale: number }>): void;
  /** Wipe the live canvas. */
  clear(): void;
  hit: HitStroke;
  id(): string;
  timing?(name: string, ms: number): void;
}

export interface Eraser {
  /** A pen-down with the eraser. */
  begin(): void;
  /** Erase along the samples not seen yet. */
  move(samples: Sample[]): void;
  /** The lift: one change for the pass. */
  end(samples: Sample[]): void;
  cancel(): void;
}

/** Eraser reach around the pointer until the reader picks another, CSS px. Matches capture's ring. */
const ERASER_R = 8;

const inside = (r: Rect, p: Point, pad = 0): boolean =>
  p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad;

/**
 * One pass. `r` is the radius, CSS px, as it was at the pen-down. `cut` is there when the pass
 * cuts.
 */
interface Pass {
  hit: Set<string>;
  done: number;
  marks: Map<string, Rect[]>;
  byId: Map<string, Note>;
  r: number;
  cut?: Cutter;
}

export function makeEraser(h: EraserHost): Eraser {
  const { v, win, config } = h;
  let pass: Pass | null = null;
  const begin = (): Pass => {
    const hit = new Set<string>();
    pass = { hit, done: 0, marks: new Map(), byId: h.notes(), r: config.eraserR ?? ERASER_R };
    if (config.eraserMode === 'partial') pass.cut = cutter(v, hit, h.id);
    return pass;
  };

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

  const at = (e: Pass, p: Point): void => {
    for (const pl of v.placer.all()) {
      if (!inside(pl.bbox, p, e.r)) continue;
      const n = e.byId.get(pl.id);
      if (!n) continue;
      if (n.kind === 'textmark') {
        if (e.hit.has(n.id)) continue;
        let rs = e.marks.get(n.id);
        if (!rs) {
          rs = markRects(n);
          e.marks.set(n.id, rs);
        }
        if (rs.some((r) => inside(r, p, e.r / 2))) e.hit.add(n.id);
        continue;
      }
      const local = v.placer.toLocal(pl.id, p);
      if (!local) continue;
      const r = e.r / pl.scale;
      for (const s of n.strokes) {
        if (e.hit.has(s.id) || !h.hit(s, local, r)) continue;
        if (e.cut) e.cut.add(n.id, s, local, r);
        else e.hit.add(s.id);
      }
    }
  };

  const along = (e: Pass, samples: Sample[]): void => {
    const t0 = performance.now();
    const before = e.hit.size;
    for (let i = e.done; i < samples.length; i++) {
      const b = samples[i]!;
      const a = samples[i - 1] ?? b;
      // Fill gaps of fast moves so a thin stroke is not skipped.
      const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (e.r / 2)));
      for (let k = 1; k <= steps; k++) {
        const f = k / steps;
        at(e, { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
      }
    }
    e.done = samples.length;
    if (e.cut) e.cut.show();
    else if (e.hit.size !== before) v.layer.setHidden([...e.hit]);
    h.timing?.('erase.move', performance.now() - t0);
  };

  return {
    begin,
    move(samples) {
      along(pass ?? begin(), samples);
    },
    end(samples) {
      const e = pass ?? begin();
      pass = null;
      along(e, samples);
      // One change for the pass. The notes the eraser cut are drawn with their pieces at once.
      const [p, known] = e.cut?.end() ?? [{ del: [...e.hit] }];
      if (p.del?.length) h.commit(p, known);
      e.cut?.done();
      v.layer.setHidden([]);
      h.clear();
    },
    cancel() {
      if (!pass) return;
      v.layer.setHidden([]);
      pass.cut?.done();
      pass = null;
    },
  };
}
