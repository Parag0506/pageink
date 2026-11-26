import { expect, test } from 'vitest';
import { CROP_MAX, cropImage, DISC_R, pageCropImage, placeLabels, VIEW_MAX, viewImage } from './image';
import { sampleBrief, sampleMark } from './testkit';
import type { InkMark } from './types';

const view = { x: 0, y: 0, w: 1280, h: 800 };

/** Shortest distance from a point to any ink segment of the marks. */
function inkDistance(marks: InkMark[], x: number, y: number): number {
  let best = Number.POSITIVE_INFINITY;
  for (const m of marks)
    for (const s of m.path)
      for (let i = 1; i < s.length; i++) {
        const [ax, ay] = s[i - 1]!;
        const [bx, by] = s[i]!;
        const dx = bx - ax;
        const dy = by - ay;
        const L = dx * dx + dy * dy;
        const t = L ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)) : 0;
        best = Math.min(best, Math.hypot(ax + t * dx - x, ay + t * dy - y));
      }
  return best;
}

test('each mark in view gets one disc, inside the picture, off the ink and off other discs', () => {
  const marks = [1, 2, 3, 4, 5].map((i) => sampleMark(i));
  const spots = placeLabels(marks, view);
  expect(spots.map((s) => s.mark)).toEqual(['m1', 'm2', 'm3', 'm4', 'm5']);
  for (const s of spots) {
    expect(s.x).toBeGreaterThanOrEqual(DISC_R);
    expect(s.y).toBeGreaterThanOrEqual(DISC_R);
    expect(inkDistance(marks, s.x, s.y)).toBeGreaterThan(DISC_R + 3);
    for (const o of spots) if (o !== s) expect(Math.hypot(o.x - s.x, o.y - s.y)).toBeGreaterThan(2 * DISC_R);
  }
});

test('a mark in the top left corner still gets a disc that does not cover it', () => {
  const m = sampleMark(1, {
    box: { page: { x: 0, y: 0, w: 60, h: 30 }, viewport: { x: 0, y: 0, w: 60, h: 30 } },
    path: [
      [
        [0, 0],
        [60, 0],
        [60, 30],
        [0, 30],
        [0, 0],
      ],
    ],
  });
  const [s] = placeLabels([m], view);
  expect(s).toBeDefined();
  expect(inkDistance([m], s!.x, s!.y)).toBeGreaterThan(DISC_R);
});

test('discs keep off text marks, which have no path, by their box', () => {
  const m = sampleMark(1, {
    strokes: 0,
    path: [],
    box: { page: { x: 300, y: 300, w: 200, h: 20 }, viewport: { x: 300, y: 300, w: 200, h: 20 } },
  });
  const [s] = placeLabels([m], view);
  const inside = s!.x > 300 - DISC_R && s!.x < 500 + DISC_R && s!.y > 300 - DISC_R && s!.y < 320 + DISC_R;
  expect(inside).toBe(false);
});

test('marks out of the picture get no disc', () => {
  const m = sampleMark(1, {
    box: { page: { x: 100, y: 5000, w: 50, h: 50 }, viewport: null },
    in_view: false,
  });
  expect(placeLabels([m], view)).toEqual([]);
});

test('the view is capped at 1568 px on its long side and is never sharper than the screen', () => {
  expect(viewImage({ sx: 0, sy: 0, vw: 1280, vh: 800 }, 2).scale).toBeCloseTo(VIEW_MAX / 1280, 3);
  expect(viewImage({ sx: 0, sy: 0, vw: 800, vh: 600 }, 1).scale).toBe(1);
  expect(viewImage({ sx: 0, sy: 0, vw: 800, vh: 600 }, 1.5).scale).toBe(1.5);
  const v = viewImage({ sx: 10.4, sy: 2000.6, vw: 390, vh: 844 }, 3);
  expect(v.covers).toEqual({ x: 10, y: 2001, w: 390, h: 844 });
  expect(Math.max(v.covers.w, v.covers.h) * v.scale).toBeLessThanOrEqual(VIEW_MAX + 0.5);
});

test('ink crops add 16 px round the ink, at 2x, capped at 512 px', () => {
  const small = cropImage(sampleMark(1, {}, { kind: 'handwriting' }));
  expect(small.id).toBe('crop-m1');
  expect(small.covers.w).toBe(140 + 32);
  expect(small.scale).toBe(2);
  const big = cropImage(
    sampleMark(2, { box: { page: { x: 0, y: 0, w: 900, h: 300 }, viewport: null } }, { kind: 'sketch' }),
  );
  expect(Math.max(big.covers.w, big.covers.h) * big.scale).toBeLessThanOrEqual(CROP_MAX + 0.5);
  expect(big.labels).toBe(false);
});

test('a page crop is cut to the visible area when its mark is in view', () => {
  const m = sampleMark(1, {
    box: { page: { x: 5, y: 5, w: 40, h: 40 }, viewport: { x: 5, y: 5, w: 40, h: 40 } },
  });
  const img = pageCropImage(m, sampleBrief([m]));
  expect(img.id).toBe('page-crop-m1');
  expect(img.covers.x).toBe(0);
  expect(img.covers.y).toBe(0);
  expect(img.kind).toBe('page-crop');
});
