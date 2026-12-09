/**
 * The ink an app frame draws on its own content for the top page (./held.ts). Measured in each
 * animation frame of a scripted scroll and of a smooth scroll, the ink stays on its row: the
 * browser moves it with the content. It goes over the app's sticky header, as ink on a page goes
 * over a page's own sticky bar. A strict policy on inline styles does not stop it, and it comes
 * back when the app takes it away or a script writes a new document.
 */

import type { Held } from 'pageink-core/types';
import { afterEach, expect, test } from 'vitest';
import { shown } from '../../../core/src/testkit';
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
