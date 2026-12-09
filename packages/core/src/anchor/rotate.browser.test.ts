/**
 * Notes on the clock site when the iPad turns: written in landscape (1,366 CSS px wide), shown in
 * portrait (1,024 px wide) and back. The copy is built as the simulator read the real page: a
 * centred clock, a right-aligned row of city clocks, under it an ad frame flush left and a video
 * player in a slot at the right, both 0.873 times as big in portrait, an empty stretch of page
 * between them, and an ad bar fixed to the bottom of the screen.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import {
  closeAll,
  dragPts,
  drawn,
  inkOf,
  lassoBox,
  line,
  openViewer,
  outlineOf,
  type Rig,
  type SelBox,
  settle,
  tap,
  until,
  wait,
} from '../app/testkit';
import { ipadPenLive } from '../capture/testkit';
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

/** The ids of the strokes of a note. */
const strokesOf = (rig: Rig, id: string): Set<string> =>
  new Set(
    rig
      .notes()
      .find((n) => n.id === id)
      ?.strokes.map((s) => s.id) ?? [],
  );
const mid = (b: SelBox): [number, number] => [(b.l + b.r) / 2, (b.t + b.b) / 2];

/**
 * A lasso round a note, then a drag of it by (dx, dy) with the Pencil. Returns the note it became
 * (a moved note is saved as a new one) and how far its ink lies from under the pen at the lift.
 */
async function lassoMove(rig: Rig, id: string, dx: number, dy: number) {
  const cmd = await rig.cmd();
  cmd.setDraw(true);
  cmd.setTool('lasso');
  await settle();
  const ids = new Set(rig.notes().map((n) => n.id));
  // The ink's box as the placer has it, in client space: the lasso goes round all of it.
  const b0 = rig.placed(id)!.bbox;
  const ink0 = { l: b0.x - scrollX, t: b0.y - scrollY, r: b0.x + b0.w - scrollX, b: b0.y + b0.h - scrollY };
  await lassoBox(rig, ink0);
  await ipadPenLive(dragPts(mid(ink0), dx, dy));
  await settle();
  const fresh = rig.notes().filter((n) => !ids.has(n.id));
  const moved = fresh[0];
  const b = moved && rig.placed(moved.id)?.bbox;
  const off = b
    ? Math.max(
        Math.abs(b.x - b0.x - dx),
        Math.abs(b.y - b0.y - dy),
        Math.abs(b.w - b0.w),
        Math.abs(b.h - b0.h),
      )
    : null;
  cmd.clearSelection();
  return { moved, fresh: fresh.length, gone: !rig.notes().some((n) => n.id === id), off };
}

describe('the iPad turned: a note moved with the lasso is anchored where it was dropped', () => {
  test('the note beside the video (k 6) and the note on the video, moved, then the screen turns and back', async () => {
    await page.viewport(WIDE.w, WIDE.h);
    const { notes, rig } = await writeAll();
    const besideId = notes[4]!.id;
    const onId = notes[3]!.id;
    expect(
      notes[4]!.anchor.refs?.some((f) => f.k === 6),
      'written with a box beside it',
    ).toBe(true);
    // Beside the video, 30 px further left and 12 px lower: still mostly on the page, beside it.
    const b = await lassoMove(rig, besideId, -30, 12);
    // On the video, 40 px right and 16 px lower: still mostly on it.
    const o = await lassoMove(rig, onId, 40, 16);
    const r: Record<string, unknown> = {};
    for (const [name, m] of [
      ['beside', b],
      ['on', o],
    ] as const) {
      r[name] = { fresh: m.fresh, gone: m.gone, off: m.off === null ? null : Math.round(m.off * 10) / 10 };
    }
    // What the moved note keeps must fit the place it was dropped at: its k 6 reference puts its
    // origin where the placer has it, and its box level on the video puts it there too.
    const bm = b.moved!;
    const om = o.moved!;
    const k6 = bm.anchor.refs?.find((f) => f.k === 6);
    const pb = rig.placed(bm.id)!;
    if (k6) {
      const vb = box(k6.css);
      const ex = k6.e === 'r' ? vb.x : vb.x + vb.w;
      r.k6 = {
        e: k6.e,
        dx: Math.round((ex + k6.x! - pb.origin.x) * 10) / 10,
        dy: Math.round((vb.y + k6.y! - pb.origin.y) * 10) / 10,
      };
    } else r.k6 = null;
    const up = om.anchor.box?.up[0];
    const po = rig.placed(om.id)!;
    const ob = om.anchor.box ? box(om.anchor.box.path.css) : null;
    r.onBox =
      up && ob
        ? {
            tag: up.tag,
            dx: Math.round((ob.x + up.x * ob.w - po.origin.x) * 10) / 10,
            dy: Math.round((ob.y + up.y * ob.h - po.origin.y) * 10) / 10,
          }
        : null;
    // Then each keeps its place on the video's side of the page or on the video as the screen turns.
    const at = () => ({
      beside: within(rig, bm.id, '.pbs__player', widthOf),
      on: within(rig, om.id, '.pbs__player', widthOf),
      u: widthOf('.pbs__player'),
    });
    const wide = at();
    await page.viewport(TALL.w, TALL.h);
    await wait(800);
    const tall = at();
    await page.viewport(WIDE.w, WIDE.h);
    await wait(800);
    const back = at();
    const off = (p: ReturnType<typeof at>, q: ReturnType<typeof at>, k: 'beside' | 'on') => {
      const a = p[k];
      const c = q[k];
      if (!a || !c) return 'not drawn';
      const d = Math.max(Math.abs(a.x - c.x), Math.abs(a.y - c.y), Math.abs(a.w - c.w)) * q.u;
      return d <= 1 || Math.round(d);
    };
    r.turned = { beside: off(wide, tall, 'beside'), on: off(wide, tall, 'on') };
    r.back = { beside: off(wide, back, 'beside'), on: off(wide, back, 'on') };
    console.log(
      `ROTATE lasso ${JSON.stringify({ ...r, anchors: [bm.anchor.refs, om.anchor.type, om.anchor.box?.path.css] })}`,
    );
    expect(r).toEqual({
      beside: { fresh: 1, gone: true, off: expect.toSatisfy((x: number) => x <= 1) },
      on: { fresh: 1, gone: true, off: expect.toSatisfy((x: number) => x <= 1) },
      k6: {
        e: 'r',
        dx: expect.toSatisfy((x: number) => Math.abs(x) <= 1),
        dy: expect.toSatisfy((x: number) => Math.abs(x) <= 1),
      },
      onBox: {
        tag: 'iframe',
        dx: expect.toSatisfy((x: number) => Math.abs(x) <= 1),
        dy: expect.toSatisfy((x: number) => Math.abs(x) <= 1),
      },
      turned: { beside: true, on: true },
      back: { beside: true, on: true },
    });
  }, 90_000);
});

describe('the iPad turned while the bar or the lasso is busy', () => {
  /** Every note's place in its thing's units, as the turn test reads it. */
  const places = (rig: Rig, notes: Note[]) =>
    Object.fromEntries(
      LOOPS.map((k, i) =>
        k.share ? [k.name, null] : [k.name, within(rig, notes[i]!.id, k.home, k.unit, k.bottom)],
      ),
    );
  const offFrom = (a: ReturnType<typeof places>, b: ReturnType<typeof places>) =>
    Object.fromEntries(
      LOOPS.filter((k) => !k.share).map((k) => {
        const p = a[k.name];
        const q = b[k.name];
        const u = k.unit(k.home);
        const d = p && q ? Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y)) * u : null;
        // 1.5 px: Firefox lays the large clock out a fraction of a px apart at the two widths.
        return [k.name, d === null ? 'missing' : d <= 1.5 || Math.round(d * 10) / 10];
      }),
    );
  const allTrue = () => Object.fromEntries(LOOPS.filter((k) => !k.share).map((k) => [k.name, true]));
  const inView = (r: DOMRect) =>
    r.width > 0 && r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;

  test('with the pen options open: the options stay by the bar, inside the screen, and the notes keep their places', async () => {
    await page.viewport(WIDE.w, WIDE.h);
    const { notes, rig } = await writeAll();
    const cmd = await rig.cmd();
    cmd.setDraw(true);
    await settle();
    const ui = rig.v!.layer.ui;
    const pen = ui.querySelector('button[aria-label="Pen"]') as HTMLElement;
    const opt = () => ui.querySelector<HTMLElement>('.opt');
    const pr = pen.getBoundingClientRect();
    await tap(pr.left + pr.width / 2, pr.top + pr.height / 2);
    await until(() => opt()?.hidden === false, 'options open');
    const wide = places(rig, notes);
    const look = () => {
      const o = opt();
      const r = o?.getBoundingClientRect();
      const p = pen.getBoundingClientRect();
      return {
        open: o?.hidden === false,
        inView: !!r && inView(r),
        penInView: inView(p),
        // The options are drawn by the button that opened them: their box is within 80 px of it.
        byPen:
          !!r &&
          Math.min(
            Math.abs(r.top - p.bottom),
            Math.abs(r.bottom - p.top),
            Math.abs(r.left - p.right),
            Math.abs(r.right - p.left),
          ) <= 80,
      };
    };
    await page.viewport(TALL.w, TALL.h);
    await wait(800);
    const tallUi = look();
    const tall = places(rig, notes);
    // A colour picked after the turn still reaches the pen.
    const blue = opt()?.querySelector('[aria-label="Blue"]') as HTMLElement | null;
    if (blue) {
      const b = blue.getBoundingClientRect();
      await tap(b.left + b.width / 2, b.top + b.height / 2);
    }
    await settle();
    const color = rig.v!.state().color;
    await page.viewport(WIDE.w, WIDE.h);
    await wait(800);
    const backUi = look();
    const back = places(rig, notes);
    console.log(`ROTATE options ${JSON.stringify({ tallUi, backUi, color, tall: offFrom(wide, tall) })}`);
    expect({ tallUi, backUi, color, tall: offFrom(wide, tall), back: offFrom(wide, back) }).toEqual({
      tallUi: { open: true, inView: true, penInView: true, byPen: true },
      backUi: { open: true, inView: true, penInView: true, byPen: true },
      color: 'ink-3',
      tall: allTrue(),
      back: allTrue(),
    });
  }, 90_000);

  test('with a lasso selection: its outline stays round the ink, and a drag held through the turn drops where it is shown, saved once', async () => {
    await page.viewport(WIDE.w, WIDE.h);
    const { notes, rig } = await writeAll();
    const cmd = await rig.cmd();
    cmd.setDraw(true);
    cmd.setTool('lasso');
    await settle();
    // The loop round the Los Angeles clock, selected.
    const id = notes[1]!.id;
    scrollTo(0, 150);
    await settle();
    const b0 = rig.placed(id)!.bbox;
    await lassoBox(rig, {
      l: b0.x - scrollX,
      t: b0.y - scrollY,
      r: b0.x + b0.w - scrollX,
      b: b0.y + b0.h - scrollY,
    });
    const wide = places(rig, notes);
    const ring = (): number | null => {
      const i = inkOf(rig, strokesOf(rig, id));
      const o = outlineOf(rig);
      // The outline holds the ink on every side, at most 40 px round it: the least and the most.
      const m = i && o ? [i.l - o.l, i.t - o.t, o.r - i.r, o.b - i.b] : null;
      return m && Math.min(...m) >= 0 ? Math.max(...m) : null;
    };
    const round0 = ring();
    await page.viewport(TALL.w, TALL.h);
    await wait(800);
    const roundTall = ring();
    const tall = places(rig, notes);
    const selTall = rig.viewer.state().selected.join();
    // A drag of the selection, held while the screen turns back, then let go.
    const ink0 = inkOf(rig, strokesOf(rig, id))!;
    const from = mid(ink0);
    const pts = dragPts(from, 60, 40, 24);
    let at: SelBox | null = null;
    let atPen = { x: 0, y: 0 };
    await ipadPenLive(pts, {
      each: async (i) => {
        if (i === 13) {
          await page.viewport(WIDE.w, WIDE.h);
          await wait(500);
        }
        if (i > 13) {
          at = inkOf(rig, strokesOf(rig, id));
          atPen = pts[Math.min(pts.length - 1, i - 1)]!;
        }
      },
    });
    await settle();
    const moved = rig.notes().filter((n) => !notes.some((m) => m.id === n.id));
    const ink = moved[0] ? inkOf(rig, strokesOf(rig, moved[0].id)) : null;
    const end = pts[pts.length - 1]!;
    // While held after the turn, and after the lift: the ink at the pen's offset from where it was grabbed.
    const heldOff = at
      ? Math.max(
          Math.abs((at as SelBox).l - ink0.l - (atPen.x - from[0])),
          Math.abs((at as SelBox).t - ink0.t - (atPen.y - from[1])),
        )
      : null;
    const dropOff = ink
      ? Math.max(Math.abs(ink.l - ink0.l - (end.x - from[0])), Math.abs(ink.t - ink0.t - (end.y - from[1])))
      : null;
    const others = Object.fromEntries(
      Object.entries(offFrom(wide, places(rig, notes))).filter(([k]) => k !== LOOPS[1]!.name),
    );
    const r = {
      round0: round0 !== null && round0 <= 40,
      roundTall: roundTall !== null && roundTall <= 40,
      selTall: selTall === id,
      tall: offFrom(wide, tall),
      heldOff: heldOff !== null && heldOff <= 1.5 ? true : heldOff,
      dropOff: dropOff !== null && dropOff <= 1.5 ? true : dropOff,
      saved: moved.length,
      notes: rig.notes().length,
      others,
    };
    console.log(`ROTATE lasso held ${JSON.stringify({ r, round0, roundTall, heldOff, dropOff })}`);
    expect(r).toEqual({
      round0: true,
      roundTall: true,
      selTall: true,
      tall: allTrue(),
      heldOff: true,
      dropOff: true,
      saved: 1,
      notes: notes.length,
      others: Object.fromEntries(Object.entries(allTrue()).filter(([k]) => k !== LOOPS[1]!.name)),
    });
  }, 90_000);
});

describe('the pointer over the floating player', () => {
  test('writes and changes nothing, leaves the note on the player as it was, and a stroke after it is on the page as always', async () => {
    await page.viewport(WIDE.w, WIDE.h);
    closeAll();
    site();
    ads();
    scrollTo(0, 1600);
    $('.pbs__player').classList.add('float');
    await wait(100);
    const kv = (await import('../store/memory')).memoryKV();
    const rig = await openViewer(kv);
    const cmd = await rig.cmd();
    cmd.setDraw(true);
    await settle();
    // A pen loop written on the floating player.
    const p = $('.pbs__player').getBoundingClientRect();
    const loopOn = (cx: number, cy: number, rx: number, ry: number) =>
      Array.from({ length: 30 }, (_, i) => {
        const a = (i / 28) * Math.PI * 2;
        return { x: cx + Math.cos(a) * rx, y: cy + Math.sin(a) * ry, p: 0.5 };
      });
    await ipadPenLive(loopOn(p.left + p.width / 2, p.top + p.height / 2, 80, 40));
    await until(() => rig.notes().length === 1, 'the note on the player');
    await settle();
    const n0 = JSON.stringify(rig.notes());
    const id = rig.notes()[0]!.id;
    const d0 = drawn(rig, id);
    let writes = 0;
    const set = kv.set.bind(kv);
    kv.set = (items) => {
      writes++;
      return set(items);
    };
    // The pointer from the player across the page's words to their left, and back over the note.
    cmd.setTool('pointer');
    await settle();
    const z = $('.zones p:nth-of-type(3)').getBoundingClientRect();
    const y = Math.min(z.top + z.height / 2, p.top + 30);
    const wave = [
      ...line([p.left + p.width / 2, p.top + p.height / 2], [z.left + 20, y], 30),
      ...line([z.left + 20, y], [p.left + p.width / 2, p.top + p.height / 2 + 10], 30),
    ].map(([x, yy]) => ({ x, y: yy, p: 0.5 }));
    await ipadPenLive(wave);
    await wait(400);
    await settle();
    const after = {
      notes: JSON.stringify(rig.notes()) === n0,
      writes,
      drawnSame:
        !!d0 &&
        !!drawn(rig, id) &&
        Math.max(...(['x', 'y', 'w', 'h'] as const).map((k) => Math.abs(drawn(rig, id)![k] - d0[k]))) <= 0.5,
    };
    // Then, at once, the pen round the words the pointer crossed: a note on those words.
    cmd.setTool('pen');
    const zt = $('.zones p:nth-of-type(3)');
    const zr = zt.getBoundingClientRect();
    await ipadPenLive(loopOn(zr.left + 120, y, 130, 16));
    await until(() => rig.notes().length === 2, 'the note after the pointer');
    const m = rig.notes().find((x) => x.id !== id)!;
    const ours = (css: string) => /ink-|data-ink/.test(css);
    const r = {
      ...after,
      type: m.anchor.type === 'text' || m.anchor.type === 'block' ? 'words' : m.anchor.type,
      words: m.anchor.quote.exact.includes('Zone'),
      ours: ours(m.anchor.path.css) || (m.anchor.refs ?? []).some((f) => ours(f.css)),
      k4: (m.anchor.refs ?? []).some((f) => f.k === 4),
      first: JSON.stringify(rig.notes().find((x) => x.id === id)) === JSON.stringify(JSON.parse(n0)[0]),
    };
    console.log(`ROTATE pointer ${JSON.stringify({ r, anchor: m.anchor })}`);
    expect(r).toEqual({
      notes: true,
      writes: 0,
      drawnSame: true,
      type: 'words',
      words: true,
      ours: false,
      k4: false,
      first: true,
    });
  }, 60_000);
});
