import type { InkConfig } from '../types';

/**
 * With Draw on, one finger writes. The reader's choice decides; automatic means one finger
 * writes only until a pen has been used on this device. From then on the pen writes and fingers
 * scroll and zoom. A pen that waits for Draw (penNeedsToggle) is used like a mouse, so then
 * automatic leaves the finger writing too.
 */
export const fingersDraw = (
  c: Pick<InkConfig, 'touchDraw' | 'penSeen' | 'penNeedsToggle'>,
  needsToggle = !!c.penNeedsToggle,
): boolean => c.touchDraw === 'finger' || (c.touchDraw !== 'pen' && (needsToggle || !c.penSeen));
