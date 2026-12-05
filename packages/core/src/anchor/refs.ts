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
 * Learning: some seconds after a load, a note whose references are missing or do not all put it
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

/** At most this many references per note. */
const K = 4;
/** References are chosen within this many CSS px of the ink. */
const NEAR = 400;
/** References agree when they put the note within this many CSS px of each other. */
const SAME = 3;
/** How long after a load the references are checked, ms. */
export const LEARN_MS = 3000;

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
  const refKey = (el: Element): string => hash(fold(el.textContent ?? '').replace(/\d/g, '0'));
  const win = doc.defaultView!;
  // What the page adds after it was first seen.
  const late = new WeakSet<Node>();
  new MutationObserver((rs) => {
    for (const r of rs) for (const n of r.addedNodes) late.add(n);
  }).observe(doc, { childList: true, subtree: true });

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
          [...e.querySelectorAll(BOXES)].some((b) => {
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
    for (let e: Element | null = el; e && e !== doc.body; e = flatParent(e))
      if (/fixed|sticky/.test(win.getComputedStyle(e).position)) return true;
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
  const byRefs = (a: Anchor, need: number): Resolved | null => {
    const gs: [number, number, Element][] = [];
    for (const f of a.refs!)
      try {
        const el = doc.querySelector(f.css)!;
        const r = docRect(el);
        if (refKey(el) === f.h && r.w + r.h) gs.push([r.x + f.x, r.y + f.y, el]);
      } catch {}
    let best: Resolved | null = null;
    let most = need - 1;
    for (const [x, y, el] of gs) {
      const n = gs.filter((g) => Math.abs(g[0] - x) <= SAME && Math.abs(g[1] - y) <= SAME).length;
      if (n > most) {
        most = n;
        best = { origin: { x, y }, scale: 1, box: docRect(el), el, method: 'refs', score: 0.5 };
      }
    }
    return best;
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
   * pinned bar or in a scrolling area moves with it, apart from the page round it.
   */
  const place = (a: Anchor, f: NoteFrame, r: Resolved | null): Resolved | null => {
    if (!a.refs || (r && (r.pinned || r.scroller || moved(f, r.scale)))) return r;
    if (!r && resolver.hidden?.(a)) return null;
    const q = byRefs(a, r && !foreign(r.el) ? 2 : Math.min(2, a.refs.length));
    return q && (!r || apart(q.origin, r.origin)) ? q : r;
  };
  resolver.use?.(() => (a, f, ladder) => place(a, f, ladder()));
  // The quick rung too: a note its own block does not decide is placed by its references now.
  const quick = resolver.quick;
  if (quick) resolver.quick = (a, f) => place(a, f, quick(a, f) ?? null) ?? undefined;

  /**
   * Up to K references for ink in box with its origin at o, none when the ink is on a pinned bar. Where the ink touches content that is not the page's own, the page's elements that end
   * above that content and the ink, nearest first. Elsewhere the nearest elements of the page's own
   * round the ink. Each must have words and be found again by its own path.
   */
  const pick = (box: Rect, o: Point): AnchorRef[] => {
    // The ink and the content not the page's own that it touches.
    let f = box;
    for (let i = 0; i < 9; i++) {
      const e = at(box.x + (box.w * (i % 3)) / 2, box.y + (box.h * ((i / 3) | 0)) / 2);
      if (e && i === 4 && pinned(e)) return [];
      const s = e && foreign(e);
      if (s) {
        const r = docRect(s);
        const x = Math.min(f.x, r.x);
        const y = Math.min(f.y, r.y);
        f = { x, y, w: Math.max(f.x + f.w, r.x + r.w) - x, h: Math.max(f.y + f.h, r.y + r.h) - y };
      }
    }
    const cs: { el: Element; r: Rect; g: number }[] = [];
    const w = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode() as Text | null; t; t = w.nextNode() as Text | null) {
      const el = t.parentElement!;
      // An element met again by a later text of its own is left out with the references below.
      if (!/\p{L}\p{L}/u.test(t.data)) continue;
      const r = docRect(el);
      const g = gap(r, f);
      // Words not drawn, as in a script or a style, have no box.
      if (r.w && r.h && g <= NEAR && !ctx.isOurs?.(el)) cs.push({ el, r, g });
    }
    const up = cs.filter((c) => c.r.y + c.r.h <= f.y + 1);
    const out: AnchorRef[] = [];
    for (const c of (f !== box && up.length ? up : cs).sort((a, b) => a.g - b.g)) {
      if (out.length >= K) break;
      if (foreign(c.el) || pinned(c.el)) continue;
      const css = pathOf(c.el).css;
      try {
        if (doc.querySelector(css) !== c.el || out.some((f) => f.css === css)) continue;
      } catch {
        continue;
      }
      out.push({ css, h: refKey(c.el), x: r1(o.x - c.r.x), y: r1(o.y - c.r.y) });
    }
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
    const refs = want(d.anchor) ? pick(box, d.origin) : [];
    return refs.length ? { ...d, anchor: { ...d.anchor, refs } } : d;
  };

  // Learning, once per note and load.
  const told = new WeakSet<object>();
  let timer = 0;
  let last: readonly Placed[] = [];
  const learn = (): void => {
    timer = 0;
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
      // Every reference is found and puts the note where it is drawn.
      const q = a.refs && byRefs(a, a.refs.length);
      if (q && !apart(q.origin, p.origin)) continue;
      const refs = pick(b, p.origin);
      if (refs.length) update.push({ ...n, anchor: { ...a, refs } });
    }
    if (update.length) commit({ update });
  };
  ctx.placed = (placed) => {
    last = placed;
    if (!timer) timer = win.setTimeout(learn, LEARN_MS);
  };
}
