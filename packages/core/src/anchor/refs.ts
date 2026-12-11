/**
 * References round notes that are not on words (Anchor.refs, FORMAT "References"), and which parts
 * of the page are its own.
 *
 * A note beside the words, over a box or between blocks is tied to one element by its anchor. When
 * that element is content the page builds late or keeps changing, such as a player a script puts
 * in, it may be gone, elsewhere or rebuilt on the next load. So the note also keeps where it sits in
 * the flow of the page's own content: the block right before what it is on, and the column round
 * both. While its anchor is found on its own element of the page's own, the anchor places it, as
 * before. Otherwise the first reference found places it. The viewer loads this chunk before its
 * first pass when a note of the page has references, so such a note is placed once, with the others.
 *
 * The page's own content is what was there when the page was first seen, and a surface the host
 * marked for ink with all in it. Not its own: an element added after that, an embedded box (a
 * frame, a video, a canvas, an embed or an object), and an element that is mostly one that is not
 * its own or holds only such (a slot, a player round its video).
 *
 * Learning: once the page has loaded, a note whose references are missing gets new ones, measured
 * where it is drawn, in the layout it was written in. The ink does not move. Notes saved without
 * references get them the same way.
 */
import type {
  Anchor,
  AnchorContext,
  AnchorRef,
  Described,
  ElementPath,
  InkPart,
  Layer,
  Note,
  NoteFrame,
  Patch,
  Placed,
  Point,
  Rect,
  Resolved,
  Resolver,
} from '../types';
import { pathOf, resolvePath } from './path';
import { flatParent, fold } from './text';

/** Embedded boxes. A frame set has no body to write on, so its frames are left out. */
const BOXES = 'iframe,video,canvas,embed,object';

/** An element is mostly one in it that covers at least this share of its area. */
const MOST = 2 / 3;

/** Two places within this many CSS px are the same place: a layer box's rounding plus one pixel. */
const NEAR = 2;
/** How long a box that stays on the screen counts under a stroke after it was found empty, ms. */
const HOLD = 1200;
/** A box that stays on the screen this thin or thinner is empty: collapsed to a border, CSS px. */
const EMPTY = 8;

const SVG_NS = 'http://www.w3.org/2000/svg';

const r1 = (n: number): number => Math.round(n * 10) / 10;

/**
 * True when the part of the page a note was written in is gone. That part is the first of its
 * references, the page's own element nearest to it, and the element with a stable id round its
 * anchor: for a note on a box, the page's own part round the box; for one on words, the element
 * round those words, unless they are live text, which a script keeps changing, or the note keeps
 * its place in the flow (references with `k`): its anchor may be on content that is not the page's
 * own, as a player's title, and an id in its path may be a slot's. Either one no longer in the
 * document says so. Late or changing content leaves both there. A note by a screen edge (`k` 4) is
 * never gone: the edge is always there, and the bar on it may come late, empty, swapped for another
 * ad or hidden by its script for a while, as a clock site's bottom ad is.
 */
export function sectionGone(doc: Document, a: Anchor): boolean {
  if (a.refs?.some((f) => f.k === 4)) return false;
  const b = a.box;
  const id = b ? b.up[b.n]?.id : a.live || a.refs?.some((f) => f.k) ? 0 : /^#([\w-]+)/.exec(a.path.css)?.[1];
  return (!!id && !doc.getElementById(id)) || (!!a.refs?.[0] && !doc.querySelector(a.refs[0].css));
}

export function useRefs(
  resolver: Resolver,
  ctx: AnchorContext,
  record: () => { notes: Note[] },
  commit: (p: Patch) => void,
  hash: (s: string) => string,
  /** The viewer's: when it is destroyed, the chunk stops watching the page. */
  on?: { signal: AbortSignal },
  /**
   * The viewer's own use, with the box chunk: notes written over a box before it came in get their
   * box part, and notes truly gone go to the tray.
   */
  box?: Pick<typeof import('./box'), 'FOREIGN' | 'boxPart'>,
): void {
  const doc = ctx.doc;
  /**
   * The words of a reference (Anchor.refs) as hashes, first the one written. Digits count as 0, so
   * a clock or a price keeps it. Its own drawn words: not those of what in it is not the page's
   * own, as a slot's ad or a player, nor a style's. A column's are its first words, and it is
   * found by any of its texts: a block may come before them, and they say which column it is.
   */
  function* refKeys(el: Element, c?: unknown): Generator<string> {
    let s = '';
    let found = 0;
    const w = doc.createTreeWalker(el, 5, {
      acceptNode: (n) =>
        n.nodeType === 3 ? 1 : own(n as Element) && (n as Element).getClientRects().length ? 3 : 2,
    });
    for (let t = w.nextNode(); t; t = w.nextNode()) {
      s = (c ? '' : s) + (t as Text).data;
      if (c && /\p{L}/u.test(s) && ++found) yield hash(fold(s).replace(/\d/g, '0'));
    }
    // A column with no words: its last text, as written before, so it is still found.
    if (!found) yield hash(fold(s).replace(/\d/g, '0'));
  }
  const win = doc.defaultView!;
  // What the page adds after it was first seen. The page's own markup, which the parser puts in, is
  // not added late: this chunk comes with the viewer, while a page may still be parsing.
  const late = new WeakSet<Node>();
  const memo = new Map<Element, boolean>();
  // Those of them that are elements, to find what ink meets. Kept while in the page.
  let lateEls: Element[] = [];
  let keep = 64;
  const mo = new MutationObserver((rs) => {
    memo.clear();
    // A node taken out and put back in the same turn is moved, as a row reordered: still the page's.
    const out = new Set(rs.flatMap((r) => [...r.removedNodes]));
    const put = new Set(rs.flatMap((r) => [...r.addedNodes]));
    for (const r of rs) {
      const add = [...r.addedNodes].filter((n) => !out.has(n));
      const els = (l: Node[]) => l.some((n) => n.nodeType === 1);
      // An element whose elements are taken out and others put in is rebuilt while watched, as a
      // player or a rotating ad is: not the page's own either.
      const ns = els([...r.removedNodes].filter((n) => !put.has(n))) && els(add) ? [r.target, ...add] : add;
      for (const n of ns) {
        late.add(n);
        if (n.nodeType === 1) lateEls.push(n as Element);
      }
    }
    // A player the page moved into a fixed box floats.
    for (const n of put) if (out.has(n) && n.nodeType === 1 && boxy(n as Element)) seen(n as Element);
    for (const n of put) if (n.nodeType === 1 && boxy(n as Element)) note(n as Element);
    touched(rs);
    // Amortised: the list is cut to what is still in the page each time it doubles.
    if (lateEls.length > keep) {
      lateEls = lateEls.filter((e) => e.isConnected);
      keep = 2 * lateEls.length + 64;
    }
  });
  // What the page made float in this load: an element that holds a box, made fixed by a change of
  // its class or style, or moved into a fixed box.
  const floated = new WeakSet<Element>();
  const boxy = (e: Element): boolean => e.matches(BOXES) || !!e.querySelector(BOXES);
  const seen = (e: Element): void => {
    const h = flow(e);
    if (h && fixed(h)) {
      floated.add(e);
      note(e);
    }
  };
  /**
   * Boxes that stay on the screen seen in this load (fixed, holding a frame, a video or the like),
   * with their last rect on the screen, its path, whether it floats, and when it was first found
   * empty: collapsed (EMPTY px or thinner) or hidden, or gone. An ad bar is empty for a moment while its ad is put in
   * again; a stroke over it then is still the bar's. One empty for more than HOLD ms is forgotten:
   * closed for good, the page is under a stroke there.
   */
  const bars = new Map<Element, { r: DOMRect; p: ElementPath; f: boolean; gone: number }>();
  const now = (): number => ctx.now?.() ?? Date.now();
  const note = (e: Element): void => {
    // Never a box of ours (the layer, or one with the mark): it is not the page's bar.
    for (let x: Element | null = e; x; x = flatParent(x)) if (ctx.isOurs?.(x)) return;
    const h = flow(e);
    if (h && fixed(h) && !bars.has(h))
      bars.set(h, { r: h.getBoundingClientRect(), p: pathOf(h), f: !!afloatAt(e), gone: 0 });
  };
  const look = (): void => {
    const t = now();
    for (const [h, b] of bars) {
      const r = h.isConnected ? h.getBoundingClientRect() : null;
      if (
        r &&
        r.width > EMPTY &&
        r.height > EMPTY &&
        fixed(h) &&
        win.getComputedStyle(h).visibility !== 'hidden'
      ) {
        b.r = r;
        b.gone = 0;
      } else if (!b.gone) b.gone = t;
      if (b.gone && t - b.gone > HOLD) bars.delete(h);
    }
  };
  /** Looks again at the bars a change is in. */
  const touched = (rs: MutationRecord[]): void => {
    if ([...bars.keys()].some((h) => !h.isConnected || rs.some((r) => h.contains(r.target)))) look();
  };
  const ma = new MutationObserver((rs) => {
    for (const r of rs) if (boxy(r.target as Element)) seen(r.target as Element);
    touched(rs);
  });
  const watch = () => {
    mo.observe(doc, { childList: true, subtree: true });
    ma.observe(doc, { attributes: true, subtree: true, attributeFilter: ['class', 'style'] });
    // The bars already in the page, once the rest of this chunk is set up.
    queueMicrotask(() => {
      for (const e of doc.querySelectorAll(BOXES)) note(e);
    });
  };
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', watch, on);
  else watch();
  on?.signal.addEventListener('abort', () => {
    mo.disconnect();
    ma.disconnect();
  });

  /** The element at a CSS path, or null, also for a path that is not a selector. */
  const q = (css: string): Element | null => {
    try {
      return doc.querySelector(css);
    } catch {
      return null;
    }
  };
  const docRect = (el: Element): Rect => {
    const q = el.getBoundingClientRect();
    return { x: q.left + win.scrollX, y: q.top + win.scrollY, w: q.width, h: q.height };
  };
  /** Two boxes of the document overlap. */
  const meets = (a: Rect, b: Rect): boolean =>
    a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
  /** Drawn area of an element, CSS px squared. */
  const area = (e: Element): number => {
    const r = e.getBoundingClientRect();
    return r.width * r.height;
  };
  /**
   * The page's own: not added late, not an embedded box, not mostly one element that is not the
   * page's own, and, when it has drawn elements in it, with words of its own or one of them the
   * page's own. So a slot that holds only an ad, or a player with its title and buttons round its
   * video, is not; a section with one paragraph of its own is.
   */
  const own = (e: Element): boolean => {
    // Kept for the task that asks: the page does not change within it.
    if (!memo.size) queueMicrotask(() => memo.clear());
    let o = memo.get(e);
    if (o === undefined) {
      o = mine(e);
      memo.set(e, o);
    }
    return o;
  };
  const mine = (e: Element): boolean => {
    // A surface the host marked for ink (data-ink-media), as a PDF page, and what the host draws in
    // it, as its canvas and its text, are its own whenever they are built: the host says they are
    // what the page shows.
    if (e.closest('[data-ink-media]')) return true;
    if (late.has(e) || e.matches(BOXES)) return false;
    // A fixed element in it is not laid out in it, as a player that floats out of its slot.
    const ks = [...e.children].filter((k) => k.getClientRects().length && !fixed(k));
    const a = MOST * area(e);
    return (
      !ks.some((k) => area(k) >= a && !own(k)) &&
      (!ks.length ||
        [...e.childNodes].some((n) => n.nodeType === 3 && !late.has(n) && /\p{L}/u.test((n as Text).data)) ||
        ks.some(own))
    );
  };
  const fixed = (e: Element): boolean => win.getComputedStyle(e).position === 'fixed';
  /** The outermost element from el up to `top` that is not the page's own, or null. */
  const foreign = (el: Element, top?: Element | null): Element | null => {
    let out: Element | null = null;
    for (let e: Element | null = el; e && e !== doc.body; e = e === top ? null : flatParent(e))
      if (!own(e)) out = e;
    return out;
  };
  /**
   * The flow an element's place on the document goes with: the nearest fixed or sticky bar from it
   * up, which moves as the page scrolls, or the inner scrolling area round it, which moves its
   * content as it scrolls. Null for the page itself.
   */
  const flow = (el: Element): Element | null => {
    for (let e: Element | null = el; e && e !== doc.body; e = flatParent(e)) {
      const c = win.getComputedStyle(e);
      if (/fixed|sticky/.test(c.position) || (e !== el && /auto|scroll/.test(c.overflowX + c.overflowY)))
        return e;
    }
    return null;
  };
  /** The page's element at a point of the document, under our own layer. */
  const at = (x: number, y: number): Element | undefined =>
    doc.elementsFromPoint(x - win.scrollX, y - win.scrollY).find((e) => !ctx.isOurs?.(e));

  /**
   * Per reference found by its path and its words: the origin it says, x and y, NaN on an axis it
   * does not tell. A block before (`k` 1) tells y from its bottom
   * edge. A column (`k` 2) is known by its first words.
   */
  const has = (el: Element, f: AnchorRef): boolean => {
    for (const h of refKeys(el, f.k === 2)) if (h === f.h) return true;
    // A block whose words tick, as a row of city clocks the site puts in again each minute, is
    // known by its steady words, when no block of its kind beside it has them too: two alike, and
    // the path may have found the other.
    const t = f.t;
    return (
      !!t &&
      steady(el) === t &&
      ![...(el.parentElement?.children ?? [])].some(
        (s) => s !== el && s.localName === el.localName && steady(s) === t,
      )
    );
  };
  /**
   * A block's steady words (AnchorRef.t), hashed: every word it draws, its own or put in late, but
   * those with a digit, which tick. Empty when it has none.
   */
  const steady = (el: Element): string => {
    const w = doc.createTreeWalker(el, 4);
    let s = '';
    for (let n = w.nextNode(); n; n = w.nextNode())
      if (n.parentElement?.getClientRects().length) s += ` ${(n as Text).data}`;
    s = fold(s)
      .split(/\s+/)
      .filter((x) => x && !/\d/.test(x))
      .join(' ');
    return s && hash(s);
  };
  /**
   * The screen, in document space: the box fixed elements are laid out in. A bar pinned to it
   * keeps its place on it whatever the page holds, so its edges are always there.
   */
  const screen = (): Rect => {
    const d = doc.documentElement;
    // Pinched, Safari's scroll is where the zoomed view is, inside the box fixed elements are laid
    // out in: that box starts the view's offset in it before. Chrome's scroll is that box's own.
    // The view's place on the page less its offset is the box's place in every engine.
    const v = win.visualViewport;
    return {
      x: v ? v.pageLeft - v.offsetLeft : win.scrollX,
      y: v ? v.pageTop - v.offsetTop : win.scrollY,
      w: d.clientWidth,
      h: d.clientHeight,
    };
  };
  /**
   * The point of the screen an edge reference (`k` 4) is measured from: its edges in `e`. With a
   * layer, where the browser puts that edge for fixed boxes right now, read from the part fixed to
   * it: Safari moves the edges of fixed boxes as its toolbar shrinks and comes back.
   */
  const edgeAt = (e: string): Point => {
    const lay = ctx.layer?.();
    if (lay?.part) {
      const o = edgePart(lay, e).o;
      return { x: o.x + +(e[1] === 'r'), y: o.y };
    }
    const v = screen();
    return { x: v.x + v.w * 'lcr'.indexOf(e[1]!) * 0.5, y: v.y + (e[0] === 'b' ? v.h : 0) };
  };
  /**
   * The screen edge a fixed bar is pinned to, for content k on it: the top or bottom edge, the
   * nearer one; across, the middle of the screen when k is centred there, else the nearer side.
   */
  const edgeOf = (bar: Element, k: Element): string => {
    const v = screen();
    const h = docRect(bar);
    const t = docRect(k);
    const l = t.x - v.x;
    const r = v.x + v.w - t.x - t.w;
    return (
      (v.y + v.h - h.y - h.h < h.y - v.y ? 'b' : 't') +
      (Math.abs(l - r) <= 2 * NEAR ? 'c' : l > r ? 'r' : 'l')
    );
  };

  // ---- Parts of the layer that keep notes on bars ------------------------------------------
  // A note on something that stays on the screen while the page scrolls is drawn in a part of the
  // layer that the browser keeps there itself, so it is on its bar in every frame of a scroll, a
  // fling or the bounce at an end, however late the page's scripts run (Mobile Safari scrolls
  // ahead of them). On a fixed bar or by a screen edge: a surface fixed to the same edge, which
  // Safari moves with its toolbar as it moves the bar. On a sticky element: a surface sticky as
  // the element is, in a box at the element's containing block, so it sticks and lets go when the
  // element does.
  type Part = InkPart & { kind: 'prt'; s: Element; els: Element[]; k?: string; off?: Point };
  const parts = new Map<string | Element, Part>();
  /** A part from its outer elements, the highlighter's first, each made with its group. */
  const make = (
    lay: Layer,
    key: string | Element,
    mk: (hi: boolean) => [Element, Element, SVGGElement],
  ): Part => {
    const [ho, , hg] = mk(true);
    const [po, ps, pg] = mk(false);
    // A container of the layer's own kind for parts, which the layer gives its plane.
    const p: Part = { kind: 'prt', hi: hg, pen: pg, o: { x: 0, y: 0 }, s: ps, els: [ho, po] };
    p.off = lay.part!(p, ho, po);
    parts.set(key, p);
    return p;
  };
  const svg = (cls: string): [SVGSVGElement, SVGGElement] => {
    const v = doc.createElementNS(SVG_NS, 'svg');
    v.setAttribute('class', cls);
    v.setAttribute('aria-hidden', 'true');
    const g = doc.createElementNS(SVG_NS, 'g');
    v.append(g);
    return [v, g];
  };
  /**
   * The part fixed to a screen edge, its origin read now. It is anchored as a bar on that edge is:
   * a fixed box across the screen, left and right 0, on the top or bottom edge with no height, and
   * the surface hangs from that edge at the left, the middle or the right. So when Safari moves the
   * edge, as its toolbar or tab bar comes and goes, it moves the part as it moves such a bar.
   */
  const edgePart = (lay: Layer, e: string): Part => {
    const p =
      parts.get(e) ??
      make(lay, e, (hi) => {
        const bar = doc.createElement('div');
        const [v, g] = svg('s');
        const st = bar.style;
        for (const [k, x] of [
          ['position', 'fixed'],
          ['left', '0'],
          ['right', '0'],
          [e[0] === 'b' ? 'bottom' : 'top', '0'],
          ['height', '0'],
          ['z-index', '2147483647'],
          ['pointer-events', 'none'],
        ])
          st.setProperty(k!, x!);
        if (hi) bar.className = 'hi';
        if (e[1] !== 'l') v.style.setProperty('left', e[1] === 'c' ? '50%' : 'calc(100% - 1px)');
        bar.append(v);
        return [bar, v, g];
      });
    const r = p.s.getBoundingClientRect();
    p.o = { x: r.left + win.scrollX, y: r.top + win.scrollY };
    return p;
  };
  /** Where a sticky element would be if it did not stick, from its containing block's top. */
  const statics = new WeakMap<Element, number>();
  const px = (v: string): number => Number.parseFloat(v) || 0;
  /**
   * A sticky element's box, its containing block (the content box of its parent) and where it
   * sits in the flow, from that block's top: read while it does not stick, and kept; while it
   * sticks and was not seen otherwise, from the block before it.
   */
  const sticky = (el: Element) => {
    const cs = win.getComputedStyle(el);
    const par = flatParent(el)!;
    const pc = win.getComputedStyle(par);
    const r = docRect(el);
    const q = docRect(par);
    const cb = {
      x: q.x + px(pc.borderLeftWidth) + px(pc.paddingLeft),
      y: q.y + px(pc.borderTopWidth) + px(pc.paddingTop),
      w: par.clientWidth - px(pc.paddingLeft) - px(pc.paddingRight),
      h: q.h - px(pc.borderTopWidth) - px(pc.borderBottomWidth) - px(pc.paddingTop) - px(pc.paddingBottom),
    };
    const t = r.y - win.scrollY;
    const stuck =
      (cs.top !== 'auto' && t <= px(cs.top) + 0.5) ||
      (cs.bottom !== 'auto' && edgeAt('bl').y - win.scrollY - t - r.h <= px(cs.bottom) + 0.5);
    if (!stuck) statics.set(el, r.y - cb.y);
    let at = statics.get(el);
    if (at === undefined) {
      let b = el.previousElementSibling;
      while (b && (/absolute|fixed/.test(win.getComputedStyle(b).position) || !b.getClientRects().length))
        b = b.previousElementSibling;
      const br = b && docRect(b);
      at = br
        ? br.y + br.h + Math.max(px(win.getComputedStyle(b!).marginBottom), px(cs.marginTop)) - cb.y
        : px(cs.marginTop);
    }
    // Stuck to the top it is at or below its place in the flow; stuck to the bottom, at or above.
    const now = r.y - cb.y;
    return { cs, r, cb, at: cs.top !== 'auto' ? Math.min(at, now) : Math.max(at, now) };
  };
  /** How far a sticky element is from its place in the flow now: 0 while it does not stick. */
  const lift = (el: Element): number => {
    const { r, cb, at } = sticky(el);
    return r.y - cb.y - at;
  };
  /**
   * The part sticky as el is. Its box is el's containing block, and in it the sticky surface sits
   * where el sits in the flow, as tall and with the same insets and bottom margin, so the browser
   * sticks it over the same stretch of the page as el, and lets it go where el goes.
   */
  const stickPart = (lay: Layer, el: Element): Part => {
    const p =
      parts.get(el) ??
      make(lay, el, (hi) => {
        const box = doc.createElement('div');
        const st = doc.createElement('div');
        const [v, g] = svg('s');
        box.style.setProperty('position', 'absolute');
        st.style.setProperty('position', 'sticky');
        st.style.setProperty('z-index', '2147483647');
        if (hi) st.className = 'hi';
        st.append(v);
        // A spacer holds the surface's place in the flow. A margin would not: the browser keeps the
        // margin inside the box, so a surface stuck to the bottom could never rise.
        box.append(doc.createElement('div'), st);
        return [box, st, g];
      });
    const { cs, r, cb, at } = sticky(el);
    const off = p.off!;
    const k = [
      cb.x - off.x,
      cb.y - off.y,
      cb.w,
      cb.h,
      r.x - cb.x,
      at,
      r.w,
      r.h,
      cs.top,
      cs.bottom,
      cs.marginTop,
      cs.marginBottom,
    ].join();
    if (k !== p.k) {
      p.k = k;
      const set = (e: Element, n: string, v: number | string) =>
        (e as HTMLElement).style.setProperty(n, typeof v === 'number' ? `${r1(v)}px` : v);
      for (const box of p.els) {
        set(box, 'left', cb.x - off.x);
        set(box, 'top', cb.y - off.y);
        set(box, 'width', cb.w);
        set(box, 'height', cb.h);
        const st = box.lastElementChild!;
        // A top margin that passed through the containing block (it collapses with the block's
        // own, as a first child's does) is above the block already: only what is left of it is
        // kept, or the surface would sit that much lower than el until it sticks.
        const mt = Math.min(px(cs.marginTop), at);
        set(box.firstElementChild!, 'height', at - mt);
        set(st, 'margin', `${r1(mt)}px 0 ${cs.marginBottom} ${r1(r.x - cb.x)}px`);
        set(st, 'width', r.w);
        set(st, 'height', r.h);
        set(st, 'top', cs.top);
        set(st, 'bottom', cs.bottom);
      }
    }
    p.o = { x: r.x, y: r.y };
    return p;
  };
  /**
   * A pinned note's part: by the screen edge its reference names, on a fixed bar the edge the bar
   * is pinned to, on a sticky element a part sticky as it is. Not for a note in a scrolling area,
   * which follows that area as before, nor without a layer that can hold parts.
   */
  const pin = (a: Anchor, r: Resolved | null): Resolved | null => {
    const lay = ctx.layer?.();
    if (!r || r.scroller || !lay?.part) return r;
    if (!r.pinned) {
      // Placed by references in the flow of the page while what it is on is itself sticky: where
      // that element sits in the flow, moved by as much as it sticks now, and kept with it.
      const e = r.method === 'refs' && resolvePath(ctx, a.path).next().value;
      const s = e && flow(e);
      if (!s || win.getComputedStyle(s).position !== 'sticky' || s.contains(r.el)) return r;
      return {
        ...r,
        origin: { x: r.origin.x, y: r.origin.y + lift(s) },
        pinned: true,
        part: stickPart(lay, s),
      };
    }
    // Parts of sticky elements that left the page go with them.
    for (const [k, q] of parts)
      if (typeof k !== 'string' && !k.isConnected) {
        for (const e of q.els) e.remove();
        parts.delete(k);
      }
    const h = r.edge ? null : flow(r.el);
    const fixed = h && win.getComputedStyle(h).position === 'fixed';
    const e = r.edge ?? (fixed ? edgeOf(h!, r.el) : '');
    if (!e && (!h || win.getComputedStyle(h).position !== 'sticky')) return r;
    return { ...r, part: e ? edgePart(lay, e) : stickPart(lay, h!) };
  };
  /**
   * The fixed box el is held in, when it floats, else null. It floats when the page made it or what
   * is in it float in this load, when it is held off the screen's top and bottom edges, where a bar
   * is not, or when it is still in a slot of the page's column: beside a placeholder (an empty
   * element with a size), or in an element that sits between blocks of the page's own. A bar is
   * put at the start or the end of the body, or in a wrapper there.
   */
  const afloatAt = (el: Element): Element | null => {
    const h = flow(el);
    if (!h || !fixed(h)) return null;
    for (let e: Element | null = el; e; e = e === h ? null : flatParent(e)) if (floated.has(e)) return h;
    const v = screen();
    const r = docRect(h);
    if (r.y - v.y > NEAR && v.y + v.h - r.y - r.h > NEAR) return h;
    const p = flatParent(h);
    if (!p || p === doc.body || flow(p)) return null;
    if (
      [...p.children].some(
        (c) => c !== h && !fixed(c) && area(c) > 0 && !c.children.length && !c.textContent!.trim(),
      )
    )
      return h;
    // Its slot is in the column: it, or what holds it, sits between blocks of the page's own.
    const block = (x: Element | null) => !!x && !fixed(x) && !!x.getClientRects().length && own(x);
    for (let q: Element | null = p; q && q !== doc.body; q = flatParent(q))
      if (block(q.previousElementSibling) && block(q.nextElementSibling)) return h;
    return null;
  };
  ctx.floats = (e) => !!afloatAt(e);
  const locate = (a: Anchor, share?: boolean): [number, number, Element, AnchorRef][] => {
    const gs: [number, number, Element, AnchorRef][] = [];
    for (const f of a.refs!) {
      if (f.k === 4) {
        const p = edgeAt(f.e ?? 'tl');
        gs.push([p.x + f.x!, p.y + f.y!, doc.documentElement, f]);
        continue;
      }
      const el = q(f.css);
      const r = el && docRect(el);
      if (f.k === 6) {
        const p = el && beside(el, f);
        if (p) gs.push([p.x, p.y, el!, f]);
        continue;
      }
      const bottom = f.k === 1 || f.k === 3;
      if (r && r.w + r.h && has(el, f))
        gs.push([share ? across(r, f) : r.x + f.x!, r.y + (bottom ? r.h : 0) + f.y!, el, f]);
    }
    return gs;
  };
  /**
   * The x a block gives (`w` its width when written) to a note whose words are a player's or an
   * ad's, as the clock site's timer: over the block, at its width now, so the note keeps its share
   * of a row that took another width, where the player and the ad keep to its sides; past one of
   * its sides, from that side. Other notes keep their x from the block's left edge, as the page's
   * own content does.
   */
  const across = (r: Rect, f: AnchorRef): number => {
    const x = f.x!;
    const w = f.w;
    return !w || r.w === w || x < 0 ? r.x + x : x > w ? r.x + r.w + x - w : r.x + (x * r.w) / w;
  };
  /**
   * The origin a box beside the ink gives (`k` 6): from its near edge and its top, at the box's
   * size now. Null when the box has no size, or is not in the page's flow (it floats).
   */
  const beside = (el: Element, f: AnchorRef): Point | null => {
    const r = docRect(el);
    const h = flow(el);
    if (!r.w || !r.h || !f.w || (h && /fixed|sticky/.test(win.getComputedStyle(h).position))) return null;
    const s = r.w / f.w;
    return { x: (f.e === 'r' ? r.x : r.x + r.w) + f.x! * s, y: r.y + f.y! * s };
  };
  /**
   * On each axis the first reference found that tells it. They are kept in the order of the flow:
   * the block right before the note's content, then its container. One that is gone or whose words
   * changed is passed over, and the next one takes over.
   *
   * The block before the column (`k` 3), kept when the note's content was the first thing in its
   * column, places it only when the two disagree: when the content the note was written over moved
   * out of the column's top, as an in-text slot put between other paragraphs, or something else came
   * between that block and the column, as a notice put in above a slot. The content, found by its
   * anchor's exact path only, says which: the place where the note's anchor box lies over it wins.
   * When it lies over both or neither, or is not found, the column places the note, as before. So
   * the note's place is always one the page's own content gives; the content only chooses.
   */
  const byRefs = (a: Anchor, f: NoteFrame, screenOnly?: boolean): Resolved | null => {
    // In another layout only a screen edge tells: the others were measured in the layout written in.
    const e0 = resolvePath(ctx, a.path).next().value;
    const fe = e0 && foreign(e0);
    const all = locate(a, !!fe && (fe.matches(BOXES) || !!fe.querySelector(BOXES))).filter(
      (g) => !screenOnly || g[3].k === 4,
    );
    // The block after (`k` 5) is in the order only when it was kept before the column.
    const c = a.refs!.findIndex((g) => g.k === 2);
    const gs = all.filter(
      (g) => g[3].k !== 3 && g[3].k !== 6 && (g[3].k !== 5 || c < 0 || a.refs!.indexOf(g[3]) < c),
    );
    // By a screen edge, that edge places it: the bar on it changes with its ad (its wrapper grows,
    // shrinks to a close button, is swapped for one of another width or hidden), and the edge does
    // not. Its other references, inside the bar, were the order before the edge was kept.
    const k4 = gs.find((g) => g[3].k === 4);
    let x = k4 ?? gs.find((g) => !Number.isNaN(g[0]));
    let y = k4 ?? gs.find((g) => !Number.isNaN(g[1]));
    if (!x || !y) return null;
    // The blocks before and after the content, and the block before the column: when the place
    // found is not over the content and one of them is, by more than 2 px apart, that one wins.
    const e = e0;
    if (e && fe) {
      const r = docRect(e);
      const over = (g: [number, number, ...unknown[]]): boolean => {
        const cx = g[0] + f.w / 2 - r.x;
        const cy = g[1] + f.h / 2 - r.y;
        return cx >= 0 && cx <= r.w && cy >= 0 && cy <= r.h;
      };
      const at: [number, number] = [x[0], y[1]];
      const b = over(at)
        ? null
        : all.find(
            (g) =>
              g[3].k! & 1 &&
              g[3].k !== 4 &&
              Math.max(Math.abs(g[0] - at[0]), Math.abs(g[1] - at[1])) > NEAR &&
              over(g),
          );
      if (b) x = y = b;
    }
    const edge = x[3].k === 4;
    const out: Resolved = {
      origin: { x: x[0], y: y[1] },
      scale: 1,
      box: edge ? screen() : docRect(x[2]),
      el: x[2],
      method: 'refs',
      score: 0.5,
    };
    // On a bar or in a scrolling area, the note moves with it as its anchor does. By a screen
    // edge, it stays on the screen.
    const h = flow(x[2]);
    if (edge || y[3].k === 4) {
      out.pinned = true;
      out.edge = (edge ? x : y)[3].e ?? 'tl';
    } else if (h && /fixed|sticky/.test(win.getComputedStyle(h).position)) out.pinned = true;
    else if (h) out.scroller = h;
    return out;
  };
  /** Drawn and not hidden. */
  const shows = (e: Element): boolean =>
    win.getComputedStyle(e).visibility !== 'hidden' && !!e.getClientRects().length;
  /** A fixed box drawn wholly off the screen, as a bar a transform slid away. */
  const slidOff = (h: Element): boolean => shows(h) && !meets(docRect(h), screen());
  /** Shown and held in a fixed flow: content that floats now. */
  const floats = (e?: Element | null): boolean => {
    const h = e && shows(e) && flow(e);
    return !!h && fixed(h);
  };
  /** Written on content that floats (`f`). */
  const afloat = (a: Anchor): boolean => !!a.refs?.some((g) => g.f);
  /** Not the layout the note was written in: another scale or window width. */
  const moved = (f: NoteFrame, scale: number): boolean =>
    scale !== 1 || Math.abs(win.innerWidth - f.viewportW) > 1;
  /**
   * The anchor's own element is there, is the page's own, and is right inside the note's column.
   * The column is the element right round what the note was on: when that was not the anchor's
   * element, the ink was over content that was not the page's own when it was written. Content a
   * script builds before the page is first seen looks like the page's own until it changes; the
   * references know better from when the note was written. The same for an element the live text
   * step holds the note on.
   */
  const held = (a: Anchor, el = resolvePath(ctx, a.path).next().value): boolean => {
    const c = a.refs?.find((f) => f.k === 2);
    return !!el && !foreign(el) && (!c || q(c.css) === flatParent(el));
  };
  /**
   * Every result of the resolver passes here, from the full ladder and from the quick rung. An
   * anchor found on the page's own content places the note, as before. When it is found on
   * content that is not the page's own, or not found, the references place it, in the layout the
   * note was written in. Not when the anchor's own content is there but hidden: the note hides
   * with it. On a fixed or sticky bar or in a scrolling area, an anchor found stands, and the
   * references there place it when it is not.
   */
  /** Notes beside a box that is not in its slot now, in another layout: hidden, not in the tray. */
  const off = new WeakSet<Anchor>();
  const place = (a: Anchor, f: NoteFrame, r: Resolved | null): Resolved | null => {
    off.delete(a);
    // Found by its own element, or by what is round it when that is gone (a slot's place): only
    // the first is the anchor found on the page's own content. A note on live text is held by the
    // live text step on the node it was seen on, also where the page moved that node, as a
    // reordered row of clocks. Only while nothing holds it, as for the frame in which a script
    // puts back its words, do references place it. Both hold it only on the page's own element
    // right inside its column: words in an ad or a player change, and other slots show look-alikes.
    // Measured in the layout written in, the references say nothing in another, where an anchor
    // found stands. Not one whose own element is the page's own but outside the column, as the
    // words a joined note began on above an ad: most of its ink was over the ad, and the column
    // places it.
    // On a bar or in a scrolling area, as elsewhere, only the anchor found on its own element of
    // the page's own stands in the layout written in; else the references there place the note.
    // In another layout an anchor found there stands, except for a note over a bar pinned to the
    // screen, which keeps the screen edge the bar is pinned to (`k` 4): that edge is always there,
    // whether the bar or its ad came or not, and the bar's wrappers round its ad take that ad's size.
    // The layout is the page's: its window width and the text size of its own content. The size
    // of content that is not its own, as an ad of another size, is not the layout.
    // A note with no references, saved before them, is never placed on content that floats, which
    // it was not written on: it waits in the tray until that content is back in its slot.
    const e = resolvePath(ctx, a.path).next().value;
    // A note with no references, saved before them, is never placed on content that floats, nor
    // by a look-alike while what it was on floats: it waits in the tray until that is back in its
    // slot. Content not the page's own never hides it, as a player hidden while its copy floats.
    if (!a.refs) {
      const out = (x?: Element | null) => !!x && !!foreign(x) && !!afloatAt(x);
      if ((r && out(r.el)) || (!a.box && out(e))) return null;
      if (!r || !foreign(r.el)) return r;
      let h = r.el;
      while (!shows(h) && !own(h) && flatParent(h)) h = flatParent(h)!;
      return shows(h) ? { ...r, el: h } : r;
    }
    // Written on content that floats: shown only while it floats. Found by its own path, else, as
    // a player's frame swapped for a video or for a frame with another id, by what floats where
    // its screen edge puts it. On a box of the size written, the box places it: it goes where the
    // box floats, also when the page moves it into another fixed wrapper.
    if (afloat(a)) {
      let fe = floats(e) ? e : null;
      const g = !fe && byRefs(a, f, true);
      if (g) {
        for (let x = at(g.origin.x + f.w / 2, g.origin.y + f.h / 2) ?? null; x && !fe; x = flatParent(x))
          if (floats(x) && fixed(x)) fe = x;
          else if (floats(x)) {
            const t = docRect(x);
            if (Math.abs(t.w - f.w) <= NEAR && Math.abs(t.h - f.h) <= NEAR) fe = x;
          }
      }
      if (!fe) return null;
      const t = docRect(fe);
      if (a.type === 'media' && Math.abs(t.w - f.w) <= NEAR && Math.abs(t.h - f.h) <= NEAR)
        return {
          origin: { x: t.x, y: t.y },
          scale: 1,
          box: t,
          el: fe,
          method: 'refs',
          score: 0.5,
          pinned: true,
        };
    }
    // On content that is itself sticky, saved before references were measured where that content
    // sits in the flow (`s`, 034891d): they were measured where it stuck when written. The note's
    // own place on that content holds it: the box part's level on it, else the anchor found in it.
    const st = e && flow(e);
    const col = a.refs.find((g) => g.k === 2);
    if (
      st &&
      !a.refs.some((g) => g.s) &&
      win.getComputedStyle(st).position === 'sticky' &&
      col &&
      q(col.css)?.contains(st)
    ) {
      const b = a.box?.up.find((u) => u.id && u.id === st.id);
      const t = docRect(st);
      if (b)
        return {
          origin: { x: t.x + b.x * t.w, y: t.y + b.y * t.h },
          scale: 1,
          box: t,
          el: st,
          method: 'box',
          score: 1,
          pinned: true,
        };
      if (r && st.contains(r.el)) return r;
    }
    const pin = a.refs.some((g) => g.k === 4);
    // A note by a screen edge is on a bar that stays on the screen, as the ink mostly was when it
    // was written: that edge places it in every layout, whatever its anchor finds on the page.
    if (pin) {
      // Slid off the screen by a transform, or so placed: the note hides with its bar.
      const h = e && flow(e);
      if (h && fixed(h) && slidOff(h)) return null;
      return byRefs(a, f, true) ?? r;
    }
    const lay = moved(f, r && !foreign(r.el) ? r.scale : 1);
    // In another layout, a note not on words that was written right beside a box of the page's
    // flow, as a loop next to a video in its slot, keeps its place beside that box: sites size
    // and move their ads and players with the screen, and the blocks round them take another
    // width, so offsets from those blocks no longer say where the note was.
    const sb = lay && !pin && r?.method !== 'box' && a.refs.find((g) => g.k === 6);
    const sel = sb && q(sb.css);
    const sp = sel && beside(sel, sb);
    // The ink keeps its size with the box beside it, as it does on a box that grew or shrank.
    if (sp)
      return {
        origin: sp,
        scale: docRect(sel).w / sb.w!,
        box: docRect(sel),
        el: sel,
        method: 'refs',
        score: 0.5,
      };
    // In another layout an anchor found on content not the page's own stands only for a box (a
    // frame, a video): words a player or an ad keeps, as a player's ticking timer, go where that
    // content goes, into a player that floats, and the note with them.
    // In another layout a note on a box that is not there (an ad the site leaves out at this width:
    // its path finds nothing, and only the stable element round it places the note) waits for it,
    // hidden, not in the tray: that place
    // was measured in the layout it was written in. It is back on the box when the box is (CONTRACT).
    const sl = a.box?.n ? a.box.up[a.box.n] : null;
    if (
      lay &&
      !pin &&
      a.box &&
      (!r ||
        (r.method === 'box' &&
          !!sl &&
          r.el.localName === sl.tag &&
          (!sl.id || r.el.id === sl.id) &&
          !resolvePath(ctx, a.box.path).next().value))
    ) {
      off.add(a);
      return null;
    }
    const fe = e && foreign(e);
    const other = !e || !foreign(e) || a.type === 'media' || !!a.box || r?.el === e;
    const mine = r && (!foreign(r.el) || a.type === 'media' || !!a.box);
    if (
      r &&
      (r.pinned || r.scroller
        ? held(a, e) || (lay && !pin && !!mine && other)
        : lay
          ? !pin &&
            (!e ||
              (foreign(e) && (a.type === 'media' || !!a.box)) ||
              held(a, e) ||
              // Its own element, put in by a script but holding no box, in the page's flow, as a
              // city clock in a row the site builds: it is laid out as the page's own is.
              (r.el === e && !!fe && !fe.matches(BOXES) && !fe.querySelector(BOXES) && !floats(e)))
          : held(a, a.live || r.method === 'live' ? r.el : e) && !foreign(r.el))
    )
      return r;
    // In another layout a note written beside a box is placed beside it, or hidden while that box
    // is not in its slot (it floats, or the player that holds it is built again): the references
    // round it were measured in the layout written in, and could put it on the box.
    if (sb) {
      off.add(a);
      return null;
    }
    // Hidden with the page's own content its anchor is on; content not the page's own does not
    // hide it. In another layout, a note not on a box whose words are not found now, their element
    // gone or not the page's own block in its column (a player's timer while the player swaps its
    // frame or is built again), is placed by its references, the nearest first, as when the words
    // are found.
    if (
      !r &&
      !pin &&
      (lay ? (!!e && held(a, e)) || !!a.box || a.type === 'media' : held(a) && resolver.hidden?.(a))
    )
      return null;
    return byRefs(a, f, pin && lay) ?? r;
  };
  resolver.use?.(() => (a, f, ladder) => pin(a, place(a, f, ladder())));
  // A note on content that floats is hidden while that content does not float, never in the tray.
  const hid = resolver.hidden;
  resolver.hidden = (a) => {
    const e = resolvePath(ctx, a.path).next().value;
    const h = e && a.refs?.some((x) => x.k === 4) && flow(e);
    // A note on a box written in its slot, while that box floats: hidden with the slot, not gone.
    // So is a note beside such a box in another layout while the box is not in its slot: the slot
    // and the note beside it are then off the screen.
    return (
      hid?.(a) ??
      (afloat(a)
        ? (e ?? doc.documentElement)
        : h && fixed(h) && slidOff(h)
          ? h
          : a.refs && a.box && e && afloatAt(e)
            ? e
            : off.has(a)
              ? doc.documentElement
              : null)
    );
  };
  // The quick rung too. When it does not decide, a note on content that is not the page's own, or
  // whose element is gone, is placed by its references now; any other goes on to the full ladder.
  const quick = resolver.quick;
  if (quick)
    resolver.quick = (a, f, t) => {
      const r = quick(a, f, t);
      return !r && held(a) ? undefined : (pin(a, place(a, f, r ?? null)) ?? undefined);
    };

  /**
   * The boxes that stay on the screen under the ink (bars and players that float), each with the
   * element of it most often on top, and the one the ink belongs to: when together they hold at
   * least half of the ink's box, the one with the larger share of it, a tie to a bar. Else null.
   */
  const owner = (box: Rect): [Element | null, Map<Element, Element>] => {
    const top = new Map<Element, Element>();
    const hits = new Map<Element, number>();
    for (let i = 0; i < 49; i++) {
      const e = at(box.x + (box.w * ((i % 7) + 0.5)) / 7, box.y + (box.h * (((i / 7) | 0) + 0.5)) / 7);
      const h = e && flow(e);
      if (!h || !fixed(h)) continue;
      hits.set(e, (hits.get(e) ?? 0) + 1);
      if ((hits.get(e) ?? 0) > (hits.get(top.get(h)!) ?? 0)) top.set(h, e);
    }
    let o: Element | null = null;
    let most = -1;
    let sum = 0;
    for (const h of top.keys()) {
      const r = docRect(h);
      const w = Math.min(box.x + box.w, r.x + r.w) - Math.max(box.x, r.x);
      const t = Math.min(box.y + box.h, r.y + r.h) - Math.max(box.y, r.y);
      const a = w > 0 && t > 0 ? w * t : 0;
      sum += a;
      if (a > most || (a === most && !afloatAt(h))) {
        o = h;
        most = a;
      }
    }
    return [sum && 2 * sum >= box.w * box.h ? o : null, top];
  };
  /**
   * References for ink in box with its origin at o: where it sits in the flow of its column. Ink
   * on a fixed or sticky bar or in a scrolling area takes them there only: it is a flow of its own.
   */
  const pick = (box: Rect, o: Point, a: Anchor): AnchorRef[] => {
    const c = at(box.x + box.w / 2, box.y + box.h / 2);
    // The content not the page's own that the ink is on: its anchor's, else the first that meets
    // the ink.
    const el = resolvePath(ctx, a.path).next().value;
    // In a fixed box, what the ink is on ends at that box: what holds the slot it left is not under it.
    const fh = el && flow(el);
    let s = el && foreign(el, fh && fixed(fh) ? fh : null);
    // A box that stays on the screen the ink does not belong to is not under it.
    const [ow] = owner(box);
    const mine = (e: Element): boolean => {
      const h = flow(e);
      return !h || !fixed(h) || h === ow;
    };
    for (const e of [...lateEls, ...doc.querySelectorAll(BOXES)])
      s ||= meets(docRect(e), box) && mine(e) && foreign(e);
    // The block the note is on (that content, else its anchor's element, else the one under the
    // ink), and its column: the page's own element right round it.
    const k = s || el;
    const col = k ? flatParent(k) : c;
    if (!col) return [];
    // Content that is itself sticky is in the flow of its column until the page scrolls past it,
    // and only within its container: it is taken as what it is when written, in that flow.
    let home = flow(k || col);
    let lifted = 0;
    if (home && home === k && win.getComputedStyle(k).position === 'sticky') {
      home = flow(col);
      // Measured from where it sits in the flow, also when written while it sticks, and marked so.
      o = { x: o.x, y: o.y - lift(k) };
      lifted = 1;
    }
    /** The page's own, drawn, in the same flow, and found again by its own path. */
    const ok = (e: Element): boolean => {
      const r = docRect(e);
      const c = pathOf(e).css;
      return !!(r.w + r.h) && !foreign(e) && flow(e) === home && c.length <= 8192 && q(c) === e;
    };
    // The block right before the content in its column, the nearest of the page's own that ends
    // above it: in the flow of a page that is what places it. Then the column itself.
    const top = k ? docRect(k).y : box.y;
    let b = k ? k.previousElementSibling : col.lastElementChild;
    for (; b; b = b.previousElementSibling) {
      const r = docRect(b);
      if (r.y + r.h <= top && ok(b)) break;
    }
    // In a row, beside other elements of its column, the page's own element the note is on places
    // it first: the row may be reordered, and the column's place across is then a sibling's.
    const t = k && docRect(k);
    const row =
      t &&
      [...col.children].some((e) => {
        const r = docRect(e);
        return e !== k && r.w > 0 && r.y < t.y + t.h && r.y + r.h > t.y;
      });
    // The content first in its column: the page's own block right before the column in the flow,
    // down to its last block of words. It tells whether the content or something else is in the
    // way when the two disagree.
    const ends = (e: Element): boolean => {
      const r = docRect(e);
      return r.y + r.h <= top && ok(e);
    };
    let p: Element | null = null;
    for (let e: Element | null = k && !b ? col : null; !p && e && e !== doc.body; e = flatParent(e))
      for (p = e.previousElementSibling; p && !ends(p); p = p.previousElementSibling);
    for (let d = p?.lastElementChild; d; )
      if (ends(d)) {
        p = d;
        d = d.lastElementChild;
      } else d = d.previousElementSibling;
    // The block right after the content in its column, the nearest of the page's own that starts
    // below it, from its top edge. Content that is not the page's own between a block and the
    // note's content may change size or go, so that gap cannot be trusted: the block after comes
    // first in the order when the gap before holds such content and its own gap does not, or is
    // shorter. Else it only tells, as the block before the column does, which place is over the
    // content when the two disagree.
    const bot = t ? t.y + t.h : 0;
    let n = t && !row ? k.nextElementSibling : null;
    for (; n; n = n.nextElementSibling) if (docRect(n).y >= bot && ok(n)) break;
    const loose = (a: Element | null, z: Element | null): boolean => {
      for (let e = a?.nextElementSibling; e && e !== z; e = e.nextElementSibling)
        if (e.getClientRects().length && !own(e)) return true;
      return false;
    };
    const ahead =
      n && b && loose(b, k) && (!loose(k, n) || docRect(n).y - bot < top - docRect(b).y - docRect(b).h);
    const out: AnchorRef[] = [];
    // On a bar pinned to the screen, last: the screen edge it is pinned to, the one thing that is
    // always there, whether the bar or what it holds came or not. Which edge is told by where the
    // bar is when written: the top or bottom edge, the nearer one; across, the middle of the screen
    // when the content the note is on is centred there, else the nearer side.
    let edge: AnchorRef | undefined;
    if (home && win.getComputedStyle(home).position === 'fixed') {
      // On the bar only when the ink belongs to it: a stroke that only reaches onto the bar from
      // the page is the page's, and keeps no references there.
      if (ow !== home) return [];
      const e = edgeOf(home, k || col);
      const p = edgeAt(e);
      edge = { css: ':root', h: '', x: r1(o.x - p.x), y: r1(o.y - p.y), k: 4, e };
      // A box that floats is not a bar, as a player in a corner while its slot is out of view:
      // the note is shown only while it floats. Its content may look like the page's own, as a
      // player the page built before the chunk came in and has not changed since.
      if (k && afloatAt(k)) edge.f = 1;
    }
    for (const e of [row && k, ahead && n, b, col, p, !ahead && n])
      if (e && ok(e)) {
        const r = docRect(e);
        const f = e === b ? 1 : e === col ? 2 : e === p ? 3 : e === n ? 5 : 0;
        const t = f !== 2 && steady(e);
        out.push({
          css: pathOf(e).css,
          h: refKeys(e, f === 2).next().value!,
          x: r1(o.x - r.x),
          y: r1(o.y - r.y - (f === 1 || f === 3 ? r.h : 0)),
          w: r1(r.w),
          ...(f && { k: f as 1 | 2 | 3 | 5 }),
          ...(t && { t }),
          ...(lifted && { s: 1 as const }),
        });
      }
    if (edge) out.push(edge);
    // Not tied to words, in the page's flow: the box right beside the ink, as a video in its slot, on
    // the nearer side, when the ink reaches it or comes within 120 px of it on its rows and lies
    // mostly off it (`k` 6).
    if (!home && a.type !== 'text') {
      let best: [number, Element, string] | null = null;
      for (const b of doc.querySelectorAll(BOXES)) {
        const r = docRect(b);
        const h = flow(b);
        if (!r.w || !r.h || (h && /fixed|sticky/.test(win.getComputedStyle(h).position))) continue;
        if (r.y >= box.y + box.h || r.y + r.h <= box.y) continue;
        const cx = box.x + box.w / 2;
        if (cx >= r.x && cx <= r.x + r.w) continue;
        const side = cx < r.x ? 'r' : 'l';
        const gap = side === 'r' ? r.x - box.x - box.w : box.x - r.x - r.w;
        if (gap <= 120 && (!best || gap < best[0])) best = [gap, b, side];
      }
      const c = best && pathOf(best[1]).css;
      if (best && c && c.length <= 8192 && q(c) === best[1]) {
        const r = docRect(best[1]);
        out.push({
          css: c,
          h: '',
          x: r1(o.x - (best[2] === 'r' ? r.x : r.x + r.w)),
          y: r1(o.y - r.y),
          k: 6,
          e: best[2],
          w: r1(r.w),
        });
      }
    }
    return out;
  };

  /**
   * A note keeps references unless it is in a frame or on words of the page's own, which it holds to alone, and no strokes
   * joined it here over anything else (g). A note tied to words it is under is not on them, and keeps them.
   */
  const want = (a: Anchor, g?: boolean): unknown => {
    const el = resolvePath(ctx, a.path).next().value;
    // None learned for a note on live text: the live step holds it, where the page may have moved it.
    // So also while its live part is on its way, as in the pass that found its words live.
    return (
      !a.frame &&
      !a.live &&
      !ctx.liveTold?.(a) &&
      (g || a.type !== 'text' || a.place !== 'on' || a.refs || (el && foreign(el)))
    );
  };

  // Writing: a note gets its references as it is written.
  const prev = ctx.boxed;
  ctx.boxed = (d0: Described, box: Rect, again?: () => Described): Described => {
    let d = prev ? prev(d0, box) : d0;
    // A stroke over boxes that stay on the screen, bars and players that float, is one box's when
    // together they hold at least half of its ink: the one with the larger share. Else it is the
    // page's, as if they were not there. It is described again with the boxes it is not on left out
    // of every hit test: the page's, and scrolls with it, or on the box it belongs to.
    look();
    const [o, top] = owner(box);
    if (!o) {
      const b = was(box);
      if (b && !app(box)) return onBar(d, b);
    }
    const fe = resolvePath(ctx, d.anchor.path).next().value;
    const fx = fe && flow(fe);
    if (again && fx && fixed(fx) && fx !== o) {
      const off = [...new Set([fx, ...top.keys()])].filter((h) => h !== o);
      const st = off.map((h) => h.getAttribute('style'));
      for (const h of off) {
        const s = (h as HTMLElement).style;
        s.setProperty('pointer-events', 'none', 'important');
        s.setProperty('visibility', 'hidden', 'important');
      }
      try {
        d0 = again();
        d = prev ? prev(d0, box) : d0;
      } finally {
        for (const [i, h] of off.entries()) {
          if (st[i] === null) h.removeAttribute('style');
          else h.setAttribute('style', st[i]!);
        }
        ma.takeRecords();
      }
    }
    return settle(d, box, o, top);
  };
  /**
   * A bar seen in this load, empty at this instant or not hit (its ad being put in again, or
   * collapsed), that holds at least half of the ink's box at its last rect: the one with most.
   */
  const was = (box: Rect): { r: DOMRect; p: ElementPath; f: boolean } | null => {
    const x = box.x - win.scrollX;
    const y = box.y - win.scrollY;
    let best = null;
    let most = (box.w * box.h) / 2;
    for (const b of bars.values()) {
      const w = Math.min(x + box.w, b.r.right) - Math.max(x, b.r.left);
      const h = Math.min(y + box.h, b.r.bottom) - Math.max(y, b.r.top);
      if (w > 0 && h > 0 && w * h >= most) {
        best = b;
        most = w * h;
      }
    }
    return best;
  };
  /**
   * An app's frame in the page's flow under the middle of the ink: it owns the ink (anchor/framed.ts),
   * never a bar that is empty for a moment over it.
   */
  const app = (box: Rect): boolean => {
    const u = at(box.x + box.w / 2, box.y + box.h / 2);
    if (u?.localName !== 'iframe') return false;
    for (let x: Element | null = u; x; x = flatParent(x))
      if (/fixed|sticky/.test(win.getComputedStyle(x).position)) return false;
    return true;
  };
  /**
   * Ink on such a bar: on the bar's element and on the screen edge it is pinned to, as ink written
   * on it while it shows (`k` 4). Not on the page's words under it, which scroll.
   */
  const onBar = (d: Described, b: { r: DOMRect; p: ElementPath; f: boolean }): Described => {
    const v = screen();
    const r = b.r;
    const l = r.left;
    const rr = v.w - r.right;
    const e =
      (v.h - r.bottom < r.top ? 'b' : 't') + (Math.abs(l - rr) <= 2 * NEAR ? 'c' : l > rr ? 'r' : 'l');
    const p = edgeAt(e);
    const { box: _b, live: _l, media: _m, ...a } = d.anchor;
    return {
      ...d,
      anchor: {
        ...a,
        type: 'block',
        quote: { exact: '', prefix: '', suffix: '' },
        path: b.p,
        refs: [
          {
            css: ':root',
            h: '',
            x: r1(d.origin.x - p.x),
            y: r1(d.origin.y - p.y),
            k: 4,
            e,
            ...(b.f && { f: 1 as const }),
          },
        ],
      },
    };
  };
  /**
   * The rest of writing, for ink in box that belongs to o (a box that stays on the screen, or the
   * page with null): its anchor and its references.
   */
  const settle = (d: Described, box: Rect, o: Element | null, top: Map<Element, Element>): Described => {
    // Belongs to a box its anchor is not on, as a stroke over a player, a gap and a bar with no
    // majority of hits on either: tied to what of that box is most under it.
    const on = o && top.get(o);
    const ae = resolvePath(ctx, d.anchor.path).next().value;
    if (on && (!ae || flow(ae) !== o)) d = { ...d, anchor: { ...d.anchor, path: pathOf(on) } };
    // Under words that are not the page's own, as a player's, which change: the block's bottom edge.
    const a = d.anchor;
    const el = resolvePath(ctx, a.path).next().value;
    if (a.place === 'below' && a.type === 'text' && el && foreign(el)) {
      const r = docRect(el);
      d = {
        anchor: { ...a, type: 'block' },
        frame: { ...d.frame, w: r.w, h: r.h },
        origin: { x: r.x, y: r.y + r.h },
      };
    }
    const refs = want(d.anchor) ? pick(box, d.origin, d.anchor) : [];
    return refs.length ? { ...d, anchor: { ...d.anchor, refs } } : d;
  };

  // Learning, once per note and load, at the first pass that places it once the page has loaded,
  // and again when strokes join it. A pass before the load event is learned from when the load
  // event comes.
  const told = new WeakSet<object>();
  const count = new Map<string, number>();
  let last: readonly Placed[] = [];
  const learn = (): void => {
    const byId = new Map(record().notes.map((n) => [n.id, n]));
    const update: Note[] = [];
    for (const p of last) {
      const n = byId.get(p.id);
      const a = n?.anchor as Anchor;
      const b = p.bbox;
      // Strokes joined it here: its anchor and references are from its first stroke, and the
      // ink may now be over more, such as content that is not the page's own.
      const k = n?.strokes.length ?? 0;
      const grown = k > (count.get(p.id) ?? k);
      count.set(p.id, k);
      // Only on the screen, where what is under it can be seen, and in the layout the note was
      // written in, where its place is the one written.
      if (
        !n ||
        (told.has(a) && !grown) ||
        n.kind !== 'ink' ||
        p.docked ||
        p.collapsed ||
        moved(n.frame, p.scale) ||
        !at(b.x + b.w / 2, b.y + b.h / 2)
      )
        continue;
      told.add(a);
      if (!want(a, grown)) continue;
      // New ones only when some are not found: the next in the flow placed it, and new ones are
      // measured where it is drawn. When all are found, the page round the note may have another
      // shape for now (a slot with no room yet), and new ones measured now could be wrong later.
      // A note by a screen edge is not renewed: that edge is always found, and a reference on its
      // bar is missing only while the bar is not there, where new ones would be measured on the
      // page under it. Nor is a note with a box beside it (k 6): that box, an ad or a player in
      // its slot, is missing only until it comes in, and the page round it has another shape till then.
      if (
        !grown &&
        a.refs &&
        (locate(a).length === a.refs.length || a.refs.some((f) => f.k === 4 || f.k === 6))
      )
        continue;
      const refs = pick(b, p.origin, a);
      if (refs.length) update.push({ ...n, anchor: { ...a, refs } });
    }
    if (update.length) commit({ update });
  };
  win.addEventListener('load', learn);
  ctx.placed = (p) => {
    last = p;
    // A note written over a frame, a video or a canvas before the box chunk came in has no box part,
    // and no read path could place it once the box shows other content: it gets one when it is
    // placed, from where it is drawn.
    const up: Note[] = [];
    for (const q of box ? p : []) {
      const n = record().notes.find((x) => x.id === q.id);
      const a = n?.anchor;
      const el = a?.type === 'media' && !a.box && resolver.locate?.(a);
      if (el && box!.FOREIGN.has(el.localName))
        up.push({ ...n!, anchor: { ...a, box: box!.boxPart(ctx, el, q.origin) } });
    }
    // A note saved before references on a box that floats now, as a player in a corner, written
    // on it while it floated: the box floats only while its slot is out of view, so the place the
    // note was saved at, which the page's own levels round the box give, is away from that slot.
    // Laid on the box as written, its ink is told the rule of new ink (one stroke, one owner):
    // when boxes that stay on the screen hold half of it, it gets the references of new ink there,
    // and stays on the screen with them. Else it waits, as before, for the box to be back.
    for (const q of p) {
      const n = record().notes.find((x) => x.id === q.id);
      const a = n?.anchor;
      const L = a?.box?.up[0];
      const e =
        a &&
        !a.refs &&
        L &&
        n.kind === 'ink' &&
        !moved(n.frame, q.scale) &&
        resolvePath(ctx, a.path).next().value;
      const h = e && shows(e) && afloatAt(e);
      if (!h) continue;
      const r = docRect(e);
      const sr = docRect(flatParent(h) ?? h);
      if (
        Math.abs(r.w - L.w) > NEAR ||
        Math.abs(r.h - L.h) > NEAR ||
        meets(q.bbox, { ...sr, w: Math.max(sr.w, r.w), h: Math.max(sr.h, r.h) })
      )
        continue;
      const o = { x: r.x + L.x * r.w, y: r.y + L.y * r.h };
      const b = { ...q.bbox, x: q.bbox.x + o.x - q.origin.x, y: q.bbox.y + o.y - q.origin.y };
      const [ow, top] = owner(b);
      const d = ow && settle({ anchor: a, frame: n.frame, origin: o }, b, ow, top);
      if (d?.anchor.refs?.some((f) => f.k === 4)) {
        // Not learned from where the page's levels drew it this pass.
        told.add(a);
        up.push({ ...n, anchor: d.anchor });
      }
    }
    if (up.length) commit({ update: up });
    if (doc.readyState === 'complete') learn();
  };
  // A note that only its references place, whose own part of the page is gone, is truly gone: the
  // tray, not a place the rest of the page guesses (ANCHORING 8, "Truly gone").
  if (box)
    resolver.use?.(() => (a, _f, ladder) => {
      const res = ladder();
      return res?.method === 'refs' && sectionGone(doc, a) ? null : res;
    });
}
