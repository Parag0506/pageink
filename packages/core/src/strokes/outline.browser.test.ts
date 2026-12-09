import { expect, test } from 'vitest';
import type { Sample } from '../types';
import { cursive, zigzag } from './fixtures';
import { outline } from './outline';

// The outline is what gets painted, so check it in a real renderer: it must
// cover the line it was drawn from and stay close to it.
test('the painted outline covers its samples and nothing far from them', () => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  svg.append(path);
  document.body.append(svg);
  for (const [samples, style] of [
    [cursive(300), { tool: 'pen', w: 3 }],
    [zigzag(), { tool: 'pen', w: 3 }],
    [cursive(300), { tool: 'hi', w: 14 }],
    [zigzag(), { tool: 'hi', w: 14 }],
  ] as const) {
    path.setAttribute('d', outline(samples, style));
    const pt = svg.createSVGPoint();
    let inside = 0;
    for (const s of samples) {
      pt.x = s.x;
      pt.y = s.y;
      if (path.isPointInFill(pt)) inside++;
    }
    // Tapered pen ends can be thinner than the sensor noise.
    expect(inside / samples.length).toBeGreaterThan(0.95);
    const b = path.getBBox();
    const xs = samples.map((s) => s.x);
    expect(b.x).toBeGreaterThan(Math.min(...xs) - style.w);
    expect(b.x + b.width).toBeLessThan(Math.max(...xs) + style.w);
  }
  svg.remove();
});

/**
 * Paints a pen outline at 2 device pixels per CSS px, as on an iPad, and gives for each device
 * pixel column how many device pixels of ink it holds.
 */
function columns(samples: Sample[], w: number, width: number, height: number): number[] {
  const c = document.createElement('canvas');
  c.width = width * 2;
  c.height = height * 2;
  const ctx = c.getContext('2d')!;
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  ctx.fill(new Path2D(outline(samples, { tool: 'pen', w })));
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  const out = new Array<number>(c.width).fill(0);
  for (let y = 0; y < c.height; y++)
    for (let x = 0; x < c.width; x++) out[x]! += (d[(y * c.width + x) * 4 + 3] ?? 0) / 255;
  return out;
}

test('a pen line at no pressure or almost none is whole and clearly visible on a 2x screen', () => {
  const line = (n: number, gap: number, p: (i: number) => number, jitter = 0): Sample[] =>
    Array.from({ length: n }, (_, i) => ({
      // Back and forth by a little, as a slow hand gives it, and up and down by less than a pixel.
      x: 20 + i * gap + (i % 2 ? -jitter : jitter),
      y: 40 + (i % 3) * 0.3 * Math.sign(jitter),
      p: p(i),
      t: i * 4,
    }));
  const cases: [string, Sample[]][] = [
    ['no pressure', line(120, 2, () => 0)],
    ['almost none', line(120, 2, () => 0.001)],
    ['zeros among light samples', line(120, 2, (i) => (i % 3 ? 0.01 : 0))],
    ['a fast pen, samples 30 px apart', line(9, 30, () => 0.02)],
    ['a slow shaky pen', line(240, 1, () => 0.005, 0.6)],
  ];
  for (const [name, samples] of cases) {
    for (const w of [1, 2, 3]) {
      const cols = columns(samples, w, 320, 80);
      const xs = samples.map((s) => s.x);
      // Device columns along the line: 2 pixels at the least pressure, less what the outline's
      // edges lose to their simplification (0.1 CSS px each) and what anti-aliasing leaves out of
      // a thin line. The short tapers at the ends may be thinner, never under 1 pixel.
      const thinnest = (inset: number): number => {
        let m = Number.POSITIVE_INFINITY;
        for (let x = Math.ceil((Math.min(...xs) + inset) * 2); x <= (Math.max(...xs) - inset) * 2; x++)
          m = Math.min(m, cols[x]!);
        return m;
      };
      // A taper reaches to the next sample, which a fast pen puts far away.
      const ends = Math.max(10, Math.abs(xs[1]! - xs[0]!) + 2);
      // Firefox shades a band whose edges fall inside a pixel in steps of a quarter: with the start
      // taper alone, the first 13 px of a line at no pressure read 1.25 there, 1.5 after.
      expect(thinnest(ends), `${name}, width ${w}`).toBeGreaterThanOrEqual(1.25);
      expect(thinnest(1), `${name}, width ${w}, ends`).toBeGreaterThanOrEqual(1);
    }
  }
});
