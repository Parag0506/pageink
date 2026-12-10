/**
 * Wet ink is the stroke it becomes. The owner saw thick strokes drawn thin while the Pencil moved,
 * and land bold at the lift. Each test here writes a wavy stroke with the pen down, reads the wet
 * ink on the capture layer in every frame, and at the end reads the drawn stroke. In every frame
 * the wet ink is within 1 px as wide as the drawn stroke at the same place, and of its colour, at
 * full strength. In a frame's viewer the widths come from the settings the top page's bar saved.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { realColor } from '../render/theme';
import { memoryKV } from '../store/memory';
import { createStore } from '../store/store';
import { penRadius } from '../strokes/outline';
import type { InkCommands } from '../types';
import { closeAll, frame, mouseInput, openViewer, type Rig, setPage, settle, until } from './testkit';

beforeAll(async () => {
  await page.viewport(900, 800);
});
afterAll(async () => {
  await page.viewport(414, 896);
});
afterEach(() => {
  closeAll();
  document.body.innerHTML = '';
});

/** Pressure of every sample of the test strokes. */
const FORCE = 0.6;

/** A wavy line from x0 to x1 about y: not straight, so it stays a drawing over the words. */
const wave = (x0: number, x1: number, y: number): [number, number][] =>
  Array.from({ length: Math.round((x1 - x0) / 4) + 1 }, (_, i) => [
    x0 + i * 4,
    y + 7 * Math.sin((i * 4) / 26),
  ]);

/** Pixels of a canvas, read in client px. */
function reader(c: HTMLCanvasElement): {
  alpha(x: number, y: number): number;
  rgb(x: number, y: number): number[];
  k: number;
  r: DOMRect;
} {
  const r = c.getBoundingClientRect();
  const k = c.width / r.width;
  const data = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
  const at = (x: number, y: number) =>
    (Math.floor((y - r.top) * k) * c.width + Math.floor((x - r.left) * k)) * 4;
  return {
    alpha: (x, y) => data[at(x, y) + 3] ?? 0,
    rgb: (x, y) => [data[at(x, y)]!, data[at(x, y) + 1]!, data[at(x, y) + 2]!],
    k,
    r,
  };
}

/** How far ink reaches up and down a column of client x, CSS px: from the first inked row to the last. */
function across(read: ReturnType<typeof reader>, x: number, y0: number, y1: number): number {
  let top = -1;
  let bottom = -1;
  for (let y = y0; y <= y1; y += 1 / read.k) {
    if (read.alpha(x, y) > 127) {
      if (top < 0) top = y;
      bottom = y;
    }
  }
  return top < 0 ? 0 : bottom - top + 1 / read.k;
}

/** The drawn stroke as pixels: its path, filled on a canvas as the screen shows it. */
function drawnCanvas(rig: Rig): HTMLCanvasElement {
  const p = rig.v!.layer.root.querySelector<SVGPathElement>('path[data-stroke]')!;
  const m = p.getScreenCTM()!;
  const c = document.createElement('canvas');
  const k = 2;
  c.width = innerWidth * k;
  c.height = innerHeight * k;
  c.style.cssText = `position:fixed;left:0;top:0;width:${innerWidth}px;height:${innerHeight}px;visibility:hidden`;
  document.body.append(c);
  const g = c.getContext('2d')!;
  g.setTransform(m.a * k, m.b * k, m.c * k, m.d * k, m.e * k, m.f * k);
  g.fill(new Path2D(p.getAttribute('d')!));
  return c;
}

const wetCanvas = (rig: Rig) => rig.v!.layer.root.querySelector('canvas') as HTMLCanvasElement;

/**
 * Writes the wave with the pen down, and in every frame reads how wide the wet ink is at columns
 * the pen has passed, short of the tip by its cap. Returns those widths and the colours seen.
 */
async function writeWatching(rig: Rig, pts: [number, number][], w: number) {
  const seen: { x: number; across: number }[] = [];
  const colours: number[][] = [];
  let blend = '';
  const [x0, y0] = pts[0]!;
  const yTop = y0 - 30;
  const yBot = y0 + 30;
  await mouseInput('mouseMoved', x0, y0, 'pen');
  await mouseInput('mousePressed', x0, y0, 'pen', { force: FORCE });
  for (const [i, [x, y]] of pts.slice(1).entries()) {
    await mouseInput('mouseMoved', x, y, 'pen', { down: true, force: FORCE });
    await frame();
    if (i % 5) continue;
    blend = getComputedStyle(wetCanvas(rig)).mixBlendMode;
    const read = reader(wetCanvas(rig));
    // Columns behind the pen: past the start taper, and clear of the round end where the pen is.
    for (let cx = x0 + 3 * w + 8; cx < x - w - 3; cx += 12) {
      const a = across(read, cx, yTop, yBot);
      if (a) seen.push({ x: cx, across: a });
    }
    // The strongest pixel near a sample behind the pen: a thin line may cover no pixel whole.
    const [mx, my] = pts[Math.max(0, i - 6)]!;
    let best: [number, number] | null = null;
    for (let dy = -3; dy <= 3; dy += 1 / read.k)
      for (let dx = -3; dx <= 3; dx += 1 / read.k)
        if (!best || read.alpha(mx + dx, my + dy) > read.alpha(...best)) best = [mx + dx, my + dy];
    if (best && read.alpha(...best) > 127) colours.push(read.rgb(...best).concat(read.alpha(...best)));
  }
  const [x1, y1] = pts[pts.length - 1]!;
  await mouseInput('mouseReleased', x1, y1, 'pen');
  return { seen, colours, yTop, yBot, blend };
}

/** A page with room where there are no words, so a wave stays a drawing and is no strike. */
const BLANK = '<p>A short line of text.</p><div id="blank" style="height:700px"></div>';

/** A wave across the blank part of the page. */
function blankWave(): [number, number][] {
  const b = document.getElementById('blank')!.getBoundingClientRect();
  return wave(b.left + 60, b.left + 360, b.top + 200);
}

async function open(): Promise<{ rig: Rig; cmd: InkCommands }> {
  setPage(BLANK);
  const rig = await openViewer();
  const cmd = await rig.cmd();
  await settle();
  return { rig, cmd };
}

describe('wet ink is as wide as the stroke it becomes, from the first sample', () => {
  for (const [tool, w, color] of [
    ['pen', 1, 'ink-3'],
    ['pen', 3, 'ink-1'],
    ['pen', 5, 'ink-8'],
    ['hi', 8, 'hi-3'],
    ['hi', 28, 'hi-1'],
  ] as const)
    test(`${tool === 'hi' ? 'highlighter' : 'pen'}, size ${w}, ${color}`, async () => {
      const { rig, cmd } = await open();
      cmd.setTool(tool);
      cmd.setColor(color);
      cmd.setWidth(tool, w);
      const pts = blankWave();
      const { seen, colours, yTop, yBot, blend } = await writeWatching(rig, pts, w);
      await until(() => rig.notes().length === 1, 'written');
      await settle();
      expect(rig.notes()[0]!.strokes[0]).toMatchObject({ tool, w, color });
      const drawn = reader(drawnCanvas(rig));
      expect(seen.length).toBeGreaterThan(10);
      const off = seen
        .map((s) => ({ ...s, drawn: across(drawn, s.x, yTop, yBot) }))
        .filter((s) => Math.abs(s.across - s.drawn) > 1);
      expect(off, JSON.stringify(off.slice(0, 5))).toEqual([]);
      // The wet ink is the drawn colour at full strength: the highlighter mixes with the page the
      // same way the drawn one does.
      const want = realColor('light', color, tool)
        .slice(1)
        .match(/../g)!
        .map((h) => Number.parseInt(h, 16));
      expect(colours.length).toBeGreaterThan(3);
      for (const c of colours) {
        // Size 1 is narrower than a pixel, so no pixel is whole: it only counts past half strength.
        if (w >= 2) expect(c[3]).toBe(255);
        for (let i = 0; i < 3; i++) expect(Math.abs(c[i]! - want[i]!)).toBeLessThanOrEqual(2);
      }
      // While the ink is wet; once the stroke is drawn the wet canvas blends with nothing, so an
      // idle page has no blended layer over it.
      expect(blend).toBe(tool === 'hi' ? 'multiply' : 'normal');
      expect(getComputedStyle(wetCanvas(rig)).mixBlendMode).toBe('normal');
    });
});

describe('in a frame, wet ink has the size the top page chose', () => {
  test('the bar in the top page sets size 5 after the frame opened: the frame draws size 5', async () => {
    setPage(BLANK);
    const kv = memoryKV();
    const frameAnchor = {
      url: location.href.split('#')[0]!,
      path: { css: '', xpath: '(//iframe|//frame)[1]' },
    };
    const rig = await openViewer(kv, { guest: true, frame: frameAnchor });
    const cmd = await rig.cmd();
    cmd.setDraw(true);
    await settle();
    // The top page's setWidth saves the size for every site; the frame hears the change.
    await createStore(kv).setConfig({ penW: 5 });
    await until(() => rig.v!.config.penW === 5, 'the frame took the size');
    const pts = blankWave();
    const { seen } = await writeWatching(rig, pts, 5);
    const want = 2 * penRadius(5, FORCE);
    expect(seen.length).toBeGreaterThan(10);
    const off = seen.filter((s) => Math.abs(s.across - want) > 1.5);
    expect(off, `want about ${want.toFixed(2)} px: ${JSON.stringify(off.slice(0, 5))}`).toEqual([]);
  });
});
