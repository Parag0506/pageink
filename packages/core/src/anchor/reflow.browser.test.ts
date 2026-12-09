/**
 * Notes on a copy of the clock site when the window takes another width (an iPad turned), where
 * the page's blocks tick, wrap or look alike, and where an ad is gone in the other layout. Each
 * note keeps its place on what it was written on or by, inside the page, never in the tray while
 * the layout is not the one it was written in.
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
afterEach(async () => {
  closeAll();
  document.body.innerHTML = '';
  dropModel(document);
  scrollTo(0, 0);
  await page.viewport(WIDE.w, WIDE.h);
});

const CSS = `<style>
body{margin:0;font:17px/1.35 Arial,sans-serif;color:#333}
#mainwrapper{padding:0 68px}
h1{font-size:44px;margin:20px 0 6px}
#clock{font:700 160px/1 Arial,sans-serif;text-align:center;margin:30px 0}
.date{text-align:right;font-size:40px;margin:0}
.sun{text-align:right;margin:6px 0 20px}
.cities{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:10px}
.cities div{width:132px;height:67px;background:#eee;text-align:right;padding:0 10px;box-sizing:border-box;font-size:17px}
.wide .cities div{width:200px}
.row{position:relative;height:300px;margin:20px -68px 0}
#ad{position:absolute;left:0;top:0;width:300px;height:250px;border:0;display:block}
#slot{position:absolute;right:68px;top:0}
.pbs__player{width:400px;height:225px;position:relative}
.pbs__player iframe{border:0;display:block;width:100%;height:100%}
.zones p{font-size:22px;margin:0 0 18px}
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

const NAMES = ['Los Angeles', 'London', 'Paris', 'Beijing', 'Tokyo'];
let minute = 44;
/** A row of city clocks, each time in an element of its own, as the real site's. */
const tiles = (tk: boolean) =>
  NAMES.map(
    (n, i) =>
      `<div${i === 4 && tk ? ' id="c-tk"' : ''}><b>${n}</b><br><span class="t">0${i}:${minute}am</span></div>`,
  ).join('');
const cities = (r = '') => `<div class="cities"${r && ` data-r="${r}"`}>${tiles(!r)}</div>`;

type Opts = { wide?: boolean; before?: number; twin?: boolean; lateTiles?: boolean };
/**
 * The page as the parser builds it. `wide`: the city clocks wider, so their row takes two lines in
 * portrait. `before`: rows of city clocks alike put before the first. `twin`: a second row alike
 * after it. `lateTiles`: the first row's clocks are put in by a script, after PageInk came in.
 */
const site = (o: Opts = {}) => {
  document.body.innerHTML = `${CSS}<div id="mainwrapper"${o.wide ? ' class="wide"' : ''}><div id="time_section">
    <h1>Your time is exact!</h1><p>The difference from Time.is was +0.019 seconds.</p>
    <div id="clock"><span id="digits">01:44:57pm</span></div>
    <p class="date">Tuesday, December 8, 2026</p>
    <p class="sun">Sun: 07:01AM 04:12PM (9h 11m) - More info - Make Boston time default</p>
    ${Array.from({ length: o.before ?? 0 }, () => cities('alike')).join('')}
    ${o.lateTiles ? '<div class="cities"></div>' : cities()}${o.twin ? cities('twin') : ''}
    <div class="row"><div id="slot"></div></div>
    </div></div>`;
};
/** Each city's time put in again, as the site does each minute: new elements, new digits. `last`: only each row's last. */
const tick = (last?: boolean) => {
  minute = minute === 59 ? 10 : minute + 1;
  for (const s of document.querySelectorAll(last ? '.cities div:last-child .t' : '.cities .t')) {
    const n = document.createElement('span');
    n.className = 't';
    n.textContent = s.textContent!.replace(/:\d\d/, `:${minute}`);
    s.replaceWith(n);
  }
};
const ad = () => {
  const f = document.createElement('iframe');
  f.id = 'ad';
  f.title = 'Advertisement';
  f.srcdoc = '<body style=margin:0;background:#d8a060></body>';
  $('.row').prepend(f);
};
/** What the site's scripts add after the page: the ad, the player with its ticking timer, the list of zones, and the clocks when late. */
const later = (o: Opts = {}) => {
  ad();
  const pl = document.createElement('div');
  pl.className = 'pbs__player';
  pl.innerHTML =
    '<iframe srcdoc="<body style=margin:0;background:#202020></body>"></iframe><div style="position:absolute;left:0;right:0;bottom:0;height:30px"><div class="exp-ui__timer"><div class="exp-ui__timer-current">0:11</div></div></div>';
  $('#slot').append(pl);
  const z = document.createElement('div');
  z.className = 'zones';
  z.innerHTML = Array.from({ length: 40 }, (_, i) => `<p>Zone ${i + 1} the time there now</p>`).join('');
  document.body.append(z);
  if (o.lateTiles) document.querySelector('.cities')!.innerHTML = tiles(true);
};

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

const box = (sel: string | Element): Rect => {
  const r = (typeof sel === 'string' ? $(sel) : sel).getBoundingClientRect();
  return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height };
};
/**
 * A note's place by a row of city clocks, as its first reference gives it: the share of the row's
 * width its anchor is at (the note's x plus `lead`, its anchor's x less its own), and its top from
 * the row's bottom edge; `u` turns a share into px of the row now.
 */
const byRow = (rig: Rig, id: string, sel: string | Element, lead: number) => {
  const d = drawn(rig, id);
  if (!d) return null;
  const b = box(sel);
  return { x: ((d.x + lead - b.x) / b.w) * 1000, y: d.y - b.y - b.h, u: b.w / 1000 };
};
/** How far the anchor of a note lies from its ink across, from its row reference, in the layout written in. */
const leadOf = (rig: Rig, n: Note, sel: string | Element) => {
  const k1 = n.anchor.refs!.find((f) => f.k === 1)!;
  return box(sel).x + k1.x! - drawn(rig, n.id)!.x;
};
const apart = (a: ReturnType<typeof byRow>, b: ReturnType<typeof byRow>) =>
  a && b ? Math.round(Math.max(Math.abs(a.x - b.x) * b.u, Math.abs(a.y - b.y))) : 'missing';
/** The empty page between the ad and the video, under the last row of city clocks. */
const gap = (): Rect => {
  const a = box('#ad');
  const v = box('.pbs__player');
  return { x: a.x + a.w + (v.x - a.x - a.w) * 0.35, y: a.y + 20, w: 130, h: 110 };
};
const off = (a: { x: number; y: number } | null, b: { x: number; y: number } | null) =>
  a && b ? Math.round(Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y))) : 'missing';
const inTray = (rig: Rig, id: string) => !!rig.v?.placer.unplaced().some((u) => u.id === id);

/** Writes notes on the page, then opens the viewer on the page built again. */
async function writeThen(o: Opts, at: (() => Rect)[], pre?: () => void) {
  closeAll();
  site(o);
  const c = ctx();
  chunks(c);
  await wait(20);
  later(o);
  pre?.();
  await wait(50);
  const notes = at.map((f) => written(f(), c));
  closeAll();
  site(o);
  const rig = await openViewer(await seed(notes));
  await rig.cmd();
  // The site's scripts run once PageInk watches the page, as on the real site.
  await wait(400);
  later(o);
  for (const n of notes) await until(() => !!drawn(rig, n.id), 'drawn');
  await wait(300);
  return { notes, rig };
}

async function turn(w: { w: number; h: number }, during?: () => void) {
  await page.viewport(w.w, w.h);
  for (let i = 0; i < 6; i++) {
    if (i === 2) during?.();
    await new Promise((r) => requestAnimationFrame(r));
  }
  await wait(800);
}

describe('a note in the empty page under a row of city clocks that tick', () => {
  test('keeps its place under the row through a turn and back, the clocks put in again during the turn', async () => {
    const { notes, rig } = await writeThen({}, [gap]);
    const id = notes[0]!.id;
    const row = () => document.querySelector('.cities')!;
    const lead = leadOf(rig, notes[0]!, row());
    const wide = byRow(rig, id, row(), lead);
    await turn(TALL, tick);
    const tall = byRow(rig, id, row(), lead);
    await turn(WIDE, tick);
    const back = byRow(rig, id, row(), lead);
    console.log(`TICK ${JSON.stringify({ wide, tall, back, refs: notes[0]!.anchor.refs })}`);
    expect({ tall: apart(wide, tall), back: apart(wide, back), tray: inTray(rig, id) }).toEqual({
      tall: 0,
      back: 0,
      tray: false,
    });
  }, 60_000);

  test('keeps its place under the row when the row takes two lines in portrait', async () => {
    const { notes, rig } = await writeThen({ wide: true }, [gap]);
    const id = notes[0]!.id;
    const row = () => document.querySelector('.cities')!;
    const lead = leadOf(rig, notes[0]!, row());
    const wide = byRow(rig, id, row(), lead);
    tick();
    await turn(TALL);
    const lines = Math.round(box(row()).h / box(row().firstElementChild!).h);
    const tall = byRow(rig, id, row(), lead);
    await turn(WIDE);
    const back = byRow(rig, id, row(), lead);
    expect({ lines: lines >= 2, tall: apart(wide, tall), back: apart(wide, back) }).toEqual({
      lines: true,
      tall: 0,
      back: 0,
    });
  }, 60_000);

  test('with rows of the same steady words, a row its path finds that is not the one written is not taken for it', async () => {
    // Written under the second of two rows alike.
    // One clock in each row put in again before it was written: its rows' words then were the others'.
    const { notes, rig: rig0 } = await writeThen({ twin: true }, [gap], () => tick(true));
    const n = notes[0]!;
    const k1 = n.anchor.refs?.find((f) => f.k === 1);
    expect(k1 && document.querySelector(k1.css)?.getAttribute('data-r')).toBe('twin');
    const was = drawn(rig0, n.id)!;
    // Loaded again with one more row alike put in before it and the clock taller: the path now
    // finds the new row, whose words, times and all, are not those kept, and whose steady words
    // are the same as the others'. Taken for the one
    // written, it would place the note 110 px lower; by the column, it is where it was written.
    closeAll();
    site({ twin: true });
    $('#clock').style.marginTop = '110px';
    document.querySelector('[data-r="twin"]')!.insertAdjacentHTML('beforebegin', cities('alike'));
    const rig = await openViewer(await seed([n]));
    await rig.cmd();
    later();
    await until(() => !!drawn(rig, n.id) || inTray(rig, n.id), 'placed');
    await wait(400);
    expect(document.querySelector(k1!.css)!.getAttribute('data-r')).toBe('alike');
    const now = drawn(rig, n.id);
    expect(now && Math.round(now.y - was.y)).toBe(0);
  }, 60_000);

  test('a note saved before the steady words were kept is read and placed as before', async () => {
    const { notes } = await writeThen({}, [gap]);
    const n = notes[0]!;
    const old: Note = {
      ...n,
      id: newId(),
      anchor: { ...n.anchor, refs: n.anchor.refs?.map(({ t: _t, ...f }) => f) },
    };
    closeAll();
    site();
    const rig = await openViewer(await seed([n, old]));
    await rig.cmd();
    later();
    for (const x of [n, old]) await until(() => !!drawn(rig, x.id), 'drawn');
    await wait(300);
    const a = drawn(rig, n.id)!;
    const b = drawn(rig, old.id)!;
    expect(off(a, b)).toBe(0);
  }, 60_000);
});

describe('a note in the empty page nearer the video than the ad, as on the clock site', () => {
  test('stays in the empty page in portrait, off the video, at its share of the row above', async () => {
    // 250 px left of the video, as the owner wrote it: the row above places it.
    const near = (): Rect => {
      const v = box('.pbs__player');
      return { x: v.x - 250, y: v.y + 20, w: 93, h: 63 };
    };
    const { notes, rig } = await writeThen({}, [near]);
    const id = notes[0]!.id;
    await turn(TALL);
    const d = drawn(rig, id);
    const v = box('.pbs__player');
    const a = box('#ad');
    console.log(`NEAR ${JSON.stringify({ d, v, a, m: rig.placed(id)?.method })}`);
    expect({ offVideo: !!d && d.x + d.w <= v.x, offAd: !!d && d.x >= a.x + a.w }).toEqual({
      offVideo: true,
      offAd: true,
    });
  }, 60_000);
});

describe('after the window takes another width, a note stays inside the page and by what it is on', () => {
  test('a loop round the last city clock of a right-aligned row its script puts in, and one far right of a heading', async () => {
    const tokyo = (): Rect => {
      const b = box('#c-tk');
      return { x: b.x - 20, y: b.y - 15, w: b.w * 0.6, h: b.h + 30 };
    };
    const right = (): Rect => {
      const h = box('h1');
      return { x: 1180, y: h.y, w: 90, h: h.h };
    };
    const { notes, rig } = await writeThen({ lateTiles: true }, [tokyo, right]);
    const was = notes.map((n) => drawn(rig, n.id));
    await turn(TALL);
    const docW = document.documentElement.clientWidth;
    const seen = notes.map((n) => {
      const d = drawn(rig, n.id);
      return d && { x: Math.round(d.x), r: Math.round(d.x + d.w), method: rig.placed(n.id)?.method };
    });
    const t = box('#c-tk');
    const [a, b] = seen;
    console.log(
      `INSIDE ${JSON.stringify({ a: notes.map((n) => [n.anchor.type, n.anchor.place, n.anchor.path.css]), seen, was, docW, tile: t })}`,
    );
    expect({
      inside: seen.every((s) => !!s && s.x >= 0 && s.r <= docW),
      onTile: !!a && a.r > t.x && a.x < t.x + t.w,
      rightOfHeading: !!b && b.x > 600,
    }).toEqual({ inside: true, onTile: true, rightOfHeading: true });
  }, 60_000);
});

describe('a note placed by what is round it after the window takes another width', () => {
  test('is not past the page side, though its offset from the block round it was measured wider', async () => {
    const tokyo = (): Rect => {
      const b = box('#c-tk');
      return { x: b.x - 20, y: b.y - 15, w: b.w * 0.6, h: b.h + 30 };
    };
    const { notes, rig } = await writeThen({ lateTiles: true }, [tokyo]);
    const n = notes[0]!;
    // The clock it is round is gone: the line before the row, measured from its left at 1,366 px,
    // places it.
    $('#c-tk').remove();
    await turn(TALL);
    await until(() => !!drawn(rig, n.id), 'drawn');
    const d = drawn(rig, n.id)!;
    const docW = document.documentElement.clientWidth;
    console.log(`SIDE ${JSON.stringify({ d, docW, m: rig.placed(n.id)?.method })}`);
    expect({ left: d.x >= 0, right: Math.round(d.x + d.w) <= docW }).toEqual({ left: true, right: true });
  }, 60_000);
});

describe('in another layout, a note on an ad that is gone waits for it', () => {
  test('not in the tray while the ad is gone after a turn, on the ad again after turning back, and the same on loading again', async () => {
    const onAd = (): Rect => {
      const b = box('#ad');
      return { x: b.x + 60, y: b.y + 60, w: 120, h: 80 };
    };
    const { notes, rig } = await writeThen({}, [onAd]);
    const n = notes[0]!;
    const at = (r: Rig) => {
      const d = drawn(r, n.id);
      if (!d || !document.getElementById('ad')) return null;
      const b = box('#ad');
      return { x: (d.x - b.x) / b.w, y: (d.y - b.y) / b.w, u: b.w };
    };
    const wide = at(rig)!;
    await turn(TALL);
    $('#ad').remove();
    await wait(800);
    const gone = { tray: inTray(rig, n.id), shown: !!drawn(rig, n.id) };
    await turn(WIDE);
    ad();
    await until(() => !!drawn(rig, n.id), 'back on the ad');
    await wait(400);
    const back = at(rig);
    // Loaded again in portrait with no ad, then in landscape with it.
    closeAll();
    await page.viewport(TALL.w, TALL.h);
    site();
    const rig2 = await openViewer(await seed([n]));
    await rig2.cmd();
    await wait(1200);
    const portrait = { tray: inTray(rig2, n.id), shown: !!drawn(rig2, n.id) };
    closeAll();
    await page.viewport(WIDE.w, WIDE.h);
    site();
    const rig3 = await openViewer(await seed([n]));
    await rig3.cmd();
    later();
    await until(() => !!drawn(rig3, n.id), 'on the ad');
    await wait(300);
    const again = at(rig3);
    const px = (p: typeof back) =>
      p ? Math.round(Math.max(Math.abs(p.x - wide.x), Math.abs(p.y - wide.y)) * wide.u) : 'missing';
    console.log(`ADGONE ${JSON.stringify({ gone, back: px(back), portrait, again: px(again) })}`);
    expect({ gone, back: px(back), portrait, again: px(again) }).toEqual({
      gone: { tray: false, shown: false },
      back: 0,
      portrait: { tray: false, shown: false },
      again: 0,
    });
  }, 60_000);
});
