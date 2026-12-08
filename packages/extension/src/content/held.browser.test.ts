/**
 * The ink an app frame draws on its own content for the top page (./held.ts). Measured in each
 * animation frame of a scripted scroll and of a smooth scroll, the ink stays on its row: the
 * browser moves it with the content. It goes over the app's sticky header, as ink on a page goes
 * over a page's own sticky bar. A strict policy on inline styles does not stop it, and it comes
 * back when the app takes it away or a script writes a new document.
 */

import type { Held } from 'pageink-core/types';
import { afterEach, expect, test } from 'vitest';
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

test('the held ink goes over the app sticky header, and no pointer reaches it', async () => {
  const f = await app();
  const d = f.contentDocument!;
  drawHeld(d, ink(210));
  const w = f.contentWindow!;
  w.scrollTo(0, 200);
  await raf(w);
  const hosts = [...d.documentElement.children].filter((e) => e.localName.endsWith('-held'));
  expect(hosts).toHaveLength(2);
  for (const h of hosts) {
    expect(Number(w.getComputedStyle(h).zIndex)).toBeGreaterThan(10);
    expect(w.getComputedStyle(h).pointerEvents).toBe('none');
  }
  // The highlighter's box blends, under the pen's.
  expect(w.getComputedStyle(hosts[0]!).mixBlendMode).toBe('multiply');
  // Ink at y 10 of the frame lies over the header: the header is still what a pointer finds there.
  expect(d.elementFromPoint(100, 20)?.className).toBe('top');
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
