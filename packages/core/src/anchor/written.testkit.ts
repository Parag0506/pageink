/** Helpers for tests of notes written on a page and loaded again. */
import { drawn, type Rig } from '../app/testkit';
import { hashKey, newId } from '../hash';
import { memoryKV } from '../store/memory';
import { emptyRecord } from '../store/patch';
import { createStore } from '../store/store';
import { makeStroke } from '../strokes/stroke';
import type { AnchorContext, Note, PageRecord, Rect } from '../types';
import { useBox } from './box';
import { describe as describeInk } from './describe';
import { pageIdentity } from './identity';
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
  const s = makeStroke(
    [
      { x: r.x, y: r.y + r.h, p: 0.5, t: 0 },
      { x: r.x + r.w / 2, y: r.y, p: 0.5, t: 10 },
      { x: r.x + r.w, y: r.y + r.h, p: 0.5, t: 20 },
    ],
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

export async function seed(notes: Note[]): Promise<ReturnType<typeof memoryKV>> {
  const kv = memoryKV();
  const id = pageIdentity(location.href, document);
  const rec: PageRecord = { ...emptyRecord(id, 'seed'), notes, updatedAt: 1 };
  await createStore(kv).save(rec, id);
  return kv;
}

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
