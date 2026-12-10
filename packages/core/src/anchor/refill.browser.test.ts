/**
 * A bar that stays on the screen, empty for a moment: its ad taken out and put in again, its frame
 * of no size or hidden, the bar collapsed, made again, or its frame swapped. A loop written over it
 * in that moment is the bar's, as one written while it shows: it keeps the screen edge the bar is
 * pinned to and stays on the screen as the page scrolls. The same for a bar at the top and for a
 * player that floats. A bar closed for good leaves the page under a stroke written there later.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { closeAll, drawn, openViewer, until, wait } from '../app/testkit';
import { OURS } from '../brand';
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

const FRAME = (h = 90) =>
  `<iframe title="Advertisement" style="border:0;display:block;width:728px;height:${h}px;background:#e0783a"></iframe>`;
const BAR = (id: string, edge: 'top' | 'bottom') =>
  `<div id="${id}" style="position:fixed;left:0;right:0;${edge}:0;z-index:5;display:flex;justify-content:center"><div class="in" style="display:flex">${FRAME()}<div style="width:38px"></div></div></div>`;

/** Words, a player's slot and a long article, a bar at the bottom and one at the top. */
const site = () => {
  document.body.innerHTML = `${STYLE}<style>.float{position:fixed!important;right:16px;bottom:200px;width:300px!important;height:169px!important;z-index:9}</style><main style="padding-top:100px">
    <h1>Clock news</h1><p>The towns set their clocks by one observatory.</p>
    <div id="slot"><div id="pl" style="position:relative;width:480px;height:270px"><video style="display:block;width:100%;height:100%;background:#3a5a7a"></video></div></div>
    ${Array.from({ length: 80 }, (_, i) => `<p>Paragraph ${i + 1} goes on about clocks, railways and the time of day.</p>`).join('')}
    </main>${BAR('bottom', 'bottom')}${BAR('topbar', 'top')}`;
};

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

/** Where on the screen a loop of 80 by 60 over the bar (or the player) goes. */
const spot = (on: 'bottom' | 'top' | 'player'): Rect => {
  const v = innerHeight;
  const y = on === 'bottom' ? v - 75 : on === 'top' ? 15 : v - 200 - 120;
  const x = on === 'player' ? innerWidth - 16 - 200 : 400;
  return { x: x + scrollX, y: y + scrollY, w: 80, h: 60 };
};

type Case = {
  name: string;
  on: 'bottom' | 'top' | 'player';
  act: () => Promise<void> | void;
  page?: boolean;
};
const frameOf = (id: string) => $(`#${id} iframe`);
const CASES: Case[] = [
  { name: 'ad taken out', on: 'bottom', act: () => frameOf('bottom').remove() },
  { name: 'frame of no size', on: 'bottom', act: () => frameOf('bottom').style.setProperty('height', '0') },
  {
    name: 'frame hidden',
    on: 'bottom',
    act: () => frameOf('bottom').style.setProperty('visibility', 'hidden'),
  },
  {
    name: 'bar collapsed',
    on: 'bottom',
    act: () => {
      const s = $('#bottom').style;
      s.setProperty('height', '0');
      s.setProperty('overflow', 'hidden');
    },
  },
  { name: 'bar made again later', on: 'bottom', act: () => $('#bottom').remove() },
  {
    name: 'frame swapped',
    on: 'bottom',
    act: () => frameOf('bottom').replaceWith(document.createRange().createContextualFragment(FRAME())),
  },
  {
    name: 'put in again, written at once',
    on: 'bottom',
    act: async () => {
      const f = frameOf('bottom');
      const at = f.parentElement!;
      f.remove();
      await wait(40);
      at.prepend(document.createRange().createContextualFragment(FRAME()));
    },
  },
  {
    name: 'put in again, written half a second after',
    on: 'bottom',
    act: async () => {
      const f = frameOf('bottom');
      const at = f.parentElement!;
      f.remove();
      await wait(40);
      at.prepend(document.createRange().createContextualFragment(FRAME()));
      await wait(500);
    },
  },
  { name: 'top bar, ad taken out', on: 'top', act: () => frameOf('topbar').remove() },
  {
    name: 'player floating, its video taken out',
    on: 'player',
    act: () => $('#pl video').remove(),
  },
  {
    name: 'player floating, made again empty and hidden',
    on: 'player',
    act: () => {
      const pl = $('#pl');
      pl.style.setProperty('visibility', 'hidden');
      pl.replaceChildren();
    },
  },
  // Within HOLD (1.2 s) of the bar going, a stroke there is still the bar's; closed for good, 2 s
  // before the stroke, the page is under it.
  {
    name: 'bar gone 0.8 s before',
    on: 'bottom',
    act: async () => {
      $('#bottom').remove();
      await wait(800);
    },
  },
  // Closed for good, 2 s before the stroke: the page's.
  {
    name: 'bar closed 2 s before',
    on: 'bottom',
    page: true,
    act: async () => {
      $('#bottom').remove();
      await wait(2000);
    },
  },
];

describe('a stroke over a bar while it is empty for a moment', () => {
  for (const k of CASES)
    test(k.name, async () => {
      closeAll();
      site();
      const c = ctx();
      chunks(c);
      await wait(30);
      scrollTo(0, 600);
      if (k.on === 'player') {
        $('#pl').classList.add('float');
        await wait(30);
      }
      await wait(50);
      // The same loop written while the bar shows, to compare with.
      const full = written(spot(k.on), c);
      await k.act();
      await wait(30);
      const n = written(spot(k.on), c);
      const edge = n.anchor.refs?.find((f) => f.k === 4);
      // Loaded again with the bar and the player full, then scrolled 400 px.
      const kv = await seed([full, n]);
      closeAll();
      site();
      scrollTo(0, 600);
      if (k.on === 'player') $('#pl').classList.add('float');
      const rig = await openViewer(kv);
      await rig.cmd();
      await until(() => !!drawn(rig, n.id), `${k.name}: drawn`);
      await wait(300);
      const a = drawn(rig, n.id)!;
      // Where the loop written while the bar showed is: the same place.
      const f = drawn(rig, full.id);
      const off = f ? Math.round(Math.max(Math.abs(a.x - f.x), Math.abs(a.y - f.y))) : 99;
      const ya = a.y - scrollY;
      scrollBy(0, 400);
      await wait(400);
      const b = drawn(rig, n.id);
      const moved = b ? Math.round(ya - (b.y - scrollY)) || 0 : 'gone';
      console.log(`REFILL ${k.name}: ${JSON.stringify({ edge, moved, off, path: n.anchor.path.css })}`);
      expect({ edge: !!edge, moved, at: k.page || off <= 1 }).toEqual(
        k.page ? { edge: false, moved: 400, at: true } : { edge: true, moved: 0, at: true },
      );
    }, 30_000);
});

describe('what an empty bar never takes', () => {
  /** The viewer's own rule: the layer by its tag, every other element of ours by its mark. */
  const oursCtx = (): AnchorContext => ({
    doc: document,
    isOurs: (e: Element) => e.localName === 'ink-layer' || e.hasAttribute(OURS),
  });

  test('a box of ours fixed to the screen with a frame in it, emptied: a stroke there is the page’s', async () => {
    closeAll();
    document.body.innerHTML = `${STYLE}<main>${Array.from({ length: 60 }, (_, i) => `<p>Paragraph ${i + 1} about clocks.</p>`).join('')}</main>
      <div id="ours" ${OURS} style="position:fixed;left:0;right:0;bottom:0;z-index:5;display:flex;justify-content:center">${FRAME()}</div>`;
    const c = oursCtx();
    chunks(c);
    await wait(30);
    scrollTo(0, 300);
    await wait(50);
    $('#ours iframe').remove();
    await wait(30);
    const n = written(spot('bottom'), c);
    expect(n.anchor.refs?.find((f) => f.k === 4)).toBeUndefined();
    expect(n.anchor.path.css).not.toContain('#ours');
  });

  test('an app’s frame in the page’s flow under a top bar emptied for a moment: the app owns a stroke there', async () => {
    closeAll();
    document.body.innerHTML = `${STYLE}<iframe id="app" title="app" style="display:block;border:0;width:780px;height:600px;margin:0 20px;background:#f4f6fb"></iframe>
      <main>${Array.from({ length: 60 }, (_, i) => `<p>Paragraph ${i + 1} about clocks.</p>`).join('')}</main>${BAR('topbar', 'top')}`;
    const c = oursCtx();
    chunks(c);
    await wait(30);
    scrollTo(0, 0);
    await wait(50);
    // A loop over the bar while it shows is the bar's, as before.
    const full = written(spot('top'), c);
    expect(full.anchor.refs?.find((f) => f.k === 4)).toBeDefined();
    frameOf('topbar').remove();
    await wait(30);
    // Now the app's frame is under it: not the bar's.
    const n = written(spot('top'), c);
    expect(n.anchor.refs?.find((f) => f.k === 4)).toBeUndefined();
  });
});
