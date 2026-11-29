import type { InkConfig } from '../types';

/**
 * With Draw on, one finger writes only when the reader chose "One finger writes". Every other
 * value, the automatic choice saved by older versions among them, leaves fingers to scroll and
 * zoom. Nothing else decides it: not whether a pen was used, not whether the pen waits for Draw.
 */
export const fingersDraw = (c: Pick<InkConfig, 'touchDraw'>): boolean => c.touchDraw === 'finger';
