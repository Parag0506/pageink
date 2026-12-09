/**
 * Notes on the clock site when the iPad turns: written in landscape (1,366 CSS px wide), shown in
 * portrait (1,024 px wide) and back. The copy is built as the simulator read the real page: a
 * centred clock, a right-aligned row of city clocks, under it an ad frame flush left and a video
 * player in a slot at the right, both 0.873 times as big in portrait, an empty stretch of page
 * between them, and an ad bar fixed to the bottom of the screen.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { closeAll, drawn, openViewer, type Rig, until, wait } from '../app/testkit';
import { newId } from '../hash';
import { makeStroke } from '../strokes/stroke';
import type { AnchorContext, Note, Rect } from '../types';
import { describe as describeInk } from './describe';
import { dropModel } from './text';
import { $, chunks, ctx, seed } from './written.testkit';

const WIDE = { w: 1366, h: 1024 };
const TALL = { w: 1024, h: 1366 };

beforeAll(async () => {
  await page.viewport(WIDE.w, WIDE.h);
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

const CSS = `<style>
body{margin:0;font:17px/1.35 Arial,sans-serif;color:#333}
#mainwrapper{padding:0 68px}
h1{font-size:44px;margin:20px 0 6px}
#clock{font:700 160px/1 Arial,sans-serif;text-align:center;margin:30px 0}
.date{text-align:right;font-size:40px;margin:0}
.sun{text-align:right;margin:6px 0 20px}
.cities{display:flex;justify-content:flex-end;gap:10px}
.cities div{width:132px;height:67px;background:#eee;text-align:right;padding:0 10px;box-sizing:border-box;font-size:17px}
.row{position:relative;height:300px;margin:20px -68px 0}
#ad{position:absolute;left:0;top:0;width:300px;height:250px;border:0;display:block}
#slot{position:absolute;right:68px;top:0}
.pbs__player{width:400px;height:225px}
.pbs__player iframe{border:0;display:block;width:100%;height:100%}
.pbs__player.float{position:fixed!important;right:15px;bottom:105px;width:400px;height:225px;z-index:90000}
.zones p{font-size:22px;margin:0 0 18px}
#fs-sticky-footer{position:fixed;left:0;right:0;bottom:0;height:90px}
#fs-slot-footer-wrapper{position:fixed;bottom:0;left:50%;transform:translateX(-50%);width:766px;height:90px;z-index:900;display:flex;background:#fff}
@media (max-width:1100px){
  #mainwrapper{padding:0 50px}
  #clock{font-size:120px}
  .cities div{width:117px;height:59px;font-size:15px}
  .row{margin:20px -50px 0}
  #ad{width:262px;height:219px}
  #slot{right:0}
  .pbs__player{width:349px;height:197px}
}
</style>`;

/** The page, with the player and the ads as the site's scripts add them, after PageInk came in. */
const site = () => {
  document.body.innerHTML = `${CSS}<div id="mainwrapper"><div id="time_section">
    <h1>Your time is exact!</h1><p>The difference from Time.is was +0.019 seconds.</p>
    <div id="clock"><span id="digits">01:44:57pm</span></div>
    <p class="date">Tuesday, December 8, 2026</p>
    <p class="sun">Sun: 07:01AM 04:12PM (9h 11m) - More info - Make Boston time default</p>
    <div class="cities"><div id="c-la"><b>Los Angeles</b><br>10:44am</div><div><b>London</b><br>06:44pm</div><div><b>Paris</b><br>07:44pm</div><div><b>Beijing</b><br>02:44am</div><div><b>Tokyo</b><br>03:44am</div></div>
    <div class="row"><div id="slot"></div></div>
    <div class="zones">${Array.from({ length: 60 }, (_, i) => `<p>Zone ${i + 1} the time there now</p>`).join('')}</div>
    </div></div>`;
};
const ads = () => {
  const ad = document.createElement('iframe');
  ad.id = 'ad';
  ad.title = 'Advertisement';
  ad.srcdoc = '<body style=margin:0;background:#d8a060></body>';
  $('.row').prepend(ad);
  const pl = document.createElement('div');
  pl.className = 'pbs__player';
  pl.id = 'exp_15yynruacrf';
  // As the real player: its frame, and under it a bar of its own with a timer that ticks.
  pl.innerHTML =
    '<iframe id="vjs1433" srcdoc="<body style=margin:0;background:#202020></body>"></iframe><div class="exp-ui__toolbar" style="position:absolute;left:0;right:0;bottom:0;height:30px"><div class="exp-ui__timer"><div class="exp-ui__timer-current">0:11</div></div></div>';
  pl.style.position = 'relative';
  let t = 11;
  const tick = setInterval(() => {
    const e = pl.querySelector('.exp-ui__timer-current');
    if (!e) return clearInterval(tick);
    e.textContent = `0:${String(++t % 60).padStart(2, '0')}`;
  }, 1000);
  $('#slot').append(pl);
  document.body.insertAdjacentHTML(
    'beforeend',
    '<div id="fs-sticky-footer"><div id="fs-slot-footer-wrapper"><iframe title="Advertisement" style="border:0;width:728px;height:90px"></iframe><div style="width:38px"></div></div></div>',
  );
};

/** A note as the tools write it. */
function written(r: Rect, c: AnchorContext): Note {
  dropModel(document);
  const d = c.boxed!(describeInk(c, r), r, () => describeInk(c, r));
  const s = makeStroke(
    [
      { x: r.x, y: r.y + r.h / 2, p: 0.5, t: 0 },
      { x: r.x + r.w / 2, y: r.y, p: 0.5, t: 10 },
      { x: r.x + r.w, y: r.y + r.h / 2, p: 0.5, t: 20 },
      { x: r.x + r.w / 2, y: r.y + r.h, p: 0.5, t: 30 },
      { x: r.x + 2, y: r.y + r.h / 2 + 2, p: 0.5, t: 40 },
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

const box = (sel: string): Rect => {
  const r = $(sel).getBoundingClientRect();
  return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height };
};

/**
 * Where a loop is drawn against what it was written on, in that thing's own units: its offset
 * from that thing's corner and its width, divided by how much that thing grew or shrank since
 * landscape (its text size for words, its width for a box). Equal in every layout when the note
 * kept its place on it.
 */
const within = (rig: Rig, id: string, sel: string, unit: (sel: string) => number, bottom?: boolean) => {
  const d = drawn(rig, id);
  if (!d) return null;
  const b = box(sel);
  const u = unit(sel);
  return { x: (d.x - b.x) / u, y: (d.y - b.y - (bottom ? b.h : 0)) / u, w: d.w / u };
};
const fontOf = (sel: string): number => Number.parseFloat(getComputedStyle($(sel)).fontSize);
const widthOf = (sel: string): number => $(sel).getBoundingClientRect().width;

type Loop = {
  name: string;
  home: string;
  unit: (sel: string) => number;
  bottom?: boolean;
  /** Across, the share of the home's width its anchor is at (its first reference's x), in px of the home now. */
  share?: boolean;
  at: () => Rect;
};
const LOOPS: Loop[] = [
  {
    name: 'round the clock',
    home: '#digits',
    unit: fontOf,
    at: () => {
      const b = box('#digits');
      return { x: b.x + b.w * 0.2, y: b.y - 10, w: b.w * 0.6, h: b.h + 20 };
    },
  },
  {
    name: 'round the Los Angeles clock',
    home: '#c-la',
    unit: fontOf,
    at: () => {
      const b = box('#c-la');
      return { x: b.x - 20, y: b.y - 15, w: b.w * 0.6, h: b.h + 30 };
    },
  },
  {
    name: 'in the empty page between the ad and the video',
    // Its words are the player's ticking timer, which goes with the player: the page's own block
    // before it, the row of city clocks, places it, its anchor at the same share of the row's
    // width and its top at the same distance from the row's bottom edge.
    home: '.cities',
    unit: () => 1,
    bottom: true,
    share: true,
    at: () => {
      const a = box('#ad');
      const v = box('.pbs__player');
      return { x: a.x + a.w + (v.x - a.x - a.w) * 0.35, y: a.y + 20, w: 130, h: 110 };
    },
  },
  {
    name: 'across the video edge, mostly on the video',
    home: '.pbs__player',
    unit: widthOf,
    at: () => {
      const v = box('.pbs__player');
      return { x: v.x - 70, y: v.y + 70, w: 190, h: 80 };
    },
  },
  {
    // The page's own stretch beside the video, a fifth of the loop on the video: the page's note,
    // tied to the video's side of the page.
    name: 'across the video edge, mostly on the page',
    home: '.pbs__player',
    unit: widthOf,
    at: () => {
      const v = box('.pbs__player');
      return { x: v.x - 120, y: v.y + v.h - 40, w: 150, h: 80 };
    },
  },
];

async function writeAll() {
  closeAll();
  site();
  const c = ctx();
  chunks(c);
  await wait(20);
  ads();
  await wait(50);
  scrollTo(0, 400);
  const notes = LOOPS.map((k) => written(k.at(), c));
  closeAll();
  site();
  const rig = await openViewer(await seed(notes));
  await rig.cmd();
  ads();
  scrollTo(0, 400);
  for (const n of notes) await until(() => !!drawn(rig, n.id), 'drawn');
  await wait(300);
  return { notes, rig };
}

describe('the iPad turned: each note stays on what it was written on', () => {
  test('landscape to portrait and back', async () => {
    const { notes, rig } = await writeAll();
    // Each place in its thing's units, and those units in screen px now, so a distance is read in
    // the px it is drawn at.
    // For a loop placed by a row's share: how far its anchor lies from its ink across, as written.
    const lead = LOOPS.map((k, i) => {
      const f = notes[i]!.anchor.refs?.find((g) => g.k === 1);
      const d = drawn(rig, notes[i]!.id);
      return k.share && f && d ? box(k.home).x + f.x! - d.x : 0;
    });
    const at = () =>
      Object.fromEntries(
        LOOPS.map((k, i) => {
          if (k.share) {
            const d = drawn(rig, notes[i]!.id);
            const b = box(k.home);
            const u = b.w / 1000;
            // Its top from the row's bottom edge stays in px (py).
            return [k.name, d && { x: (d.x + lead[i]! - b.x) / u, y: 0, py: d.y - b.y - b.h, u }];
          }
          const w = within(rig, notes[i]!.id, k.home, k.unit, k.bottom);
          return [k.name, w && { ...w, u: k.unit(k.home) }];
        }),
      );
    const wide = at();
    await page.viewport(TALL.w, TALL.h);
    // Every frame while the new layout settles, then the settled place.
    const frames: ReturnType<typeof at>[] = [];
    for (let i = 0; i < 12; i++) {
      frames.push(at());
      await new Promise((r) => requestAnimationFrame(r));
    }
    await wait(800);
    const tall = at();
    await page.viewport(WIDE.w, WIDE.h);
    await wait(800);
    const back = at();
    console.log(
      `ROTATE ${JSON.stringify({ refs: notes.map((n) => [n.anchor.type, n.anchor.path.css, n.anchor.refs?.map((f) => `k${f.k ?? 0}`).join(',')]), wide, tall, back })}`,
    );
    const off = (a: Record<string, unknown>, b: Record<string, unknown>) =>
      Object.fromEntries(
        Object.keys(a).map((k) => {
          const p = a[k] as { x: number; y: number; py?: number } | null;
          const q = b[k] as { x: number; y: number; u: number; py?: number } | null;
          // Within 1 px on the screen, else how far.
          const d =
            p && q
              ? Math.max(
                  Math.abs(p.x - q.x) * q.u,
                  Math.abs(p.y - q.y) * q.u,
                  Math.abs((p.py ?? 0) - (q.py ?? 0)),
                )
              : null;
          return [k, d === null ? 'missing' : d <= 1 || Math.round(d)];
        }),
      );
    // Frames in which a note was drawn more than 1 px from where it settles: at most 2.
    const wrong = frames.filter((f) => Object.values(off(f, tall)).some((v) => v !== true)).length;
    expect({ tall: off(wide, tall), back: off(wide, back), wrongFrames: wrong <= 2 || wrong }).toEqual({
      tall: Object.fromEntries(LOOPS.map((k) => [k.name, true])),
      back: Object.fromEntries(LOOPS.map((k) => [k.name, true])),
      wrongFrames: true,
    });
  }, 60_000);
});

describe('the iPad turned, then the page scrolled down until the player floats', () => {
  test('the loop written across the video in its slot in landscape', async () => {
    const { notes, rig } = await writeAll();
    const n = notes[3]!;
    await page.viewport(TALL.w, TALL.h);
    await wait(600);
    scrollTo(0, 2600);
    $('.pbs__player').classList.add('float');
    await wait(600);
    const seen: unknown[] = [];
    for (const y of [2600, 2700, 2900]) {
      scrollTo(0, y);
      await wait(300);
      const d = drawn(rig, n.id);
      const p = box('.pbs__player');
      seen.push(
        d && {
          x: Math.round(d.x - scrollX),
          y: Math.round(d.y - scrollY),
          px: Math.round(p.x - scrollX),
          py: Math.round(p.y - scrollY),
          method: rig.placed(n.id)?.method,
        },
      );
    }
    // The notes beside the video, one tied to the player's ticking timer, never go with the player.
    const nearCopy = [notes[2]!, notes[4]!].filter((m) => {
      const d = drawn(rig, m.id);
      const p = box('.pbs__player');
      return (
        !!d && d.x < p.x + p.w + 40 && d.x + d.w > p.x - 40 && d.y < p.y + p.h + 40 && d.y + d.h > p.y - 40
      );
    }).length;
    // While it floats the player swaps its frame, as the clock site's does: for a while there is no
    // frame, then one of no size, then the new one. No note goes to the tray meanwhile.
    const trays = new Set<string>();
    const look = () => {
      for (const m of notes) if (rig.v?.placer.unplaced().some((u) => u.id === m.id)) trays.add(m.id);
    };
    look();
    // And the page's content after the row changes, as the clock site's list of zones does: the
    // references left above the note (the row of city clocks and the block round all) no longer
    // agree in this layout, the clock above them being smaller.
    for (const p of $('#time_section > div:nth-of-type(4)').children) p.textContent += ' now';
    await wait(400);
    look();
    const pl = $('.pbs__player');
    pl.querySelector('iframe')!.remove();
    await wait(400);
    look();
    const f2 = document.createElement('iframe');
    f2.style.cssText = 'width:0;height:0;border:0';
    pl.append(f2);
    await wait(400);
    look();
    f2.style.cssText = '';
    await wait(400);
    look();
    // Then the player is built again outside its slot, as the clock site's is, its timer gone.
    const fresh = document.createElement('div');
    fresh.className = 'pbs__player float';
    fresh.innerHTML = '<iframe title="Video Player"></iframe>';
    pl.remove();
    document.body.append(fresh);
    await wait(400);
    look();
    const tray = trays.size ? notes.map((m) => trays.has(m.id)) : false;
    console.log(
      `FLOAT ${JSON.stringify(seen)} ${JSON.stringify([notes[2]!, notes[4]!].map((m) => [drawn(rig, m.id), rig.placed(m.id)?.method, rig.placed(m.id)?.origin]))} ${JSON.stringify(box('.pbs__player'))}`,
    );
    expect({ seen, tray, nearCopy }).toEqual({ seen: [null, null, null], tray: false, nearCopy: 0 });
  }, 60_000);
});
