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
