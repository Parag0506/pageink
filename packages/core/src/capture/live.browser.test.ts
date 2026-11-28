// How many backing pixels the live canvas gets. A window object stands in for screens this
// test machine does not have: a large desktop screen at device pixel ratio 2, and a zoomed view.
import { afterEach, describe, expect, test } from 'vitest';
import { LiveCanvas } from './live';

let host: HTMLElement | null = null;

afterEach(() => {
  host?.remove();
  host = null;
});

function screen(w: number, h: number, dpr: number, scale = 1): Window {
  const vv = {
    offsetLeft: 0,
    offsetTop: 0,
    width: w / scale,
    height: h / scale,
    scale,
    pageLeft: 0,
    pageTop: 0,
    addEventListener() {},
    removeEventListener() {},
  };
  return {
    devicePixelRatio: dpr,
    innerWidth: w,
    innerHeight: h,
    scrollX: 0,
    scrollY: 0,
    visualViewport: vv,
  } as unknown as Window;
}

function canvasFor(win: Window): HTMLCanvasElement {
  host = document.createElement('div');
  document.body.append(host);
  const live = new LiveCanvas(win, host.attachShadow({ mode: 'open' }));
  live.fit();
  return live.el;
}

describe('backing pixels of the live canvas', () => {
  test('a large screen at zoom 1 keeps the full device pixel ratio', () => {
    // 3440 by 1440 at ratio 2 is about 19.8 million backing pixels, over the cap for the zoom.
    const c = canvasFor(screen(3440, 1440, 2));
    expect([c.width, c.height]).toEqual([6880, 2880]);
  });

  test('a zoom adds pixels only up to the cap, and never goes below the device pixel ratio', () => {
    const c = canvasFor(screen(3440, 1440, 2, 2));
    // The visual viewport is 1720 by 720 CSS px. Ratio 2 at scale 2 would be 4 per CSS px.
    expect(c.width / 1720).toBeGreaterThanOrEqual(2);
    expect(c.width / 1720).toBeLessThan(4);
    expect(c.width * c.height).toBeLessThanOrEqual(16_000_000 + 1720 + 720 + 1);
  });

  test('an iPad sized view at scale 3 gets a backing pixel per device pixel', () => {
    const c = canvasFor(screen(1180, 820, 2, 3));
    expect(c.width).toBe(Math.round(Math.ceil(1180 / 3) * 6));
  });
});
