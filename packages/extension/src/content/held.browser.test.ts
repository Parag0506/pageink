/**
 * The ink an app frame draws on its own content for the top page (./held.ts). Measured in each
 * animation frame of a scripted scroll and of a smooth scroll, the ink stays on its row: the
 * browser moves it with the content. It goes over the app's sticky header, as ink on a page goes
 * over a page's own sticky bar. A strict policy on inline styles does not stop it, and it comes
 * back when the app takes it away or a script writes a new document.
 */

import type { Held } from 'pageink-core/types';
import { afterEach, expect, test, vi } from 'vitest';
import { busy, shown, track as trackWork, until } from '../../../core/src/testkit';
import { drawHeld, holder } from './held';
import { scrollerAt } from './here';

afterEach(() => {
  document.body.innerHTML = '';
});

const ROWS = Array.from({ length: 80 }, (_, i) => `<div class="row" id="r${i + 1}">Row ${i + 1}</div>`).join(
  '',
);

/** An app frame whose document scrolls, with a sticky header and a policy that refuses inline styles. */
async function app(): Promise<HTMLIFrameElement> {
  const f = document.createElement('iframe');
  f.style.cssText = 'width:400px;height:300px;border:0;display:block';
  const loaded = new Promise((r) => f.addEventListener('load', r, { once: true }));
  f.srcdoc =
    `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-a'">` +
    `<style nonce="a">body{margin:0}.top{position:sticky;top:0;height:50px;background:#333;z-index:10}.row{height:40px}</style>` +
    `<div class="top">App header</div>${ROWS}`;
  document.body.append(f);
  await loaded;
  return f;
}

/** A pen stroke 200 by 20 at document point (40, y) of the frame. */
const ink = (y: number, v = 1): Held => ({
  v,
  b: 'multiply',
  g: [[0, `translate(40 ${y})`, ['#123456', 'M0 0L200 0L200 20L0 20Z']]],
});

const raf = (w: Window) => new Promise<number>((r) => w.requestAnimationFrame(r));

/** The held ink's top less its row's top, in each of n animation frames, while `step` moves the content. */
async function track(
  f: HTMLIFrameElement,
  row: string,
  n: number,
  step?: (i: number) => void,
): Promise<number[]> {
  const w = f.contentWindow!;
  const d = f.contentDocument!;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    await raf(w);
    step?.(i);
    const host = d.documentElement.lastElementChild!;
    // The closed shadow root is not reachable: the host's box is the ink's origin.
    const p = host.getBoundingClientRect().top + 210;
    out.push(Math.abs(p - d.getElementById(row)!.getBoundingClientRect().top));
  }
  return out;
}

test('the held ink stays on its row in every frame of a scripted scroll and a smooth scroll', async () => {
  const f = await app();
  const d = f.contentDocument!;
  // Row 5 starts at 50 + 4 * 40 = 210 in the frame's document.
  expect(d.getElementById('r5')!.getBoundingClientRect().top).toBe(210);
  drawHeld(d, ink(210));
  const host = d.documentElement.lastElementChild as HTMLElement;
  expect(f.contentWindow!.getComputedStyle(host).position).toBe('absolute');
  const rest = await track(f, 'r5', 3);
  const scripted = await track(f, 'r5', 40, (i) => f.contentWindow!.scrollTo(0, (i + 1) * 6));
  f.contentWindow!.scrollTo(0, 0);
  await raf(f.contentWindow!);
  f.contentWindow!.scrollBy({ top: 1500, behavior: 'smooth' });
  const smooth = await track(f, 'r5', 60);
  const moved = f.contentWindow!.scrollY;
  console.log(
    `held ink per frame: scripted max ${Math.max(...scripted)} px, smooth max ${Math.max(...smooth)} px over ${moved} px`,
  );
  expect(Math.max(...rest)).toBeLessThanOrEqual(0.5);
  expect(Math.max(...scripted)).toBeLessThanOrEqual(0.5);
  expect(Math.max(...smooth)).toBeLessThanOrEqual(0.5);
  expect(moved).toBeGreaterThan(200);
});

test('the held ink lies in boxes that no pointer reaches, the highlighter under the pen and blending', async () => {
  const f = await app();
  const d = f.contentDocument!;
  drawHeld(d, ink(210));
  const w = f.contentWindow!;
  w.scrollTo(0, 200);
  await raf(w);
  const hosts = [...d.documentElement.children].filter((e) => e.localName.endsWith('-held'));
  expect(hosts).toHaveLength(2);
  for (const h of hosts) expect(w.getComputedStyle(h).pointerEvents).toBe('none');
  // The highlighter's box blends, under the pen's.
  expect(w.getComputedStyle(hosts[0]!).mixBlendMode).toBe('multiply');
  // Ink at y 10 of the frame lies under the header: the header is still what a pointer finds there.
  expect(d.elementFromPoint(100, 20)?.className).toBe('top');
});

// ---- the app's own bars -----------------------------------------------------------------
//
// Ink on the app's content passes under the app's sticky and fixed bars, as the content does,
// in every animation frame. Read from what the browser shows (a screencast frame, `shown`), so
// a fault in how the browser puts its layers together shows too.

const RED = '#e00000';
const isRed = (c: number[]) => c[0]! > 170 && c[1]! < 90 && c[2]! < 90;

/**
 * An app frame 400 by 300 whose document scrolls: a sticky header 50 px high (`#hd`, no z-index
 * unless `z`), rows of 40 px, and a bar fixed to the bottom, 200 px wide from x 100, 40 px high
 * (`#ft`, z-index 5), each with an opaque background; rows on white.
 */
async function barApp(z = ''): Promise<HTMLIFrameElement> {
  const f = document.createElement('iframe');
  f.style.cssText = 'width:400px;height:300px;border:0;display:block';
  const loaded = new Promise((r) => f.addEventListener('load', r, { once: true }));
  f.srcdoc =
    `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-a'">` +
    `<style nonce="a">html,body{margin:0;background:#fff}#hd{position:sticky;top:0;height:50px;background:#333;${z ? `z-index:${z}` : ''}}` +
    `.row{height:40px}#ft{position:fixed;left:100px;width:200px;bottom:0;height:40px;background:#9ab;z-index:5}</style>` +
    `<div id="hd">App header</div>${ROWS}<div id="ft">Composer</div>`;
  document.body.append(f);
  await loaded;
  return f;
}

/** A red pen stroke 200 by 20 at document point (40, y) of the frame, and more at (40, y2). */
const redInk = (ys: number[], v = 1, e?: string): Held => ({
  v,
  b: 'multiply',
  ...(e ? { e } : {}),
  g: ys.map((y) => [0, `translate(40 ${y})`, [RED, 'M0 0L200 0L200 20L0 20Z']] as Held['g'][number]),
});

/** Red pixels the browser shows in a box of the frame's screen, one sample per 2 px. */
async function redIn(f: HTMLIFrameElement, x: number, y: number, w: number, h: number): Promise<number> {
  const at = await shown();
  const o = f.getBoundingClientRect();
  let n = 0;
  for (let j = y + 1; j < y + h; j += 2)
    for (let i = x + 1; i < x + w; i += 2) if (isRed(at(o.left + i, o.top + j))) n++;
  return n;
}

/** The top and bottom of the red the browser shows in a column of the frame, above y 200, or null. */
async function redSpan(f: HTMLIFrameElement, x: number): Promise<[number, number] | null> {
  const at = await shown();
  const o = f.getBoundingClientRect();
  let t = -1;
  let b = -1;
  for (let j = 0; j < 200; j++)
    if (isRed(at(o.left + x, o.top + j + 0.5))) {
      if (t < 0) t = j;
      b = j + 1;
    }
  return t < 0 ? null : [t, b];
}

/** The shadow roots the frame's elements get from now on, closed ones too. */
const rootsOf = (w: Window): ShadowRoot[] => {
  const out: ShadowRoot[] = [];
  const E = (w as unknown as { Element: typeof Element }).Element.prototype;
  const own = E.attachShadow;
  E.attachShadow = function (this: Element, o: ShadowRootInit) {
    const r = own.call(this, o);
    out.push(r);
    return r;
  };
  return out;
};

test('ink on the app content passes under its sticky header and its fixed bottom bar: as shown, at each step of a scroll', async () => {
  const f = await barApp();
  const d = f.contentDocument!;
  const w = f.contentWindow!;
  // Row 5 starts at 50 + 4 * 40 = 210; row 12 at 490.
  holder(d)(redInk([210, 490]));
  await raf(w);
  await raf(w);
  const over: number[] = [];
  const off: number[] = [];
  const steps: number[] = [];
  for (let s = 120; s <= 280; s += 10) {
    w.scrollTo(0, s);
    await raf(w);
    await raf(w);
    steps.push(s);
    // The header's band, left of the bottom bar's columns: red there is ink over the header.
    over.push(await redIn(f, 0, 0, 400, 50));
    // The first stroke as shown, in the column at x 60, against its row.
    const sp = await redSpan(f, 60);
    const r5 = d.getElementById('r5')!.getBoundingClientRect();
    if (sp && r5.top + 20 > 52) off.push(Math.abs(sp[1] - Math.min(r5.top + 20, 300)));
  }
  // The second stroke at the bottom, 270 to 290 on the screen: under the bar's columns (x 100 to
  // 300) none shows, beside it (x 40 to 100) it does.
  w.scrollTo(0, 220);
  await raf(w);
  await raf(w);
  const under = await redIn(f, 100, 262, 140, 38);
  const beside = await redIn(f, 40, 262, 60, 38);
  console.log(
    `under the app bars: red over the header per step ${JSON.stringify(over)} at ${JSON.stringify(steps)}; stroke end off its row ${JSON.stringify(off)} px; bottom bar: ${under} under, ${beside} beside`,
  );
  expect(
    over.filter((n) => n > 0),
    'steps with ink shown over the header',
  ).toEqual([]);
  expect(Math.max(...off), 'the ink as shown, off its row').toBeLessThanOrEqual(1);
  expect(off.length).toBeGreaterThan(5);
  expect(under, 'ink shown over the bottom bar').toBe(0);
  expect(beside, 'ink beside the bottom bar').toBeGreaterThan(20);
});

test('ink on the app content passes under its sticky header in every animation frame of a smooth scroll, on its row', async () => {
  const f = await barApp();
  const d = f.contentDocument!;
  const w = f.contentWindow!;
  const roots = rootsOf(w);
  holder(d)(redInk([210]));
  await raf(w);
  const path = () =>
    roots
      .flatMap((r) => [...r.querySelectorAll('path')])
      .find((p) => p.getAttribute('fill') === RED && p.isConnected)!;
  const hd0 = d.getElementById('hd')!.getBoundingClientRect().top;
  w.scrollTo({ top: 400, behavior: 'smooth' });
  const off: number[] = [];
  const hd: number[] = [];
  for (let i = 0; i < 60; i++) {
    await raf(w);
    off.push(
      Math.round(
        Math.abs(path().getBoundingClientRect().top - d.getElementById('r5')!.getBoundingClientRect().top) *
          10,
      ) / 10,
    );
    hd.push(d.getElementById('hd')!.getBoundingClientRect().top - hd0);
  }
  // At rest under the header: none of it shows there.
  w.scrollTo(0, 180);
  await raf(w);
  await raf(w);
  const over = await redIn(f, 0, 0, 400, 50);
  console.log(
    `smooth scroll to ${w.scrollY}: ink off its row per frame ${JSON.stringify([...new Set(off)])} px; header moved ${JSON.stringify([...new Set(hd)])}; red over the header at rest ${over}`,
  );
  expect(Math.max(...off)).toBeLessThanOrEqual(0.5);
  expect([...new Set(hd)]).toEqual([0]);
  expect(w.scrollY).toBe(180);
  expect(over).toBe(0);
});

test('a note written on the app header stays on the header as the content scrolls', async () => {
  document.body.innerHTML =
    '<div id="hd" style="position:sticky;top:0;height:50px;background:#333;z-index:1"></div>' +
    `<div style="height:3000px">${ROWS}</div>`;
  const hd = document.getElementById('hd')!;
  const h = hd.getBoundingClientRect();
  // A stroke along the header.
  const pts = Array.from({ length: 10 }, (_, i) => ({ x: h.left + 20 + i * 15, y: h.top + 25 }));
  const e = scrollerAt(pts[5]!, pts);
  expect(e, 'the stroke is on the header').toBeDefined();
  const roots = rootsOf(window);
  const hold = holder(document);
  hold({
    v: 1,
    b: 'multiply',
    e: e!,
    g: [[0, `translate(${h.left + 20} ${h.top + scrollY + 15})`, [RED, 'M0 0L150 0L150 20L0 20Z']]],
  });
  await raf(window);
  const p = roots
    .flatMap((r) => [...r.querySelectorAll('path')])
    .find((x) => x.getAttribute('fill') === RED)!;
  const gap: number[] = [];
  for (let i = 0; i < 30; i++) {
    await raf(window);
    scrollBy(0, 12);
    await raf(window);
    gap.push(Math.round((p.getBoundingClientRect().top - hd.getBoundingClientRect().top) * 10) / 10);
  }
  const moved = scrollY;
  scrollTo(0, 0);
  // The holder puts its boxes back on this page when the header goes: a newer drawing with no ink.
  hold({ v: 2, b: 'multiply', g: [] });
  console.log(
    `note on the header: ink top less header top ${JSON.stringify([...new Set(gap)])} over ${moved} px`,
  );
  expect(moved).toBeGreaterThan(300);
  expect([...new Set(gap)]).toEqual([15]);
});

test('without scroll timelines, the held ink goes under bars that have a z-index, and stays on its row', async () => {
  const f = await barApp('10');
  const d = f.contentDocument!;
  const w = f.contentWindow!;
  // As in a browser that has no scroll timelines.
  delete (w as unknown as { ScrollTimeline?: unknown }).ScrollTimeline;
  holder(d)(redInk([210, 490]));
  const over: number[] = [];
  for (const s of [160, 190, 220]) {
    w.scrollTo(0, s);
    await raf(w);
    await raf(w);
    over.push(await redIn(f, 0, 0, 400, 50));
  }
  w.scrollTo(0, 220);
  await raf(w);
  await raf(w);
  const under = await redIn(f, 100, 262, 140, 38);
  const beside = await redIn(f, 40, 262, 60, 38);
  console.log(
    `no scroll timelines: red over the header ${JSON.stringify(over)}; bottom bar ${under} under, ${beside} beside`,
  );
  expect(over).toEqual([0, 0, 0]);
  expect(under).toBe(0);
  expect(beside).toBeGreaterThan(20);
  void d;
});

test('ink in a list that scrolls inside the app passes under the list sticky header', async () => {
  const f = document.createElement('iframe');
  f.style.cssText = 'width:400px;height:300px;border:0;display:block';
  const loaded = new Promise((r) => f.addEventListener('load', r, { once: true }));
  f.srcdoc =
    `<!doctype html><style>html,body{margin:0;height:100%;overflow:hidden;background:#fff}.top{height:50px}` +
    `#list{height:250px;overflow:auto}#lh{position:sticky;top:0;height:40px;background:#333;z-index:1}.row{height:40px}</style>` +
    `<div class="top">App header</div><div id="list"><div id="lh">List header</div>${ROWS}</div>`;
  document.body.append(f);
  await loaded;
  const d = f.contentDocument!;
  const list = d.getElementById('list')!;
  const e = keyFor(d, 'list');
  // Row 5 is at 40 + 160 = 200 in the list's content, 250 in the document.
  holder(d)(redInk([250], 1, e));
  const over: number[] = [];
  for (const s of [180, 195, 210]) {
    list.scrollTop = s;
    await raf(f.contentWindow!);
    await raf(f.contentWindow!);
    over.push(await redIn(f, 0, 50, 400, 40));
  }
  console.log(`list sticky header: red over it ${JSON.stringify(over)}`);
  expect(over).toEqual([0, 0, 0]);
});

test('the held ink comes back when the app removes it or a script writes a new document', async () => {
  const f = await app();
  const d = f.contentDocument!;
  const hold = holder(d);
  expect(hold(ink(210))).toBe(1);
  const held = () => [...d.documentElement.children].filter((e) => e.localName.endsWith('-held')).length;
  expect(held()).toBe(2);
  for (const e of [...d.documentElement.children]) if (e.localName.endsWith('-held')) e.remove();
  await raf(f.contentWindow!);
  expect(held()).toBe(2);
  d.open();
  d.write('<!doctype html><body style="margin:0"><div style="height:2000px">New</div></body>');
  d.close();
  await raf(f.contentWindow!);
  await raf(f.contentWindow!);
  expect(held()).toBe(2);
  // A new version replaces the ink; the same version, or an older one that came late, leaves it as it is.
  expect(hold(ink(300, 3))).toBe(3);
  expect(hold(ink(210, 2))).toBe(3);
  expect(held()).toBe(2);
});

/** An app frame whose document does not scroll: a list inside it does (`#list`), or across (`#row`). */
async function scrollerApp(positioned = false): Promise<HTMLIFrameElement> {
  const f = document.createElement('iframe');
  f.style.cssText = 'width:400px;height:300px;border:0;display:block';
  const loaded = new Promise((r) => f.addEventListener('load', r, { once: true }));
  f.srcdoc =
    `<!doctype html><style>html,body{margin:0;height:100%;overflow:hidden}.top{height:50px}` +
    `#list{height:200px;overflow:auto;${positioned ? 'position:relative;' : ''}}.row{height:40px}` +
    `#row{display:flex;width:300px;overflow-x:auto}.cell{flex:0 0 100px;height:40px}</style>` +
    `<div class="top">App header</div><div id="list">${ROWS}</div>` +
    `<div id="row">${Array.from({ length: 20 }, (_, i) => `<div class="cell" id="c${i + 1}">${i + 1}</div>`).join('')}</div>`;
  document.body.append(f);
  await loaded;
  return f;
}

/** FrameContent `e` for an element of the frame, as the frame writes it now. */
const keyFor = (d: Document, id: string): string => {
  const el = d.getElementById(id)!;
  const r = el.getBoundingClientRect();
  const w = d.defaultView!;
  return `${r.left + el.clientLeft + w.scrollX},${r.top + el.clientTop + w.scrollY},${el.scrollLeft},${el.scrollTop},#${id}`;
};

/** The held ink's top less a row's top, each animation frame, while `step` moves the content. */
async function trackIn(
  f: HTMLIFrameElement,
  row: string,
  n: number,
  axis: 'top' | 'left',
  step?: (i: number) => void,
) {
  const w = f.contentWindow!;
  const d = f.contentDocument!;
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    await raf(w);
    step?.(i);
    const host = [...d.querySelectorAll('ink-held ink-held')].at(-1)!;
    out.push(
      Math.round(
        (host.getBoundingClientRect()[axis] - d.getElementById(row)!.getBoundingClientRect()[axis]) * 10,
      ) / 10,
    );
  }
  return out;
}

for (const positioned of [false, true]) {
  test(`ink in a list that scrolls inside the frame (${positioned ? 'positioned' : 'static'} list) stays on its row in every frame of a scripted and a smooth scroll`, async () => {
    const f = await scrollerApp(positioned);
    const d = f.contentDocument!;
    const list = d.getElementById('list')!;
    list.scrollTop = 80;
    const e = keyFor(d, 'list');
    // Row 5 is at 160 in the list's content, so at 50 + 160 - 80 = 130 in the document now.
    const r5 = d.getElementById('r5')!.getBoundingClientRect().top;
    expect(r5).toBe(130);
    holder(d)({
      v: 1,
      b: 'multiply',
      e,
      g: [[0, 'translate(40 130)', ['#123456', 'M0 0L200 0L200 20L0 20Z']]],
    });
    // The ink box is in the list, the browser scrolls it with the list.
    expect([...list.children].at(-1)!.localName.endsWith('-held')).toBe(true);
    const at = (await trackIn(f, 'r5', 1, 'top'))[0]!;
    // The host's top is the ink's origin less its 130: the row's top.
    expect(Math.abs(at + 130)).toBeLessThanOrEqual(0.5);
    const scripted = await trackIn(f, 'r5', 30, 'top', (i) => (list.scrollTop = 80 + (i + 1) * 6));
    list.scrollTo({ top: 1200, behavior: 'smooth' });
    const smooth = await trackIn(f, 'r5', 60, 'top');
    console.log(
      `held ink in a list: scripted ${JSON.stringify([...new Set(scripted)])}, smooth ${JSON.stringify([...new Set(smooth)])}, scrolled to ${list.scrollTop}`,
    );
    for (const v of [...scripted, ...smooth]) expect(Math.abs(v - at)).toBeLessThanOrEqual(0.5);
    expect(list.scrollTop).toBeGreaterThan(500);
  });
}

test('ink in a row that scrolls across stays on its cell as it scrolls', async () => {
  const f = await scrollerApp();
  const d = f.contentDocument!;
  const row = d.getElementById('row')!;
  const e = keyFor(d, 'row');
  const c3 = d.getElementById('c3')!.getBoundingClientRect();
  holder(d)({
    v: 1,
    b: 'multiply',
    e,
    g: [[0, `translate(${c3.left} ${c3.top})`, ['#123456', 'M0 0L50 0L50 20L0 20Z']]],
  });
  const at = (await trackIn(f, 'c3', 1, 'left'))[0]!;
  const moved = await trackIn(f, 'c3', 30, 'left', (i) => (row.scrollLeft = (i + 1) * 9));
  for (const v of moved) expect(Math.abs(v - at)).toBeLessThanOrEqual(0.5);
  expect(row.scrollLeft).toBeGreaterThan(200);
});

test('the app makes its list again: the ink goes into the new one; a list not found: the ink is drawn on the document', async () => {
  const f = await scrollerApp();
  const d = f.contentDocument!;
  const e = keyFor(d, 'list');
  const hold = holder(d);
  hold({ v: 1, b: 'multiply', e, g: [[0, 'translate(40 210)', ['#123456', 'M0 0L200 0L200 20L0 20Z']]] });
  const old = d.getElementById('list')!;
  const neu = old.cloneNode(true) as HTMLElement;
  for (const x of [...neu.children]) if (x.localName.endsWith('-held')) x.remove();
  old.replaceWith(neu);
  await raf(f.contentWindow!);
  expect([...neu.children].at(-1)!.localName.endsWith('-held')).toBe(true);
  // Gone for good: the ink is on the document, as for content of the document itself.
  neu.remove();
  await raf(f.contentWindow!);
  const top = [...d.documentElement.children].filter((x) => x.localName.endsWith('-held'));
  expect(top).toHaveLength(2);
});

test('the innermost element that scrolls under at least half of the stroke is the one written in', async () => {
  document.body.innerHTML =
    '<div id="outer" style="height:300px;width:400px;overflow:auto"><div style="height:60px">Top</div>' +
    '<div id="inner" style="height:150px;width:300px;overflow:auto"><div style="height:900px">Inner</div></div>' +
    '<div style="height:900px">Outer</div></div>';
  const inner = document.getElementById('inner')!.getBoundingClientRect();
  const line = (x0: number, y: number, n: number) =>
    Array.from({ length: n }, (_, i) => ({ x: x0 + i * 20, y }));
  // All in the inner list.
  const a = line(inner.left + 10, inner.top + 40, 10);
  expect(scrollerAt(a[5]!, a)?.endsWith('#inner')).toBe(true);
  // Mostly out of the inner list, into the outer one: the outer one.
  const b = [...line(inner.left + 10, inner.top + 40, 3), ...line(inner.left + 10, inner.bottom + 20, 7)];
  expect(scrollerAt(b[1]!, b)?.endsWith('#outer')).toBe(true);
  // Mostly outside every scroller: none.
  const c = [...line(inner.left + 10, inner.top + 40, 3), ...line(inner.left + 10, 600, 7)];
  expect(scrollerAt(c[1]!, c)).toBeUndefined();
});

// ---- sticky bars before they stick --------------------------------------------------------
//
// A sticky bar counts from the start, not from the read after the scroll in which it sticks.
// The holder reads the bars again 150 ms after the last scroll event; in a real scroll the events
// come in every frame, so a scroll event every 30 ms stands for the scroll going on while each
// step is read from the screen.

/** A scroll event to the app every 30 ms, as while it scrolls; returns the stop. */
const scrolling = (w: Window): (() => void) => {
  const t = w.setInterval(() => w.dispatchEvent(new Event('scroll')), 30);
  return () => w.clearInterval(t);
};

// The holder sets its timers here and runs the reads in the app's window.
const holderIdle = (w: Window) => until(() => !busy().timers && !busy(w).frames, 'the holder has read');

/** An app frame 400 by 300 on white, with this body and style. */
async function stickyApp(style: string, body: string): Promise<HTMLIFrameElement> {
  const f = document.createElement('iframe');
  f.style.cssText = 'width:400px;height:300px;border:0;display:block';
  const loaded = new Promise((r) => f.addEventListener('load', r, { once: true }));
  f.srcdoc = `<!doctype html><style>html,body{margin:0;background:#fff}.row{height:40px}${style}</style>${body}`;
  document.body.append(f);
  await loaded;
  return f;
}

/** A red block of ink 200 wide at x 40, from document y `y0` to `y1`; version `v`. */
const block = (y0: number, y1: number, e?: string, v = 1): Held => ({
  v,
  b: 'multiply',
  ...(e ? { e } : {}),
  g: [[0, `translate(40 ${y0})`, [RED, `M0 0L200 0L200 ${y1 - y0}L0 ${y1 - y0}Z`]]],
});

/**
 * As shown now: red over the bars (samples, one per 2 px), and the rows of the column at x 140
 * where the red shown differs from the ink's place less the bars (1 px rows, the 2 px round each
 * edge left out): ink hidden where it should show, or shown over a bar.
 */
async function asShown(
  f: HTMLIFrameElement,
  bars: Element[],
  ink: [number, number],
  inList?: Element,
): Promise<{ over: number; err: number }> {
  const w = f.contentWindow!;
  const at = await shown();
  const o = f.getBoundingClientRect();
  const sy = inList ? inList.scrollTop - inList.getBoundingClientRect().top : w.scrollY;
  const rs = bars.map((b) => b.getBoundingClientRect()).filter((r) => r.height > 0);
  let over = 0;
  for (const r of rs)
    for (let j = Math.max(r.top, 0) + 1; j < Math.min(r.bottom, 300); j += 2)
      for (let i = r.left + 1; i < r.right; i += 2) if (isRed(at(o.left + i, o.top + j))) over++;
  let err = 0;
  const near = (y: number, e: number[]) => e.some((x) => Math.abs(y - x) <= 2);
  const edges = [ink[0] - sy, ink[1] - sy, ...rs.flatMap((r) => [r.top, r.bottom])];
  for (let j = 0; j < 300; j++) {
    const y = j + 0.5;
    if (near(y, edges)) continue;
    const want =
      y + sy > ink[0] && y + sy < ink[1] && !rs.some((r) => y > r.top && y < r.bottom && r.left < 140);
    if (want !== isRed(at(o.left + 140, o.top + y))) err++;
  }
  return { over, err };
}

/** Scrolls the app through `steps` with its scroll going on, and reads each step as shown. */
async function through(
  f: HTMLIFrameElement,
  steps: number[],
  bars: string[],
  ink: [number, number],
  list?: string,
  step?: (s: number) => void,
) {
  const w = f.contentWindow!;
  const d = f.contentDocument!;
  const el = list ? d.getElementById(list)! : undefined;
  const stop = scrolling(w);
  const out: { s: number; over: number; err: number }[] = [];
  try {
    for (const s of steps) {
      if (el) el.scrollTop = s;
      else w.scrollTo(0, s);
      step?.(s);
      await raf(w);
      await raf(w);
      out.push({
        s,
        ...(await asShown(
          f,
          bars.map((b) => d.getElementById(b)!),
          ink,
          el,
        )),
      });
    }
  } finally {
    stop();
  }
  return out;
}

const report = (name: string, r: { s: number; over: number; err: number }[]) => {
  console.log(
    `${name}: steps with ink over a bar ${r.filter((x) => x.over > 0).length} of ${r.length}, most samples over ${Math.max(...r.map((x) => x.over))}; cut-out error per step, px ${JSON.stringify(r.map((x) => x.err))}`,
  );
  return r;
};

const range = (a: number, b: number, k: number) =>
  Array.from({ length: Math.floor((b - a) / k) + 1 }, (_, i) => a + i * k);

test('a header that sticks after 300 px of scroll is cut out from the start: no ink over it in the scroll in which it sticks', async () => {
  const f = await stickyApp(
    '#hd{position:sticky;top:0;height:50px;background:#333}',
    `<div style="height:300px">Intro</div><div id="hd">Header</div>${ROWS}`,
  );
  holder(f.contentDocument!)(block(350, 1500));
  await raf(f.contentWindow!);
  const r = report('header at 300', await through(f, range(200, 500, 10), ['hd'], [350, 1500]));
  expect(
    r.filter((x) => x.over > 0).map((x) => x.s),
    'steps with ink over the header',
  ).toEqual([]);
  expect(Math.max(...r.map((x) => x.err)), 'px of the cut-out off the header').toBeLessThanOrEqual(2);
});

test('a sticky footer bar that comes in from below is cut out as it comes in', async () => {
  const f = await stickyApp(
    '#fb{position:sticky;bottom:0;height:40px;background:#333}',
    `<div style="height:600px">Intro</div><section>${ROWS}<div id="fb">Footer</div></section><div style="height:400px"></div>`,
  );
  holder(f.contentDocument!)(block(600, 1800));
  await raf(f.contentWindow!);
  const r = report('footer', await through(f, range(200, 500, 10), ['fb'], [600, 1800]));
  expect(
    r.filter((x) => x.over > 0).map((x) => x.s),
    'steps with ink over the footer',
  ).toEqual([]);
  expect(Math.max(...r.map((x) => x.err))).toBeLessThanOrEqual(2);
});

test('a sticky bar in a section is let go at the section end, and comes back from the top: cut out where it is', async () => {
  const rows = (n: number, p: string) =>
    Array.from({ length: n }, (_, i) => `<div class="row" id="${p}${i}">${p} ${i}</div>`).join('');
  const f = await stickyApp(
    '#sb{position:sticky;top:0;height:50px;background:#333}',
    `<div style="height:100px">Intro</div><section><div id="sb">Section bar</div>${rows(20, 's')}</section>${rows(40, 'n')}`,
  );
  const w = f.contentWindow!;
  w.scrollTo(0, 600);
  await raf(w);
  holder(f.contentDocument!)(block(100, 2000));
  await raf(w);
  await raf(w);
  const down = report('section, down', await through(f, range(600, 1100, 10), ['sb'], [100, 2000]));
  // Let the holder read the bars at rest, out of sight, then back up through the end.
  await new Promise((x) => setTimeout(x, 300));
  const up = report('section, up', await through(f, range(1100, 600, -10), ['sb'], [100, 2000]));
  const all = [...down, ...up];
  expect(
    all.filter((x) => x.over > 0).map((x) => x.s),
    'steps with ink over the bar',
  ).toEqual([]);
  expect(Math.max(...all.map((x) => x.err)), 'px of the cut-out off the bar').toBeLessThanOrEqual(2);
});

test('two sticky bars that stack: the second, which sticks under the first after 250 px, is cut out from the start', async () => {
  const f = await stickyApp(
    '#b1{position:sticky;top:0;height:50px;background:#333}#b2{position:sticky;top:50px;height:40px;background:#555}',
    `<div id="b1">First</div><div style="height:250px">Intro</div><div id="b2">Second</div>${ROWS}`,
  );
  holder(f.contentDocument!)(block(340, 1500));
  await raf(f.contentWindow!);
  const r = report('two bars', await through(f, range(150, 450, 10), ['b1', 'b2'], [340, 1500]));
  expect(
    r.filter((x) => x.over > 0).map((x) => x.s),
    'steps with ink over a bar',
  ).toEqual([]);
  expect(Math.max(...r.map((x) => x.err))).toBeLessThanOrEqual(2);
});

test('a bar the app makes fixed by a class as it scrolls is cut out in the frame of the change', async () => {
  const f = await stickyApp(
    '#ph{height:50px}#hd{height:50px;background:#333}#hd.fx{position:fixed;top:0;left:0;right:0}',
    // In a holder of its height, so the content does not move when it is made fixed.
    `<div style="height:300px">Intro</div><div id="ph"><div id="hd">Header</div></div>${ROWS}`,
  );
  const w = f.contentWindow!;
  const hd = f.contentDocument!.getElementById('hd')!;
  // The app's own scroll listener.
  w.addEventListener('scroll', () => hd.classList.toggle('fx', w.scrollY >= 300));
  holder(f.contentDocument!)(block(350, 1500));
  await raf(w);
  const r = report('class', await through(f, range(200, 500, 10), ['hd'], [350, 1500]));
  expect(
    r.filter((x) => x.over > 0).map((x) => x.s),
    'steps with ink over the bar',
  ).toEqual([]);
});

test('a fling down past a header that sticks after 300 px, and back to the top: no ink over it in any frame shown', async () => {
  const f = await stickyApp(
    '#hd{position:sticky;top:0;height:50px;background:#333}',
    `<div style="height:300px">Intro</div><div id="hd">Header</div>${ROWS}`,
  );
  const w = f.contentWindow!;
  holder(f.contentDocument!)(block(350, 1500));
  await raf(w);
  // A smooth scroll moves on while a picture is taken: the header is read from the same picture,
  // by its grey in a column the ink does not reach (x 320). Ink is right under the header in every
  // place, so the 10 rows under it are red unless the cut-out is off.
  const grey = (c: number[]) => c.every((v) => Math.abs(v - 0x33) < 24);
  const read = async (): Promise<{ s: number; over: number; err: number }> => {
    const s = w.scrollY;
    const at = await shown();
    const o = f.getBoundingClientRect();
    const rows = Array.from({ length: 300 }, (_, j) => j + 0.5).filter((y) =>
      grey(at(o.left + 320, o.top + y)),
    );
    if (!rows.length) return { s, over: 0, err: 0 };
    const [t, b] = [rows[0]!, rows.at(-1)!];
    let over = 0;
    for (let y = t + 2; y < b - 2; y++) if (isRed(at(o.left + 140, o.top + y))) over++;
    let err = 0;
    for (let y = b + 3; y < Math.min(b + 13, 298); y++) if (!isRed(at(o.left + 140, o.top + y))) err++;
    return { s, over, err };
  };
  const out: { s: number; over: number; err: number }[] = [];
  for (const top of [900, 0]) {
    w.scrollTo({ top, behavior: 'smooth' });
    for (let i = 0; i < 40 && (w.scrollY !== top || i < 3); i++) out.push(await read());
  }
  report('fling', out);
  expect(new Set(out.map((x) => x.s)).size, 'frames read at different places').toBeGreaterThan(2);
  expect(
    out.filter((x) => x.over > 0).map((x) => x.s),
    'frames with ink over the header',
  ).toEqual([]);
});

test('in a list that scrolls inside the app (no hole, by z-index): its sticky header that sticks after 300 px takes the ink under it from the start', async () => {
  const f = await stickyApp(
    'html,body{height:100%;overflow:hidden}#list{height:300px;overflow:auto}#lh{position:sticky;top:0;height:40px;background:#333;z-index:2}',
    `<div id="list"><div style="height:300px">Intro</div><div id="lh">List header</div>${ROWS}</div>`,
  );
  const d = f.contentDocument!;
  holder(d)(block(340, 1500, keyFor(d, 'list')));
  await raf(f.contentWindow!);
  const r = report('list', await through(f, range(200, 500, 10), ['lh'], [340, 1500], 'list'));
  expect(
    r.filter((x) => x.over > 0).map((x) => x.s),
    'steps with ink over the list header',
  ).toEqual([]);
});

// ---- two ways under the bars ----------------------------------------------------------------
//
// First by the browser's own stacking (the native way): the ink stays in the document, which the
// browser scrolls, at the level just under the app's lowest bar; at level 0 before the app's
// content, so the bars that have no z-index are painted over it by the order of the tree. Only
// while no box of the app's content is painted at that level or above where the notes are. Else
// the bars are cut out of the screen (the clip way). Each case of the sticky list on both ways.

const MAXZ = '2147483647';

/** The way the holder puts the ink under the bars now, the level of its boxes, and whether they come before the app's content. */
const wayOf = (d: Document, host?: Element): { way: string; z: string; first: boolean } => {
  const h = host ?? [...d.documentElement.children].find((e) => e.localName.endsWith('-held'))!;
  const z = d.defaultView!.getComputedStyle(h).zIndex;
  return {
    way: z === MAXZ ? 'clip' : 'native',
    z,
    first: !!(h.compareDocumentPosition(d.body) & Node.DOCUMENT_POSITION_FOLLOWING),
  };
};

const rowsOf = (n: number, p: string) =>
  Array.from({ length: n }, (_, i) => `<div class="row" id="${p}${i}">${p} ${i}</div>`).join('');

interface Case {
  name: string;
  bars: string[];
  /** The page's style, with each bar's z-index rule as `z` gives it (by the bar's index). */
  css: (z: (i: number) => string) => string;
  body: string;
  ink: [number, number];
  steps: number[];
  start?: number;
  app?: (w: Window, d: Document) => void;
}

const CASES: Case[] = [
  {
    name: 'a header that sticks after 300 px',
    bars: ['hd'],
    css: (z) => `#hd{position:sticky;top:0;height:50px;background:#333${z(0)}}`,
    body: `<div style="height:300px">Intro</div><div id="hd">Header</div>${ROWS}`,
    ink: [350, 1500],
    steps: range(200, 500, 10),
  },
  {
    name: 'a sticky footer that comes in from below',
    bars: ['fb'],
    css: (z) => `#fb{position:sticky;bottom:0;height:40px;background:#333${z(0)}}`,
    body: `<div style="height:600px">Intro</div><section>${ROWS}<div id="fb">Footer</div></section><div style="height:400px"></div>`,
    ink: [600, 1800],
    steps: range(200, 500, 10),
  },
  {
    name: 'a section bar let go at the section end and back',
    bars: ['sb'],
    css: (z) => `#sb{position:sticky;top:0;height:50px;background:#333${z(0)}}`,
    body: `<div style="height:100px">Intro</div><section><div id="sb">Section bar</div>${rowsOf(20, 's')}</section>${rowsOf(40, 'n')}`,
    ink: [100, 2000],
    start: 600,
    steps: [...range(600, 1100, 10), ...range(1090, 600, -10)],
  },
  {
    name: 'two sticky bars that stack',
    bars: ['b1', 'b2'],
    css: (z) =>
      `#b1{position:sticky;top:0;height:50px;background:#333${z(0)}}#b2{position:sticky;top:50px;height:40px;background:#555${z(1)}}`,
    body: `<div id="b1">First</div><div style="height:250px">Intro</div><div id="b2">Second</div>${ROWS}`,
    ink: [340, 1500],
    steps: range(150, 450, 10),
  },
  {
    name: 'a bar the app makes fixed by a class',
    bars: ['hd'],
    css: (z) =>
      `#ph{height:50px}#hd{height:50px;background:#333${z(0)}}#hd.fx{position:fixed;top:0;left:0;right:0}`,
    body: `<div style="height:300px">Intro</div><div id="ph"><div id="hd">Header</div></div>${ROWS}`,
    ink: [350, 1500],
    steps: range(200, 500, 10),
    app: (w, d) => {
      const hd = d.getElementById('hd')!;
      w.addEventListener('scroll', () => hd.classList.toggle('fx', w.scrollY >= 300));
    },
  },
  {
    name: 'a sticky header and a bar fixed at the bottom',
    bars: ['hd', 'ft'],
    css: (z) =>
      `#hd{position:sticky;top:0;height:50px;background:#333${z(0)}}#ft{position:fixed;left:100px;width:200px;bottom:0;height:40px;background:#9ab${z(1)}}`,
    body: `<div id="hd">Header</div>${ROWS}<div id="ft">Composer</div>`,
    ink: [210, 1500],
    steps: range(100, 400, 10),
  },
];

interface Way {
  name: string;
  z: (i: number) => string;
  /** More of the app's content. */
  more: (c: Case) => string;
  want: { way: string; z: string; first: boolean };
}

const WAYS: Way[] = [
  {
    name: 'native, bars with a z-index (10 and 15)',
    z: (i) => `;z-index:${10 + 5 * i}`,
    more: () => '',
    want: { way: 'native', z: '9', first: false },
  },
  {
    name: 'native, bars with none',
    z: () => '',
    more: () => '',
    want: { way: 'native', z: '0', first: true },
  },
  {
    name: 'clip, a positioned box of the app on the notes',
    z: () => '',
    more: (c) =>
      `<div id="on" style="position:absolute;left:60px;top:${c.ink[0] + 100}px;width:20px;height:20px"></div>`,
    want: { way: 'clip', z: MAXZ, first: false },
  },
];

for (const [name, c, x, y] of [
  ['single header', CASES[0]!, 0, 200],
  ['stacked bars', CASES[3]!, 0, 150],
  ['horizontal scroll', CASES[0]!, 200, 0],
] as const)
  test(`${name}: the resize follow-up checks overlap at the scroll just set in its frame`, async () => {
    const left = x ? 240 : 40;
    const start = x ? 300 : 0;
    const f = await stickyApp(
      `${c.css(() => '')}body{width:900px}#on{position:absolute;left:${left + 20}px;top:${c.ink[0] + 100}px;width:20px;height:20px;background:#fff}`,
      `${c.body}<div id="on"></div>`,
    );
    const w = f.contentWindow!;
    const d = f.contentDocument!;
    const roots = rootsOf(w);
    const card = d.getElementById('on')!;
    w.scrollTo(0, start);
    await raf(w);
    const first = await holderAfterResize();
    expect(first.before, 'clip established before the step').toBe('clip');
    expect(first.scroll).toEqual([x, start + y]);
    expect(first.rawOverlap, 'the timeline still has the old scroll during the read').toBe(false);
    expect(first.after, 'the way as soon as the resize read returns').toBe('clip');
    w.scrollTo(x, c.ink[0] + 10);
    await raf(w);
    await raf(w);
    const r = card.getBoundingClientRect();
    expect(await redIn(f, r.left + 4, r.top + 4, 12, 12), 'ink on the opaque card').toBeGreaterThan(0);
    expect(await redIn(f, r.left + 4, 12, 12, 30), 'ink over the header').toBe(0);

    function holderAfterResize() {
      return new Promise<{ before: string; after: string; rawOverlap: boolean; scroll: number[] }>((done) => {
        // This observer is created first. Put the scroll callback immediately before the holder's
        // resize follow-up, and record its result before another frame or timer can run.
        const first = new ResizeObserver(() => {
          first.disconnect();
          const request = w.requestAnimationFrame.bind(w);
          w.requestAnimationFrame = (read) => {
            w.requestAnimationFrame = request;
            let before: string;
            let rawOverlap: boolean;
            request(() => {
              before = wayOf(d).way;
              w.scrollTo(x, start + y);
              const a = roots[1]!.querySelector('path')!.getBoundingClientRect();
              const b = card.getBoundingClientRect();
              rawOverlap = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
            });
            return request((t) => {
              read(t);
              done({ before, rawOverlap, after: wayOf(d).way, scroll: [w.scrollX, w.scrollY] });
            });
          };
        });
        first.observe(d.documentElement);
        const drawing = block(...c.ink);
        drawing.g[0]![1] = `translate(${left} ${c.ink[0]})`;
        holder(d)(drawing);
      });
    }
  });

test('placing a hidden note over an opaque app card and moving it clear rechecks the way', async () => {
  const f = await stickyApp(
    '#hd{position:sticky;top:0;height:50px;background:#333}#card{position:absolute;left:60px;top:220px;width:40px;height:40px;background:#fff}',
    `<div id="hd">Header</div>${ROWS}<div id="card"></div>`,
  );
  const w = f.contentWindow!;
  const d = f.contentDocument!;
  trackWork(w as Window & typeof globalThis);
  const hold = holder(d);
  hold.at({});
  hold({ ...block(210, 270), i: ['n1'], n: { n1: { w: [40, 210] } } });
  await raf(w);
  await raf(w);
  await holderIdle(w);
  expect(hold.where('n1')).toBeUndefined();
  expect(wayOf(d).way).toBe('native');
  hold.at({ n1: [0, 0, 1] });
  await raf(w);
  expect(wayOf(d).way, 'first read after revealing the note').toBe('clip');
  hold.at({ n1: [200, 0, 1] });
  await raf(w);
  expect(wayOf(d).way, 'first read after moving the note clear').toBe('native');
});

test('a card added just after a scan is seen on the first frame after the remaining scan interval', async () => {
  const f = await stickyApp(
    '#hd{position:sticky;top:0;height:50px;background:#333}#card{position:absolute;left:60px;top:220px;width:40px;height:40px;background:#fff}',
    `<div id="hd">Header</div>${ROWS}`,
  );
  const w = f.contentWindow!;
  const d = f.contentDocument!;
  trackWork(w as Window & typeof globalThis);
  holder(d)(block(210, 270));
  await raf(w);
  await raf(w);
  await holderIdle(w);
  let now = w.performance.now() + 1000;
  const clock = vi.spyOn(w.performance, 'now').mockImplementation(() => now);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    d.getElementById('hd')!.classList.add('changed');
    await raf(w);
    await raf(w);
    expect(wayOf(d).way, 'the clean scan').toBe('native');
    now += 10;
    vi.advanceTimersByTime(10);
    const card = d.createElement('div');
    card.id = 'card';
    d.body.append(card);
    await raf(w);
    await raf(w);
    expect(wayOf(d).way, 'still within the scan interval').toBe('native');
    now += 89;
    vi.advanceTimersByTime(89);
    await raf(w);
    expect(wayOf(d).way, '99 ms since the scan').toBe('native');
    now++;
    vi.advanceTimersByTime(1);
    await raf(w);
    expect(wayOf(d).way, 'first frame after 100 ms').toBe('clip');
  } finally {
    vi.useRealTimers();
    clock.mockRestore();
  }
});

test('a bar that changes height in a CSS animation is cut at its final height while scroll events continue', async () => {
  const f = await stickyApp(
    '#hd{position:sticky;top:0;height:50px;background:#333}#card{position:absolute;left:60px;top:220px;width:40px;height:40px;background:#fff}' +
      '#ft{position:fixed;left:100px;width:200px;bottom:0;height:40px;background:#9ab;animation:tall 180ms linear both paused}@keyframes tall{to{height:80px}}',
    `<div id="hd">Header</div>${ROWS}<div id="card"></div><div id="ft">Composer</div>`,
  );
  const w = f.contentWindow!;
  const d = f.contentDocument!;
  const roots = rootsOf(w);
  const footer = d.getElementById('ft')!;
  trackWork(w as Window & typeof globalThis);
  holder(d)(block(210, 1500));
  await raf(w);
  await raf(w);
  await holderIdle(w);
  const clip = () => w.getComputedStyle(roots[1]!.firstElementChild!).clipPath;
  expect(clip()).toContain('100px 260px');
  const stop = scrolling(w);
  try {
    const after = new Promise<string>((done) => {
      footer.addEventListener(
        'animationend',
        () => {
          w.dispatchEvent(new Event('scroll'));
          w.requestAnimationFrame(() => done(clip()));
        },
        { once: true },
      );
    });
    footer.getAnimations()[0]!.play();
    expect(await after, 'cut at the first read after animationend').toContain('100px 220px');
  } finally {
    stop();
  }
});

for (const c of CASES)
  for (const wv of WAYS)
    test(`${c.name}, ${wv.name}: no ink over a bar at any step, the cut where the bars are`, async () => {
      const f = await stickyApp(c.css(wv.z), c.body + wv.more(c));
      const w = f.contentWindow!;
      const d = f.contentDocument!;
      c.app?.(w, d);
      if (c.start) {
        w.scrollTo(0, c.start);
        await raf(w);
      }
      holder(d)(block(...c.ink));
      await raf(w);
      await raf(w);
      const r = report(`${c.name}, ${wv.name}`, await through(f, c.steps, c.bars, c.ink));
      expect(wayOf(d), 'the way taken').toEqual(wv.want);
      expect(
        r.filter((x) => x.over > 0).map((x) => x.s),
        'steps with ink over a bar',
      ).toEqual([]);
      expect(Math.max(...r.map((x) => x.err)), 'px of the cut off the bars').toBeLessThanOrEqual(2);
    });

/** WebKit and Firefox, where the scroll can be moved in a frame before the timeline that follows it. */
const LATE_CUT = !/Chrom(e|ium)\//.test(navigator.userAgent);

/** Rows 2, 5, 8 and so on to 38 of a fling's page, each with a green mark at x 330 to 340 (`MARK`). */
const MARKED = Array.from({ length: 13 }, (_, i) => 2 + 3 * i);
const MARK = `${MARKED.map((i) => `#r${i}`).join(',')}{background:linear-gradient(90deg,transparent 330px,#00a000 330px,#00a000 340px,transparent 340px)}`;
/** The ink of a fling: the red block, and on each marked row a blue stroke 50 by 20 at x 250, 5 px under its top. */
const flingInk = (c: Case): Held => ({
  ...block(...c.ink),
  g: [
    ...block(...c.ink).g,
    ...MARKED.map(
      (i) =>
        [
          0,
          `translate(250 ${350 + 40 * (i - 1) + 5})`,
          ['#0000e0', 'M0 0L50 0L50 20L0 20Z'],
        ] as Held['g'][number],
    ),
  ],
});

/**
 * Reads a fling down to 900 and back to the top, `n` times, from what the browser shows: red
 * over the header, rows under it not red, and how far the blue stroke is from its row's mark.
 */
async function fling(
  f: HTMLIFrameElement,
  n: number,
): Promise<{ s: number; over: number; err: number; off: number | null; hid: number }[]> {
  const w = f.contentWindow!;
  // The header is read from the same picture, by its grey in a column the ink does not reach
  // (x 320). Ink is right under the header in every place, so the 10 rows under it are red unless
  // the cut is off.
  const grey = (c: number[]) => c.every((v) => Math.abs(v - 0x33) < 24);
  const blue = (c: number[]) => c[2]! > 170 && c[0]! < 90 && c[1]! < 90;
  const green = (c: number[]) => c[1]! > 120 && c[0]! < 90 && c[2]! < 90;
  const read = async (): Promise<{
    s: number;
    over: number;
    err: number;
    off: number | null;
    hid: number;
  }> => {
    const s = w.scrollY;
    const at = await shown();
    const o = f.getBoundingClientRect();
    const ys = Array.from({ length: 300 }, (_, j) => j + 0.5);
    const rows = ys.filter((y) => grey(at(o.left + 320, o.top + y)));
    // Each stroke is 5 px under its mark's top; read only marks whole in sight, clear of the
    // header and the frame's edges.
    const hb = rows.length ? rows.at(-1)! : -1;
    const run = (ok: (c: number[]) => boolean, x: number): number[][] => {
      const out: number[][] = [];
      for (const y of ys)
        if (ok(at(o.left + x, o.top + y))) {
          const l = out.at(-1);
          if (l && y - l[1]! <= 1) l[1] = y;
          else out.push([y, y]);
        }
      return out;
    };
    // Its rows are 6 to 23 px under the mark's top, as shown at rest. A stroke within 45 px of its place is that stroke (marked rows are 120 px apart); none
    // there is a stroke hidden.
    const bl = run(blue, 275);
    let off: number | null = null;
    let hid = 0;
    for (const [g0, g1] of run(green, 335))
      if (g1! - g0! > 30 && g0! > hb + 3 && g1! < 297) {
        const m = bl.find(([b0]) => Math.abs(b0! - (g0! + 5)) <= 45);
        // A stroke a cut covers in part shows one edge where it was: either edge in place is in place.
        if (m) off = Math.max(off ?? 0, Math.min(Math.abs(m[0]! - (g0! + 5)), Math.abs(m[1]! - (g0! + 23))));
        else hid++;
      }
    if (!rows.length) return { s, over: 0, err: 0, off, hid };
    const [t, b] = [rows[0]!, hb];
    let over = 0;
    for (let y = t + 2; y < b - 2; y++) if (isRed(at(o.left + 140, o.top + y))) over++;
    let err = 0;
    for (let y = b + 3; y < Math.min(b + 13, 298); y++) if (!isRed(at(o.left + 140, o.top + y))) err++;
    return { s, over, err, off, hid };
  };
  const out: { s: number; over: number; err: number; off: number | null; hid: number }[] = [];
  for (let k = 0; k < n; k++)
    for (const top of [900, 0]) {
      w.scrollTo({ top, behavior: 'smooth' });
      for (let i = 0; i < 40 && (w.scrollY !== top || i < 3); i++) out.push(await read());
    }
  return out;
}

for (const wv of WAYS)
  test(`flings down past a header that sticks after 300 px and back to the top, ${wv.name}: no ink over it in any frame shown, the ink on its row`, async () => {
    const c = CASES[0]!;
    const f = await stickyApp(c.css(wv.z) + MARK, c.body + wv.more(c));
    holder(f.contentDocument!)(flingInk(c));
    await raf(f.contentWindow!);
    const out = await fling(f, 3);
    report(`fling, ${wv.name}`, out);
    const offs = out.map((x) => x.off).filter((x): x is number => x !== null);
    const over = out.filter((x) => x.over > 0).map((x) => x.s);
    const hid = out.filter((x) => x.hid > 0).map((x) => x.s);
    console.log(
      `fling, ${wv.name}: the stroke off its row's mark in ${offs.length} frames, most ${Math.max(...offs)} px; frames with ink over the header ${over.length}, with a stroke hidden ${hid.length}, of ${out.length}`,
    );
    expect(wayOf(f.contentDocument!), 'the way taken').toEqual(wv.want);
    expect(new Set(out.map((x) => x.s)).size, 'frames read at different places').toBeGreaterThan(6);
    expect(offs.length, 'frames with a stroke and its mark in sight').toBeGreaterThan(3);
    // The clip way in WebKit and Firefox: the timeline that moves the ink and the cut can be a
    // frame behind the scroll in a fling (CONTRACT, WEBKIT_CLIP); counted above, not held to 0.
    if (wv.want.way === 'native' || !LATE_CUT) {
      expect(Math.max(...offs), 'px of the ink off its row in a frame shown').toBeLessThanOrEqual(1);
      expect(over, 'frames with ink over the header').toEqual([]);
      expect(hid, 'frames with a stroke hidden').toEqual([]);
    }
  });

test('switching between the two ways moves no ink and hides none: a bar that gets a z-index, a box of the app that comes onto the notes and goes', async () => {
  const f = await stickyApp(
    '#hd{position:sticky;top:0;height:50px;background:#333}#hd.z{z-index:12}#bx{left:60px;top:500px;width:20px;height:20px}#bx.on{position:absolute}',
    `<div id="hd">Header</div>${ROWS}<div id="bx"></div>`,
  );
  const w = f.contentWindow!;
  const d = f.contentDocument!;
  const roots = rootsOf(w);
  holder(d)(block(210, 1500));
  await raf(w);
  await raf(w);
  const hd = d.getElementById('hd')!;
  const bx = d.getElementById('bx')!;
  const flips: [Element, string][] = [
    [bx, 'on'],
    [hd, 'z'],
    [bx, 'on'],
    [hd, 'z'],
    [bx, 'on'],
    [bx, 'on'],
  ];
  const path = () =>
    roots
      .flatMap((r) => [...r.querySelectorAll('path')])
      .find((p) => p.getAttribute('fill') === RED && p.isConnected)!;
  // The way the classes call for: the box on the notes takes the clip way unless the header is
  // above it.
  const want = () =>
    hd.classList.contains('z') ? 'native11' : bx.classList.contains('on') ? `clip${MAXZ}` : 'native0';
  // In each frame of smooth scrolls down and up, a switch every 8 frames: the ink on its row. A
  // switch waits until the last one is shown: a read the bars wait for (at most each 100 ms) comes
  // in the frame after its timer, which on a slow machine can be past the 8 frames.
  const off: number[] = [];
  const ways: string[] = [];
  let k = 0;
  let next = 4;
  for (const top of [700, 100, 700]) {
    w.scrollTo({ top, behavior: 'smooth' });
    next = 4;
    for (let i = 0; i < 48; i++) {
      await raf(w);
      if (i >= next && `${wayOf(d).way}${wayOf(d).z}` === want()) {
        const [el, cl] = flips[k++ % flips.length]!;
        el.classList.toggle(cl);
        next = i + 8;
      }
      off.push(
        Math.abs(path().getBoundingClientRect().top - d.getElementById('r5')!.getBoundingClientRect().top),
      );
      ways.push(`${wayOf(d).way}${wayOf(d).z}`);
    }
  }
  // At rest under the stuck header, each switch as shown: no ink over the header and none hidden.
  w.scrollTo(0, 300);
  await raf(w);
  await raf(w);
  const shownOut: { s: number; over: number; err: number; way: string }[] = [];
  for (const [el, cl] of [...flips, ...flips]) {
    el.classList.toggle(cl);
    shownOut.push({ s: 300, ...(await asShown(f, [hd], [210, 1500])), way: `${wayOf(d).way}${wayOf(d).z}` });
  }
  console.log(
    `switches: ${k} made, ways ${JSON.stringify([...new Set(ways)])}, ink off its row per frame max ${Math.max(...off).toFixed(2)} px over ${off.length} frames; as shown after each switch ${JSON.stringify(shownOut.map((x) => [x.way, x.over, x.err]))}`,
  );
  expect(k, 'switches made in the scrolls').toBeGreaterThanOrEqual(12);
  expect(new Set(ways)).toEqual(new Set(['native0', `clip${MAXZ}`, 'native11']));
  expect(Math.max(...off), 'px of the ink off its row in a frame').toBeLessThanOrEqual(0.5);
  expect(
    shownOut.filter((x) => x.over || x.err > 2),
    'pictures with ink over the header, or hidden (rows off, as in the steps above)',
  ).toEqual([]);
});

// A switch to the clip way puts the ink's box where the scroll is when it is made, until the move
// that follows the scroll runs: from the frame after the one it is made for. Made between two
// frames, a scroll that goes on before the next frame (a fling) would show the ink that far off its
// row in that frame. Here the scroll goes on by 40 px right after each switch, as in a fling.
test('a switch to the clip way made by a read that waited, then the scroll goes on before the next frame: the ink on its row', async () => {
  const f = await stickyApp(
    '#hd{position:sticky;top:0;height:50px;background:#333}#bx{left:60px;top:500px;width:20px;height:20px}#bx.on{position:absolute}',
    `<div id="hd">Header</div>${ROWS}<div id="bx"></div>`,
  );
  const w = f.contentWindow!;
  const d = f.contentDocument!;
  const roots = rootsOf(w);
  w.scrollTo(0, 200);
  holder(d)(block(210, 1500));
  await raf(w);
  await raf(w);
  const host = [...d.documentElement.children].find((e) => e.localName.endsWith('-held'))!;
  const path = () =>
    roots
      .flatMap((r) => [...r.querySelectorAll('path')])
      .find((p) => p.getAttribute('fill') === RED && p.isConnected)!;
  const off = () =>
    Math.abs(path().getBoundingClientRect().top - d.getElementById('r5')!.getBoundingClientRect().top);
  let moved = 0;
  new MutationObserver(() => {
    if (wayOf(d).way === 'clip' && !moved) {
      moved = w.scrollY + 40;
      w.scrollTo(0, moved);
    }
  }).observe(host, { attributes: true });
  // A class on the bar: read in the next frame. A box onto the notes right after: that read
  // waits, as reads come at most each 100 ms, and the clip way is taken when it is made.
  d.getElementById('hd')!.classList.add('x');
  await raf(w);
  await raf(w);
  expect(wayOf(d).way, 'the way before the box comes').toBe('native');
  d.getElementById('bx')!.classList.add('on');
  const out: number[] = [];
  for (let i = 0; i < 30 && out.length < 3; i++) {
    await raf(w);
    if (moved) out.push(off());
  }
  expect(w.scrollY, 'the scroll gone on after the switch').toBe(moved);
  expect(wayOf(d).way).toBe('clip');
  expect(Math.max(...out), 'px of the ink off its row in the frames after the switch').toBeLessThanOrEqual(
    0.5,
  );
});

test('a new drawing on the clip way given between two frames, then the scroll goes on before the next frame: the ink on its row', async () => {
  const f = await stickyApp(
    '#hd{position:sticky;top:0;height:50px;background:#333}#bx{position:absolute;left:60px;top:500px;width:20px;height:20px}',
    `<div id="hd">Header</div>${ROWS}<div id="bx"></div>`,
  );
  const w = f.contentWindow!;
  const d = f.contentDocument!;
  const roots = rootsOf(w);
  const hold = holder(d);
  w.scrollTo(0, 200);
  hold(block(210, 1500));
  await raf(w);
  await raf(w);
  expect(wayOf(d).way).toBe('clip');
  const path = () =>
    roots
      .flatMap((r) => [...r.querySelectorAll('path')])
      .find((p) => p.getAttribute('fill') === RED && p.isConnected)!;
  const out: number[] = [];
  for (let v = 2; v < 8; v++) {
    await raf(w);
    // Between two frames, as a word from the top page comes.
    await new Promise((r) => setTimeout(r, 0));
    hold(block(210, 1500, undefined, v));
    w.scrollTo(0, w.scrollY + 40);
    await raf(w);
    out.push(
      Math.abs(path().getBoundingClientRect().top - d.getElementById('r5')!.getBoundingClientRect().top),
    );
  }
  expect(wayOf(d).way).toBe('clip');
  expect(
    Math.max(...out),
    'px of the ink off its row in the frame after each new drawing',
  ).toBeLessThanOrEqual(0.5);
});

test('a bar with a z-index inside a box with a transform: by the level of that box; the clip way when the box holds the content', async () => {
  // The header's own box has the transform and a z-index: the bars are at its level, 7.
  const a = await stickyApp(
    '#hw{position:sticky;top:0;z-index:7;transform:translateZ(0)}#hd{position:relative;z-index:50;height:50px;background:#333}',
    `<div id="hw"><div id="hd">Header</div></div>${ROWS}`,
  );
  holder(a.contentDocument!)(block(210, 1500));
  await raf(a.contentWindow!);
  const ra = report('transform, header box', await through(a, range(100, 300, 10), ['hd'], [210, 1500]));
  // The whole app in a box with a transform and no z-index: the header is at level 0 in it, with
  // the content; the ink cannot be put between them.
  const b = await stickyApp(
    '#shell{transform:translateZ(0)}#hd{position:sticky;top:0;z-index:10;height:50px;background:#333}',
    `<div id="shell"><div id="hd">Header</div>${ROWS}</div>`,
  );
  holder(b.contentDocument!)(block(210, 1500));
  await raf(b.contentWindow!);
  const rb = report('transform, app shell', await through(b, range(100, 300, 10), ['hd'], [210, 1500]));
  expect(wayOf(a.contentDocument!)).toEqual({ way: 'native', z: '6', first: false });
  expect(wayOf(b.contentDocument!).way).toBe('clip');
  for (const r of [ra, rb]) {
    expect(r.filter((x) => x.over > 0).map((x) => x.s)).toEqual([]);
    expect(Math.max(...r.map((x) => x.err))).toBeLessThanOrEqual(2);
  }
});

test('content with a z-index between two bars, on the notes: the clip way, the ink over that content and under both bars', async () => {
  const f = await stickyApp(
    '#hd{position:sticky;top:0;height:50px;background:#333;z-index:5}#ft{position:fixed;left:100px;width:200px;bottom:0;height:40px;background:#9ab;z-index:30}#card{position:relative;z-index:20;height:200px}',
    `<div id="hd">Header</div>${rowsOf(4, 'a')}<div id="card">Card</div>${ROWS}<div id="ft">Composer</div>`,
  );
  const d = f.contentDocument!;
  holder(d)(block(210, 1500));
  await raf(f.contentWindow!);
  const r = report('between two bars', await through(f, range(100, 400, 10), ['hd', 'ft'], [210, 1500]));
  // The card at rest: the ink shows over it.
  const w = f.contentWindow!;
  w.scrollTo(0, 150);
  await raf(w);
  await raf(w);
  const card = d.getElementById('card')!.getBoundingClientRect();
  const on = await redIn(f, 60, card.top + 10, 100, 40);
  expect(wayOf(d).way).toBe('clip');
  expect(r.filter((x) => x.over > 0).map((x) => x.s)).toEqual([]);
  expect(Math.max(...r.map((x) => x.err))).toBeLessThanOrEqual(2);
  expect(on, 'ink shown on the card').toBeGreaterThan(100);
});

test('a dialog, a popover and a fixed panel of the app over the notes: the ink under each, on both ways', async () => {
  const out: Record<string, number[]> = {};
  for (const wv of WAYS) {
    const f = await stickyApp(
      `#hd{position:sticky;top:0;height:50px;background:#333${wv.z(0)}}dialog,[popover]{margin:0;left:60px;top:120px;width:120px;height:60px;border:0;padding:0;background:#fff}::backdrop{background:transparent}#pn{position:fixed;left:60px;top:200px;width:120px;height:60px;background:#fff;z-index:100}#pn.off{display:none}`,
      `<div id="hd">Header</div>${ROWS}<dialog id="dl">Dialog</dialog><div id="pp" popover="manual">Popover</div><div id="pn" class="off">Panel</div>${wv.more(CASES[0]!)}`,
    );
    const w = f.contentWindow!;
    const d = f.contentDocument!;
    holder(d)(block(60, 1500));
    w.scrollTo(0, 100);
    await raf(w);
    await raf(w);
    const inside = async (id: string) => {
      const r = d.getElementById(id)!.getBoundingClientRect();
      return redIn(f, r.left + 4, r.top + 4, r.width - 8, r.height - 8);
    };
    (d.getElementById('dl') as HTMLDialogElement).showModal();
    await raf(w);
    const dl = await inside('dl');
    (d.getElementById('dl') as HTMLDialogElement).close();
    (d.getElementById('pp') as HTMLElement & { showPopover(): void }).showPopover();
    await raf(w);
    const pp = await inside('pp');
    d.getElementById('pn')!.classList.remove('off');
    await raf(w);
    await raf(w);
    const pn = await inside('pn');
    // Beside them the ink shows.
    const beside = await redIn(f, 200, 120, 30, 60);
    out[`${wv.name}: ${wayOf(d).way}`] = [dl, pp, pn, beside];
    f.remove();
  }
  console.log(`over the notes, red inside [dialog, popover, fixed panel, beside]: ${JSON.stringify(out)}`);
  for (const [k, [dl, pp, pn, beside]] of Object.entries(out)) {
    expect(dl, `${k}: ink in the dialog`).toBe(0);
    expect(pp, `${k}: ink in the popover`).toBe(0);
    if (k.endsWith('native')) expect(pn, `${k}: ink in the fixed panel`).toBe(0);
    expect(beside, `${k}: ink beside them`).toBeGreaterThan(100);
  }
});

test('a note written on a bar is drawn in the bar and moves with it, on both ways of the notes on the content', async () => {
  const gaps: Record<string, number[]> = {};
  for (const wv of WAYS) {
    document.body.innerHTML =
      `<style>#hd{position:sticky;top:0;height:50px;background:#333${wv.z(0)}}</style><div id="hd"></div>` +
      `<div style="height:3000px">${ROWS}</div>${wv.more(CASES[0]!)}`;
    scrollTo(0, 0);
    const hd = document.getElementById('hd')!;
    const h = hd.getBoundingClientRect();
    const pts = Array.from({ length: 10 }, (_, i) => ({ x: h.left + 20 + i * 15, y: h.top + 25 }));
    const e = scrollerAt(pts[5]!, pts);
    expect(e, 'the stroke is on the header').toBeDefined();
    const roots = rootsOf(window);
    const onBar = holder(document);
    onBar({
      v: 1,
      b: 'multiply',
      e: e!,
      g: [[0, `translate(${h.left + 20} ${h.top + scrollY + 15})`, [RED, 'M0 0L150 0L150 20L0 20Z']]],
    });
    // Holders of the turns before put their boxes back on this page: this one's are read.
    const n0 = roots.length;
    const onContent = holder(document);
    onContent(block(350, 1500));
    const mine = roots[n0]!.host;
    await raf(window);
    const p = roots
      .flatMap((r) => [...r.querySelectorAll('path')])
      .find((x) => x.getAttribute('fill') === RED)!;
    const gap: number[] = [];
    for (let i = 0; i < 30; i++) {
      await raf(window);
      scrollBy(0, 12);
      await raf(window);
      gap.push(Math.round((p.getBoundingClientRect().top - hd.getBoundingClientRect().top) * 10) / 10);
    }
    gaps[`${wv.name}: ${wayOf(document, mine).way}`] = [...new Set(gap)];
    scrollTo(0, 0);
    onBar({ v: 2, b: 'multiply', g: [] });
    onContent({ v: 2, b: 'multiply', g: [] });
    for (const x of [...document.documentElement.children]) if (x.localName.endsWith('-held')) x.remove();
  }
  console.log(`note on the header, ink top less header top: ${JSON.stringify(gaps)}`);
  expect(Object.keys(gaps).map((k) => k.split(': ')[1])).toEqual(['native', 'native', 'clip']);
  for (const g of Object.values(gaps)) expect(g).toEqual([15]);
});
