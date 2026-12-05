/**
 * References round notes that are not on words (Anchor.refs, FORMAT "References"), and which parts
 * of the page are its own.
 *
 * A note beside the words, over a box or between blocks is tied to one element by its anchor. When
 * that element is content the page builds late or keeps changing, such as a player a script puts
 * in, it may be gone, elsewhere or rebuilt on the next load. So the note also keeps up to four
 * elements of the page's own round it, each with the distance it was written at. While its anchor
 * is found on content that holds still, the anchor places it, as before. When the anchor is not
 * found, or is found on content that is not the page's own, the place most references agree on
 * places it. The viewer loads this chunk before its first pass when a note of the page has
 * references, so such a note is placed once, with the others.
 *
 * The page's own content is what was there when the page was first seen. Not its own: an element
 * added after that, an embedded box (a frame, a video, a canvas, an embed or an object), and an
 * element round such a box that is mostly the box (a slot, a player's title and buttons).
 *
 * Which references: a note that touches content not the page's own (a slot, a player) keeps the
 * page's elements above that content, where it comes from in the page, so a change of the content's
 * size, words or place does not move the note. Any other note keeps the nearest page content round
 * it.
 *
 * Learning: once the page has loaded, a note whose references are missing or do not all put it
 * where it is drawn gets new ones, measured where it is drawn, in the layout it was written in.
 * The ink does not move. Notes saved without references get them the same way.
 */
import type {
  Anchor,
  AnchorContext,
  AnchorRef,
  Described,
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

/** References agree when they put the note within this many CSS px of each other. */
const SAME = 3;

/** Embedded boxes. A frame set has no body to write on, so its frames are left out. */
const BOXES = 'iframe,video,canvas,embed,object';

const gap = (a: Rect, b: Rect): number =>
  Math.hypot(Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w), Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h));
const r1 = (n: number): number => Math.round(n * 10) / 10;
/** Two places further apart than references that agree. */
const apart = (a: Point, b: Point): boolean => Math.hypot(a.x - b.x, a.y - b.y) > SAME;

export function useRefs(
  resolver: Resolver,
  ctx: AnchorContext,
  record: () => { notes: Note[] },
  commit: (p: Patch) => void,
  hash: (s: string) => string,
): void {
  const doc = ctx.doc;
  /** The words of a reference (Anchor.refs) as a hash. Digits count as 0, so a clock or a price keeps it. */
  const refKey = (el: Element): string => {
    // Its own words: not those of what was added to it later or of a box in it, as a slot's ad.
    let s = '';
    const w = doc.createTreeWalker(el, 5, {
      acceptNode: (n) => (n.nodeType === 3 ? 1 : late.has(n) || (n as Element).matches(BOXES) ? 2 : 3),
    });
    for (let t = w.nextNode(); t; t = w.nextNode()) s += (t as Text).data;
    return hash(fold(s).replace(/\d/g, '0'));
  };
  const win = doc.defaultView!;
  // What the page adds after it was first seen.
  const late = new WeakSet<Node>();
  // Those of them that are elements, for "mostly not its own" below. Kept while in the page.
  let lateEls: Element[] = [];
  let keep = 64;
  new MutationObserver((rs) => {
    for (const r of rs) {
      const els = (l: NodeList) => [...l].some((n) => n.nodeType === 1);
      // An element whose elements are taken out and others put in is rebuilt while watched, as a
      // player or a rotating ad is: not the page's own either.
      const ns = els(r.removedNodes) && els(r.addedNodes) ? [r.target, ...r.addedNodes] : r.addedNodes;
      for (const n of ns) {
        late.add(n);
        if (n.nodeType === 1) lateEls.push(n as Element);
      }
    }
    // Amortised: the list is cut to what is still in the page each time it doubles.
    if (lateEls.length > keep) {
      lateEls = lateEls.filter((e) => e.isConnected);
      keep = 2 * lateEls.length + 64;
    }
  }).observe(doc, { childList: true, subtree: true });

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
  /** The outermost element from el up that is not the page's own, or null. */
  const foreign = (el: Element): Element | null => {
    let out: Element | null = null;
    for (let e: Element | null = el, i = 0; e && e !== doc.body; e = flatParent(e), i++) {
      const q = e.getBoundingClientRect();
      if (
        late.has(e) ||
        e.matches(BOXES) ||
        (i < 8 &&
          [...e.querySelectorAll(BOXES), ...lateEls.filter((l) => l !== e && e.contains(l))].some((b) => {
            const r = b.getBoundingClientRect();
            return r.width && 1.5 * r.width * r.height >= q.width * q.height;
          }))
      )
        out = e;
    }
    return out;
  };
  /** On a fixed or sticky bar: its place on the document changes as the page scrolls. */
  const pinned = (el: Element): boolean => {
    for (let e: Element | null = el; e && e !== doc.body; e = flatParent(e)) {
      const c = win.getComputedStyle(e);
      // In a scrolling area, its place on the document changes as the area scrolls too.
      if (/fixed|sticky/.test(c.position) || (e !== el && /auto|scroll/.test(c.overflowX + c.overflowY)))
        return true;
    }
    return false;
  };
  /** The page's element at a point of the document, under our own layer. */
  const at = (x: number, y: number): Element | undefined =>
    doc.elementsFromPoint(x - win.scrollX, y - win.scrollY).find((e) => !ctx.isOurs?.(e));

  /**
   * The place the note's references agree on, or null. Each one found by its path and its words
   * says where the note's origin is. The place most of them agree on wins, the nearer on a tie (they
   * are kept nearest first), and at least `need` must agree.
   */
  /** Per reference found by its path and words: the origin it says, x and y, NaN on an axis it does not tell. */
  const locate = (a: Anchor): [number, number, Element][] => {
    const gs: [number, number, Element][] = [];
    for (const f of a.refs!) {
      const el = q(f.css);
      const r = el && docRect(el);
      if (r && refKey(el) === f.h && r.w + r.h) gs.push([r.x + f.x!, r.y + f.y!, el]);
    }
    return gs;
  };
  const byRefs = (a: Anchor, need: number): Resolved | null => {
    const gs = locate(a);
    /**
     * On axis k, the reference most others agree with, if enough do. With need 1, the first found:
     * they are kept nearest first in the flow of the page, and what comes between a farther one
     * and the note may have changed.
     */
    const vote = (k: 0 | 1) => {
      const vs = gs.filter((g) => !Number.isNaN(g[k]));
      // One gone from the page ends the list: what was between a farther one and the note is gone
      // with it, as when the section that held the note is removed. One whose words changed is
      // passed over.
      if (need < 2)
        for (const f of a.refs!) {
          if ((k ? f.y : f.x) === undefined) continue;
          const el = q(f.css);
          const g = vs.find((h) => h[2] === el);
          if (!el || g) return g;
        }
      let best: (typeof gs)[0] | undefined;
      // As many as the note has that tell this axis, found or not, up to need.
      let most = Math.min(need, a.refs!.filter((f) => (k ? f.y : f.x) !== undefined).length) - 1;
      for (const g of vs) {
        const n = vs.filter((h) => Math.abs(h[k] - g[k]) <= SAME).length;
        if (n > most) [most, best] = [n, g];
      }
      return best;
    };
    const x = vote(0);
    const y = vote(1);
    return x && y
      ? { origin: { x: x[0], y: y[1] }, scale: 1, box: docRect(x[2]), el: x[2], method: 'refs', score: 0.5 }
      : null;
  };
  /** Not the layout the note was written in: another scale or window width. */
  const moved = (f: NoteFrame, scale: number): boolean =>
    scale !== 1 || Math.abs(win.innerWidth - f.viewportW) > 1;
  /**
   * Every result of the resolver passes here, from the full ladder and from the quick rung. When the anchor is not found, the place the references agree on.
   * When it is found on content that is not the page's own, the place they agree on. When it is
   * found on the page's own content, in the layout the note was written in, two or more that
   * agree on another place win: what the anchor is on moved apart from the page round the note.
   * Not when the anchor's own content is there but hidden: the note hides with it. A note on a
   * pinned bar or in a scrolling area keeps no references, so it moves with them.
   */
  const place = (a: Anchor, f: NoteFrame, r: Resolved | null): Resolved | null => {
    if (!a.refs || (r && (r.pinned || r.scroller || moved(f, r.scale)))) return r;
    // Measured in the layout written in, they say nothing in another.
    if (!r && moved(f, 1)) return null;
    if (!r && resolver.hidden?.(a)) return null;
    // On the page's own content the anchor stands unless two or more agree on another place.
    // Elsewhere the references decide, the same in every pass.
    const own = r && !foreign(r.el);
    // Found on content not the page's own: the first found of each axis. Not found: at least two
    // must agree, so a note whose content is gone is never guessed from one.
    const q = byRefs(a, own ? 2 : r ? 1 : Math.min(2, a.refs.length));
    return q && (!own || apart(q.origin, r.origin)) ? q : r;
  };
  resolver.use?.(() => (a, f, ladder) => place(a, f, ladder()));
  // The quick rung too: a note its own block does not decide is placed by its references now.
  const quick = resolver.quick;
  if (quick) resolver.quick = (a, f) => place(a, f, quick(a, f) ?? null) ?? undefined;

  /**
   * References for ink in box with its origin at o, none when the ink is on a pinned bar or in a
   * scrolling area. Each is an element of the page's own, found again by its own path.
   */
  const pick = (box: Rect, o: Point, a: Anchor): AnchorRef[] => {
    // The ink, and the content not the page's own that it touches (s: its anchor's, else the
    // first met).
    let f = box;
    let s: Element | null = null;
    const grow = (e: Element | null | undefined): void => {
      const g = e && foreign(e);
      if (!g) return;
      s ??= g;
      const r = docRect(g);
      const x = Math.min(f.x, r.x);
      const y = Math.min(f.y, r.y);
      f = { x, y, w: Math.max(f.x + f.w, r.x + r.w) - x, h: Math.max(f.y + f.h, r.y + r.h) - y };
    };
    grow(resolvePath(ctx, a.path).next().value);
    for (let i = 0; i < 9; i++) {
      const e = at(box.x + (box.w * (i % 3)) / 2, box.y + (box.h * ((i / 3) | 0)) / 2);
      if (e && i === 4 && pinned(e)) return [];
      grow(e);
    }
    // Elements with words round the ink, nearest first.
    const cs: { el: Element; r: Rect; g: number }[] = [];
    const w = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode() as Text | null; t; t = w.nextNode() as Text | null) {
      const el = t.parentElement!;
      if (!/\p{L}\p{L}/u.test(t.data)) continue;
      const r = docRect(el);
      // Words not drawn, as in a script or a style, have no box. Our own layer keeps its words in
      // a closed shadow root, which this walk does not enter.
      if (r.w && r.h) cs.push({ el, r, g: gap(r, f) });
    }
    cs.sort((a, b) => a.g - b.g);
    /** The page's own, drawn, not pinned, and found again by its own path. */
    const ok = (el: Element): boolean => {
      const r = docRect(el);
      return !!r.w && !!r.h && !foreign(el) && !pinned(el) && q(pathOf(el).css) === el;
    };
    /** Side by side with the ink and what it touches, in their row. */
    const row = (r: Rect): boolean =>
      (r.x >= f.x + f.w || r.x + r.w <= f.x) && r.y < f.y + f.h && r.y + r.h > f.y;
    // In the flow of a page a block is placed by what comes before it. So the content the ink
    // touches is placed by the page's own elements right before it in its container, the first one
    // up that has any: its size, words or place do not move them, and when that section is gone
    // they go with it. Without such content, or with nothing before it, the
    // nearest elements of the page's own that end above the ink, not in its row. Three, so that
    // two that agree outvote one that moved or changed.
    const bs: Element[] = [];
    let c: Element | null = null;
    const words = new Set(cs.map((x) => x.el));
    if (s) {
      const tw = doc.createTreeWalker(doc.body, NodeFilter.SHOW_ELEMENT);
      tw.currentNode = s;
      for (
        let e = tw.previousNode() as Element | null;
        e && bs.length < 3;
        e = tw.previousNode() as Element | null
      ) {
        if (e.contains(s)) continue;
        // Content not the page's own between them and the content: what is before it no longer
        // places it alone.
        if (foreign(e)) break;
        if (words.has(e) && ok(e)) {
          bs.push(e);
          c ??= e.parentElement;
        }
      }
    }
    if (!bs.length)
      for (const { el, r } of cs)
        if (bs.length < 3 && r.y + r.h <= box.y + 1 && !row(r) && ok(el)) {
          bs.push(el);
          c ??= el.parentElement;
        }
    const out: AnchorRef[] = [];
    const add = (el: Element, x: boolean, y: boolean): void => {
      const r = docRect(el);
      const css = pathOf(el).css;
      if (!out.some((f) => f.css === css))
        out.push({ css, h: refKey(el), ...(x && { x: r1(o.x - r.x) }), ...(y && { y: r1(o.y - r.y) }) });
    };
    // The page's own words beside the ink in that container, in its row, tell its height: a block
    // put in above the row moves them and the ink alike, and the width of what is between them
    // does not. Then those before tell only its place across.
    for (const { el, r } of cs)
      if (s && out.length < 2 && c?.contains(el) && row(r) && ok(el)) add(el, false, true);
    const rows = out.length;
    for (const b of bs) add(b, true, !rows);
    return out;
  };

  /**
   * A note keeps references unless its place on the document is not fixed (in a frame or an inner
   * scrolling area) or it is on words of the page's own, which it holds to alone.
   */
  const want = (a: Anchor): boolean => {
    const el = resolvePath(ctx, a.path).next().value;
    return !a.scroller && !a.frame && (a.type !== 'text' || !!a.refs || !!(el && foreign(el)));
  };

  // Writing: a note gets its references as it is written.
  const prev = ctx.boxed;
  ctx.boxed = (d0: Described, box: Rect): Described => {
    const d = prev ? prev(d0, box) : d0;
    const refs = want(d.anchor) ? pick(box, d.origin, d.anchor) : [];
    return refs.length ? { ...d, anchor: { ...d.anchor, refs } } : d;
  };

  // Learning, once per note and load, at the first pass that places it once the page has loaded.
  // A pass before the load event is learned from when the load event comes.
  const told = new WeakSet<object>();
  let last: readonly Placed[] = [];
  const learn = (): void => {
    const byId = new Map(record().notes.map((n) => [n.id, n]));
    const update: Note[] = [];
    for (const p of last) {
      const n = byId.get(p.id);
      const a = n?.anchor as Anchor;
      const b = p.bbox;
      // Only on the screen, where what is under it can be seen, and in the layout the note was
      // written in, where its place is the one written.
      if (
        !n ||
        told.has(a) ||
        n.kind !== 'ink' ||
        p.docked ||
        p.collapsed ||
        moved(n.frame, p.scale) ||
        !at(b.x + b.w / 2, b.y + b.h / 2)
      )
        continue;
      told.add(a);
      if (!want(a)) continue;
      // New ones only when some are not found and those found put the note where it is drawn.
      // When all are found, the page round the note may have another shape for now (a slot
      // with no room yet): the vote decides then, and new ones measured now could be wrong later.
      const gs = a.refs ? locate(a) : [];
      if (
        a.refs &&
        (gs.length === a.refs.length ||
          gs.some(([x, y]) => Math.abs(x - p.origin.x) > SAME || Math.abs(y - p.origin.y) > SAME))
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
    if (doc.readyState === 'complete') learn();
  };
}
