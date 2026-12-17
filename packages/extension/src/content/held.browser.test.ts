/**
 * The ink an app frame draws on its own content for the top page (./held.ts). Measured in each
 * animation frame of a scripted scroll and of a smooth scroll, the ink stays on its row: the
 * browser moves it with the content. It goes over the app's sticky header, as ink on a page goes
 * over a page's own sticky bar. A strict policy on inline styles does not stop it, and it comes
 * back when the app takes it away or a script writes a new document.
 */

import type { Held } from 'pageink-core/types';
import { afterEach, expect, type TestContext, test, vi } from 'vitest';
import { busy, shown, track as trackWork, until } from '../../../core/src/testkit';
import { drawHeld, holder } from './held';
import { scrollerAt } from './here';

afterEach(() => {
  if (unread.length)
    console.log(`pictures taken again, the app's content not readable: ${unread.splice(0).join('; ')}`);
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

const GREEN = '#00b000';
const PURPLE = '#b000e0';
const green = ([r, g, b]: number[]) => g! > 115 && r! < 90 && b! < 90;
const purple = ([r, g, b]: number[]) => r! > 110 && g! < 90 && b! > 140;
const cell = 6;
const code = (n: number, bits: number) => [
  GREEN,
  ...Array.from({ length: bits }, (_, i) => ((n >> i) & 1 ? PURPLE : GREEN)),
];

// The content ruler has a numbered mark every 64 px. It is painted in the scrolling background.
const RULER_X = 344;
const RULER_STEP = 64;
const RULER_HEIGHT = 16;
const RULER = encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="36" height="2048">${Array.from({ length: 32 }, (_, i) =>
    code(i, 5)
      .map(
        (fill, j) =>
          `<rect x="${j * cell}" y="${i * RULER_STEP}" width="${cell}" height="${RULER_HEIGHT}" fill="${fill}"/>`,
      )
      .join(''),
  ).join('')}</svg>`,
);

const BLUE_BAR = '#0080f0';
const GOLD_BAR = '#e0b000';
const blueBar = ([r, g, b]: number[]) => r! < 80 && g! > 85 && b! > 180;
const goldBar = ([r, g, b]: number[]) => r! > 170 && g! > 125 && b! < 80;
const barStripe = (x: number, color: string) =>
  `linear-gradient(90deg,transparent ${x - 8}px,${color} ${x - 8}px ${x + 8}px,transparent ${x + 8}px)`;
const PICTURE_REFS =
  `body,#list{background-image:url("data:image/svg+xml,${RULER}");background-repeat:no-repeat;background-position:${RULER_X}px 0}#list{background-color:white;background-attachment:local}` +
  `#hd,#fb,#sb,#b1,#lh{background-image:${barStripe(320, BLUE_BAR)}}` +
  `#b2{background-image:${barStripe(320, GOLD_BAR)}}#ft{background-image:${barStripe(180, BLUE_BAR)}}`;

/** An app frame 400 by 300 on white, with this body and style. */
async function stickyApp(style: string, body: string): Promise<HTMLIFrameElement> {
  const f = document.createElement('iframe');
  f.style.cssText = 'width:400px;height:300px;border:0;display:block';
  const loaded = new Promise((r) => f.addEventListener('load', r, { once: true }));
  f.srcdoc = `<!doctype html><style>html,body{margin:0;background:#fff}.row{height:40px}${style}${PICTURE_REFS}</style>${body}`;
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

type Pixels = Awaited<ReturnType<typeof shown>>;
type Band = [top: number, bottom: number];

/** The blue of the fling strokes, told apart from the bars' lighter blue. */
const blueInk = ([r, g, b]: number[]) => b! > 170 && r! < 90 && g! < 90;
const dark = (c: number[]) => Math.max(...c) < 100;

/** Red ink never reaches this column: the block ends at x 240 and the first reference is at 272. */
const RED_CLEAR_X = 256;

/**
 * Ink moved across onto the app's references would spoil them, and the picture would then be left
 * out as unreadable. So this is checked first, and a fault here fails the test: no red at x 256,
 * between the block and the first reference; and in a fling, each blue stroke still ends in white
 * before its row's mark (x 300 to 304), read along the stroke's own line, so a picture that places
 * the whole frame a few px off across (WebKit) is not taken for it. Ink over a mark multiplies to
 * near black there. A line with no mark beside it (content not painted yet) is left to the
 * references, and so is a line across a bar (its stripe at x 320): ink over a bar is ink off its
 * row, which the fling counts, and the bar's own grey would read as ink here.
 */
const expectInkClear = (at: Pixels, fling: boolean, gaps?: number[]) => {
  expect(bands(at, RED_CLEAR_X, isRed), `red ink at x ${RED_CLEAR_X}, right of the block`).toEqual([]);
  if (!fling) return;
  for (const [t, b] of bands(at, 275, blueInk)) {
    if (b - t < 4) continue;
    const y = Math.floor((t + b) / 2);
    if (blueBar(at(320, y)) || goldBar(at(320, y))) continue;
    let x = 275;
    while (x < 400 && blueInk(at(x, y))) x++;
    let m = x;
    while (m < x + 24 && !green(at(m, y))) m++;
    let ink = 0;
    for (let i = x; i < m; i++) if (dark(at(i, y))) ink++;
    if (m === x + 24 && !ink) continue;
    gaps?.push(m - x);
    expect(
      { gap: m - x, dark: ink },
      `white between the blue stroke and its row's mark at y ${y} (from x ${x})`,
    ).toEqual({ gap: Math.max(m - x, 2), dark: 0 });
  }
};

const bands = (at: Pixels, x: number, color: (c: number[]) => boolean): Band[] => {
  const out: Band[] = [];
  for (let y = 0; y < 300; y++) {
    if (!color(at(x, y))) continue;
    const last = out.at(-1);
    if (last?.[1] === y) last[1]++;
    else out.push([y, y + 1]);
  }
  return out;
};

const readCode = (at: Pixels, x: number, y: number, bits: number): number => {
  // The cells are read from the mark's own left edge in the picture: WebKit's pictures can place
  // the frame's content a few px off across, which put the last cell's middle on its edge.
  let left = x - cell;
  while (left < x + cell && !green(at(left, y))) left++;
  let n = 0;
  for (let i = 0; i < bits; i++) {
    const color = at(left + (i + 1.5) * cell, y);
    if (purple(color)) n |= 1 << i;
    else expect(green(color), `colour of bit ${i} at row ${y}`).toBe(true);
  }
  return n;
};

const picturedScroll = (at: Pixels): number => {
  const marks = bands(at, RULER_X + cell / 2, green).filter(
    ([t, b]) => t > 0 && b < 300 && Math.abs(b - t - RULER_HEIGHT) <= 1,
  );
  expect(marks.length, 'complete content ruler marks in the picture').toBeGreaterThan(0);
  const offsets = marks.map(([t, b]) => readCode(at, RULER_X, (t + b) / 2, 5) * RULER_STEP - t);
  expect(Math.max(...offsets) - Math.min(...offsets), 'content ruler marks agree').toBeLessThanOrEqual(1);
  return offsets[0]!;
};

const barName = (id: string) => (id === 'ft' ? 'fixed footer #ft' : `bar #${id}`);

const pictureBar = (at: Pixels, id: string) => {
  // The footer spans x 100 to 300. The other bars span the frame or its list.
  const footer = id === 'ft';
  const parts = bands(at, footer ? 280 : 320, id === 'b2' ? goldBar : blueBar);
  expect(parts.length, `contiguous bar reference for #${id}`).toBeLessThanOrEqual(1);
  const band = parts[0];
  return (
    band && {
      name: barName(id),
      top: band[0],
      bottom: band[1],
      left: footer ? 100 : 0,
      right: footer ? 300 : 400,
    }
  );
};

/**
 * The app frame's part of a picture of the page. WebKit's screencast now and then sends a picture
 * at a lower resolution than asked for (225 to 407 px wide for 414): its marks and cells are then
 * blurred past reading. Such a picture is taken again before anything in it is read, at most nine
 * more times, and counted in `unread`.
 */
async function appPicture(f: HTMLIFrameElement, keep?: (jpeg: Uint8Array) => void): Promise<Pixels> {
  const { left, top } = f.getBoundingClientRect();
  for (let k = 0; ; k++) {
    let scale = 1;
    const at = await shown((jpeg, s) => {
      scale = s;
      keep?.(jpeg);
    });
    if (scale > 0.99) return (x, y) => at(left + x, top + y);
    expect(k, `pictures at a lower resolution than asked for, the last at ${scale}`).toBeLessThan(9);
    unread.push(`a picture at ${scale.toFixed(3)} of the page's resolution`);
  }
}

interface PictureError {
  scroll: number;
  over: number;
  err: number;
  errors: Record<string, number>;
  barOver: Record<string, number>;
}

/** Pictures taken again because the app's own content in them did not agree with itself. */
const unread: string[] = [];

/**
 * Compare the ink, content ruler and bar references in one picture. A picture in which the app's
 * own references cannot be read (WebKit and Firefox now and then send a picture with the app's
 * content not painted yet, or at another scale) says nothing of the ink: it is taken again, at
 * most three more times, and counted in `unread`. Only the references decide this, never the ink.
 */
async function asShown(f: HTMLIFrameElement, bars: string[], ink: [number, number]): Promise<PictureError> {
  let at!: Pixels;
  let scroll!: number;
  let rs!: NonNullable<ReturnType<typeof pictureBar>>[];
  for (let k = 0; ; k++) {
    // A picture that cannot be taken is an error, never an unreadable picture.
    at = await appPicture(f);
    expectInkClear(at, false);
    try {
      scroll = picturedScroll(at);
      rs = bars.flatMap((id) => pictureBar(at, id) ?? []);
      break;
    } catch (error) {
      if (k === 3) throw error;
      unread.push(String(error).split('\n')[0]!.slice(0, 100));
    }
  }
  const empty = Object.fromEntries(bars.map((id) => [barName(id), 0]));
  const barOver = { ...empty };
  let over = 0;
  for (const r of rs) {
    let count = 0;
    for (let j = r.top + 1; j < r.bottom; j += 2)
      for (let i = r.left + 1; i < r.right; i += 2) if (isRed(at(i, j))) count++;
    barOver[r.name] = count;
    over += count;
  }
  let err = 0;
  const errors: Record<string, number> = { 'ink leading edge': 0, 'ink trailing edge': 0, ...empty };
  const start = ink[0] - scroll;
  const end = ink[1] - scroll;
  const inkEdges: [number, string][] = [
    [start, 'ink leading edge'],
    [end, 'ink trailing edge'],
  ];
  const edges: [number, string][] = [
    ...inkEdges,
    ...rs.flatMap((r): [number, string][] => [
      [r.top, r.name],
      [r.bottom, r.name],
    ]),
  ];
  for (let j = 0; j < 300; j++) {
    const y = j + 0.5;
    if (edges.some(([x]) => Math.abs(y - x) <= 2)) continue;
    const bar = rs.find((r) => y > r.top && y < r.bottom);
    const inInk = y > start && y < end;
    if ((inInk && !bar) === isRed(at(140, y))) continue;
    const nearest = (inInk ? edges : inkEdges).reduce((a, b) =>
      Math.abs(y - a[0]) <= Math.abs(y - b[0]) ? a : b,
    );
    const name = inInk && bar ? bar.name : nearest[1];
    errors[name] = errors[name]! + 1;
    err++;
  }
  return { scroll, over, err, errors, barOver };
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
  const out: (PictureError & { s: number; way?: string })[] = [];
  try {
    for (const s of steps) {
      if (el) el.scrollTop = s;
      else w.scrollTo(0, s);
      step?.(s);
      await raf(w);
      await raf(w);
      const way = el ? undefined : wayOf(d).way;
      out.push({ s, way, ...(await asShown(f, bars, ink)) });
    }
  } finally {
    stop();
  }
  return out;
}

const report = <T extends { s: number; over: number; err: number } & Partial<PictureError>>(
  name: string,
  r: T[],
) => {
  console.log(
    `${name}: steps with ink over a bar ${r.filter((x) => x.over > 0).length} of ${r.length}, most samples over ${Math.max(...r.map((x) => x.over))}; cut-out error per step, px ${JSON.stringify(r.map((x) => x.err))}`,
  );
  const wrong = r.filter((x) => (x.err || x.over) && x.errors);
  if (wrong.length)
    console.log(
      JSON.stringify(wrong.map(({ s, scroll, errors, barOver }) => ({ s, scroll, errors, barOver }))),
    );
  return r;
};

const expectCut = (r: PictureError[]) => {
  const errors = r.filter((x) => x.err > 0).map(({ scroll, errors }) => ({ scroll, errors }));
  expect(
    Math.max(...r.map((x) => x.err)),
    `ink and bar errors by pictured scroll: ${JSON.stringify(errors)}`,
  ).toBeLessThanOrEqual(2);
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
  expectCut(r);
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
  expectCut(r);
});

test('a sticky bar in a section is let go at the section end, and comes back from the top: cut out where it is', async () => {
  const rows = (n: number, p: string) =>
    Array.from({ length: n }, (_, i) => `<div class="row" id="${p}${i}">${p} ${i}</div>`).join('');
  const f = await stickyApp(
    '#sb{position:sticky;top:0;height:50px;background:#333}',
    `<div style="height:100px">Intro</div><section><div id="sb">Section bar</div>${rows(20, 's')}</section>${rows(40, 'n')}`,
  );
  const w = f.contentWindow!;
  trackWork(w as Window & typeof globalThis);
  w.scrollTo(0, 600);
  await raf(w);
  holder(f.contentDocument!)(block(100, 2000));
  await raf(w);
  await raf(w);
  const down = report('section, down', await through(f, range(600, 1100, 10), ['sb'], [100, 2000]));
  // Let the holder read the bars at rest, out of sight, then back up through the end.
  await holderIdle(w);
  const up = report('section, up', await through(f, range(1100, 600, -10), ['sb'], [100, 2000]));
  const all = [...down, ...up];
  expect(
    all.filter((x) => x.over > 0).map((x) => x.s),
    'steps with ink over the bar',
  ).toEqual([]);
  expectCut(all);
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
  expectCut(r);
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
      expectCut(r);
    });

/** WebKit and Firefox, where the scroll can be moved in a frame before the timeline that follows it. */
const LATE_CUT = !/Chrom(e|ium)\//.test(navigator.userAgent);

/** Rows 2, 5, 8 and so on to 38, each with a distinct mark beside the blue stroke. */
const MARKED = Array.from({ length: 13 }, (_, i) => 2 + 3 * i);
const MARK_X = 304;
const MARK = MARKED.map((row, i) => {
  const stripes = code(i, 4).map(
    (color, j) => `${color} ${MARK_X + j * cell}px ${MARK_X + (j + 1) * cell}px`,
  );
  return `#r${row}{background-image:linear-gradient(90deg,transparent ${MARK_X}px,${stripes.join(',')},transparent ${MARK_X + 5 * cell}px)}`;
}).join('');
const rowTop = (i: number) => 350 + 40 * (i - 1);

// This mark, at the left edge, stays clear of the bar probes, the ruler, the row marks and the ink,
// so a code's cells are never read into it. Its colour follows the hosts: gold while they are there
// at any other level (by the z-index of the bars, under a bar that is not stuck yet), none without
// them.
const FLING_WAY =
  `#way{position:fixed;left:0;top:144px;width:8px;height:12px;pointer-events:none;z-index:${MAXZ}}` +
  `html:has(> ink-held) #way{background:${GOLD_BAR}}` +
  `html:has(> ink-held[style*="z-index: 9 !important"]) #way{background:${BLUE_BAR}}` +
  `html:has(> ink-held ~ body) #way{background:${PURPLE}}` +
  `html:has(> ink-held[style*="z-index: ${MAXZ} !important"]) #way{background:${GREEN}}`;

const picturedWay = (at: Pixels): string => {
  const c = at(4, 150);
  if (green(c)) return `clip${MAXZ}`;
  if (purple(c)) return 'native0';
  if (blueBar(c)) return 'native9';
  if (goldBar(c)) return 'other';
  // Its colour comes from the product's hosts: with none it shows the page, and the frame is kept
  // to fail the test, not left out as unreadable. The colour seen is kept for the report.
  return `unknown ${c.map(Math.round).join(',')}`;
};

/** The red block, and on each marked row a blue stroke 50 by 20, 5 px below the top. */
const flingInk = (c: Case): Held => {
  const drawing = block(...c.ink);
  for (const row of MARKED)
    drawing.g.push([0, `translate(250 ${rowTop(row) + 5})`, ['#0000e0', 'M0 0L50 0L50 20L0 20Z']]);
  return drawing;
};

interface FlingFrame {
  s: number;
  way: string;
  over: number;
  err: number;
  off: number | null;
  hid: number;
  jpeg?: Uint8Array;
}

const readFling = (at: Pixels): FlingFrame => {
  const s = picturedScroll(at);
  const way = picturedWay(at);
  const header = pictureBar(at, 'hd');
  const ht = Math.max(0, 300 - s);
  const hb = Math.min(300, ht + 50);
  expect(
    Math.abs((header?.top ?? 300) - ht),
    'header band starts at the pictured scroll',
  ).toBeLessThanOrEqual(2);
  expect(
    Math.abs((header?.bottom ?? 300) - hb),
    'header band ends at the pictured scroll',
  ).toBeLessThanOrEqual(2);

  // Validate the visible rows against the ruler, including marks clipped at the viewport or bar.
  const bottom = header?.bottom ?? 0;
  const expected = MARKED.map((row) => {
    const y = rowTop(row) - s;
    return { top: Math.max(0, bottom, y), end: Math.min(300, y + 40) };
  });
  const marks = bands(at, MARK_X + cell / 2, green).filter(([t, b]) => b - t > 2);
  const seen = new Set<number>();
  const strokes = bands(at, 275, blueInk);
  let off: number | null = null;
  let hid = 0;
  for (const [t, b] of marks) {
    const i = readCode(at, MARK_X, (t + b) / 2, 4);
    const mark = expected[i];
    expect(mark, `known row code ${i} at scroll ${s}`).toBeDefined();
    expect(seen.has(i), `one visible mark for row ${MARKED[i]} at scroll ${s}`).toBe(false);
    seen.add(i);
    expect(Math.abs(t - mark!.top), `top of row ${MARKED[i]}'s mark at scroll ${s}`).toBeLessThanOrEqual(2);
    expect(Math.abs(b - mark!.end), `bottom of row ${MARKED[i]}'s mark at scroll ${s}`).toBeLessThanOrEqual(
      2,
    );
    if (b - t > 30 && t > bottom + 3 && b < 298) {
      // Marks are 120 px apart. The 45 px window binds a blue run to just one coded row. The
      // stroke's middle against the mark's: both bands end past their last row, so a stroke 5 to
      // 25 px into a 40 px mark has its middle 5 px above the mark's.
      const stroke = strokes.find(([start]) => Math.abs(start - (t + 5)) <= 45);
      if (stroke) off = Math.max(off ?? 0, Math.abs((stroke[0] + stroke[1]) / 2 - ((t + b) / 2 - 5)));
      else hid++;
    }
  }
  for (const [i, { top, end }] of expected.entries())
    if (end - top > 4) expect(seen.has(i), `visible mark for row ${MARKED[i]} at scroll ${s}`).toBe(true);

  let over = 0;
  let err = 0;
  if (header) {
    for (let y = header.top + 2.5; y < header.bottom - 2.5; y++) if (isRed(at(140, y))) over++;
    for (let y = header.bottom + 2.5; y < Math.min(header.bottom + 12.5, 298); y++)
      if (!isRed(at(140, y))) err++;
  }
  return { s, way, over, err, off, hid };
};

/**
 * Samples the pictures shown during each fling, and keeps the first suspect picture. A picture in
 * which the app's own content does not agree with itself (Firefox shows a fling before it has
 * painted the content there: blank or shifted rows, the header off the ruler) cannot be read for
 * the ink: it is counted in `bad`, with its first picture kept, and left out.
 */
async function fling(
  f: HTMLIFrameElement,
  n: number,
  annotate: TestContext['annotate'],
): Promise<FlingFrame[] & { bad: string[]; gaps: number[] }> {
  const w = f.contentWindow!;
  const out = Object.assign([] as FlingFrame[], { bad: [] as string[], gaps: [] as number[] });
  let kept = false;
  for (let k = 0; k < n; k++)
    for (const top of [900, 0]) {
      w.scrollTo({ top, behavior: 'smooth' });
      for (let i = 0; i < 40 && (w.scrollY !== top || i < 3); i++) {
        let jpeg: Uint8Array | undefined;
        // A picture that cannot be taken is an error, never an unreadable picture.
        const at = await appPicture(f, (bytes) => {
          jpeg = bytes;
        });
        expectInkClear(at, true, out.gaps);
        try {
          const frame = readFling(at);
          if (!kept && (frame.over || frame.hid || (frame.off ?? 0) > 1)) {
            frame.jpeg = jpeg;
            kept = true;
          }
          out.push(frame);
        } catch (error) {
          if (!out.bad.length && jpeg)
            await annotate('Invalid fling reference', { body: jpeg, contentType: 'image/jpeg' });
          out.bad.push(String(error).split('\n')[0]!.slice(0, 120));
        }
      }
    }
  expect(
    out
      .filter((x) => x.way.startsWith('unknown'))
      .map(
        (x) => `${x.s}: ${x.way}; strokes off ${x.off} px, hidden ${x.hid}, red over the header ${x.over}`,
      ),
    'frames shown with no way of the holder (its hosts gone)',
  ).toEqual([]);
  const gaps: Record<number, number> = {};
  for (const g of out.gaps) gaps[g] = (gaps[g] ?? 0) + 1;
  console.log(`fling: px of white between a stroke and its mark, lines per width ${JSON.stringify(gaps)}`);
  return out;
}

const attachFling = async (out: FlingFrame[], annotate: TestContext['annotate']) => {
  const frame = out.find((x) => x.jpeg);
  if (frame)
    await annotate(`Fling at pictured scroll ${frame.s}, ${frame.way}`, {
      body: frame.jpeg,
      contentType: 'image/jpeg',
    });
};

test('a fling down past a header that sticks after 300 px, and back to the top: no ink over it in any frame shown', async ({
  annotate,
}) => {
  const c = CASES[0]!;
  const f = await stickyApp(c.css(() => '') + MARK + FLING_WAY, `${c.body}<div id="way"></div>`);
  holder(f.contentDocument!)(flingInk(c));
  await raf(f.contentWindow!);
  const out = await fling(f, 1, annotate);
  await attachFling(out, annotate);
  report('fling', out);
  expect(
    out.bad.length,
    `pictures the app's content did not agree in: ${out.bad.join('; ')}`,
  ).toBeLessThanOrEqual((out.length + out.bad.length) / 4);
  expect(new Set(out.map((x) => x.s)).size, 'frames read at different places').toBeGreaterThan(2);
  expect(
    out.filter((x) => x.over > 0).map((x) => x.s),
    'frames with ink over the header',
  ).toEqual([]);
});

for (const wv of WAYS)
  test(`flings down past a header that sticks after 300 px and back to the top, ${wv.name}: no ink over it in any frame shown, the ink on its row`, async ({
    annotate,
  }) => {
    const c = CASES[0]!;
    const f = await stickyApp(c.css(wv.z) + MARK + FLING_WAY, `${c.body}${wv.more(c)}<div id="way"></div>`);
    holder(f.contentDocument!)(flingInk(c));
    await raf(f.contentWindow!);
    const out = await fling(f, 3, annotate);
    await attachFling(out, annotate);
    report(`fling, ${wv.name}`, out);
    console.log(JSON.stringify(out.map(({ s, way, off, over, hid }) => ({ s, way, off, over, hid }))));
    const offs = out.map((x) => x.off).filter((x): x is number => x !== null);
    const over = out.filter((x) => x.over > 0).map((x) => x.s);
    const hid = out.filter((x) => x.hid > 0).map((x) => x.s);
    console.log(
      `fling, ${wv.name}: the stroke off its row's mark in ${offs.length} frames, most ${Math.max(...offs)} px; frames with ink over the header ${over.length}, with a stroke hidden ${hid.length}, of ${out.length}; pictures left out ${out.bad.length}; ways shown ${JSON.stringify(Object.fromEntries([...new Set(out.map((x) => x.way))].map((k) => [k, out.filter((x) => x.way === k).length])))}`,
    );
    expect(wayOf(f.contentDocument!), 'the way taken').toEqual(wv.want);
    expect(
      out.bad.length,
      `pictures the app's content did not agree in: ${out.bad.join('; ')}`,
    ).toBeLessThanOrEqual((out.length + out.bad.length) / 4);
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
  const shownOut: (PictureError & { way: string })[] = [];
  for (const [el, cl] of [...flips, ...flips]) {
    el.classList.toggle(cl);
    shownOut.push({ ...(await asShown(f, ['hd'], [210, 1500])), way: `${wayOf(d).way}${wayOf(d).z}` });
  }
  console.log(
    `switches: ${k} made, ways ${JSON.stringify([...new Set(ways)])}, ink off its row per frame max ${Math.max(...off).toFixed(2)} px over ${off.length} frames; as shown after each switch ${JSON.stringify(shownOut)}`,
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
    expectCut(r);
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
  expectCut(r);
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
