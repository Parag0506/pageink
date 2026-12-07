/**
 * One stroke, one owner, over two boxes that stay on the screen together: a player that floats in
 * the bottom right corner, right above a bar fixed to the bottom edge, as on a clock site on an
 * iPad. When the boxes hold at least half of the ink's box together, the stroke stays on the
 * screen and the browser holds it: it belongs to the one with the larger share, a tie to the bar.
 * Else it is the page's (docs/ANCHORING.md, "One stroke, one owner").
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { closeAll, drawn, openViewer, type Rig, until, wait } from '../app/testkit';
import { newId } from '../hash';
import { makeStroke } from '../strokes/stroke';
import type { AnchorContext, Note, Rect } from '../types';
import { describe as describeInk } from './describe';
import { dropModel } from './text';
import { $, chunks, ctx, STYLE, seed } from './written.testkit';

beforeAll(async () => {
  await page.viewport(820, 900);
});
afterAll(async () => {
  await page.viewport(414, 896);
});
afterEach(() => {
  closeAll();
  document.body.innerHTML = '';
  dropModel(document);
  scrollTo(0, 0);
});

/**
 * The page: words, the player's slot, a long article and the bar with its ad, which its script
 * puts at the end of the body. The player floats `gap` px above the bar.
 */
const site = (gap: number) => {
  document.body.innerHTML = `${STYLE}<style>.float{position:fixed!important;right:16px;bottom:${90 + gap}px;width:300px!important;height:169px!important;z-index:9}</style><main>
    <h1>Clock news</h1><p id="p1">The towns set their clocks by one observatory.</p>
    <figure id="fig" style="margin:0"><div id="slot"><div id="pl" style="position:relative;width:480px;height:270px"><video style="display:block;width:100%;height:100%;background:#3a5a7a"></video></div></div><figcaption>A clip.</figcaption></figure>
    ${Array.from({ length: 80 }, (_, i) => `<p>Paragraph ${i + 1} goes on about clocks, railways and the time of day.</p>`).join('')}
    </main>`;
  document.body.insertAdjacentHTML(
    'beforeend',
    '<div id="bottom" style="position:fixed;left:0;right:0;bottom:0;z-index:5;display:flex;justify-content:center"><div id="sticky" style="display:flex;background:#fff"><iframe title="Advertisement" style="border:0;display:block;width:728px;height:90px;background:#e0783a"></iframe><div class="close" style="width:38px"></div></div></div>',
  );
};
/** Read on past the slot: the player floats. */
const float = () => {
  scrollTo(0, 900);
  $('#pl').classList.add('float');
};
const back = () => {
  scrollTo(0, 0);
  $('#pl').classList.remove('float');
};

/** A note as the tools write it: described, and described again without a box it is not on. */
function written(r: Rect, c: AnchorContext): Note {
  dropModel(document);
  const d = c.boxed!(describeInk(c, r), r, () => describeInk(c, r));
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

/**
 * The strokes: `p` px of their height on the player, then the gap, then `b` px on the bar, 80 px
 * wide where the two overlap across. `x` moves the stroke left of the player, onto the page.
 */
type Case = { gap: number; p: number; b: number; x?: number; want: 'player' | 'bar' | 'page' };
const CASES: Case[] = [
  { gap: 0, p: 60, b: 0, want: 'player' },
  { gap: 0, p: 42, b: 18, want: 'player' },
  { gap: 0, p: 30, b: 30, want: 'bar' },
  { gap: 0, p: 18, b: 42, want: 'bar' },
  { gap: 0, p: 0, b: 60, want: 'bar' },
  // Neither holds half, together they do.
  { gap: 15, p: 24, b: 21, want: 'player' },
  { gap: 15, p: 21, b: 24, want: 'bar' },
  { gap: 30, p: 20, b: 20, want: 'bar' },
  // Together less than half: the page's.
  { gap: 40, p: 10, b: 10, want: 'page' },
  // Mostly beside the player, on the page.
  { gap: 40, p: 60, b: 0, x: -120, want: 'page' },
];
const name = (k: Case) => `${k.gap}:${k.p}/${k.b}${k.x ? `@${k.x}` : ''}`;

/** Where the note is on the screen against the box it belongs to (the page for a page note). */
const against = (rig: Rig, id: string, want: Case['want']) => {
  const d = drawn(rig, id);
  if (!d) return null;
  const r =
    want === 'page'
      ? { left: -scrollX, top: -scrollY }
      : $(want === 'player' ? '#pl' : '#sticky').getBoundingClientRect();
  return { x: d.x - scrollX - r.left, y: d.y - scrollY - r.top };
};

async function load(k: Case) {
  closeAll();
  site(k.gap);
  const c = ctx();
  chunks(c);
  await wait(20);
  float();
  await wait(50);
  const bar = $('#sticky iframe').getBoundingClientRect();
  const r = {
    x: 600 + (k.x ?? 0) + scrollX,
    y: bar.top + scrollY - k.p - k.gap,
    w: 80,
    h: k.p + k.gap + k.b,
  };
  const n = written(r, c);
  const kv = await seed([n]);
  closeAll();
  site(k.gap);
  float();
  const rig = await openViewer(kv);
  await rig.cmd();
  await until(() => !!drawn(rig, n.id), `${name(k)}: drawn`);
  await wait(300);
  return { n, rig };
}

describe('a stroke across a floating player and a bar fixed right under it', () => {
  test('belongs to the box with the larger share when the two hold half of it together, a tie to the bar, else to the page', async () => {
    const seen: Record<string, string> = {};
    for (const k of CASES) {
      const { n } = await load(k);
      const e = n.anchor.refs?.find((f) => f.k === 4);
      seen[name(k)] = !e ? 'page' : e.f ? 'player' : 'bar';
    }
    expect(seen).toEqual(Object.fromEntries(CASES.map((k) => [name(k), k.want])));
  }, 60_000);

  test('in every frame of a scroll it is on its box within 2 px, held by the browser with no script; a page note scrolls with the page', async () => {
    const seen: Record<string, unknown> = {};
    for (const k of CASES) {
      const { n, rig } = await load(k);
      const at0 = against(rig, n.id, k.want)!;
      const off = () => {
        const a = against(rig, n.id, k.want);
        return a ? Math.max(Math.abs(a.x - at0.x), Math.abs(a.y - at0.y)) : Infinity;
      };
      let worst = 0;
      // Moved by the browser's scroll alone, before any script of the page or the viewer runs.
      for (const dy of [-150, 80, -200, 120]) {
        scrollBy(0, dy);
        worst = Math.max(worst, off());
        await new Promise((r) => requestAnimationFrame(r));
        worst = Math.max(worst, off());
      }
      // A fling: a step every frame.
      for (let i = 0; i < 20; i++) {
        scrollBy(0, i < 10 ? -25 : 25);
        worst = Math.max(worst, off());
        await new Promise((r) => requestAnimationFrame(r));
      }
      await wait(300);
      worst = Math.max(worst, off());
      seen[name(k)] = worst <= 2 || worst;
    }
    expect(seen).toEqual(Object.fromEntries(CASES.map((k) => [name(k), true])));
  }, 90_000);

  test('one that belongs to the player is shown only while it floats; one that belongs to the bar always', async () => {
    const seen: Record<string, unknown> = {};
    for (const k of CASES.filter((c) => c.want !== 'page')) {
      const { n, rig } = await load(k);
      back();
      await wait(400);
      const top = !!drawn(rig, n.id);
      float();
      await wait(400);
      seen[name(k)] = { top, floating: !!drawn(rig, n.id) };
    }
    expect(seen).toEqual(
      Object.fromEntries(
        CASES.filter((c) => c.want !== 'page').map((k) => [
          name(k),
          { top: k.want === 'bar', floating: true },
        ]),
      ),
    );
  }, 60_000);
});
