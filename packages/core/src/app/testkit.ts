// Test helpers for the app folder: fixture pages, pen input (real through CDP in
// Chromium, built by hand elsewhere), and a viewer whose internals the test can read.

import { afterAll, beforeAll, expect } from 'vitest';
import { page } from 'vitest/browser';
import { pageIdentity } from '../anchor/identity';
import { LAYER_TAG } from '../brand';
import {
  closedRoots,
  fromTest,
  ipadPenLive,
  type Kind,
  mouseInput,
  type PenPoint,
  STEP_MS,
  touchEmulation,
} from '../capture/testkit';
import { newId } from '../hash';
import { memoryKV } from '../store/memory';
import { emptyRecord } from '../store/patch';
import { createStore } from '../store/store';
import { makeStroke } from '../strokes/stroke';
import { frame, quiet, until } from '../testkit';
import type {
  Described,
  InkCommands,
  KV,
  Note,
  PageRecord,
  Placed,
  Rect,
  Viewer,
  ViewerInternals,
  ViewerOptions,
} from '../types';
import { resetUiSession } from '../ui/ui';
import { attachTools, resetToolSession } from './tools';
import { createViewer } from './view';

export { fromTest, isChromium, mouseInput, NEEDS_CDP } from '../capture/testkit';
export { frame, manualClock, quiet, until } from '../testkit';
export const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Wait until placement passes, idle slices and debounces have all run. */
export const settle = (): Promise<void> => quiet('settle');

// ---- pointer input -------------------------------------------------------------

/**
 * A touch screen for every test of the file, in a window 900 by 800. Emulated touch makes the
 * pointer coarse for every later file in this browser, so it is turned off after the file.
 */
export function touchScreen(): void {
  beforeAll(async () => {
    await page.viewport(900, 800);
    await touchEmulation(true);
  });
  afterAll(async () => {
    await touchEmulation(false);
    await page.viewport(414, 896);
  });
}

const mouse = mouseInput;

/**
 * One stroke through client points, with a hover first for a pen. Its events are STEP_MS apart
 * on the input clock (capture/testkit.ts), however slowly the machine delivers them. `after`
 * starts it that many ms after the last input event on that clock, for strokes that must count
 * as written close together. Without it the stroke starts at the real time.
 */
export async function stroke(
  pts: [number, number][],
  kind: Kind = 'pen',
  modifiers = 0,
  o: { after?: number } = {},
): Promise<void> {
  const [x0, y0] = pts[0]!;
  const gen = ++strokes;
  const p0 = drawnPaths();
  const first = o.after === undefined ? {} : { gap: o.after };
  const next = { gap: STEP_MS };
  if (kind === 'pen') await mouse('mouseMoved', x0, y0, kind, first);
  await mouse('mousePressed', x0, y0, kind, { force: 0.5, modifiers, ...(kind === 'pen' ? next : first) });
  for (const [x, y] of pts.slice(1))
    await mouse('mouseMoved', x, y, kind, { down: true, force: 0.6, modifiers, ...next });
  const [x1, y1] = pts[pts.length - 1]!;
  await mouse('mouseReleased', x1, y1, kind, { modifiers, ...next });
  void liveClears(gen, p0);
}

/**
 * Frames a finished stroke may stay on the capture layer once its note is drawn: the tools wipe it
 * two frames after, so it never blinks out, and never longer, or the reader sees it twice wherever
 * the note is placed apart from it. Before the note is drawn it stays, so nothing goes blank.
 */
export const LIVE_FRAMES = 4;
/** Strokes begun so far: the wet ink of a stroke begun after another is that stroke's. */
let strokes = 0;
/** Strokes whose wet ink stayed longer, with the frames it stayed. */
const lateLive: string[] = [];
/** True when a canvas of a layer holds any ink. */
const inked = (c: HTMLCanvasElement): boolean => {
  if (!c.width || !c.height) return false;
  const d = c.getContext('2d')?.getImageData(0, 0, c.width, c.height).data;
  for (let i = 3; d && i < d.length; i += 4) if (d[i]) return true;
  return false;
};
/** Drawn paths of every note over every open viewer's layer. */
const drawnPaths = (): number =>
  rigs.reduce((k, r) => k + (r.v?.layer.root.querySelectorAll('g[data-note] path').length ?? 0), 0);
async function liveClears(gen: number, p0: number): Promise<void> {
  // A guest in a frame keeps its wet ink until the top page has the gesture, by design.
  const live = () =>
    rigs.flatMap((r) => (guests.has(r) ? [] : [...(r.v?.layer.root.querySelectorAll('canvas') ?? [])]));
  let both = 0;
  for (let n = 0; n < 120; n++) {
    if (!rigs.length || gen !== strokes) return;
    if (!live().some(inked)) return;
    // The stroke is drawn as a note, and its wet ink still shows: the reader sees it twice.
    if (drawnPaths() > p0 && ++both > LIVE_FRAMES)
      return void lateLive.push(`wet ink stayed ${both} frames after its note was drawn`);
    await frame();
  }
  lateLive.push('wet ink stayed more than 120 frames after the pointer was up');
}

/**
 * Each note is drawn once at most: no more drawn paths for its id over all surfaces of the layer
 * (the page's, the parts fixed to an edge or sticky, scrolling areas) than it has
 * strokes, one for a text mark. Fewer is a pass still to come.
 */
function once(rig: Rig, id: string): void {
  const n = rig.notes().find((x) => x.id === id);
  if (!n || !rig.v) return;
  const k = rig.v.layer.root.querySelectorAll(`g[data-note="${id}"] path`).length;
  const want = n.kind === 'ink' ? n.strokes.length : 1;
  if (k > want) throw new Error(`note ${id} has ${want} strokes and ${k} drawn paths`);
}

/** Straight line from a to b in steps. */
export function line(a: [number, number], b: [number, number], steps = 12): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= steps; i++)
    out.push([a[0] + ((b[0] - a[0]) * i) / steps, a[1] + ((b[1] - a[1]) * i) / steps]);
  return out;
}

/** Loop around a client rect, like circling a word. */
export function loop(
  r: { left: number; top: number; width: number; height: number },
  pad = 4,
): [number, number][] {
  const cx = r.left + r.width / 2;
  const cy = r.top + r.height / 2;
  const rx = r.width / 2 + pad;
  const ry = r.height / 2 + pad;
  const out: [number, number][] = [];
  for (let i = 0; i <= 24; i++) {
    const a = (i / 24) * Math.PI * 2.1;
    out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return out;
}

/**
 * Tap a control of our closed layer (the badge, an edge marker) once it shows, which it does
 * after a timer of its own, and tap again until cond() holds. The point hits the layer's host
 * once the control is there. WebKit drops a click that comes too soon after a scroll, so a
 * tap that changed nothing is repeated.
 */
export async function tapUntil(
  at: () => [number, number],
  cond: () => boolean,
  label: string,
): Promise<void> {
  const onLayer = (): boolean => document.elementFromPoint(...at())?.localName === LAYER_TAG;
  await until(onLayer, `${label} on screen`);
  const end = performance.now() + 15_000;
  while (!cond()) {
    if (performance.now() > end) throw new Error(`timed out tapping for ${label}`);
    const [x, y] = at();
    await tap(x, y);
    for (let i = 0; i < 40 && !cond(); i++) await frame();
  }
}

/** A pen or mouse tap with no movement: the lift STEP_MS after the press on the input clock. */
export async function tap(x: number, y: number, kind: Kind = 'mouse'): Promise<void> {
  await mouse('mousePressed', x, y, kind, { force: 0.5 });
  await mouse('mouseReleased', x, y, kind, { gap: STEP_MS });
}

// ---- pages ---------------------------------------------------------------------

const WORDS =
  'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua enim minim veniam quis nostrud exercitation ullamco laboris nisi aliquip commodo consequat'.split(
    ' ',
  );

/** Deterministic filler text so every paragraph is unique. */
export function filler(seed: number, n: number): string {
  const out: string[] = [];
  let s = seed * 7919 + 13;
  for (let i = 0; i < n; i++) {
    s = (s * 1103515245 + 12345) % 2147483648;
    out.push(WORDS[s % WORDS.length]!);
  }
  return out.join(' ');
}

export const ARTICLE_STYLE =
  'body{margin:0;font:18px/1.6 Georgia,serif;color:#222;background:#fff}' +
  'main{width:560px;margin:40px 0 0 60px}h1{font-size:30px;margin:0 0 16px}p{margin:0 0 18px}';

/** An article with distinct words to write on. */
export function articleHtml(paras = 8): string {
  const ps: string[] = [];
  for (let i = 0; i < paras; i++) {
    const extra = i === 2 ? ' The <b id="w-target">pomegranate</b> grows in warm valleys.' : '';
    const hl =
      i === 4 ? ' <span id="w-line">Bright yellow marks follow the text wherever it wraps.</span>' : '';
    ps.push(`<p id="p${i}">Paragraph ${i} opens here. ${filler(i + 1, 22)}.${extra}${hl}</p>`);
  }
  return `<style id="fx">${ARTICLE_STYLE}</style><main id="main"><h1>The orchard notes</h1>${ps.join('')}</main>`;
}

export function setPage(html: string): void {
  document.body.innerHTML = html;
  window.scrollTo(0, 0);
}

/**
 * Client rect of the first occurrence of text inside el. When the text is above or below the
 * window, the window scrolls just enough to show it first, so a stroke at the rect lands on the
 * page. How far down a paragraph sits depends on the font, so a test cannot count on it.
 */
export function textRect(el: Element, text: string): DOMRect {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const i = (n as Text).data.indexOf(text);
    if (i < 0) continue;
    const r = document.createRange();
    r.setStart(n, i);
    r.setEnd(n, i + text.length);
    const b = r.getBoundingClientRect();
    if (b.bottom > innerHeight) window.scrollBy(0, b.bottom - innerHeight + 40);
    else if (b.top < 0) window.scrollBy(0, b.top - 40);
    return r.getBoundingClientRect();
  }
  throw new Error(`text not found: ${text}`);
}

export const toDocRect = (r: DOMRect): Rect => ({
  x: r.left + scrollX,
  y: r.top + scrollY,
  w: r.width,
  h: r.height,
});

export function centreIn(inner: Rect, outer: Rect, slack = 4): boolean {
  const cx = inner.x + inner.w / 2;
  const cy = inner.y + inner.h / 2;
  return (
    cx >= outer.x - slack &&
    cx <= outer.x + outer.w + slack &&
    cy >= outer.y - slack &&
    cy <= outer.y + outer.h + slack
  );
}

// ---- notes ---------------------------------------------------------------------------

/** A note of one pen stroke through pts (document px), from what describe gave for its box. */
export function noteOf(d: Described, pts: [number, number][]): Note {
  const s = makeStroke(
    pts.map(([x, y], i) => ({ x, y, p: 0.5, t: i * 10 })),
    d.origin,
    { tool: 'pen', color: 'ink-1', w: 2 },
  );
  return {
    id: newId(),
    createdAt: 1,
    updatedAt: 1,
    device: 't',
    kind: 'ink',
    anchor: d.anchor,
    frame: d.frame,
    strokes: [s],
  };
}

/** A store that holds notes for the page at url, as saved before the viewer opens. */
export async function seed(notes: Note[], url = location.href): Promise<ReturnType<typeof memoryKV>> {
  const kv = memoryKV();
  const id = pageIdentity(url, document);
  const rec: PageRecord = { ...emptyRecord(id, 'seed'), notes, updatedAt: 1 };
  await createStore(kv).save(rec, id);
  return kv;
}

// ---- viewers -----------------------------------------------------------------------

export interface Rig {
  viewer: Viewer;
  kv: KV;
  /** Internals, filled once the tools are loaded. */
  v: ViewerInternals | null;
  cmd(): Promise<InkCommands>;
  notes(): Note[];
  placed(id: string): Placed | undefined;
}

const rigs: Rig[] = [];
const guests = new WeakSet<Rig>();

export async function openViewer(kv: KV = memoryKV(), opts: Partial<ViewerOptions> = {}): Promise<Rig> {
  const rig: Rig = {
    kv,
    v: null,
    viewer: null as unknown as Viewer,
    async cmd() {
      const c = await rig.viewer.tools();
      return c;
    },
    notes: () => rig.v?.record().notes ?? [],
    placed: (id) => rig.v?.placer.get(id),
  };
  rig.viewer = await createViewer({
    kv,
    // The pen and touch this kit builds count as real input. Events a test makes itself do not.
    real: fromTest,
    loadTools: async () => ({
      attachTools: (v) => {
        rig.v = v;
        closedRoots.set(v.layer.host, v.layer.root);
        return attachTools(v);
      },
    }),
    ...opts,
  });
  rigs.push(rig);
  if (opts.guest) guests.add(rig);
  return rig;
}

/** Destroy every viewer opened by the test and reset session choices. */
export function closeAll(): void {
  const late = lateLive.splice(0);
  for (const r of rigs)
    for (const n of r.notes())
      try {
        once(r, n.id);
      } catch (e) {
        late.push(String(e));
      }
  for (const r of rigs.splice(0)) r.viewer.destroy();
  resetToolSession();
  resetUiSession();
  for (const el of document.querySelectorAll('ink-layer')) el.remove();
  if (late.length) throw new Error(late.join('; '));
}

/** What is on screen for a note: the union of its drawn paths, in document space. */
export function drawn(rig: Rig, id: string): Rect | null {
  const root = rig.v?.layer.root;
  if (!root) return null;
  once(rig, id);
  const rs: DOMRect[] = [];
  for (const g of root.querySelectorAll(`g[data-note="${id}"] path`)) {
    const r = g.getBoundingClientRect();
    if (r.width > 0 || r.height > 0) rs.push(r);
  }
  if (!rs.length) return null;
  const x0 = Math.min(...rs.map((r) => r.left));
  const y0 = Math.min(...rs.map((r) => r.top));
  const x1 = Math.max(...rs.map((r) => r.right));
  const y1 = Math.max(...rs.map((r) => r.bottom));
  return { x: x0 + scrollX, y: y0 + scrollY, w: x1 - x0, h: y1 - y0 };
}

/** True when the drawn ink of a note is centred on the given client rect. */
export function drawnOn(rig: Rig, id: string, r: DOMRect | Rect, slack = 4): boolean {
  const d = drawn(rig, id);
  const box = 'left' in r ? toDocRect(r as DOMRect) : (r as Rect);
  return !!d && centreIn(d, box, slack);
}

// ---- every frame of a stroke ----------------------------------------------------------
//
// shown.browser.test.ts and the PDF viewer's test record every frame of a Pencil stroke: the wet
// ink on the capture layer and every drawn path of every note, and judge them by one rule.

/** How far the wet ink and the drawn note may lie apart in a frame that shows both, CSS px. */
export const SAME_PX = 1;

export interface Box {
  l: number;
  t: number;
  r: number;
  b: number;
}
export interface Shot {
  /** Ink on the capture layer, client px, or null. */
  wet: Box | null;
  /** Drawn paths of every note, client px, or null. */
  ink: Box | null;
  paths: number;
  strokes: number;
  notes: number;
}

const union = (a: Box | null, b: Box): Box =>
  a ? { l: Math.min(a.l, b.l), t: Math.min(a.t, b.t), r: Math.max(a.r, b.r), b: Math.max(a.b, b.b) } : b;
export const fmt = (b: Box | null) =>
  b ? `${b.l.toFixed(1)},${b.t.toFixed(1)} ${(b.r - b.l).toFixed(1)}x${(b.b - b.t).toFixed(1)}` : 'none';
export const apart = (a: Box, b: Box) =>
  Math.max(Math.abs(a.l - b.l), Math.abs(a.t - b.t), Math.abs(a.r - b.r), Math.abs(a.b - b.b));

/** The box of the inked pixels of the capture layer's canvases, in client px. */
export function wetBox(root: ShadowRoot): Box | null {
  let out: Box | null = null;
  for (const c of root.querySelectorAll('canvas')) {
    if (!c.width || !c.height) continue;
    const d = c.getContext('2d')?.getImageData(0, 0, c.width, c.height).data;
    if (!d) continue;
    let x0 = c.width;
    let y0 = c.height;
    let x1 = -1;
    let y1 = -1;
    for (let y = 0; y < c.height; y++) {
      const row = y * c.width * 4;
      for (let x = 0; x < c.width; x++) {
        // Light edges of the antialiasing are left out: the note's path box has no such fringe.
        if (d[row + x * 4 + 3]! < 64) continue;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
    if (x1 < 0) continue;
    const r = c.getBoundingClientRect();
    const kx = r.width / c.width;
    const ky = r.height / c.height;
    out = union(out, {
      l: r.left + x0 * kx,
      t: r.top + y0 * ky,
      r: r.left + (x1 + 1) * kx,
      b: r.top + (y1 + 1) * ky,
    });
  }
  return out;
}

/** What one frame shows. */
export function shot(rig: Rig): Shot {
  const root = rig.v!.layer.root;
  let ink: Box | null = null;
  let paths = 0;
  for (const p of root.querySelectorAll('g[data-note] path')) {
    const r = p.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) continue;
    paths++;
    ink = union(ink, { l: r.left, t: r.top, r: r.right, b: r.bottom });
  }
  const notes = rig.notes();
  return {
    wet: wetBox(root),
    ink,
    paths,
    strokes: notes.reduce((k, n) => k + (n.kind === 'ink' ? n.strokes.length : 1), 0),
    notes: notes.length,
  };
}

/** Record every frame while `run` writes and until the page is quiet. */
export async function record(rig: Rig, run: () => Promise<unknown>): Promise<Shot[]> {
  const shots: Shot[] = [];
  let on = true;
  const loop = (async () => {
    while (on) {
      await frame();
      shots.push(shot(rig));
    }
  })();
  await run();
  await until(() => rig.notes().length > 0, 'the note');
  await settle();
  for (let i = 0; i < 10; i++) await frame();
  on = false;
  await loop;
  return shots;
}

/**
 * The rule for one stroke: never more paths than strokes; the wet ink and the note together at
 * most LIVE_FRAMES frames, and on each other in those frames; nothing blank once ink showed; the
 * note at the end where the wet ink was before it was drawn.
 */
export function judge(
  shots: Shot[],
  label: string,
  o: { parts?: number; predicted?: boolean } = {},
): { both: number; gap: number; wet: Box | null; ink: Box | null } {
  const parts = o.parts ?? 1;
  const lines: string[] = [];
  let both = 0;
  let gap = 0;
  let showed = false;
  let lastWet: Box | null = null;
  let allWet: Box | null = null;
  shots.forEach((s, i) => {
    if (s.paths > s.strokes) lines.push(`frame ${i}: ${s.paths} paths for ${s.strokes} strokes`);
    if (s.wet && !s.ink) lastWet = s.wet;
    if (s.wet) allWet = union(allWet, s.wet);
    if (s.wet && s.ink) {
      const d = apart(s.wet, s.ink);
      // The wet ink covers the drawn note: the same ink twice, which is the hand-over.
      const over = apart(union(s.wet, s.ink), s.wet) <= SAME_PX;
      if (parts === 1 || over) {
        both++;
        gap = Math.max(gap, d);
        // With one stroke the two must be the same ink. A press in parts may show the next part
        // beside the one handed over, as long as the wet ink holds all of the drawn.
        if (parts === 1 && d > SAME_PX)
          lines.push(`frame ${i}: wet ${fmt(s.wet)} and drawn ${fmt(s.ink)} apart`);
      }
    }
    if (s.wet || s.ink) showed = true;
    else if (showed) lines.push(`frame ${i}: nothing shown`);
  });
  if (both > LIVE_FRAMES * parts) lines.push(`wet ink and the note both shown ${both} frames`);
  const end = shots[shots.length - 1];
  if (!end?.ink) lines.push('no note drawn at the end');
  if (end?.wet) lines.push(`wet ink left at the end: ${fmt(end.wet)}`);
  const was: Box | null = parts === 1 ? lastWet : allWet;
  if (!o.predicted && end?.ink && was && apart(end.ink, was) > SAME_PX)
    lines.push(`the note ends at ${fmt(end.ink)}, the wet ink was at ${fmt(was)}`);
  expect(lines, `${label}\n${lines.slice(0, 8).join('\n')}`).toEqual([]);
  return { both, gap, wet: was, ink: end?.ink ?? null };
}

export const oval = (r: DOMRect, n: number, pad = 30): PenPoint[] =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2.05;
    return {
      x: r.left + r.width / 2 + (r.width / 2 + pad) * Math.cos(a),
      y: r.top + r.height / 2 + (r.height / 2 + pad * 0.66) * Math.sin(a),
      p: 0.2 + 0.4 * Math.abs(Math.sin(a * 3)),
    };
  });

// ---- moving a lasso selection, frame by frame ------------------------------------------

export type SelBox = { l: number; t: number; r: number; b: number };
const unite = (a: SelBox | null, b: DOMRect): SelBox =>
  a
    ? {
        l: Math.min(a.l, b.left),
        t: Math.min(a.t, b.top),
        r: Math.max(a.r, b.right),
        b: Math.max(a.b, b.bottom),
      }
    : { l: b.left, t: b.top, r: b.right, b: b.bottom };

/** The client box of the drawn paths of these strokes, wherever their note is drawn. */
export function inkOf(rig: Rig, strokes: Set<string>): SelBox | null {
  let out: SelBox | null = null;
  for (const p of rig.v!.layer.root.querySelectorAll<SVGPathElement>('path[data-stroke]')) {
    if (!strokes.has(p.dataset.stroke!)) continue;
    const r = p.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) out = unite(out, r);
  }
  return out;
}
/** The selection outline's client box. */
export function outlineOf(rig: Rig): SelBox | null {
  let out: SelBox | null = null;
  for (const s of rig.v!.layer.root.querySelectorAll('rect.sel')) out = unite(out, s.getBoundingClientRect());
  return out;
}

export async function lassoBox(rig: Rig, r: SelBox, pad = 14): Promise<void> {
  const x0 = r.l - pad;
  const y0 = r.t - pad;
  const x1 = r.r + pad;
  const y1 = r.b + pad;
  // Made by hand in every engine, as a Pencil on an iPad sends it: real input over a frame would go
  // into the frame.
  const pts: [number, number][] = [
    ...line([x0, y0], [x1, y0], 6),
    ...line([x1, y0], [x1, y1], 6),
    ...line([x1, y1], [x0, y1], 6),
    [x0, y0 + 2],
  ];
  await ipadPenLive(pts.map(([x, y]) => ({ x, y, p: 0.5 })));
  await until(() => rig.viewer.state().selected.length > 0, 'a selection');
  await settle();
}

/** A drag from `a` by (dx, dy) in n steps, as a Pencil on an iPad sends it. */
export const dragPts = (a: [number, number], dx: number, dy: number, n = 24): PenPoint[] =>
  Array.from({ length: n + 1 }, (_, i) => ({ x: a[0] + (dx * i) / n, y: a[1] + (dy * i) / n, p: 0.5 }));

export interface MoveFrame {
  /** Where the pointer was told to be by the last move before the frame, and the one before. */
  at: PenPoint;
  before: PenPoint;
  ink: SelBox | null;
  outline: SelBox | null;
  wet: boolean;
}

/**
 * Drags with the Pencil and records, after each move and its frame, the selected ink's box, the
 * outline and whether the capture layer shows anything. Returns the frames and the start boxes.
 */
export async function dragAndRecord(
  rig: Rig,
  strokes: Set<string>,
  from: [number, number],
  dx: number,
  dy: number,
  o: { per?: number; each?: (i: number) => void; touch?: boolean; end?: 'up' | 'cancel'; n?: number } = {},
) {
  const ink0 = inkOf(rig, strokes)!;
  const outline0 = outlineOf(rig);
  const pts = dragPts(from, dx, dy, o.n);
  const per = o.per ?? 2;
  const frames: MoveFrame[] = [];
  let prev: PenPoint | null = null;
  let prev2: PenPoint = pts[0]!;
  await ipadPenLive(pts, {
    per,
    touch: o.touch,
    end: o.end,
    each: (i) => {
      if (prev)
        frames.push({
          at: prev,
          before: prev2,
          ink: inkOf(rig, strokes),
          outline: outlineOf(rig),
          wet: !!wetBox(rig.v!.layer.root),
        });
      prev2 = prev ?? prev2;
      prev = pts[Math.min(pts.length - 1, i + per - 1)]!;
      // After the frame is read: what the test changes shows in the frames that follow.
      o.each?.(i);
    },
  });
  return { frames, ink0, outline0, pts };
}

/** How far a box is from the start box moved by the pointer's travel to p. */
export const moveOff = (b: SelBox | null, b0: SelBox, from: [number, number], p: PenPoint): number =>
  b
    ? Math.max(
        Math.abs(b.l - (b0.l + p.x - from[0])),
        Math.abs(b.t - (b0.t + p.y - from[1])),
        Math.abs(b.r - (b0.r + p.x - from[0])),
        Math.abs(b.b - (b0.b + p.y - from[1])),
      )
    : Number.POSITIVE_INFINITY;

/** Every frame: the ink under the pointer within 1 px, at most a frame late; nothing wet. */
export function judgeMove(r: Awaited<ReturnType<typeof dragAndRecord>>, from: [number, number]): string[] {
  const out: string[] = [];
  r.frames.forEach((f, i) => {
    const d = Math.min(moveOff(f.ink, r.ink0, from, f.at), moveOff(f.ink, r.ink0, from, f.before));
    if (d > 1) out.push(`frame ${i}: the ink is ${d.toFixed(1)} px from under the pointer`);
    if (f.wet) out.push(`frame ${i}: a line is drawn while the selection moves`);
    if (r.outline0) {
      const e = Math.min(
        moveOff(f.outline, r.outline0, from, f.at),
        moveOff(f.outline, r.outline0, from, f.before),
      );
      if (e > 1) out.push(`frame ${i}: the outline is ${e.toFixed(1)} px from where it should be`);
    }
  });
  return out;
}
