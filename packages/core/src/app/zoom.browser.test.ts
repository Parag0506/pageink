// The bar and what hangs off it on a pinch zoomed page: on the screen, at the size it has on an
// unzoomed page, and a tap at a button's middle on the screen lands on that button. The zoomed
// page is the stand-in in src/testkit.ts.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { unzoom, zoomModel, zoomTo } from '../testkit';
import {
  articleHtml,
  closeAll,
  frame,
  line,
  openViewer,
  type Rig,
  setPage,
  settle,
  stroke,
  tap,
  until,
} from './testkit';

beforeAll(async () => {
  await page.viewport(900, 800);
});
afterAll(async () => {
  await page.viewport(414, 896);
});
afterEach(async () => {
  closeAll();
  unzoom();
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('style');
  scrollTo(0, 0);
  await frame();
});

const ui = (rig: Rig) => rig.v!.layer.ui.querySelector('.iu') as HTMLElement;
const q = (rig: Rig, sel: string) => ui(rig).querySelector(sel) as HTMLElement;
const rect = (rig: Rig, sel: string) => q(rig, sel).getBoundingClientRect();

/** The visual viewport in client coordinates: in Safari its corner is the client origin. */
const screen = () => {
  const v = visualViewport!;
  return { w: v.width, h: v.height, s: v.scale };
};

/** Inside the visual viewport, within half a pixel. */
const inside = (r: DOMRect) => {
  const v = screen();
  return r.left >= -0.5 && r.top >= -0.5 && r.right <= v.w + 0.5 && r.bottom <= v.h + 0.5;
};

const fmt = (r: DOMRect) =>
  `${r.left.toFixed(1)},${r.top.toFixed(1)} ${r.width.toFixed(1)}x${r.height.toFixed(1)}`;

/** The visible buttons of the bar. */
const buttons = (rig: Rig) =>
  [...ui(rig).querySelectorAll<HTMLButtonElement>('.bar > button')].filter((b) => b.getClientRects().length);

/** Every button is what the screen has at its middle. */
function hitsEach(rig: Rig, list: HTMLElement[]): void {
  const root = rig.v!.layer.root;
  for (const b of list) {
    const r = b.getBoundingClientRect();
    const at = root.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    expect(at?.closest('button'), `${b.getAttribute('aria-label')} at ${fmt(r)}`).toBe(b);
  }
}

async function open(): Promise<Rig> {
  setPage(articleHtml(30));
  zoomModel();
  const rig = await openViewer();
  await rig.cmd();
  await settle();
  await until(() => !ui(rig).classList.contains('hid') && rect(rig, '.bar').width > 0, 'the bar');
  return rig;
}

/** The bar's box at no zoom, and its gap to the bottom of the screen. */
function unzoomed(rig: Rig) {
  const r = rect(rig, '.bar');
  return {
    w: r.width,
    h: r.height,
    gap: document.documentElement.clientHeight - r.bottom,
    mid: r.left + r.width / 2,
  };
}

const CASES: [number, number, number][] = [
  [1.5, 0, 120],
  [2, 0, 400],
  [2, 300, 250],
  [3, 120, 520],
];

describe('the bar on a pinch zoomed page', () => {
  test.each(CASES)(
    'at scale %s with the visual viewport at %s, %s, it is on the screen at its own size',
    async (s, l, t) => {
      const rig = await open();
      const a = unzoomed(rig);
      zoomTo(s, l, t);
      await frame();
      const b = rect(rig, '.bar');
      expect(inside(b), `bar at ${fmt(b)} on a screen of ${screen().w}x${screen().h}`).toBe(true);
      // The same size on the screen: CSS px times the zoom.
      expect(Math.abs(b.width * s - a.w)).toBeLessThan(1.5);
      expect(Math.abs(b.height * s - a.h)).toBeLessThan(1.5);
      expect(Math.abs((screen().h - b.bottom) * s - a.gap)).toBeLessThan(1.5);
      expect(Math.abs((b.left + b.width / 2) * s - a.mid)).toBeLessThan(1.5);
      hitsEach(rig, buttons(rig));
    },
  );

  test('a tap on Draw while zoomed turns drawing on and off', async () => {
    const rig = await open();
    zoomTo(2, 200, 400);
    await frame();
    const was = rig.v!.state().draw;
    const r = rect(rig, '.bar > .draw');
    await tap(r.left + r.width / 2, r.top + r.height / 2);
    await until(() => rig.v!.state().draw === !was, 'drawing switched');
    await tap(r.left + r.width / 2, r.top + r.height / 2);
    await until(() => rig.v!.state().draw === was, 'drawing switched back');
  });

  test('the menu opens on the screen and its items are where they show', async () => {
    const rig = await open();
    zoomTo(2.5, 100, 450);
    await frame();
    const m = rect(rig, '.bar > button[aria-label=More]');
    await tap(m.left + m.width / 2, m.top + m.height / 2);
    await until(() => !q(rig, '.menu').hidden, 'the menu');
    const r = rect(rig, '.menu');
    expect(inside(r), `menu at ${fmt(r)}`).toBe(true);
    hitsEach(
      rig,
      [...q(rig, '.menu').querySelectorAll<HTMLElement>('button')].filter((b) => b.getClientRects().length),
    );
  });

  test('the tray and the placing banner sit on the screen', async () => {
    const rig = await open();
    zoomTo(2, 300, 300);
    await frame();
    for (const sel of ['.tray', '.ban']) {
      const el = q(rig, sel);
      el.hidden = false;
      const r = el.getBoundingClientRect();
      expect(inside(r), `${sel} at ${fmt(r)}`).toBe(true);
      el.hidden = true;
    }
  });

  test('it follows the zoom, a scroll while zoomed, and comes back unzoomed', async () => {
    const rig = await open();
    const a = unzoomed(rig);
    for (const [s, l, t, y] of [
      [2, 0, 300, 0],
      [3, 200, 500, 0],
      [3, 200, 520, 900],
      [1.5, 50, 100, 900],
    ] as const) {
      scrollTo(0, y);
      zoomTo(s, l, t);
      await frame();
      const b = rect(rig, '.bar');
      expect(inside(b), `scale ${s} at ${l},${t}, scrolled ${y}: bar at ${fmt(b)}`).toBe(true);
      expect(Math.abs(b.width * s - a.w)).toBeLessThan(1.5);
      hitsEach(rig, buttons(rig));
    }
    scrollTo(0, 0);
    zoomTo(1, 0, 0);
    await frame();
    expect(rig.v!.layer.ui.getAttribute('style') ?? '').toBe('');
    const b = rect(rig, '.bar');
    expect(Math.abs(b.width - a.w)).toBeLessThan(0.5);
    expect(Math.abs(document.documentElement.clientHeight - b.bottom - a.gap)).toBeLessThan(0.5);
  });

  test('the grip drags the bar to another edge while zoomed', async () => {
    const rig = await open();
    zoomTo(2, 100, 300);
    await frame();
    const g = rect(rig, '.grip');
    const v = screen();
    await stroke(line([g.left + g.width / 2, g.top + g.height / 2], [v.w / 2, 8], 8), 'mouse');
    await until(() => ui(rig).getAttribute('data-edge') === 'top', 'the bar on the top edge');
    const b = rect(rig, '.bar');
    expect(inside(b), `bar at ${fmt(b)}`).toBe(true);
    expect(b.top).toBeLessThan(v.h / 4);
  });
});
