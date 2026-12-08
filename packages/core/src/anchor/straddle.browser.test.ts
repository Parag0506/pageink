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

// ---- Round 2: loops drawn by hand, and what the site does to the boxes afterwards -----------

/** The player as the site's script builds it, after the page and after PageInk came in. */
const addPlayer = (inner: 'iframe' | 'video' = 'iframe') => {
  const pl = document.createElement('div');
  pl.className = 'pbs__player';
  pl.id = 'pl';
  pl.style.cssText = 'width:400px;height:225px';
  pl.innerHTML =
    inner === 'iframe'
      ? '<iframe id="vjs" srcdoc="<body style=margin:0;background:#3a5a7a></body>" style="border:0;display:block;width:400px;height:225px"></iframe>'
      : '<video id="vid" style="display:block;width:400px;height:225px;background:#3a5a7a"></video>';
  $('#slot').append(pl);
};
const lateSite = () => {
  site();
  $('#pl').remove();
};

type Loop = { name: string; p: number; b: number; x?: number; w?: number };
/** `p` px of the loop's height on the player, the 15 px strip, `b` px on the ad. */
const LOOPS: Loop[] = [
  { name: 'player 60 / ad 25', p: 60, b: 25 },
  { name: 'player 30 / ad 55', p: 30, b: 55 },
  { name: 'player 75 / strip 15 / ad 10', p: 75, b: 10 },
  { name: 'mostly player, its bottom edge on the ad', p: 120, b: 10 },
  { name: 'mostly ad, reaching up into the player', p: 10, b: 80 },
  { name: 'with page text left of the player', p: 60, b: 25, x: 330, w: 150 },
];

/** The box a note belongs to, from its references: the player, the bar or the page. */
const ownerOf = (n: Note): 'player' | 'bar' | 'page' => {
  const e = n.anchor.refs?.find((f) => f.k === 4);
  return !e ? 'page' : e.f ? 'player' : 'bar';
};
const boxRect = (who: 'player' | 'bar' | 'page') =>
  who === 'page'
    ? { left: -scrollX, top: -scrollY }
    : ($(who === 'player' ? '#pl' : '#fs-slot-footer-wrapper')?.getBoundingClientRect() ?? null);

/** Where the note is against the box it belongs to, or null while it is not drawn. */
const rel = (rig: Rig, id: string, who: 'player' | 'bar' | 'page') => {
  const d = drawn(rig, id);
  const r = boxRect(who);
  if (!d || !r) return null;
  return { x: d.x - scrollX - r.left, y: d.y - scrollY - r.top };
};

/** Written with the player floating, loaded again as the site loads: the player comes late. */
async function writeLoop(k: Loop) {
  closeAll();
  lateSite();
  const c = ctx();
  chunks(c);
  await wait(20);
  addPlayer();
  float();
  await wait(50);
  const p = $('#pl').getBoundingClientRect();
  const r = { x: (k.x ?? 600) + scrollX, y: p.bottom - k.p + scrollY, w: k.w ?? 100, h: k.p + 15 + k.b };
  const n = written(r, c);
  closeAll();
  lateSite();
  const rig = await openViewer(await seed([n]));
  await rig.cmd();
  addPlayer();
  float();
  await until(() => !!drawn(rig, n.id), `${k.name}: drawn`);
  await wait(300);
  return { n, rig };
}

/** Worst distance from its box in every frame of a slow scroll, a fling and a scroll back up. */
async function worstFrames(rig: Rig, id: string, who: 'player' | 'bar' | 'page') {
  const at0 = rel(rig, id, who)!;
  let worst = 0;
  let hiddenFloating = 0;
  const look = () => {
    const floating = $('#pl')?.classList.contains('float');
    const a = rel(rig, id, who);
    if (!a) {
      if (who !== 'player' || floating) hiddenFloating++;
      return;
    }
    if (who === 'player' && !floating) {
      worst = Math.max(worst, 999);
      return;
    }
    worst = Math.max(worst, Math.abs(a.x - at0.x), Math.abs(a.y - at0.y));
  };
  const frame = () => new Promise((r) => requestAnimationFrame(r));
  // Slow: 4 px a frame. Fling: 60 px a frame, slowing. Each read before any script runs, and
  // again after the frame.
  for (let i = 0; i < 40; i++) {
    scrollBy(0, 4);
    look();
    await frame();
    look();
  }
  for (const dy of [60, 55, 48, 40, 30, 22, 14, 8, 4, 2]) {
    scrollBy(0, dy);
    look();
    await frame();
    look();
  }
  // Back to the top: the slot shows, the player goes back into it.
  for (let i = 0; i < 30 && scrollY > 0; i++) {
    scrollBy(0, -80);
    if (scrollY < 700 && $('#pl').classList.contains('float')) {
      // The page puts the player back in its slot: the note hides at the pass that follows.
      $('#pl').classList.remove('float');
      await wait(100);
    }
    look();
    await frame();
    look();
  }
  await wait(300);
  look();
  return { worst: Math.round(worst * 10) / 10, hiddenFloating };
}

describe('round 2: loops drawn by hand across the floating player, the strip and the bottom ad', () => {
  test('each stays with the box it belongs to in every frame, a player note hidden only while the player is in its slot', async () => {
    const rows: Record<string, string> = {};
    for (const k of LOOPS) {
      const { n, rig } = await writeLoop(k);
      const who = ownerOf(n);
      const refs = n.anchor.refs
        ?.map((f) => `k${f.k ?? 0}${f.e ? `:${f.e}` : ''}${f.f ? 'f' : ''}`)
        .join(',');
      const w = await worstFrames(rig, n.id, who);
      rows[k.name] = `${who} ${refs} worst ${w.worst} hidden ${w.hiddenFloating}`;
    }
    console.log(`ROUND2 ${JSON.stringify(rows)}`);
    for (const [k, v] of Object.entries(rows))
      expect(`${k}: ${v}`).toMatch(/worst 0 hidden 0$|worst [01](\.\d)? hidden 0$/);
  }, 120_000);
});

/** What the site may do to the floating player after a note on it was written. */
const PLAYER_CHANGES: [string, () => void | Promise<void>][] = [
  [
    'its frame swapped for a video, as an ad break ends',
    () => {
      $('#vjs').replaceWith(Object.assign(document.createElement('video'), { id: 'v2' }));
      ($('#v2') as HTMLElement).style.cssText = 'display:block;width:400px;height:225px';
    },
  ],
  [
    'its frame swapped for a new frame with another id, as the next video',
    () => {
      const f = document.createElement('iframe');
      f.id = 'vjs2';
      f.style.cssText = 'border:0;display:block;width:400px;height:225px';
      $('#vjs').replaceWith(f);
    },
  ],
  [
    'the player box removed and made again',
    async () => {
      $('#pl').remove();
      await wait(200);
      addPlayer();
      $('#pl').classList.add('float');
    },
  ],
  [
    'moved into another fixed wrapper higher on the screen',
    () => {
      const w = document.createElement('div');
      w.style.cssText = 'position:fixed;right:15px;bottom:300px;width:400px;height:225px;z-index:90000';
      const pl = $('#pl');
      pl.classList.remove('float');
      w.append(pl);
      document.body.append(w);
    },
  ],
];

describe('round 2: a note that belongs to the floating player, when the site changes the player', () => {
  for (const [what, change] of PLAYER_CHANGES)
    test(`${what}: on the player within 2 px, or hidden while the player is not shown, never on the page or the slot`, async () => {
      const { n, rig } = await writeLoop(LOOPS[2]!);
      expect(ownerOf(n)).toBe('player');
      const at0 = rel(rig, n.id, 'player')!;
      await change();
      await wait(600);
      const at1 = rel(rig, n.id, 'player');
      const off = at1 ? Math.max(Math.abs(at1.x - at0.x), Math.abs(at1.y - at0.y)) : null;
      expect(
        off === null ? 'hidden' : off <= 2 ? 'on the player' : `${Math.round(off)} px off the player`,
      ).toBe('on the player');
    }, 30_000);
});

/** What the site may do to the bottom ad after a note on it was written. */
const BAR_CHANGES: [string, () => void][] = [
  [
    'its wrapper emptied to the close column, then filled again',
    () => {
      const w = $('#fs-slot-footer-wrapper');
      const kids = [...w.children];
      w.replaceChildren(kids.at(-1)!);
      w.replaceChildren(...kids);
    },
  ],
  ['a taller ad', () => $('#fs-slot-footer-wrapper').style.setProperty('height', '120px')],
  [
    'the footer hidden and shown again',
    () => {
      const f = $('#fs-sticky-footer');
      f.style.display = 'none';
      void f.offsetHeight;
      f.style.display = '';
    },
  ],
];

describe('round 2: a note that belongs to the bottom ad, when the site changes the ad', () => {
  for (const [what, change] of BAR_CHANGES)
    test(`${what}: still drawn at its place on the screen, by the bottom edge`, async () => {
      const { n, rig } = await writeLoop(LOOPS[1]!);
      expect(ownerOf(n)).toBe('bar');
      const d0 = drawn(rig, n.id)!;
      const s0 = { x: d0.x - scrollX, y: d0.y - scrollY };
      change();
      await wait(600);
      const d1 = drawn(rig, n.id);
      const off = d1 ? Math.max(Math.abs(d1.x - scrollX - s0.x), Math.abs(d1.y - scrollY - s0.y)) : null;
      expect(off === null ? 'hidden' : off <= 2 ? 'in place' : `${Math.round(off)} px off`).toBe('in place');
    }, 30_000);
});

// ---- Round 3: the cases left open ----------------------------------------------------------

/** A fresh player of another id, in a wrapper of its own, floating in the same corner. */
const otherPlayer = (inner: 'iframe' | 'video' = 'iframe') => {
  const w = document.createElement('div');
  w.id = 'pw2';
  w.className = 'pbs__player float';
  w.style.cssText = 'width:400px;height:225px';
  w.innerHTML =
    inner === 'iframe'
      ? '<div><iframe id="vjs9" style="border:0;display:block;width:400px;height:225px"></iframe></div>'
      : '<div><video id="v9" style="display:block;width:400px;height:225px"></video></div>';
  document.body.append(w);
  return w;
};

describe('round 3: the floating player closed, a second player, the bar slid or sticky, zoom', () => {
  test('the player closed: a note on it hides, nothing is left floating; a note on the bar is not touched', async () => {
    const p = await writeLoop(LOOPS[2]!);
    const b0 = drawn(p.rig, p.n.id);
    $('#pl').remove();
    await wait(600);
    const playerNote = drawn(p.rig, p.n.id);
    expect({ before: !!b0, after: playerNote }).toEqual({ before: true, after: null });
    const q = await writeLoop(LOOPS[1]!);
    const d0 = drawn(q.rig, q.n.id)!;
    $('#pl').remove();
    await wait(600);
    const d1 = drawn(q.rig, q.n.id);
    expect(d1 && Math.max(Math.abs(d1.x - d0.x), Math.abs(d1.y - d0.y))).toBe(0);
  }, 30_000);

  test('the player docked for good: a note written on it while it floated hides, as in the slot always', async () => {
    const { n, rig } = await writeLoop(LOOPS[2]!);
    $('#pl').classList.remove('float');
    scrollTo(0, 0);
    await wait(600);
    expect(drawn(rig, n.id)).toBeNull();
  }, 30_000);

  test('a second player in another corner while the first floats: the note stays on the first', async () => {
    const { n, rig } = await writeLoop(LOOPS[2]!);
    const at0 = rel(rig, n.id, 'player')!;
    const w = otherPlayer();
    w.style.setProperty('right', 'auto');
    w.style.setProperty('left', '15px');
    w.style.setProperty('bottom', '400px');
    await wait(600);
    const at1 = rel(rig, n.id, 'player');
    expect(at1 && Math.max(Math.abs(at1.x - at0.x), Math.abs(at1.y - at0.y))).toBeLessThanOrEqual(2);
  }, 30_000);

  test('the first player replaced by a second one in the same corner: the note goes to what floats where it was', async () => {
    const { n, rig } = await writeLoop(LOOPS[2]!);
    const s0 = drawn(rig, n.id)!;
    $('#pl').remove();
    otherPlayer();
    await wait(600);
    const s1 = drawn(rig, n.id);
    expect(s1 && Math.max(Math.abs(s1.x - s0.x), Math.abs(s1.y - s0.y))).toBeLessThanOrEqual(2);
  }, 30_000);

  test('the player made again with another id in another wrapper: on it, at its place', async () => {
    const { n, rig } = await writeLoop(LOOPS[2]!);
    const s0 = drawn(rig, n.id)!;
    $('#pl').remove();
    await wait(200);
    otherPlayer('video');
    await wait(600);
    const s1 = drawn(rig, n.id);
    expect(s1 && Math.max(Math.abs(s1.x - s0.x), Math.abs(s1.y - s0.y))).toBeLessThanOrEqual(2);
  }, 30_000);

  test('its frame swapped for a frame with another id in a wrapper of its own: on the player', async () => {
    const { n, rig } = await writeLoop(LOOPS[2]!);
    const at0 = rel(rig, n.id, 'player')!;
    const d = document.createElement('div');
    d.innerHTML = '<iframe id="vjs7" style="border:0;display:block;width:400px;height:225px"></iframe>';
    $('#vjs').replaceWith(d);
    await wait(600);
    const at1 = rel(rig, n.id, 'player');
    expect(at1 && Math.max(Math.abs(at1.x - at0.x), Math.abs(at1.y - at0.y))).toBeLessThanOrEqual(2);
  }, 30_000);

  test('the footer made sticky at the bottom: a note on the bar stays on it in every frame of a scroll', async () => {
    const { n, rig } = await writeLoop(LOOPS[1]!);
    // The footer sticky at the bottom of the page's flow, its wrapper laid out in it.
    $('#fs-sticky-footer').style.setProperty('position', 'sticky');
    $('#fs-slot-footer-wrapper').style.setProperty('position', 'relative');
    await wait(600);
    const at0 = rel(rig, n.id, 'bar');
    let worst = at0 ? 0 : Infinity;
    for (const dy of [-120, 60, -200, 90]) {
      scrollBy(0, dy);
      const a = rel(rig, n.id, 'bar');
      worst = Math.max(worst, a && at0 ? Math.max(Math.abs(a.x - at0.x), Math.abs(a.y - at0.y)) : Infinity);
      await new Promise((r) => requestAnimationFrame(r));
    }
    expect(worst).toBeLessThanOrEqual(1);
  }, 30_000);

  test('the footer slid off the screen by a transform: the note on the bar hides with it, and comes back with it', async () => {
    const { n, rig } = await writeLoop(LOOPS[1]!);
    const f = $('#fs-sticky-footer');
    const w = $('#fs-slot-footer-wrapper');
    for (const e of [f, w]) e.style.setProperty('transform', 'translateY(200px)');
    await wait(600);
    const off = drawn(rig, n.id);
    for (const e of [f, w]) e.style.removeProperty('transform');
    await wait(600);
    const back = rel(rig, n.id, 'bar');
    expect({ off, back: !!back }).toEqual({ off: null, back: true });
  }, 30_000);

  test('page zoom 1.2 and text at 115% and 125%: the loop stays on its box within 1 px', async () => {
    const seen: Record<string, number | string> = {};
    for (const [name, k] of [
      ['player', LOOPS[2]!],
      ['bar', LOOPS[1]!],
    ] as const) {
      const { n, rig } = await writeLoop(k);
      const who = ownerOf(n);
      const at0 = rel(rig, n.id, who)!;
      for (const step of ['text 115%', 'text 125%', 'zoom 1.2'] as const) {
        if (step === 'zoom 1.2') {
          document.documentElement.style.removeProperty('font-size');
          await page.viewport(Math.round(820 / 1.2), Math.round(1048 / 1.2));
        } else
          document.documentElement.style.setProperty('font-size', step === 'text 115%' ? '115%' : '125%');
        await wait(700);
        const a = rel(rig, n.id, who);
        seen[`${name} ${step}`] = a
          ? Math.round(Math.max(Math.abs(a.x - at0.x), Math.abs(a.y - at0.y)))
          : 'hidden';
      }
      await page.viewport(820, 1048);
      await wait(300);
    }
    expect(seen).toEqual({
      'player text 115%': 0,
      'player text 125%': 0,
      'player zoom 1.2': 0,
      'bar text 115%': 0,
      'bar text 125%': 0,
      'bar zoom 1.2': 0,
    });
  }, 60_000);
});
