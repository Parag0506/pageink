import { describe, expect, test } from 'vitest';
import { clampEraser, ERASER_DEFAULT, ERASER_MAX, ERASER_MIN, ERASER_SIZES } from './eraser';

describe('the eraser settings', () => {
  test('the default radius is 8 css px and is one of the presets', () => {
    expect(ERASER_DEFAULT).toBe(8);
    expect(ERASER_SIZES).toContain(ERASER_DEFAULT);
  });

  test('there are five presets, rising, inside the allowed range', () => {
    expect(ERASER_SIZES).toEqual([4, 8, 14, 22, 32]);
    for (const [i, r] of ERASER_SIZES.entries()) {
      expect(r).toBeGreaterThanOrEqual(ERASER_MIN);
      expect(r).toBeLessThanOrEqual(ERASER_MAX);
      if (i) expect(r).toBeGreaterThan(ERASER_SIZES[i - 1] as number);
    }
  });

  test('a radius in range is kept as it is', () => {
    for (const r of [ERASER_MIN, 3.5, 8, 32, ERASER_MAX]) expect(clampEraser(r)).toBe(r);
  });

  test('a radius out of range is pulled to the nearest end', () => {
    expect(clampEraser(0)).toBe(ERASER_MIN);
    expect(clampEraser(-5)).toBe(ERASER_MIN);
    expect(clampEraser(1e6)).toBe(ERASER_MAX);
    expect(clampEraser(Number.POSITIVE_INFINITY)).toBe(ERASER_MAX);
  });

  test('anything that is not a finite number gives the default', () => {
    for (const v of [Number.NaN, undefined, null, '8', {}, [], true])
      expect(clampEraser(v)).toBe(ERASER_DEFAULT);
  });
});
