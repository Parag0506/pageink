/**
 * One loop across a player that floats and the bottom ad, built as the real clock site builds them
 * on an 11 inch iPad (read in the iPad simulator from the diagnostics build, with the loop the
 * owner draws): the player is a fixed box (z 90000) round a frame of the page's origin, 400 by 225
 * in the bottom right corner, 15 px above the bottom ad. The ad is a fixed wrapper (z 900, 766 by
 * 90) inside a fixed footer across the screen, round a block 0 px high, round a positioned box,
 * round the ad's frame. The loop lies 36 px on the player, 15 px on the page and 37 px on the ad.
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
  await page.viewport(820, 1048);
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

/** The page as the site builds it, with the player in its slot until `float()`. */
const site = () => {
  document.body.innerHTML = `${STYLE}<style>.pbs__player.float{position:fixed;right:15px;bottom:105px;z-index:90000}</style><main>
    <h1>Your time is exact!</h1><p>The difference from the clock here was +0.019 seconds.</p>
    <div id="row"><div id="slot"><div class="pbs__player" id="pl" style="width:400px;height:225px"><iframe id="vjs" srcdoc="<body style=margin:0;background:#3a5a7a></body>" style="border:0;display:block;width:400px;height:225px"></iframe></div></div></div>
    ${Array.from({ length: 90 }, (_, i) => `<p><a class="s10" href="#z${i}">Zone ${i + 1}</a> the time there now.</p>`).join('')}
    </main>`;
  document.body.insertAdjacentHTML(
    'beforeend',
    '<div id="fs-sticky-footer" class="fs-sticky-footer" style="position:fixed;left:0;right:0;bottom:0;height:90px"><div id="fs-slot-footer-wrapper" class="fs-sticky-parent" style="position:fixed;bottom:0;left:27px;width:766px;height:90px;z-index:900;display:flex;background:#fff"><div class="sti" style="height:0;width:728px"><div style="position:relative;width:728px;height:90px"><iframe title="Advertisement" style="border:0;display:block;width:728px;height:90px;background:#e0783a"></iframe></div></div><div class="close" style="width:38px"></div></div></div>',
  );
};
const float = () => {
  scrollTo(0, 1028);
  $('#pl').classList.add('float');
};

/** The loop's ink box, as written: 36 px on the player, the 15 px strip and 37 px on the ad. */
const loopBox = (): Rect => {
  const p = $('#pl').getBoundingClientRect();
  return { x: 534 + scrollX, y: p.bottom - 36 + scrollY, w: 93, h: 88 };
};

/** A note as the tools write it, from the context `c` its chunks are in. */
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

/** The note's place on the screen, less the bottom ad's. */
const onAd = (rig: Rig, id: string) => {
  const d = drawn(rig, id);
  if (!d) return null;
  const a = $('#fs-slot-footer-wrapper').getBoundingClientRect();
  return { x: d.x - scrollX - a.left, y: d.y - scrollY - a.top };
};

/** The worst distance from its place on the ad in any frame of a scroll and a fling. */
async function scrollWorst(rig: Rig, id: string): Promise<number> {
  const at0 = onAd(rig, id);
  if (!at0) return Infinity;
  const off = () => {
    const a = onAd(rig, id);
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

describe('a loop across the floating player, the strip of page and the bottom ad, as the clock site builds them', () => {
  test('stays on the screen, on the ad, in every frame of a scroll and a fling', async () => {
    site();
    const c = ctx();
    chunks(c);
    await wait(20);
    float();
    await wait(50);
    const n = written(loopBox(), c);
    const k4 = n.anchor.refs?.find((f) => f.k === 4);
    const kv = await seed([n]);
    closeAll();
    site();
    float();
    const rig = await openViewer(kv);
    await rig.cmd();
    await until(() => !!drawn(rig, n.id), 'drawn');
    await wait(300);
    expect({ edge: k4?.e, floats: !!k4?.f, worst: await scrollWorst(rig, n.id) }).toEqual({
      edge: 'bl',
      floats: false,
      worst: 0,
    });
  }, 30_000);

  test('a note an earlier version saved there with no references, on the player while it floated, stays on the screen with the boxes and gets the references of new ink', async () => {
    site();
    float();
    // Further down than it was written: the place the page's levels give is not on the boxes.
    scrollTo(0, 1328);
    const n: Note = { ...SAVED_BEFORE, id: newId() };
    const rig = await openViewer(await seed([n]));
    await rig.cmd();
    await until(() => !!drawn(rig, n.id), 'drawn');
    await until(() => !!rig.notes().find((x) => x.id === n.id)?.anchor.refs, 'renewed', 3000).catch(() => {});
    await wait(300);
    const d = drawn(rig, n.id)!;
    const at = [Math.round(d.x - scrollX), Math.round(d.y - scrollY)];
    const k4 = rig
      .notes()
      .find((x) => x.id === n.id)
      ?.anchor.refs?.find((f) => f.k === 4);
    const worst = await scrollWorst(rig, n.id);
    // Where it was written on the screen: where the same stroke written now is drawn, its outline's
    // box at 534, 965.
    expect({
      at: at.map((v, i) => Math.abs(v - [534, 965][i]!) <= 4),
      edge: k4?.e,
      still: worst <= 2 || worst,
    }).toEqual({ at: [true, true], edge: 'bl', still: true });
  }, 30_000);

  test('a note an earlier version saved with no references on the player in its slot is not taken to the corner while the player floats', async () => {
    site();
    const c = ctx();
    chunks(c);
    await wait(50);
    // Inside the player in its slot, written with the chunks, its references taken off.
    const p = $('#pl').getBoundingClientRect();
    const m = written({ x: p.left + 150 + scrollX, y: p.top + 80 + scrollY, w: 90, h: 60 }, c);
    const n: Note = { ...m, anchor: { ...m.anchor, refs: undefined } };
    closeAll();
    site();
    float();
    const rig = await openViewer(await seed([n]));
    await rig.cmd();
    await wait(800);
    const d = drawn(rig, n.id);
    const pl = $('#pl').getBoundingClientRect();
    const onPlayer = !!d && d.y - scrollY >= pl.top - 4 && d.y - scrollY <= pl.bottom + 4;
    expect({
      type: n.anchor.type,
      onPlayer,
      refs: rig.notes().find((x) => x.id === n.id)?.anchor.refs,
    }).toEqual({
      type: 'media',
      onPlayer: false,
      refs: undefined,
    });
  }, 30_000);
});

/**
 * The loop as 9fd80be saved it on this page (its refs.ts, written as above): on the player's frame,
 * with its box part, and no references, as neither box held half of the ink then.
 */
const SAVED_BEFORE: Note = {
  id: '',
  createdAt: 1,
  updatedAt: 1,
  device: 't',
  kind: 'ink',
  anchor: {
    type: 'media',
    quote: {
      exact: '',
      prefix: ' clock here was +0.019 seconds. ',
      suffix: 'Zone 1 the time there now. Zone ',
    },
    path: { css: '#vjs', xpath: '/html[1]/body[1]/main[1]/div[1]/div[1]/div[1]/iframe[1]', id: 'vjs' },
    pos: { start: 75, end: 75 },
    hash: '',
    place: 'on',
    media: { src: '', alt: '', caption: '' },
    box: {
      up: [
        { tag: 'iframe', x: 0, y: 0, w: 400, h: 225, id: 'vjs' },
        { tag: 'div', x: 0, y: 0, w: 400, h: 225, id: 'pl' },
        { tag: 'div', x: 0.475, y: 0, w: 600, h: 0, id: 'slot' },
        { tag: 'div', x: 0.475, y: 0, w: 600, h: 0, id: 'row' },
        { tag: 'main', x: 0.475, y: 0.4669, w: 600, h: 3693.4375 },
      ],
      n: 4,
      pre: ' clock here was +0.019 seconds. ',
      post: 'Zone 1 the time there now. Zone ',
      path: { css: '#vjs', xpath: '/html[1]/body[1]/main[1]/div[1]/div[1]/div[1]/iframe[1]', id: 'vjs' },
    },
    frac: { x: 0.651219512195122, y: 0.5180722891566265 },
  },
  frame: { w: 400, h: 225, fontPx: 16, viewportW: 820 },
  strokes: [
    {
      id: 'mxdvxa644ifsjc56',
      t: 1796685108412,
      tool: 'pen',
      color: 'ink-1',
      w: 2,
      pts: [1290, 2770, 50, 465, -880, 0, 465, 880, 0],
      d: 'M129.3,277.3q46.2-43.5,69.3-21.7l23.1,21.7c.2.2.5.2.6,0c.2-.2.2-.5,0-.6q-46.8-44.5-70.2-22.3l-23.4,22.3c-.2.1-.2.4,0,.6c.1.2.4.2.6,0Z',
    },
  ],
};
