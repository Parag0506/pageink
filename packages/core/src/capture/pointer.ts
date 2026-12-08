/**
 * The pointer: a red dot where the pen or the finger is, with a short glowing trail that stays a
 * moment and fades by itself, as note apps on iPad show it. It is only paint on the live canvas:
 * nothing is written, kept or sent. A chunk of its own, which the tools load when the pointer is
 * picked.
 */
import type { Sample } from '../types';

/** The trail stays whole this long, ms, then fades out by FADE_MS. */
const HOLD_MS = 450;
const FADE_MS = 1100;
const RED = '255,45,45';

/** When each sample was first painted: a sample's own time may be on another clock. */
const seen = new WeakMap<Sample, number>();

const alphaAt = (age: number): number =>
  age <= HOLD_MS ? 1 : Math.max(0, 1 - (age - HOLD_MS) / (FADE_MS - HOLD_MS));

/**
 * Paints the trail of samples on a live canvas, in document space, and the dot at the last one.
 * `held`: the pen is still down, so the dot shows whole. True while anything still shows.
 */
export function paintTrail(
  ctx: CanvasRenderingContext2D,
  pts: Sample[],
  now: number,
  held: boolean,
): boolean {
  let left = false;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    if (!seen.has(b)) seen.set(b, now);
    const alpha = alphaAt(now - (seen.get(b) ?? now));
    if (!alpha) continue;
    left = true;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    // A soft glow under a bright core.
    ctx.strokeStyle = `rgba(${RED},${0.25 * alpha})`;
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.strokeStyle = `rgba(${RED},${0.9 * alpha})`;
    ctx.lineWidth = 3.5;
    ctx.stroke();
  }
  const last = pts[pts.length - 1];
  if (last) {
    if (!seen.has(last)) seen.set(last, now);
    const alpha = held ? 1 : alphaAt(now - (seen.get(last) ?? now));
    if (alpha) {
      left = true;
      ctx.fillStyle = `rgba(${RED},${0.3 * alpha})`;
      ctx.beginPath();
      ctx.arc(last.x, last.y, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(${RED},${alpha})`;
      ctx.beginPath();
      ctx.arc(last.x, last.y, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
  return left || held;
}
