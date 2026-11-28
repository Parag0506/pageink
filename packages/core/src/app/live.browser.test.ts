// Where the stroke in progress is painted, measured while the pen is still down, against where
// the pen is and against where the finished stroke lands after the lift.
//
// iPad Safari lays out `position: fixed` against the layout viewport, while client
// coordinates (clientX, getBoundingClientRect) are relative to the visual viewport. When the
// page is pinch zoomed the two differ by visualViewport.offsetLeft and offsetTop. The test page
// is a frame, which no engine pinch zooms, so the same mismatch is made here: a translated
// <html> puts the origin of fixed boxes at (-L, -T) in client coordinates, and
// window.visualViewport reports offsets (L, T), a scale and a size as Safari does at that zoom.
// The pen stays inside that visual viewport, as it does on the screen.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { memoryKV } from '../store/memory';
import {
  articleHtml,
  closeAll,
  frame,
  isChromium,
  mouseInput,
  openViewer,
  type Rig,
  setPage,
  settle,
  until,
} from './testkit';

const STEP = 4;

/**
 * A visual viewport that reports a pinch zoom: offsets inside the layout viewport and a scale.
 * Its page position is the window's scroll offset, as in Safari, where the window scrolls with
 * the visual viewport and client coordinates start at its corner.
 */
class Zoom extends EventTarget {
  offsetLeft = 0;
  offsetTop = 0;
  scale = 1;
  onresize = null;
  onscroll = null;
  onscrollend = null;
  get width(): number {
    return document.documentElement.clientWidth / this.scale;
  }
  get height(): number {
    return document.documentElement.clientHeight / this.scale;
  }
  get pageLeft(): number {
    return scrollX;
  }
  get pageTop(): number {
    return scrollY;
  }
}

let zoom: Zoom | null = null;
const realViewport = Object.getOwnPropertyDescriptor(window, 'visualViewport');

/** Install the zoom model. Call before the viewer opens, so everything sees the same viewport. */
function zoomModel(): Zoom {
  const z = new Zoom();
  Object.defineProperty(window, 'visualViewport', { configurable: true, get: () => z });
  zoom = z;
  return z;
}

/** Zoom to `scale` with the visual viewport at (left, top) in the layout viewport. */
function zoomTo(scale: number, left: number, top: number, events = true): void {
  const z = zoom as Zoom;
  z.scale = scale;
  z.offsetLeft = left;
  z.offsetTop = top;
  document.documentElement.style.transform = left || top ? `translate(${-left}px, ${-top}px)` : '';
  if (events) {
    z.dispatchEvent(new Event('resize'));
    z.dispatchEvent(new Event('scroll'));
  }
}

function unzoom(): void {
  if (!zoom) return;
  if (realViewport) Object.defineProperty(window, 'visualViewport', realViewport);
  else delete (window as { visualViewport?: unknown }).visualViewport;
  zoom = null;
}

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const canvasOf = (rig: Rig): HTMLCanvasElement | null =>
  (rig.v?.layer.root.querySelector('canvas') as HTMLCanvasElement | null) ?? null;

/** The painted pixels of the live canvas, as a box in client coordinates. */
function liveBox(rig: Rig): Box | null {
  const c = canvasOf(rig);
  const ctx = c?.getContext('2d');
  if (!c || !ctx) return null;
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < c.height; y++) {
    for (let x = 0; x < c.width; x++) {
      if ((d[(y * c.width + x) * 4 + 3] ?? 0) < 64) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < 0) return null;
  const r = c.getBoundingClientRect();
  const kx = r.width / c.width;
  const ky = r.height / c.height;
  return {
    left: r.left + x0 * kx,
    top: r.top + y0 * ky,
    right: r.left + (x1 + 1) * kx,
    bottom: r.top + (y1 + 1) * ky,
  };
}

/** The box of the pen's path, grown by the half width of the ink. */
function pathBox(pts: [number, number][], pad: number): Box {
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return {
    left: Math.min(...xs) - pad,
    top: Math.min(...ys) - pad,
    right: Math.max(...xs) + pad,
    bottom: Math.max(...ys) + pad,
  };
}

/** True when two boxes agree on every edge within `slack` px. */
function near(a: Box | null, b: Box, slack: number): boolean {
  return (
    !!a &&
    Math.abs(a.left - b.left) <= slack &&
    Math.abs(a.top - b.top) <= slack &&
    Math.abs(a.right - b.right) <= slack &&
    Math.abs(a.bottom - b.bottom) <= slack
  );
}

const fmt = (b: Box | null): string =>
  b ? `${b.left.toFixed(1)},${b.top.toFixed(1)} to ${b.right.toFixed(1)},${b.bottom.toFixed(1)}` : 'nothing';

/**
 * A slanted line of client points, so the ink has a box in both directions. The pen rests at
 * the end, so the browser predicts no points past it.
 */
function path(x: number, y: number, w = 240, h = 60, n = 24): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i <= n; i++) out.push([x + (w * i) / n, y + (h * i) / n]);
  for (let i = 0; i < 4; i++) out.push([x + w, y + h]);
  return out;
}

async function penDown(pts: [number, number][]): Promise<void> {
  const [x0, y0] = pts[0]!;
  await mouseInput('mouseMoved', x0, y0, 'pen', {});
  await mouseInput('mousePressed', x0, y0, 'pen', { force: 0.5, gap: STEP });
  await penMove(pts.slice(1));
}

async function penMove(pts: [number, number][]): Promise<void> {
  for (const [x, y] of pts)
    await mouseInput('mouseMoved', x, y, 'pen', { down: true, force: 0.5, gap: STEP });
}

async function penUp(at: [number, number]): Promise<void> {
  await mouseInput('mouseReleased', at[0], at[1], 'pen', { gap: STEP });
}

const strokeCount = (rig: Rig): number => rig.notes().reduce((n, note) => n + note.strokes.length, 0);

/** Client box of the newest committed stroke: the last path of the note it went into. */
function lastStroke(rig: Rig): Box | null {
  const notes = rig.notes();
  const newest = notes.reduce<{ id: string; t: number } | null>((best, note) => {
    const t = Math.max(...note.strokes.map((s) => s.t));
    return !best || t >= best.t ? { id: note.id, t } : best;
  }, null);
  const root = rig.v?.layer.root;
  if (!newest || !root) return null;
  const note = notes.find((n) => n.id === newest.id)!;
  const paths = [...root.querySelectorAll(`g[data-note="${newest.id}"] path`)];
  if (paths.length < note.strokes.length) return null;
  const r = paths[paths.length - 1]!.getBoundingClientRect();
  return r.width > 0 ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null;
}

/** Half the width of the live pen ink, from the canvas, for the expected box. */
let pad = 0;

/**
 * Write `pts` with the pen and check, before the lift, that the live ink covers the pen's path;
 * after the lift, that the committed stroke is drawn where the live one was.
 */
async function writeAndCheck(rig: Rig, pts: [number, number][], label: string): Promise<void> {
  // The last stroke has left the live canvas, so only this one is measured.
  await until(() => !liveBox(rig), 'a clear live canvas');
  const before = strokeCount(rig);
  await penDown(pts);
  const live = liveBox(rig);
  const want = pathBox(pts, pad);
  expect(near(live, want, 3), `${label}: live ink at ${fmt(live)}, pen at ${fmt(want)}`).toBe(true);
  await penUp(pts[pts.length - 1]!);
  // A stroke soon after another may join its note, so the new stroke is counted, not the notes.
  await until(() => strokeCount(rig) === before + 1, 'the stroke');
  await until(() => !!lastStroke(rig), 'the committed stroke');
  const done = lastStroke(rig)!;
  // Chromium paints a few predicted points past the pen while it is down, as far as its last speed carries.
  expect(
    near(live, done, isChromium ? 5 : 2),
    `${label}: live ink at ${fmt(live)}, committed at ${fmt(done)}`,
  ).toBe(true);
  expect(
    Math.abs((live!.left + live!.right) / 2 - (done.left + done.right) / 2) <= (isChromium ? 3 : 2) &&
      Math.abs((live!.top + live!.bottom) / 2 - (done.top + done.bottom) / 2) <= 2,
    `${label}: centres of live ink ${fmt(live)} and committed ${fmt(done)}`,
  ).toBe(true);
}

/** Measure the half width of the ink on a plain page once. */
async function calibrate(rig: Rig): Promise<void> {
  const pts: [number, number][] = [
    [200, 300],
    [440, 300],
  ];
  await penDown(pts);
  const b = liveBox(rig);
  await penUp(pts[1]!);
  pad = b ? (b.bottom - b.top) / 2 : 2;
}

beforeAll(async () => {
  await page.viewport(900, 800);
});
afterAll(async () => {
  await page.viewport(414, 896);
});

let rig: Rig;

beforeEach(async () => {
  setPage(articleHtml(30));
  window.scrollTo(0, 0);
});

afterEach(async () => {
  closeAll();
  unzoom();
  window.scrollTo(0, 0);
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('style');
  await frame();
});

async function open(): Promise<Rig> {
  rig = await openViewer(memoryKV());
  await rig.cmd();
  await settle();
  if (!pad) {
    await calibrate(rig);
    await settle();
  }
  return rig;
}

describe('live ink sits under the pen', () => {
  test('on a plain page, and the committed stroke lands on it', async () => {
    await open();
    await writeAndCheck(rig, path(200, 360), 'plain');
  });

  test('on a scrolled page', async () => {
    await open();
    window.scrollTo(0, 900);
    await frame();
    await writeAndCheck(rig, path(200, 360), 'scrolled');
  });

  test('on a page that gives <html> a margin and a translation', async () => {
    document.documentElement.style.cssText = 'margin-top:40px;transform:translate(0px, 30px)';
    await open();
    window.scrollTo(0, 600);
    await frame();
    await writeAndCheck(rig, path(200, 360), 'translated html');
  });

  test('after the viewport is resized, as by a rotation', async () => {
    await open();
    await writeAndCheck(rig, path(200, 360), 'before the resize');
    await page.viewport(800, 900);
    await frame();
    await writeAndCheck(rig, path(150, 500), 'after the resize');
    await page.viewport(900, 800);
  });
});

/** A stroke inside the visual viewport at every scale used here: 300 by 266 px at scale 3. */
const inside = (): [number, number][] => path(40, 80, 200, 60);

describe('live ink sits under the pen on a pinch zoomed page', () => {
  test.each([
    [1.5, 0, 120],
    [2, 0, 400],
    [2, 300, 250],
    [3, 120, 520],
  ])('at scale %s with the visual viewport at %s, %s', async (s, l, t) => {
    zoomModel();
    zoomTo(s, l, t);
    await open();
    await writeAndCheck(rig, inside(), `scale ${s} at ${l},${t}`);
  });

  test('when the zoom changes between strokes', async () => {
    zoomModel();
    await open();
    await writeAndCheck(rig, inside(), 'not zoomed');
    zoomTo(2, 0, 300);
    await frame();
    await writeAndCheck(rig, inside(), 'zoomed in');
    zoomTo(3, 200, 450);
    await frame();
    await writeAndCheck(rig, inside(), 'zoomed further');
    zoomTo(1, 0, 0);
    await frame();
    await writeAndCheck(rig, inside(), 'zoomed out');
  });

  test('right after a scroll while zoomed', async () => {
    zoomModel();
    zoomTo(2, 0, 200);
    await open();
    window.scrollTo(0, 700);
    zoomTo(2, 0, 350);
    await frame();
    await writeAndCheck(rig, inside(), 'scrolled while zoomed');
  });

  test('when the visual viewport moves during the stroke', async () => {
    zoomModel();
    zoomTo(2, 0, 200);
    await open();
    const pts = inside();
    const half = Math.floor(pts.length / 2);
    const before = rig.notes().length;
    await penDown(pts.slice(0, half));
    // The browser moves the visual viewport inside the layout viewport while the pen is down.
    zoomTo(2, 40, 260);
    await penMove(pts.slice(half));
    const live = liveBox(rig);
    const want = pathBox(pts, pad);
    expect(near(live, want, 3), `live ink at ${fmt(live)}, pen at ${fmt(want)}`).toBe(true);
    await penUp(pts[pts.length - 1]!);
    await until(() => rig.notes().length === before + 1, 'the note');
  });
});
