// What the eraser's settings may hold. Shared by the settings check, the tools and the bar's
// dialog, so the three agree on the presets and the range.

/** The radius the eraser has until the reader picks another, CSS px. */
export const ERASER_DEFAULT = 8;
/** The sizes the eraser's dialog offers, as radii in CSS px. */
export const ERASER_SIZES: readonly number[] = [4, 8, 14, 22, 32];
/** The smallest and the largest radius a setting may hold. */
export const ERASER_MIN = 2;
export const ERASER_MAX = 64;

/** A radius pulled into range, so Infinity gives the largest. Only NaN, or a value that is not a number, gives the default. */
export const clampEraser = (r: unknown): number =>
  typeof r === 'number' && !Number.isNaN(r) ? Math.min(ERASER_MAX, Math.max(ERASER_MIN, r)) : ERASER_DEFAULT;
