/** Helpers for tests of notes written on a page and loaded again. */
import { drawn, noteOf, type Rig, wait } from '../app/testkit';
import { hashKey } from '../hash';
import type { AnchorContext, Note, Rect } from '../types';
import { useBox } from './box';
import { describe as describeInk } from './describe';
import { useRefs } from './refs';
import { createResolver } from './resolve';
import { dropModel } from './text';

export const $ = (sel: string) => document.querySelector(sel) as HTMLElement;
export const ctx = (): AnchorContext => ({
  doc: document,
  isOurs: (e: Element) => e.localName === 'ink-layer',
});
export const STYLE =
  '<style>body{margin:0;font:16px/1.5 Arial,sans-serif}main{width:600px;margin:20px 120px}</style>';

/** What the tools write once the chunks are in: the box part and the references. */
export const chunks = (c: AnchorContext) => {
  const res = createResolver(c);
  useBox(res, c);
  useRefs(
    res,
    c,
    () => ({ notes: [] }),
    () => {},
    hashKey,
  );
  return c.boxed!;
};

/**
 * A note written over r, as the tools write it. `wrap` adds what the chunks add. `c0`: a context
 * whose chunks came in earlier, so they saw what the page did since.
 */
export function noteAt(
  r: Rect,
  wrap?: (c: AnchorContext) => (d: ReturnType<typeof describeInk>, r: Rect) => ReturnType<typeof describeInk>,
  c0?: AnchorContext,
): Note {
  dropModel(document);
  const c = c0 ?? ctx();
  const d0 = describeInk(c, r);
  const d = wrap ? wrap(c)(d0, r) : d0;
  return noteOf(d, caret(r));
}

/** The three points of a caret drawn over r: up from its bottom left, down to its bottom right. */
const caret = (r: Rect): [number, number][] => [
  [r.x, r.y + r.h],
  [r.x + r.w / 2, r.y],
  [r.x + r.w, r.y + r.h],
];

/**
 * A note as the tools write it from the context `c` its chunks are in: described, and described
 * again without a box it is not on. `loop`: a closed loop round r, else a caret over it.
 */
export function written(r: Rect, c: AnchorContext, loop = false): Note {
  dropModel(document);
  const d = c.boxed!(describeInk(c, r), r, () => describeInk(c, r));
  return noteOf(
    d,
    loop
      ? [
          [r.x, r.y + r.h / 2],
          [r.x + r.w / 2, r.y],
          [r.x + r.w, r.y + r.h / 2],
          [r.x + r.w / 2, r.y + r.h],
          [r.x + 2, r.y + r.h / 2 + 2],
        ]
      : caret(r),
  );
}

export { seed } from '../app/testkit';

/** Counts the animation frames in which a note is not painted, from now for ms. */
export async function gaps(rig: Rig, ids: string[], ms: number): Promise<Record<string, number>> {
  const out: Record<string, number> = Object.fromEntries(ids.map((id) => [id, 0]));
  const t0 = performance.now();
  while (performance.now() - t0 < ms) {
    await new Promise((r) => requestAnimationFrame(r));
    for (const id of ids) if (!drawn(rig, id)) out[id]!++;
  }
  return out;
}

/**
 * The worst distance from where at() first gives in any frame of a scroll and a fling: moved by
 * the browser's scroll alone, before any script of the page or the viewer runs, then a step every
 * frame. Infinity when at() gives nothing.
 */
export async function scrollWorst(at: () => { x: number; y: number } | null): Promise<number> {
  const at0 = at();
  if (!at0) return Infinity;
  const off = () => {
    const a = at();
    return a ? Math.max(Math.abs(a.x - at0.x), Math.abs(a.y - at0.y)) : Infinity;
  };
  let worst = 0;
  for (const dy of [-150, 80, -200, 120]) {
    scrollBy(0, dy);
    worst = Math.max(worst, off());
    await new Promise((r) => requestAnimationFrame(r));
    worst = Math.max(worst, off());
  }
  for (let i = 0; i < 20; i++) {
    scrollBy(0, i < 10 ? -25 : 25);
    worst = Math.max(worst, off());
    await new Promise((r) => requestAnimationFrame(r));
  }
  await wait(300);
  return Math.max(worst, off());
}

export const article = () => {
  document.body.innerHTML = `${STYLE}<main><h1>Field notes</h1>
    <p id="a">Larks sing high over the open field in the first warm days of spring, long before the swifts come back.</p>
    <p id="b">The hedge along the lane holds wrens, robins and a pair of bullfinches that feed on the buds.</p>
    <p id="c">By June the meadow is loud with grasshoppers and the first orchids show in the damp corner.</p></main>`;
};
export const box = (el: Element, dx: number, dy: number, w: number, h: number): Rect => {
  const r = el.getBoundingClientRect();
  return { x: r.left + scrollX + dx, y: r.top + scrollY + dy, w, h };
};
