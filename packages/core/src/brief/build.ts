/**
 * Assembling the ink brief for the page in one viewer and frame. Marks come only from
 * this page record's own notes, which only trusted input can write. Page text is read
 * as data and cut short. Reads layout, writes nothing.
 *
 * The classifier and the intent grouping are passed in (createBuildBrief). `buildBrief`
 * uses the real ones from ./classify and ./intent. The small stand-ins below stay for tests
 * that want a fixed gesture, and as the fallback when a classifier gives a wrong answer.
 */
import { docSize } from '../anchor/geom';
import { stripCredentials } from '../hash';
import { realColor } from '../render/theme';
import { showsInk } from '../store/patch';
import { decodePts } from '../strokes/codec';
import { simplify } from '../strokes/simplify';
import { strokeBBox } from '../strokes/stroke';
import type { Note, Placed, Point, Rect, Sample, Stroke, StrokeTool, ViewerInternals } from '../types';
import { classifyNote } from './classify';
import { cleanText, KNOWN_ROLES, kindWord } from './hints';
import { cropImage, rememberParts, viewImage } from './image';
import { groupIntents } from './intent';
import { PATH_MAX } from './selector';
import { briefBox, findTargets, MAX_ARROW_TARGETS, MAX_TARGETS, nearbyBoxes, viewOf } from './targets';
import {
  BRIEF_FORMAT,
  BRIEF_INSTRUCTIONS,
  type BriefImage,
  type BriefPage,
  type BriefScope,
  type BuildBrief,
  type ClassifyInput,
  type ClassifyNote,
  type FindTargets,
  GESTURE_KINDS,
  type GroupIntents,
  type InkBrief,
  type InkIntent,
  type InkMark,
  type MarkGesture,
  type MarkPart,
  type Target,
  type TargetRef,
} from './types';

/** Most points kept per stroke in `path`. */
export const PATH_POINTS = 32;
/** An arrow end this close to another mark's box lies on it, page px. */
const ON_MARK_PX = 8;

export interface BuildDeps {
  /** Names the gesture of each note. */
  classify: ClassifyNote;
  /** Groups finished marks into intents. */
  group: GroupIntents;
  /** Finds the targets of one mark. Default: findTargets. */
  targets?: FindTargets;
  /** The clock for `made`, epoch ms. Default Date.now. */
  now?: () => number;
}

// ---- stand-ins for tests, and the fallback for a wrong answer ---------------------

/**
 * A classifier with the three rules that need no shape reading: a text mark keeps its
 * style, highlighter ink is a highlight, and anything else is a sketch the model reads
 * from the crop.
 */
export const standInClassify: ClassifyNote = (input) => {
  const all = input.strokes.map((_, i) => i);
  if (input.kind === 'textmark') {
    const style = input.mark ?? 'highlight';
    return [{ strokes: [], gesture: { kind: style, confidence: 0.9, rule: `textmark:${style}` } }];
  }
  if (input.tool === 'hi')
    return [{ strokes: all, gesture: { kind: 'highlight', confidence: 0.9, rule: 'tool:hi' } }];
  return [{ strokes: all, gesture: { kind: 'sketch', confidence: 0.3, rule: 'fallback:sketch' } }];
};

const WORD: Record<string, string> = {
  ring: 'round',
  box: 'round',
  frame: 'at',
  underline: 'under',
  strike: 'through',
  scribble: 'over',
  cross: 'over',
  highlight: 'on',
  handwriting: 'near',
  sketch: 'near',
};

/** One line about a target for a summary: a known word and its name in quotes, cut short. */
function targetWords(t: Target | undefined): string {
  if (!t) return 'empty space';
  const label = cleanText(t.name ?? t.text ?? '', 40).replace(/"/g, "'");
  return `${kindWord(t)}${label ? ` "${label}"` : ''}`;
}

/** The summary of one mark on its own. */
export function markSummary(m: InkMark): string {
  const g = m.gesture;
  if (g.kind === 'arrow') {
    const from = g.from?.target !== undefined ? targetWords(m.targets[g.from.target]) : 'a point';
    const to = g.to?.target !== undefined ? targetWords(m.targets[g.to.target]) : 'a point';
    return `arrow from ${from} to ${to}`;
  }
  return `${g.kind} ${WORD[g.kind] ?? 'near'} ${targetWords(m.targets[0])}`;
}

/** Grouping that joins nothing: every mark is its own intent. */
export const groupAlone: GroupIntents = (marks) =>
  marks.map((m, i) => ({
    id: `i${i + 1}`,
    marks: [m.id],
    main: m.id,
    labels: [],
    rule: 'alone',
    summary: markSummary(m),
  }));

// ---- small helpers --------------------------------------------------------------

function union(rs: Rect[]): Rect | null {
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

function docBox(s: Stroke, pl: Pick<Placed, 'origin' | 'scale'>): Rect {
  const b = strokeBBox(s);
  return {
    x: pl.origin.x + b.x * pl.scale,
    y: pl.origin.y + b.y * pl.scale,
    w: b.w * pl.scale,
    h: b.h * pl.scale,
  };
}

/** A colour as #rrggbb. */
export function hex6(c: string): string {
  const m = /^#([0-9a-f]{3,8})$/i.exec(c.trim());
  if (!m) return '#000000';
  let h = m[1]!;
  if (h.length === 3 || h.length === 4) h = [...h.slice(0, 3)].map((x) => x + x).join('');
  return `#${h.slice(0, 6).toLowerCase().padEnd(6, '0')}`;
}

/** One stroke's points, simplified to at most PATH_POINTS, whole page px. */
export function pathOf(samples: Sample[]): Array<[number, number]> {
  let pts = samples;
  for (let eps = 0.5; pts.length > PATH_POINTS && eps < 1e5; eps *= 1.6) pts = simplify(samples, eps, 0);
  if (pts.length > PATH_POINTS) pts = [samples[0]!, samples[samples.length - 1]!];
  const out: Array<[number, number]> = [];
  for (const p of pts) {
    const q: [number, number] = [Math.round(p.x), Math.round(p.y)];
    const last = out[out.length - 1];
    if (!last || last[0] !== q[0] || last[1] !== q[1]) out.push(q);
  }
  return out;
}

const roundPoint = (p: Point): Point => ({ x: Math.round(p.x), y: Math.round(p.y) });

/** The ends of the longest stroke: tail first, then tip. */
function lineEnds(strokes: Sample[][]): [Point, Point] | null {
  let long: Sample[] | null = null;
  let len = -1;
  for (const s of strokes) {
    let l = 0;
    for (let i = 1; i < s.length; i++) l += Math.hypot(s[i]!.x - s[i - 1]!.x, s[i]!.y - s[i - 1]!.y);
    if (l > len) {
      len = l;
      long = s;
    }
  }
  if (!long?.length) return null;
  return [long[0]!, long[long.length - 1]!];
}

/** Wait for the frame in which the placer follows the last scroll. A hidden page has no frames. */
function nextFrame(doc: Document): Promise<void> {
  const w = doc.defaultView;
  if (!w) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const end = (): void => {
      if (done) return;
      done = true;
      resolve();
    };
    w.requestAnimationFrame(end);
    w.setTimeout(end, 50);
  });
}

/** True when parts hold every stroke index exactly once and each gesture is known. */
function partsFit(parts: unknown, n: number): parts is MarkPart[] {
  if (!Array.isArray(parts) || !parts.length) return false;
  const seen = new Set<number>();
  for (const p of parts as MarkPart[]) {
    if (!p || !Array.isArray(p.strokes) || !p.gesture) return false;
    if (!(GESTURE_KINDS as readonly string[]).includes(p.gesture.kind)) return false;
    for (const i of p.strokes) {
      if (!Number.isInteger(i) || i < 0 || i >= n || seen.has(i)) return false;
      seen.add(i);
    }
    if (n > 0 && !p.strokes.length) return false;
  }
  return seen.size === n;
}

/** True when intents hold every mark exactly once, with the shape the contract asks for. */
function intentsFit(intents: unknown, marks: InkMark[]): intents is InkIntent[] {
  if (!Array.isArray(intents)) return false;
  const ids = new Set(marks.map((m) => m.id));
  const seen = new Set<string>();
  for (const it of intents as InkIntent[]) {
    if (!it || typeof it.id !== 'string' || typeof it.summary !== 'string') return false;
    if (!INTENT_RULE.includes(it.rule)) return false;
    if (!Array.isArray(it.marks) || !Array.isArray(it.labels) || it.marks[0] !== it.main) return false;
    for (const m of it.marks) {
      if (!ids.has(m) || seen.has(m)) return false;
      seen.add(m);
    }
    if (!it.labels.every((l) => it.marks.includes(l))) return false;
  }
  return seen.size === ids.size;
}

/** The page's own address, with secrets out and cut short. Page content. */
const cleanUrl = (u: string): string => cleanText(stripCredentials(u), 2048);

function pageFacts(v: ViewerInternals): BriefPage {
  const doc = v.doc;
  const view = viewOf(doc);
  const page: BriefPage = {
    url: cleanUrl(v.identity().url),
    title: cleanText(doc.title, 200),
    viewport: { w: Math.round(view.vw), h: Math.round(view.vh) },
    scroll: { x: Math.round(view.sx), y: Math.round(view.sy) },
    dpr: doc.defaultView?.devicePixelRatio || 1,
    doc: docSize(doc),
  };
  const lang = cleanText(doc.documentElement.getAttribute('lang'), 35);
  if (lang) page.lang = lang;
  if (v.opts.frame) page.frame = { url: cleanUrl(doc.location?.href ?? v.opts.frame.url) };
  const gen = cleanText(doc.querySelector('meta[name="generator" i]')?.getAttribute('content'), 80);
  if (gen) page.generator = gen;
  return page;
}

// ---- the build ------------------------------------------------------------------

interface Draft {
  note: Note;
  strokeIds: string[];
  strokes: Sample[][];
  box: Rect;
  gesture: MarkGesture;
  tool: StrokeTool;
  colorName: string;
  targets: Target[];
  raw?: ClassifyInput;
}

/** Make a BuildBrief with the given classifier and grouping. */
export function createBuildBrief(deps: BuildDeps): BuildBrief {
  const find = deps.targets ?? findTargets;
  const now = deps.now ?? Date.now;

  return async (v, opts) => {
    await nextFrame(v.doc);
    const view = viewOf(v.doc);
    const here = v.record().notes.filter((n) => showsInk(n) && v.mine(n));

    let kind = opts.scope;
    const since = opts.since ?? v.opts.agent?.since;
    if (kind === 'since' && since === undefined) kind = 'all';
    const picked = new Set(opts.ids ?? v.state().selected);
    const inScope = (n: Note): boolean =>
      kind === 'all' ? true : kind === 'since' ? n.updatedAt >= (since ?? 0) : picked.has(n.id);
    const away = new Set([...v.placer.unplaced(), ...(v.placer.hidden?.() ?? [])].map((n) => n.id));

    const drafts: Draft[] = [];
    const used = new Set<string>();
    for (const n of here) {
      if (!inScope(n) || away.has(n.id)) continue;
      const pl = v.placer.get(n.id);
      if (!pl) continue;
      used.add(n.id);
      drafts.push(...noteDrafts(v, n, pl, deps.classify, find, !!opts.raw));
    }

    // Reading order of each mark's top left corner: top to bottom, then left to right.
    drafts.sort(
      (a, b) => Math.round(a.box.y) - Math.round(b.box.y) || Math.round(a.box.x) - Math.round(b.box.x),
    );
    const theme = v.layer.theme();
    const marks: InkMark[] = drafts.map((d, i) => toMark(d, i + 1, theme, view));
    linkArrowEnds(marks);

    let intents: InkIntent[];
    try {
      intents = deps.group(marks);
      if (!intentsFit(intents, marks)) intents = groupAlone(marks);
    } catch {
      intents = groupAlone(marks);
    }

    const images: BriefImage[] = [viewImage(view, v.doc.defaultView?.devicePixelRatio || 1)];
    for (const m of marks) if (m.crop) images.push(cropImage(m));

    const scope: BriefScope = { kind, left_out: here.length - used.size };
    if (kind === 'since') scope.since = new Date(since ?? 0).toISOString();

    const brief: InkBrief = {
      format: BRIEF_FORMAT,
      instructions: BRIEF_INSTRUCTIONS,
      made: new Date(now()).toISOString(),
      page: pageFacts(v),
      scope,
      marks,
      intents,
      images,
    };
    rememberParts(
      brief,
      drafts.map((d, i) => ({ mark: marks[i]!.id, note: d.note.id, strokes: d.strokeIds })),
    );
    return brief;
  };
}

/** The marks of one placed note: usually one, two when the classifier splits it. */
function noteDrafts(
  v: ViewerInternals,
  n: Note,
  pl: Placed,
  classify: ClassifyNote,
  find: FindTargets,
  raw: boolean,
): Draft[] {
  const isMark = n.kind === 'textmark';
  const strokes: Sample[][] = isMark
    ? []
    : n.strokes.map((s) =>
        decodePts(s.pts).map((p) => ({
          x: pl.origin.x + p.x * pl.scale,
          y: pl.origin.y + p.y * pl.scale,
          p: p.p,
          t: s.t,
        })),
      );
  const boxes = isMark ? [] : n.strokes.map((s) => docBox(s, pl));
  const noteBox = (isMark ? pl.bbox : union(boxes)) ?? pl.bbox;
  const tool: StrokeTool = isMark
    ? n.mark?.style === 'highlight'
      ? 'hi'
      : 'pen'
    : (n.strokes[0]?.tool ?? 'pen');
  const colorName = (isMark ? n.mark?.color : n.strokes[0]?.color) ?? (tool === 'hi' ? 'hi-1' : 'ink-1');
  const input: ClassifyInput = { strokes, tool, kind: n.kind, boxes: nearbyBoxes(v.ctx, noteBox) };
  if (isMark && n.mark) input.mark = n.mark.style;

  let parts: MarkPart[];
  try {
    parts = classify(input);
    if (!partsFit(parts, strokes.length)) parts = standInClassify(input);
  } catch {
    parts = standInClassify(input);
  }

  let anchor: Element | undefined;
  if (n.anchor.type !== 'viewport') {
    try {
      anchor = (v.resolver.quick?.(n.anchor, n.frame) ?? v.resolver.resolve(n.anchor, n.frame))?.el;
    } catch {
      anchor = undefined;
    }
  }

  return parts.map((part) => {
    const ps = part.strokes.map((i) => strokes[i]!);
    const box = (isMark ? noteBox : union(part.strokes.map((i) => boxes[i]!))) ?? noteBox;
    const gesture: MarkGesture = { ...part.gesture };
    let targets: Target[] = [];
    try {
      targets = find(v.ctx, { strokes: ps, box, gesture, ...(anchor ? { anchor } : {}) }).slice(
        0,
        gesture.kind === 'arrow' ? MAX_ARROW_TARGETS : MAX_TARGETS,
      );
    } catch {
      targets = [];
    }
    const d: Draft = {
      note: n,
      strokeIds: part.strokes.map((i) => n.strokes[i]!.id),
      strokes: ps,
      box,
      gesture,
      tool,
      colorName,
      targets,
    };
    if (raw) d.raw = input;
    return d;
  });
}

function toMark(d: Draft, label: number, theme: 'light' | 'dark', view: ReturnType<typeof viewOf>): InkMark {
  const id = `m${label}`;
  const box = briefBox(d.box, view);
  const g = d.gesture;
  const gesture: MarkGesture = {
    kind: g.kind,
    confidence: Math.round(Math.min(1, Math.max(0, Number(g.confidence) || 0)) * 100) / 100,
    rule: cleanText(g.rule, 60) || 'unknown',
  };
  if (g.kind === 'arrow') {
    const ends = lineEnds(d.strokes);
    const tail = g.from?.at ?? ends?.[0];
    const tip = g.to?.at ?? ends?.[1];
    const ref = (at: Point, why: Target['why'], item: Target['why']): TargetRef => {
      const r: TargetRef = { at: roundPoint(at) };
      const i = d.targets.findIndex((t) => t.why === why);
      if (i >= 0) r.target = i;
      const k = d.targets.findIndex((t) => t.why === item);
      if (k >= 0) r.item = k;
      return r;
    };
    if (tail) gesture.from = ref(tail, 'arrow-tail', 'arrow-tail-item');
    if (tip) gesture.to = ref(tip, 'arrow-tip', 'arrow-tip-item');
  }
  const quote = cleanText(d.note.anchor.quote.exact, 200);
  const crop = g.kind === 'handwriting' || g.kind === 'sketch';
  // Keys in the order of the format.
  const mark: InkMark = {
    id,
    note: d.note.id,
    label,
    made: new Date(d.note.updatedAt).toISOString(),
    tool: d.tool,
    color: { name: cleanText(d.colorName, 24), hex: hex6(realColor(theme, d.colorName, d.tool)) },
    strokes: d.strokes.length,
    box,
    in_view: box.viewport !== null,
    path: d.strokes.map(pathOf),
    gesture,
    ...(quote
      ? {
          words: {
            quote,
            place: d.note.anchor.place,
            ...(d.note.anchor.live ? { live: true as const } : {}),
          },
        }
      : {}),
    targets: d.targets,
    ...(crop ? { crop: `crop-${id}` } : {}),
  };
  if (d.raw) mark.raw = d.raw;
  return mark;
}

/** An arrow end that lies on another mark (handwriting at the tail) names that mark. */
function linkArrowEnds(marks: InkMark[]): void {
  for (const m of marks) {
    const g = m.gesture;
    if (g.kind !== 'arrow') continue;
    for (const end of [g.from, g.to]) {
      if (!end) continue;
      let best: InkMark | null = null;
      for (const o of marks) {
        if (o === m) continue;
        const b = o.box.page;
        const p = end.at;
        const on =
          p.x >= b.x - ON_MARK_PX &&
          p.x <= b.x + b.w + ON_MARK_PX &&
          p.y >= b.y - ON_MARK_PX &&
          p.y <= b.y + b.h + ON_MARK_PX;
        if (on && (!best || b.w * b.h < best.box.page.w * best.box.page.h)) best = o;
      }
      if (best) end.mark = best.id;
    }
  }
}

/** The brief for the page, with the real classifier and intent grouping. */
export const buildBrief: BuildBrief = createBuildBrief({ classify: classifyNote, group: groupIntents });

// ---- checking a brief ---------------------------------------------------------------

const isNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
const isStr = (x: unknown): x is string => typeof x === 'string';
const isRect = (r: unknown): boolean => {
  const o = r as Rect;
  return !!o && isNum(o.x) && isNum(o.y) && isNum(o.w) && isNum(o.h) && o.w >= 0 && o.h >= 0;
};
const isBox = (b: unknown): boolean => {
  const o = b as { page: unknown; viewport: unknown };
  return !!o && isRect(o.page) && (o.viewport === null || isRect(o.viewport));
};
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
const WHY = [
  'inside',
  'under',
  'on-line',
  'arrow-tip',
  'arrow-tail',
  'arrow-tip-item',
  'arrow-tail-item',
  'container',
  'after',
  'near',
];
const SEL_KIND = ['testid', 'data', 'id', 'aria', 'class', 'path'];
const INTENT_RULE = [
  'label:near+time',
  'label:arrow',
  'label:inside',
  'link:arrow',
  'same:target+time',
  'alone',
];
const PLACES = ['on', 'left', 'right', 'above', 'below'];
const STYLE_KEYS = ['color', 'background', 'font', 'size', 'weight', 'line', 'radius', 'padding', 'margin'];

/** Keys an object may hold, and those it must hold. */
function keys(o: object, must: string[], may: string[], at: string, out: string[]): void {
  for (const k of must) if (!(k in o)) out.push(`${at}.${k} is missing`);
  for (const k of Object.keys(o)) {
    if (!must.includes(k) && !may.includes(k)) out.push(`${at}.${k} is not in the format`);
    if ((o as Record<string, unknown>)[k] === undefined) out.push(`${at}.${k} is undefined`);
  }
}

function targetProblems(t: Target, at: string, out: string[]): void {
  keys(
    t,
    ['why', 'selector', 'selector_kind', 'tag', 'box', 'style', 'hints'],
    ['xpath', 'role', 'name', 'text', 'shadow'],
    at,
    out,
  );
  if (!WHY.includes(t.why)) out.push(`${at}.why is unknown`);
  if (!SEL_KIND.includes(t.selector_kind)) out.push(`${at}.selector_kind is unknown`);
  if (!isStr(t.selector) || !t.selector) out.push(`${at}.selector is empty`);
  const long = (s: unknown) => !isStr(s) || s.length > PATH_MAX;
  if (long(t.selector)) out.push(`${at}.selector is too long`);
  if (t.xpath !== undefined && long(t.xpath)) out.push(`${at}.xpath is too long`);
  if (t.shadow?.some(long)) out.push(`${at}.shadow has a selector that is too long`);
  if (t.hints?.ancestors?.some(long)) out.push(`${at}.hints.ancestors has a selector that is too long`);
  if (!/^[a-z0-9-]{1,40}$/.test(t.tag)) out.push(`${at}.tag is not a plain tag name`);
  if (t.role !== undefined && !KNOWN_ROLES.has(t.role)) out.push(`${at}.role is not a known role`);
  if (!isBox(t.box)) out.push(`${at}.box is not a box`);
  if (t.name !== undefined && (!isStr(t.name) || t.name.length > 120)) out.push(`${at}.name is too long`);
  if (t.text !== undefined && (!isStr(t.text) || t.text.length > 200)) out.push(`${at}.text is too long`);
  const style = t.style as unknown as Record<string, unknown>;
  for (const k of [...STYLE_KEYS, 'display', 'border'])
    if (!isStr(style?.[k])) out.push(`${at}.style.${k} is not a string`);
  if (t.hints?.classes && t.hints.classes.length > 8) out.push(`${at}.hints.classes has more than 8`);
  if (t.hints?.ancestors && t.hints.ancestors.length > 3) out.push(`${at}.hints.ancestors has more than 3`);
}

function markProblems(m: InkMark, i: number, out: string[]): void {
  const at = `marks[${i}]`;
  keys(
    m,
    [
      'id',
      'note',
      'label',
      'made',
      'tool',
      'color',
      'strokes',
      'box',
      'in_view',
      'path',
      'gesture',
      'targets',
    ],
    ['words', 'crop', 'raw'],
    at,
    out,
  );
  if (m.label !== i + 1) out.push(`${at}.label is not ${i + 1}`);
  if (m.id !== `m${m.label}`) out.push(`${at}.id is not "m" + label`);
  if (!ISO.test(m.made)) out.push(`${at}.made is not an ISO time`);
  if (!/^#[0-9a-f]{6}$/.test(m.color?.hex ?? '')) out.push(`${at}.color.hex is not #rrggbb`);
  if (!isBox(m.box)) out.push(`${at}.box is not a box`);
  if (m.in_view !== (m.box.viewport !== null)) out.push(`${at}.in_view does not match box.viewport`);
  if (m.strokes === 0 && m.path.length) out.push(`${at}.path is not empty for a text mark`);
  for (const s of m.path) {
    if (s.length > PATH_POINTS) out.push(`${at}.path has a stroke with more than ${PATH_POINTS} points`);
    if (!s.every((q) => Number.isInteger(q[0]) && Number.isInteger(q[1])))
      out.push(`${at}.path is not whole numbers`);
  }
  const g = m.gesture;
  if (!(GESTURE_KINDS as readonly string[]).includes(g.kind)) out.push(`${at}.gesture.kind is unknown`);
  if (!(g.confidence >= 0 && g.confidence <= 1)) out.push(`${at}.gesture.confidence is out of 0..1`);
  if (!/^[\w+-]+:[\w+-]+$/.test(g.rule)) out.push(`${at}.gesture.rule is not family:name`);
  for (const end of [g.from, g.to]) {
    if (!end) continue;
    if (g.kind !== 'arrow') out.push(`${at}.gesture has arrow ends but is not an arrow`);
    if (end.target !== undefined && !m.targets[end.target]) out.push(`${at}.gesture end points at no target`);
    if (end.item !== undefined && !m.targets[end.item]) out.push(`${at}.gesture end item is no target`);
  }
  if (
    m.words &&
    (m.words.quote.length > 200 ||
      !PLACES.includes(m.words.place) ||
      ![undefined, true].includes(m.words.live))
  )
    out.push(`${at}.words is wrong`);
  const most = g.kind === 'arrow' ? MAX_ARROW_TARGETS : MAX_TARGETS;
  if (m.targets.length > most) out.push(`${at}.targets has more than ${most}`);
  m.targets.forEach((t, j) => {
    targetProblems(t, `${at}.targets[${j}]`, out);
  });
  const wantsCrop = g.kind === 'handwriting' || g.kind === 'sketch';
  if (wantsCrop !== (m.crop === `crop-${m.id}`)) out.push(`${at}.crop is wrong`);
}

/**
 * What is wrong with a brief, checked against the contract in ./types: every field, the
 * id rules, reading order, and that it survives JSON unchanged. Empty when it is fine.
 */
export function briefProblems(b: InkBrief): string[] {
  const out: string[] = [];
  keys(
    b,
    ['format', 'instructions', 'made', 'page', 'scope', 'marks', 'intents', 'images'],
    [],
    'brief',
    out,
  );
  if (b.format !== BRIEF_FORMAT) out.push('brief.format is wrong');
  if (b.instructions !== BRIEF_INSTRUCTIONS) out.push('brief.instructions is not the fixed text');
  if (!ISO.test(b.made)) out.push('brief.made is not an ISO time');
  const p = b.page;
  keys(p, ['url', 'title', 'viewport', 'scroll', 'dpr', 'doc'], ['lang', 'frame', 'generator'], 'page', out);
  if (!isStr(p.title) || p.title.length > 200) out.push('page.title is too long');
  if (!isNum(p.dpr) || p.dpr <= 0) out.push('page.dpr is not a number');
  if (p.generator !== undefined && p.generator.length > 80) out.push('page.generator is too long');
  keys(b.scope, ['kind', 'left_out'], ['since'], 'scope', out);
  if (!['since', 'selected', 'all'].includes(b.scope.kind)) out.push('scope.kind is unknown');
  if ((b.scope.kind === 'since') !== (b.scope.since !== undefined))
    out.push('scope.since goes with kind since only');
  if (b.scope.since !== undefined && !ISO.test(b.scope.since)) out.push('scope.since is not an ISO time');
  if (!Number.isInteger(b.scope.left_out) || b.scope.left_out < 0) out.push('scope.left_out is not a count');
  b.marks.forEach((m, i) => {
    markProblems(m, i, out);
    const prev = b.marks[i - 1]?.box.page;
    const r = m.box.page;
    if (prev && (r.y < prev.y || (r.y === prev.y && r.x < prev.x)))
      out.push(`marks[${i}] is out of reading order`);
  });
  const ids = new Set(b.marks.map((m) => m.id));
  const inIntent = new Map<string, number>();
  b.intents.forEach((it, i) => {
    const at = `intents[${i}]`;
    keys(it, ['id', 'marks', 'main', 'labels', 'rule', 'summary'], [], at, out);
    if (!INTENT_RULE.includes(it.rule)) out.push(`${at}.rule is unknown`);
    if (it.marks[0] !== it.main) out.push(`${at}.main is not first`);
    for (const m of it.marks) {
      if (!ids.has(m)) out.push(`${at} names an unknown mark`);
      inIntent.set(m, (inIntent.get(m) ?? 0) + 1);
    }
  });
  for (const id of ids) if (inIntent.get(id) !== 1) out.push(`${id} is not in exactly one intent`);
  const view = b.images.filter((im) => im.kind === 'view-annotated');
  if (view.length !== 1 || view[0]?.id !== 'view') out.push('images must list the view once');
  for (const im of b.images) {
    keys(im, ['id', 'kind', 'covers', 'scale', 'labels'], ['mark'], `images.${im.id}`, out);
    if (!isRect(im.covers) || !(im.scale > 0)) out.push(`images.${im.id} has a bad area or scale`);
    const long = Math.max(im.covers.w, im.covers.h) * im.scale;
    if (im.kind === 'view-annotated' && long > 1568.5) out.push('the view is over 1568 px');
    if (im.kind === 'ink-crop' && long > 512.5) out.push(`images.${im.id} is over 512 px`);
  }
  const crops = b.marks.filter((m) => m.crop).map((m) => m.crop);
  const listed = b.images.filter((im) => im.kind === 'ink-crop').map((im) => im.id);
  if (crops.join() !== listed.join()) out.push('images do not list one ink crop per crop mark');
  if (JSON.stringify(JSON.parse(JSON.stringify(b))) !== JSON.stringify(b))
    out.push('the brief does not survive JSON');
  return out;
}
