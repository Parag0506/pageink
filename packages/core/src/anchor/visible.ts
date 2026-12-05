/**
 * Page reads that only writing a note needs: the link an element sits in, and the part of a box
 * its clipping ancestors leave visible. A module of their own, so the view does not carry them.
 */
import type { StyleMemo } from './geom';
import { flatParent } from './text';

/** Href of the link the element sits in, else the first link it contains. */
export function linkOf(el: Element): string | undefined {
  for (let e: Element | null = el; e; e = flatParent(e)) {
    if (e.localName === 'a' && e.hasAttribute('href')) return (e as HTMLAnchorElement).href;
  }
  const a = el.querySelector?.('a[href]') as HTMLAnchorElement | null;
  return a ? a.href : undefined;
}

/** The part of a client rect its clipping ancestors leave visible. Null when nothing is left. */
export function visiblePart(memo: StyleMemo, el: Element, r: DOMRect): DOMRect | null {
  let l = r.left;
  let t = r.top;
  let rt = r.right;
  let b = r.bottom;
  for (const c of memo.clips(el)) {
    // Only an ancestor cutting its content right now hides any of it.
    const cx = c.x && c.el.scrollWidth > c.el.clientWidth + 1;
    const cy = c.y && c.el.scrollHeight > c.el.clientHeight + 1;
    if (!cx && !cy) continue;
    const q = c.el.getBoundingClientRect();
    const x0 = q.left + c.el.clientLeft;
    const y0 = q.top + c.el.clientTop;
    if (cx) {
      l = Math.max(l, x0);
      rt = Math.min(rt, x0 + c.el.clientWidth);
    }
    if (cy) {
      t = Math.max(t, y0);
      b = Math.min(b, y0 + c.el.clientHeight);
    }
  }
  return l < rt && t < b ? new DOMRect(l, t, rt - l, b - t) : null;
}
