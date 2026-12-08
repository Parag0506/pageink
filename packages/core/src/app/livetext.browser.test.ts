/**
 * Notes on live text in the viewer: a clock that ticks, a headline that changes. The note stays
 * where it was written while the words change, comes back by itself on the next load, and never
 * shows as a moved note while its element is there.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { describe as describeBox } from '../anchor/describe';
import { pageIdentity } from '../anchor/identity';
import { dropModel } from '../anchor/text';
import { newId } from '../hash';
import { memoryKV } from '../store/memory';
import { emptyRecord } from '../store/patch';
import { createStore } from '../store/store';
import { makeStroke } from '../strokes/stroke';
import type { Note, PageRecord, Rect } from '../types';
import { closeAll, openViewer, settle, until, wait } from './testkit';
import { type InkViewer, SETTLE_MAX_MS } from './view';

beforeAll(async () => {
  await page.viewport(900, 800);
});
afterAll(async () => {
  await page.viewport(414, 896);
});
afterEach(() => {
  closeAll();
  document.body.innerHTML = '';
  dropModel(document);
});

const $ = (sel: string) => document.querySelector(sel)!;
const ctx = () => ({ doc: document, isOurs: (e: Element) => e.localName === 'ink-layer' });

const STYLE = '<style>body{margin:0;font:18px/1.5 Arial,sans-serif}main{width:640px;margin:30px}</style>';

function setClock(el: Element, text: string) {
  el.innerHTML = [...text].map((c) => (/\d/.test(c) ? `<span>${c}</span>` : c)).join('');
}

function clockPage(): void {
  document.body.innerHTML = `${STYLE}<main><h1>Time.is</h1><div id="msg">Time in Boston, Massachusetts, United States now:</div>
    <div id="bg" style="font-size:48px"><time id="clock"></time></div><div id="dd">Thursday, December 3, 2026</div>
    <p>The sun rises at 06:56 and sets at 16:12 here on most days of the winter.</p></main>`;
  setClock($('#clock'), '08:07:28pm');
}

function headlinePage(head: string): void {
  document.body.innerHTML = `${STYLE}<main><h2>Breaking</h2><div class="row"><span>Top story:</span>
    <div id="head">${head}</div></div><p>Other news follows below this line for the rest of the day.</p></main>`;
}

function boxOf(el: Element): Rect {
  const r = document.createRange();
  r.selectNodeContents(el);
  const b = r.getBoundingClientRect();
  return { x: b.left + scrollX - 2, y: b.top + scrollY - 1, w: b.width + 4, h: b.height + 2 };
}

/** A note written over el, as the tools would write it. */
function noteOn(el: Element): Note {
  dropModel(document);
  const box = boxOf(el);
  const d = describeBox(ctx(), box);
  const s = makeStroke(
    [
      { x: box.x, y: box.y + box.h, p: 0.5, t: 0 },
      { x: box.x + box.w, y: box.y, p: 0.5, t: 10 },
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

async function seed(notes: Note[]): Promise<ReturnType<typeof memoryKV>> {
  const kv = memoryKV();
  const id = pageIdentity(location.href, document);
  const rec: PageRecord = { ...emptyRecord(id, 'seed'), notes, updatedAt: 1 };
  await createStore(kv).save(rec, id);
  return kv;
}

const stored = async (kv: ReturnType<typeof memoryKV>): Promise<Note> =>
  (await createStore(kv).load(pageIdentity(location.href, document)))!.notes[0]!;

/** Wait until the stored note has its live part. */
async function liveSaved(kv: ReturnType<typeof memoryKV>): Promise<void> {
  const end = performance.now() + 10_000;
  while (!(await stored(kv)).anchor.live) {
    if (performance.now() > end) throw new Error('timed out waiting for the live part to be saved');
    await wait(50);
  }
}

const CITIES: [string, number][] = [
  ['Tokyo', 9],
  ['Beijing', 8],
  ['Paris', 1],
  ['London', 0],
  ['Los Angeles', -8],
];

/** A time as the row of city clocks shows it, `utc` minutes after midnight. */
function cityTime(utc: number, off: number): string {
  const m = (((utc + off * 60) % 1440) + 1440) % 1440;
  const h24 = Math.floor(m / 60);
  const h = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}${h24 < 12 ? 'AM' : 'PM'}`;
}

/** A row of city boxes: a label and a time each, as on a clock site. */
function cityPage(utc: number, order = [0, 1, 2, 3, 4]): void {
  document.body.innerHTML = `${STYLE}<main><h1>Time.is</h1><div id="msg">Time in Boston now:</div>
    <ul id="favs" style="list-style:none;display:flex;gap:30px;padding:0">${order
      .map((i) => {
        const [c, o] = CITIES[i]!;
        return `<li id="li${i}" style="width:110px"><a href="#${i}">${c}<br><span id="t${i}">${cityTime(utc, o)}</span></a></li>`;
      })
      .join('')}</ul><p>The sun rises at 06:56 and sets at 16:12 here on most days of the winter.</p></main>`;
}

const setCity = (i: number, text: string) => {
  $(`#t${i}`).textContent = text;
};

/** The left edge of a city's box in the page, and the note's x. */
const cityX = (i: number): number => $(`#li${i}`).getBoundingClientRect().left + scrollX;

describe('live text in the viewer', () => {
  test('a note on a ticking clock stays on it, never in the tray, and the clock is saved as live', async () => {
    clockPage();
    const note = noteOn($('#clock'));
    expect(note.anchor.quote.exact).toBe('08:07:28pm');
    const kv = await seed([note]);
    let n = 28;
    const tick = setInterval(() => {
      n = (n + 1) % 60;
      setClock($('#clock'), `08:07:${String(n).padStart(2, '0')}pm`);
    }, 250);
    try {
      const rig = await openViewer(kv);
      await rig.viewer.ready;
      // Longer than the page may take to count as settled: a moved note would show by now.
      await wait(SETTLE_MAX_MS + 500);
      expect(rig.viewer.state().tray).toBe(0);
      expect(rig.viewer.state().notes).toBe(1);
      await liveSaved(kv);
      const live = (await stored(kv)).anchor.live!;
      expect(live.pre).toContain('United States now:');
      await rig.cmd();
      const p = rig.placed(note.id)!;
      expect(p).toBeTruthy();
      expect(p.method).toBe('live');
      const c = $('#clock').getBoundingClientRect();
      expect(Math.abs(p.origin.x - (c.left + scrollX))).toBeLessThan(6);
      expect(Math.abs(p.origin.y - (c.top + scrollY))).toBeLessThan(12);
      expect(rig.v!.tray()).toHaveLength(0);
    } finally {
      clearInterval(tick);
    }
  });

  test('a note on a headline that changes while the tools are open keeps its place and comes back on the next load', async () => {
    headlinePage('Harbour lights switched on for the winter');
    const note = noteOn($('#head'));
    const kv = await seed([note]);
    const rig = await openViewer(kv);
    await rig.cmd();
    await settle();
    const before = rig.placed(note.id)!;
    expect(before.method).not.toBe('live');
    $('#head').textContent = 'Bridge closed for repairs until spring';
    await until(() => rig.placed(note.id)?.method === 'live', 'held on its element');
    const held = rig.placed(note.id)!;
    expect(Math.abs(held.origin.x - before.origin.x)).toBeLessThan(2);
    expect(Math.abs(held.origin.y - before.origin.y)).toBeLessThan(2);
    expect(rig.viewer.state().tray).toBe(0);
    await liveSaved(kv);
    closeAll();
    // The next load: a new node with new words.
    headlinePage('Snow expected on the hills tonight');
    const again = await openViewer(kv);
    await again.viewer.ready;
    await until(() => (again.viewer as InkViewer).state().notes === 1, 'counted');
    await wait(SETTLE_MAX_MS + 500);
    expect(again.viewer.state().tray).toBe(0);
    await again.cmd();
    await until(() => again.placed(note.id)?.method === 'live', 'placed by its element');
    const p = again.placed(note.id)!;
    expect(Math.abs(p.origin.x - before.origin.x)).toBeLessThan(2);
    expect(Math.abs(p.origin.y - before.origin.y)).toBeLessThan(2);
  });

  test('a note whose element is gone still becomes a moved note', async () => {
    clockPage();
    const note = noteOn($('#clock'));
    const kv = await seed([note]);
    $('#bg').remove();
    const rig = await openViewer(kv);
    await rig.viewer.ready;
    await until(() => rig.viewer.state().tray === 1, 'in the tray');
  });

  test('a note on a paragraph that is removed goes to the tray, not to the next paragraph', async () => {
    document.body.innerHTML = `${STYLE}<main><h2>Notes</h2><p id="a">Harbour lights are switched on for the winter season.</p>
      <p id="b">The ferry to the island runs twice a day until spring.</p>
      <p id="c">The market opens on Saturdays from eight in the morning.</p>
      <p id="d">The library keeps its long hours through the holidays.</p></main>`;
    const note = noteOn($('#b'));
    const kv = await seed([note]);
    const rig = await openViewer(kv);
    await rig.cmd();
    await settle();
    expect(rig.placed(note.id)).toBeTruthy();
    $('#b').remove();
    await until(() => rig.viewer.state().tray === 1, 'in the tray');
    expect(rig.placed(note.id)).toBeUndefined();
  });

  test('a note on one city clock in a row of look-alikes never moves to another city', async () => {
    const t0 = 110;
    cityPage(t0);
    // On the time alone, and on the city's whole box.
    const notes = [0, 1, 2, 3, 4].flatMap((i) => [noteOn($(`#t${i}`)), noteOn($(`#t${i}`).parentElement!)]);
    const city = (k: number) => k >> 1;
    const kv = await seed(notes);
    // `shown`: every note must be placed. Otherwise a note may wait in the tray, but never sit on
    // another city.
    const off = (rig: Awaited<ReturnType<typeof openViewer>>, tag: string, shown = true): string[] =>
      notes.flatMap((n, k) => {
        const p = rig.placed(n.id);
        const i = city(k);
        if (!p)
          return shown || !(k & 1) ? [`${tag} ${CITIES[i]![0]} ${k & 1 ? 'box' : 'time'} not placed`] : [];
        return Math.abs(p.origin.x - cityX(i)) > 30
          ? [
              `${tag} ${CITIES[i]![0]} ${k & 1 ? 'box' : 'time'} at ${Math.round(p.origin.x)}, its box at ${Math.round(cityX(i))}`,
            ]
          : [];
      });
    const bad: string[] = [];
    let rig = await openViewer(kv);
    await rig.cmd();
    await settle();
    // Within a load, minute by minute across an hour, and with two cities at the same time.
    for (let t = t0; t < t0 + 70; t++) {
      CITIES.forEach(([, o], i) => {
        setCity(i, cityTime(t, o));
      });
      if (t % 7 === 0) setCity(3, $('#t2').textContent!);
      await settle();
      bad.push(...off(rig, `minute ${t}`));
    }
    // Reloads: the row reordered, Tokyo first or last, and two cities showing the same digits. A note
    // on the time stays on its city. A note on a whole box, label and time, whose neighbours changed
    // may wait in the tray.
    for (const [t, order, same] of [
      [400, [4, 3, 2, 1, 0], false],
      [401, [1, 2, 3, 4, 0], true],
      [1000, [2, 0, 4, 1, 3], true],
    ] as [number, number[], boolean][]) {
      closeAll();
      dropModel(document);
      cityPage(t, order);
      if (same) setCity(1, $('#t0').textContent!);
      rig = await openViewer(kv);
      await rig.cmd();
      await settle();
      bad.push(...off(rig, `reload ${order.join('')}`, false));
    }
    expect(bad.slice(0, 10)).toEqual([]);
    // The box of one city is removed: its notes go to the tray, never to a neighbour.
    const before = rig.viewer.state().tray;
    $('#li2').remove();
    await until(
      () => !rig.placed(notes[4]!.id) && !rig.placed(notes[5]!.id),
      'Paris notes taken off the page',
    );
    await until(() => rig.viewer.state().tray >= before + 1, 'Paris notes in the tray');
    expect(off(rig, 'Paris removed', false).filter((b) => !b.includes('Paris'))).toEqual([]);
  });

  test('a ring round a city clock follows that city when the row is reordered while the page is open', async () => {
    // As on a clock site: each box a label above a time, and the ring takes the label and the hour.
    document.body.innerHTML = `${STYLE}<main><h2>Clocks</h2><p>They sit above the city clocks and the two boxes.</p>
      <div id="clocks" style="display:flex;gap:10px">${[
        ['la', 'Los Angeles', '10:31am'],
        ['ld', 'London', '06:31pm'],
        ['pa', 'Paris', '07:31pm'],
        ['bj', 'Beijing', '02:31am'],
        ['tk', 'Tokyo', '03:31am'],
      ]
        .map(
          ([id, c, t]) =>
            `<div id="c-${id}" style="padding:6px 12px"><b style="display:block">${c}</b><span>${t}</span></div>`,
        )
        .join('')}</div><p>Sunrise and sunset times for every city are listed further down.</p></main>`;
    const span = $('#c-tk span');
    const r = span.getBoundingClientRect();
    dropModel(document);
    const box = { x: r.left + scrollX - 8, y: r.top + scrollY - 14, w: r.width + 16, h: r.height + 20 };
    const d = describeBox(ctx(), box);
    const s = makeStroke(
      [
        { x: box.x, y: box.y, p: 0.5, t: 0 },
        { x: box.x + box.w, y: box.y + box.h, p: 0.5, t: 10 },
      ],
      d.origin,
      { tool: 'pen', color: 'ink-1', w: 2 },
    );
    const note: Note = {
      id: newId(),
      createdAt: 1,
      updatedAt: 1,
      device: 't',
      kind: 'ink',
      anchor: d.anchor,
      frame: d.frame,
      strokes: [s],
    };
    const kv = await seed([note]);
    const rig = await openViewer(kv);
    await rig.cmd();
    await settle();
    const gap = (): number =>
      rig.placed(note.id)!.origin.x - ($('#c-tk').getBoundingClientRect().left + scrollX);
    const g0 = gap();
    let sec = 31;
    const tick = () => {
      sec++;
      for (const e of document.querySelectorAll('#clocks span'))
        e.textContent = e.textContent!.replace(/:\d\d/, `:${String(sec % 60).padStart(2, '0')}`);
    };
    tick();
    await settle();
    $('#clocks').prepend($('#c-tk'));
    const q = JSON.stringify(note.anchor.quote.exact);
    for (let i = 0; i < 4; i++) {
      tick();
      await until(
        () => !!rig.placed(note.id) && Math.abs(gap() - g0) < 3,
        `with Tokyo after tick ${i}, quote ${q}`,
      );
    }
  });
  test('a ring round a city clock whose label is smaller than its time keeps its size and place when the row is reordered', async () => {
    // The label's font is not the box's: the note was measured by the label, where its words start.
    document.body.innerHTML = `${STYLE}<main><h2>Clocks</h2><p>They sit above the city clocks and the two boxes.</p>
      <div id="clocks" style="display:flex;gap:10px">${[
        ['la', 'Los Angeles', '10:31am'],
        ['ld', 'London', '06:31pm'],
        ['tk', 'Tokyo', '03:31am'],
      ]
        .map(
          ([id, c, t]) =>
            `<div id="c-${id}" style="padding:6px 12px"><b style="display:block;font-size:13px">${c}</b><span>${t}</span></div>`,
        )
        .join('')}</div><p>Sunrise and sunset times for every city are listed further down.</p></main>`;
    const r = $('#c-tk').getBoundingClientRect();
    dropModel(document);
    const box = { x: r.left + scrollX + 4, y: r.top + scrollY + 2, w: r.width - 8, h: r.height - 4 };
    const d = describeBox(ctx(), box);
    expect(d.anchor.quote.exact).toContain('Tokyo');
    const s = makeStroke(
      [
        { x: box.x, y: box.y, p: 0.5, t: 0 },
        { x: box.x + box.w, y: box.y + box.h, p: 0.5, t: 10 },
      ],
      d.origin,
      { tool: 'pen', color: 'ink-1', w: 2 },
    );
    const note: Note = {
      id: newId(),
      createdAt: 1,
      updatedAt: 1,
      device: 't',
      kind: 'ink',
      anchor: d.anchor,
      frame: d.frame,
      strokes: [s],
    };
    const kv = await seed([note]);
    const rig = await openViewer(kv);
    await rig.cmd();
    await settle();
    const at = () => {
      const p = rig.placed(note.id)!;
      const c = $('#c-tk').getBoundingClientRect();
      return { x: p.origin.x - c.left - scrollX, y: p.origin.y - c.top - scrollY, s: p.scale };
    };
    const g0 = at();
    expect(g0.s).toBeCloseTo(1, 2);
    let sec = 31;
    const tick = () => {
      sec++;
      for (const e of document.querySelectorAll('#clocks span'))
        e.textContent = e.textContent!.replace(/:\d\d/, `:${String(sec % 60).padStart(2, '0')}`);
    };
    tick();
    await settle();
    $('#clocks').prepend($('#c-tk'));
    for (let i = 0; i < 3; i++) {
      tick();
      await settle();
      const g = at();
      expect([g.x - g0.x, g.y - g0.y, g.s], `after tick ${i}`).toEqual([
        expect.closeTo(0, 0),
        expect.closeTo(0, 0),
        expect.closeTo(1, 2),
      ]);
    }
  });

  test('notes on a big clock and a city clock with no live part saved yet are drawn in every frame as the time changes, on a load without the tools', async () => {
    // Saved by a build that knew them as live only once their words changed while the page was
    // open. Without the tools nothing loaded the live text chunk at the start: when the minute
    // changed, the note on the clock with seconds left the page for a frame or two, until the
    // chunk came in and placed it again.
    document.body.innerHTML = `${STYLE}<main><h1>Your time is exact!</h1><p id="plain">The difference from the clock here was +0.019 seconds.</p>
      <div id="msg">Time in Boston, Massachusetts, United States now:</div>
      <div id="clock" style="font:700 64px/1 sans-serif">02:19:02<small>pm</small></div>
      <div id="dd">Saturday, December 5, 2026</div><div id="row" style="display:flex;gap:10px">
      <div id="c-lon"><b style="display:block">London</b><span>07:19pm</span></div>
      <div id="c-tok"><b style="display:block">Tokyo</b><span id="tok">04:19am</span></div></div>
      <p>Popular time zones and the time in each of them now.</p></main>`;
    const at = (hms: string, lon: string, tok: string) => {
      $('#clock').innerHTML = `${hms}<small>pm</small>`;
      $('#c-lon span').textContent = lon;
      $('#tok').textContent = tok;
    };
    const els = [$('#clock'), $('#tok'), $('#c-tok')];
    const notes = els.map((el) => noteOn(el));
    expect(notes.some((n) => n.anchor.live)).toBe(false);
    const kv = await seed(notes);
    // The layer's shadow root is closed. The test keeps it to look inside.
    let root: ShadowRoot | null = null;
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init: ShadowRootInit) {
      const r = attach.call(this, init);
      if (this.localName === 'ink-layer') root = r;
      return r;
    };
    // Each frame: frames in which a note shown before is not drawn, and how far it is from its element.
    const hidden = notes.map(() => 0);
    const moved = notes.map(() => 0);
    const first = notes.map((): number[] | null => null);
    let on = true;
    const look = () => {
      if (!on) return;
      notes.forEach((n, k) => {
        const p = (root as ShadowRoot | null)?.querySelector(`g[data-note="${n.id}"] path`);
        const b =
          p?.isConnected && getComputedStyle(p).visibility === 'visible' ? p.getBoundingClientRect() : null;
        const e = els[k]!.getBoundingClientRect();
        if (b && b.width > 0) {
          const d = [b.left - e.left, b.top - e.top];
          first[k] ??= d;
          moved[k] = Math.max(moved[k]!, Math.abs(d[0]! - first[k]![0]!), Math.abs(d[1]! - first[k]![1]!));
        } else if (first[k]) hidden[k]!++;
      });
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
    try {
      const rig = await openViewer(kv);
      await rig.viewer.ready;
      await wait(400);
      expect(first.every(Boolean)).toBe(true);
      // The seconds, the minute, and the hour with both digits of the minute.
      for (const [hms, lon, tok] of [
        ['02:19:03', '07:19pm', '04:19am'],
        ['02:20:04', '07:20pm', '04:20am'],
        ['02:59:58', '07:59pm', '04:59am'],
        ['03:00:00', '08:00pm', '05:00am'],
      ] as const) {
        at(hms, lon, tok);
        await wait(400);
      }
      expect(rig.viewer.state().tray).toBe(0);
    } finally {
      on = false;
      Element.prototype.attachShadow = attach;
    }
    expect({ hidden, moved: moved.map((m) => m <= 2) }).toEqual({
      hidden: [0, 0, 0],
      moved: [true, true, true],
    });
  });
});

describe('notes on clocks while the ad row changes', () => {
  /**
   * The clock site's lab copy with its ad row under the city clocks: an ad frame comes late, the
   * row takes a wider ad, then another network's banner, the row is built again and the city
   * clocks with it, while the minutes change. A note on the big clock and on a city clock must be
   * drawn in every frame and within 1 px of its clock, with and without the tools, with and
   * without the live part saved.
   */
  function adPage(): void {
    document.body.innerHTML = `${STYLE}<main style="width:820px"><h1>Your time is exact!</h1><p id="plain">The difference from the clock here was +0.019 seconds.</p>
      <div id="msg">Time in Boston, Massachusetts, United States now:</div>
      <div id="clock" style="font:700 96px/1 sans-serif;text-align:center">02:19:02<small>pm</small></div>
      <div id="dd" style="text-align:right">Saturday, December 5, 2026</div>
      <div id="row" style="display:flex;gap:10px;justify-content:flex-end"></div>
      <div id="ads" style="display:flex;justify-content:center;min-height:0"></div>
      <p>Popular time zones and the time in each of them now.</p></main>`;
    city('07:19pm', '04:19am');
  }
  function city(lon: string, tok: string): void {
    $('#row').innerHTML =
      `<div id="c-lon" style="background:#eee;width:106px"><b style="display:block">London</b><span>${lon}</span></div>
      <div id="c-tok" style="background:#eee;width:106px"><b style="display:block">Tokyo</b><span id="tok">${tok}</span></div>`;
  }
  /** The text box of an element, where its words are drawn. */
  const textBox = (el: Element): DOMRect => {
    const r = document.createRange();
    r.selectNodeContents(el);
    return r.getBoundingClientRect();
  };

  for (const tools of [false, true])
    for (const live of [false, true])
      test(`drawn in every frame and on their clocks, ${tools ? 'with' : 'without'} the tools, ${live ? 'with' : 'without'} the live part`, async () => {
        adPage();
        const els = () => [$('#clock'), $('#tok')];
        const notes = els().map((el) => noteOn(el));
        const kv = await seed(notes);
        if (live) {
          // A load before this one saw the words change and saved the live parts.
          const before = await openViewer(kv);
          await before.cmd();
          await settle();
          $('#clock').innerHTML = '02:19:03<small>pm</small>';
          city('07:19pm', '04:19am');
          $('#tok').textContent = '04:19am ';
          await liveSaved(kv);
          closeAll();
          adPage();
        }
        let root: ShadowRoot | null = null;
        const attach = Element.prototype.attachShadow;
        Element.prototype.attachShadow = function (init: ShadowRootInit) {
          const r = attach.call(this, init);
          if (this.localName === 'ink-layer') root = r;
          return r;
        };
        const hidden: string[] = [];
        const first = notes.map((): number[] | null => null);
        const moved = notes.map(() => 0);
        let step = 'load';
        let n = 0;
        let on = true;
        const look = () => {
          if (!on) return;
          n++;
          notes.forEach((note, k) => {
            const p = (root as ShadowRoot | null)?.querySelector(`g[data-note="${note.id}"] path`);
            const b =
              p?.isConnected && getComputedStyle(p).visibility === 'visible'
                ? p.getBoundingClientRect()
                : null;
            const e = textBox(els()[k]!);
            if (b && b.width > 0) {
              // From the clock's right edge for the big clock, centred: its words grow to both sides.
              const d = [b.left + b.width / 2 - (e.left + e.width / 2), b.top - e.top];
              first[k] ??= d;
              moved[k] = Math.max(
                moved[k]!,
                Math.abs(d[0]! - first[k]![0]!),
                Math.abs(d[1]! - first[k]![1]!),
              );
            } else if (first[k]) hidden.push(`note ${k} hidden in frame ${n} (${step})`);
          });
          requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
        try {
          const rig = await openViewer(kv);
          if (tools) await rig.cmd();
          await rig.viewer.ready;
          await wait(400);
          expect(first.every(Boolean)).toBe(true);
          const ad = (w: number, h: number) => {
            $('#ads').innerHTML =
              `<iframe title="Advertisement" style="border:0;width:${w}px;height:${h}px" srcdoc="<body style='margin:0;background:#fd0'>Ad</body>"></iframe>`;
          };
          const steps: [string, () => void][] = [
            ['ad frame comes', () => ad(728, 90)],
            [
              'minute',
              () => {
                $('#clock').innerHTML = '02:20:04<small>pm</small>';
                city('07:20pm', '04:20am');
              },
            ],
            ['wider ad', () => ad(970, 250)],
            [
              'seconds',
              () => {
                $('#clock').innerHTML = '02:20:05<small>pm</small>';
              },
            ],
            [
              'other banner',
              () => {
                $('#ads').innerHTML =
                  '<div style="width:820px;height:68px;background:#ccc">Another network</div>';
              },
            ],
            ['row built again', () => city('07:20pm', '04:20am')],
            [
              'minute and row at once',
              () => {
                $('#clock').innerHTML = '02:21:00<small>pm</small>';
                city('07:21pm', '04:21am');
                ad(728, 90);
              },
            ],
            [
              'ad goes',
              () => {
                $('#ads').innerHTML = '';
              },
            ],
            [
              'hour',
              () => {
                $('#clock').innerHTML = '03:00:00<small>pm</small>';
                city('08:00pm', '05:00am');
              },
            ],
          ];
          for (const [name, run] of steps) {
            step = name;
            run();
            await wait(300);
          }
          expect(rig.viewer.state().tray).toBe(0);
        } finally {
          on = false;
          Element.prototype.attachShadow = attach;
        }
        expect({ hidden, moved: moved.map((m) => Math.round(m * 10) / 10) }).toEqual({
          hidden: [],
          moved: moved.map((m) => (m <= 1 ? Math.round(m * 10) / 10 : `${m.toFixed(1)} px is over 1`)),
        });
      });
});

describe('notes on clocks whose words change width', () => {
  /**
   * A clock in a proportional face takes another width as its digits change: in the simulator the
   * ring round the big clock of the clock site moved 2.4 pt from one load to the next. The clock
   * is centred and the city clocks are set to the right, so their words grow to both sides or to
   * the left. A ring round them must stay round them: its middle on the clock's middle for a
   * centred clock, its right edge by the clock's right edge for one set to the right.
   */
  const textBox = (el: Element): DOMRect => {
    const r = document.createRange();
    r.selectNodeContents(el);
    return r.getBoundingClientRect();
  };
  for (const [align, times] of [
    ['center', ['9:59:58', '10:00:01', '1:11:11']],
    ['right', ['9:59', '10:00', '1:11']],
    ['left', ['9:59', '10:00', '1:11']],
  ] as const)
    for (const tools of [false, true])
      test(`set to the ${align}, ${tools ? 'with' : 'without'} the tools`, async () => {
        document.body.innerHTML = `${STYLE}<main style="width:820px"><h1>Your time is exact!</h1>
          <div id="msg">Time in Boston, Massachusetts, United States now:</div>
          <div id="clock" style="font:700 96px/1 sans-serif;text-align:${align}">${times[0]}<small>am</small></div>
          <div id="dd">Saturday, December 5, 2026</div><p>Popular time zones and the time in each of them now.</p></main>`;
        const el = $('#clock');
        const notes = [noteOn(el)];
        const kv = await seed(notes);
        let root: ShadowRoot | null = null;
        const attach = Element.prototype.attachShadow;
        Element.prototype.attachShadow = function (init: ShadowRootInit) {
          const r = attach.call(this, init);
          if (this.localName === 'ink-layer') root = r;
          return r;
        };
        // The edge of the words that stays where it is: the middle, the right or the left.
        const edge = (r: DOMRect) =>
          align === 'center' ? r.left + r.width / 2 : align === 'right' ? r.right : r.left;
        const off: number[] = [];
        try {
          const rig = await openViewer(kv);
          if (tools) await rig.cmd();
          await rig.viewer.ready;
          await settle();
          for (const t of times) {
            el.innerHTML = `${t}<small>am</small>`;
            await wait(250);
            await settle();
            const p = (root as ShadowRoot | null)?.querySelector(`g[data-note="${notes[0]!.id}"] path`);
            const b = p?.getBoundingClientRect();
            expect(b && b.width > 0, `drawn at ${t}`).toBe(true);
            off.push(edge(b!) - edge(textBox(el)));
          }
        } finally {
          Element.prototype.attachShadow = attach;
        }
        const spread = Math.max(...off) - Math.min(...off);
        expect(
          spread,
          `ink edge less words edge: ${off.map((o) => o.toFixed(1)).join(', ')}`,
        ).toBeLessThanOrEqual(1);
      });
});
