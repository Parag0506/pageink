/**
 * What this frame shows, for the top page (FrameContent, pageink-core anchor/framed.ts): its place
 * among its parent's frames from the top page down, its document's scroll, its theme, and whether
 * its document can scroll. A gesture made here carries it, and ./watch.ts says it again as the
 * document scrolls.
 */
import { detectTheme } from 'pageink-core/render';
import type { FrameContent } from 'pageink-core/types';

export function hereNow(): FrameContent {
  const q: number[] = [];
  for (let w: Window = window; w !== w.parent; w = w.parent) {
    // A parent's frames can be read across origins.
    const all = w.parent.frames;
    let i = 0;
    while (i < all.length && all[i] !== w) i++;
    q.unshift(i);
  }
  const c: FrameContent = { q, x: scrollX, y: scrollY, t: detectTheme(document) };
  // It scrolls when it is scrolled, or when it is larger than its frame and the frame's viewport
  // does not hide what overflows (a player sized to its frame and shown smaller does not scroll).
  const e = document.scrollingElement;
  const d = document.documentElement;
  const cs = getComputedStyle(d);
  const v = cs.overflow === 'visible' && document.body ? getComputedStyle(document.body) : cs;
  const open = (o: string) => !/hidden|clip/.test(o);
  if (
    scrollX ||
    scrollY ||
    (e &&
      ((e.scrollHeight > e.clientHeight + 1 && open(v.overflowY)) ||
        (e.scrollWidth > e.clientWidth + 1 && open(v.overflowX))))
  )
    c.s = 1;
  return c;
}
