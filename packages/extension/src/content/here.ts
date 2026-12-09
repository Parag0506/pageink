/**
 * What this frame shows, for the top page (FrameContent, pageink-core anchor/framed.ts): its place
 * among its parent's frames from the top page down, its document's scroll, its theme, and whether
 * its document can scroll. A gesture made here carries it, and ./watch.ts says it again as the
 * document scrolls.
 */
import { detectTheme, luminance, parseRgb } from 'pageink-core/render';
import type { FrameContent, Point, Theme } from 'pageink-core/types';

/**
 * The theme of what is painted at a point of this frame's screen (its middle by default): the
 * first opaque background under it, from the top. An app that follows the system's light or dark
 * setting but shows its content on a white box of its own is light where that box is, whatever the
 * system says. Without such a background, the document's own theme (detectTheme).
 */
export function paintedTheme(at?: Point): Theme {
  const p = at ?? { x: globalThis.innerWidth / 2, y: globalThis.innerHeight / 2 };
  for (const el of document.elementsFromPoint?.(p.x, p.y) ?? []) {
    const c = parseRgb(getComputedStyle(el).backgroundColor);
    if (c && c[3] > 0.5) return luminance(c[0], c[1], c[2]) < 0.2 ? 'dark' : 'light';
  }
  return detectTheme(document);
}

/** Whether an element scrolls its content on either axis. */
export const scrolls = (e: Element): boolean => {
  const cs = getComputedStyle(e);
  const o = (v: string) => /auto|scroll/.test(v);
  return (
    (o(cs.overflowY) && e.scrollHeight > e.clientHeight + 1) ||
    (o(cs.overflowX) && e.scrollWidth > e.clientWidth + 1)
  );
};

/** How to find an element again: its id when only it has it, else its child places from the root. */
export const keyOf = (e: Element): string => {
  if (e.id && document.querySelectorAll(`#${CSS.escape(e.id)}`).length === 1) return `#${CSS.escape(e.id)}`;
  const p: string[] = [];
  for (let x: Element | null = e; x?.parentElement; x = x.parentElement)
    p.unshift(`${x.localName}:nth-child(${[...x.parentElement.children].indexOf(x) + 1})`);
  return `:root>${p.join('>')}`;
};

/**
 * The innermost element under `at` that scrolls (not the document), or that stays on the screen
 * (a bar of the app: sticky or fixed, at most half the screen high), and holds at least half of
 * the stroke's points, as FrameContent `e`, or undefined. A note on a bar moves with the bar.
 */
export function scrollerAt(at: Point, pts: Point[]): string | undefined {
  for (
    let e = document.elementFromPoint(at.x, at.y);
    e && e !== document.scrollingElement;
    e = e.parentElement
  ) {
    const r = e.getBoundingClientRect();
    if (!scrolls(e) && !(/fixed|sticky/.test(getComputedStyle(e).position) && r.height <= innerHeight / 2))
      continue;
    let n = 0;
    for (const p of pts) if (p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom) n++;
    if (2 * n < pts.length) continue;
    const k = keyOf(e);
    if (k.length > 400) return undefined;
    const f = (v: number) => Math.round(v * 10) / 10;
    return `${f(r.left + e.clientLeft + scrollX)},${f(r.top + e.clientTop + scrollY)},${f(e.scrollLeft)},${f(e.scrollTop)},${k}`;
  }
  return undefined;
}

export function hereNow(at?: Point, pts?: Point[]): FrameContent {
  const q: number[] = [];
  for (let w: Window = window; w !== w.parent; w = w.parent) {
    // A parent's frames can be read across origins.
    const all = w.parent.frames;
    let i = 0;
    while (i < all.length && all[i] !== w) i++;
    q.unshift(i);
  }
  const c: FrameContent = { q, x: scrollX, y: scrollY, t: paintedTheme(at) };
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
  const sc = at && pts && scrollerAt(at, pts);
  if (sc) c.e = sc;
  return c;
}
