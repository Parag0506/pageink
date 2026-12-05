/**
 * References round notes that are not on words (Anchor.refs, FORMAT "References"), and which parts
 * of the page are its own.
 *
 * A note beside the words, over a box or between blocks is tied to one element by its anchor. When
 * that element is content the page builds late or keeps changing, such as a player a script puts
 * in, it may be gone, elsewhere or rebuilt on the next load. So the note also keeps up to four
 * elements of the page's own round it, each with the distance it was written at. While its anchor
 * is found on content that holds still, the anchor places it, as before. When the anchor is not
 * found (`byRefs` in resolve.ts, which the viewer runs without this chunk), or is found on content
 * that is not the page's own (this chunk's rung), the place most references agree on places it.
 *
 * The page's own content, here, is what holds still: not an element whose children or words were
 * rebuilt twice or more while the page was watched, nor one inside the chrome of an embedded box
 * (an element round a frame, a video, a canvas, an embed or an object that is mostly that box,
 * such as a player's title and buttons). Elements added after the page was first seen count
 * three times as far when references are chosen.
 *
 * Learning: some seconds after a load, a note whose references are missing, moved, or on such
 * content gets new ones, measured where it is drawn, in the layout it was written in. The ink does
 * not move. Notes saved without references get them the same way.
 */
import type {
  AnchorContext,
  AnchorRef,
  Described,
  Note,
  Patch,
  Placed,
  Point,
  Rect,
  Resolver,
} from '../types';
import { pathOf, resolvePath } from './path';
import type { Parts } from './resolve';
import { flatParent } from './text';

/** At most this many references per note. */
const K = 4;
/** References are chosen within this many CSS px of the ink. */
const NEAR = 400;
/** A box smaller than this on a side is not an embedded box. */
const MIN = 24;
/** References agree when they put the note within this many CSS px of each other. */
const SAME = 3;
/** How long after a load the references are checked, ms. */
export const LEARN_MS = 3000;

const BOXES = 'iframe,frame,video,canvas,embed,object';
const NOT_TEXT = /^(script|style|noscript|template|textarea|select|option)$/;

const gap = (a: Rect, b: Rect): number =>
  Math.hypot(Math.max(0, a.x - b.x - b.w, b.x - a.x - a.w), Math.max(0, a.y - b.y - b.h, b.y - a.y - a.h));
const r1 = (n: number): number => Math.round(n * 10) / 10;

export function useRefs(
  resolver: Resolver,
  ctx: AnchorContext,
  record: () => { notes: Note[] },
  commit: (p: Patch) => void,
): (placed: readonly Placed[]) => void {
  const doc = ctx.doc;
  const win = doc.defaultView!;
  // The viewer's own helpers, handed over as the rung is added: importing them would split its code.
  let byRefs!: Parts['byRefs'];
  let refKey!: Parts['refKey'];
  // Finding: an anchor found on content that is not the page's own gives way to the references.
  resolver.use?.((p: Parts) => {
    ({ byRefs, refKey } = p);
    return (a, _f, ladder) => {
      const r = ladder();
      if (!r || !a.refs || r.method === 'refs' || r.pinned || r.scroller || !unstable(r.el)) return r;
      return byRefs(ctx, a, (el) => !unstable(el)) ?? r;
    };
  });
  const late = new WeakSet<Node>();
  const changes = new WeakMap<Node, number>();
  new MutationObserver((rs) => {
    for (const r of rs) {
      const t = r.type === 'characterData' ? r.target.parentElement : r.target;
      if (t) changes.set(t, (changes.get(t) ?? 0) + 1);
      for (const n of r.addedNodes) late.add(n);
    }
  }).observe(doc, { childList: true, subtree: true, characterData: true });

  const docRect = (el: Element): Rect => {
    const q = el.getBoundingClientRect();
    return { x: q.left + win.scrollX, y: q.top + win.scrollY, w: q.width, h: q.height };
  };
  const ups = (el: Element, f: (e: Element, i: number) => boolean): boolean => {
    for (
      let e: Element | null = el, i = 0;
      e && e !== doc.body && e !== doc.documentElement;
      e = flatParent(e), i++
    )
      if (f(e, i)) return true;
    return false;
  };
  /** Not the page's own: rebuilt twice or more while watched, or the chrome of an embedded box. */
  const unstable = (el: Element): boolean =>
    ups(el, (e, i) => {
      if (i < 3 && (changes.get(e) ?? 0) > 1) return true;
      if (i > 7) return false;
      const q = e.getBoundingClientRect();
      const a = q.width * q.height;
      if (!a) return false;
      for (const b of e.querySelectorAll(BOXES)) {
        const r = b.getBoundingClientRect();
        if (r.width >= MIN && r.height >= MIN && 1.5 * r.width * r.height >= a) return true;
      }
      return false;
    });
  /** On a fixed or sticky bar: its place on the document changes as the page scrolls. */
  const pinned = (el: Element): boolean =>
    ups(el, (e) => /fixed|sticky/.test(win.getComputedStyle(e).position));

  /** Elements with words of their own, shown, with their boxes in document space. */
  const candidates = (): { el: Element; r: Rect }[] => {
    const out: { el: Element; r: Rect }[] = [];
    const seen = new Set<Element>();
    const w = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
    for (let t = w.nextNode() as Text | null; t; t = w.nextNode() as Text | null) {
      const el = t.parentElement;
      if (!el || seen.has(el) || !/\p{L}\p{L}/u.test(t.data)) continue;
      seen.add(el);
      if (NOT_TEXT.test(el.localName) || ctx.isOurs?.(el)) continue;
      const r = docRect(el);
      if (r.w && r.h) out.push({ el, r });
    }
    return out;
  };

  /**
   * Up to K references for ink in box with its origin at o: the nearest stable element on it and on
   * each side of it first, then the nearest others. Each must be found again by its own path.
   */
  const pick = (box: Rect, o: Point, cs: { el: Element; r: Rect }[]): AnchorRef[] => {
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    const near = cs
      .map((c) => ({ ...c, g: gap(c.r, box) }))
      .filter((c) => c.g <= NEAR)
      .sort((a, b) => a.g * (late.has(a.el) ? 3 : 1) - b.g * (late.has(b.el) ? 3 : 1));
    const out: AnchorRef[] = [];
    const used = new Set<string>();
    const sides = new Set<string>();
    for (const first of [true, false])
      for (const c of near) {
        if (out.length >= K) return out;
        const ex = c.r.x + c.r.w / 2 - cx;
        const ey = c.r.y + c.r.h / 2 - cy;
        const s = !c.g ? 'on' : Math.abs(ex) > 2 * Math.abs(ey) ? (ex < 0 ? 'l' : 'r') : ey < 0 ? 'u' : 'd';
        if ((first && sides.has(s)) || unstable(c.el) || pinned(c.el)) continue;
        const css = pathOf(c.el).css;
        if (used.has(css)) continue;
        try {
          if (doc.querySelector(css) !== c.el) continue;
        } catch {
          continue;
        }
        used.add(css);
        sides.add(s);
        out.push({ css, h: refKey(c.el), x: r1(o.x - c.r.x), y: r1(o.y - c.r.y), d: Math.round(c.g) });
      }
    return out;
  };

  // Writing: a note that is not on words gets its references, unless it is in a frame, an inner
  // scrolling area or on a pinned bar, where its place on the document is not fixed.
  const prev = ctx.boxed;
  ctx.boxed = (d0: Described, box: Rect): Described => {
    const d = prev ? prev(d0, box) : d0;
    const a = d.anchor;
    if (a.scroller || a.frame) return d;
    // A note on words holds to them alone, unless they are not the page's own.
    if (a.type === 'text') {
      const el = resolvePath(ctx, a.path).next().value;
      if (!el || !unstable(el)) return d;
    }
    const at = doc
      .elementsFromPoint(box.x + box.w / 2 - win.scrollX, box.y + box.h / 2 - win.scrollY)
      .find((e) => !ctx.isOurs?.(e));
    if (at && pinned(at)) return d;
    const refs = pick(box, d.origin, candidates());
    return refs.length ? { ...d, anchor: { ...a, refs } } : d;
  };

  // Learning, once per note and load.
  const told = new WeakSet<object>();
  let timer = 0;
  let last: readonly Placed[] = [];
  /** Every reference is found, holds still and puts the note where it is drawn. */
  const healthy = (refs: AnchorRef[], o: Point): boolean =>
    refs.every((f) => {
      let el: Element | null = null;
      try {
        el = doc.querySelector(f.css);
      } catch {}
      if (!el || refKey(el) !== f.h || unstable(el)) return false;
      const r = docRect(el);
      return Math.abs(r.x + f.x - o.x) <= SAME && Math.abs(r.y + f.y - o.y) <= SAME;
    });
  const learn = (): void => {
    timer = 0;
    const byId = new Map(record().notes.map((n) => [n.id, n]));
    let cs: { el: Element; r: Rect }[] | null = null;
    const update: Note[] = [];
    for (const p of last) {
      const n = byId.get(p.id);
      const a = n?.anchor;
      if (
        !n ||
        !a ||
        told.has(a) ||
        n.kind !== 'ink' ||
        (a.type === 'text' && !a.refs) ||
        a.scroller ||
        a.frame
      )
        continue;
      // Only in the layout the note was written in, where its place is the one written.
      if (p.docked || p.collapsed || p.scale !== 1 || Math.abs(n.frame.viewportW - win.innerWidth) > 1)
        continue;
      told.add(a);
      // A note on a pinned bar moves with the bar, not with the page round it.
      const el = resolvePath(ctx, a.path).next().value;
      if (el && pinned(el)) continue;
      if (a.refs && healthy(a.refs, p.origin)) continue;
      cs ??= candidates();
      const refs = pick(p.bbox, p.origin, cs);
      const key = (fs?: AnchorRef[]): string => (fs ?? []).map((f) => f.css + f.h).join();
      if (refs.length && key(refs) !== key(a.refs)) update.push({ ...n, anchor: { ...a, refs } });
    }
    if (update.length) commit({ update });
  };
  return (placed) => {
    last = placed;
    if (!timer) timer = win.setTimeout(learn, LEARN_MS);
  };
}
