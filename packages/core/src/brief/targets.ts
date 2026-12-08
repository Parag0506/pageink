/**
 * Which page elements a mark points at. Each gesture has its own rule: a ring or box
 * holds an element, an underline or strike runs along text, an arrow has two ends, a
 * frame sits in a container below a block, and a word written beside something is
 * near it. Reads layout only. Writes nothing.
 *
 * Points come in page px (document space of this frame). Hit tests run in client px,
 * so every point is moved by the window scroll first. Fixed and sticky content,
 * inner scrollers, zoom and device pixel ratio need nothing more: the browser's hit
 * test and client rects already speak CSS px of what is on screen.
 */
import { elementAt } from '../anchor/describe';
import { flatParent, shadowOf } from '../anchor/text';
import { LAYER_TAG } from '../brand';
import type { AnchorContext, Point, Rect, Sample } from '../types';
import { cleanText, humanClasses, KNOWN_ROLES, nameOf, roleOf, sourceHints, visibleText } from './hints';
import { hostChain, PATH_MAX, selectorFor, xpathOf } from './selector';
import type {
  BriefBox,
  FindTargets,
  MarkGesture,
  Target,
  TargetInput,
  TargetStyle,
  TargetWhy,
} from './types';

/** Most targets per mark. */
export const MAX_TARGETS = 3;
/** Most targets of an arrow: each end, and the repeating block round each end. */
export const MAX_ARROW_TARGETS = 4;
/** Elements bigger than this share of the viewport are page layout, not a target. */
const HUGE = 0.9;
/** Longest tag name a target gives. Custom element names can be long. */
export const TAG_MAX = 40;
/** How many levels above an arrow end the search for a repeating block climbs. */
const ITEM_UP = 6;
/** How far round a point an arrow end or a written word looks for something, CSS px. */
const NEAR_RADII = [12, 28, 56, 100, 160];

export interface View {
  sx: number;
  sy: number;
  vw: number;
  vh: number;
}

export function viewOf(doc: Document): View {
  const w = doc.defaultView;
  return {
    sx: w?.scrollX ?? 0,
    sy: w?.scrollY ?? 0,
    vw: w?.innerWidth ?? doc.documentElement.clientWidth,
    vh: w?.innerHeight ?? doc.documentElement.clientHeight,
  };
}

// ---- geometry ---------------------------------------------------------------

const area = (r: Rect): number => Math.max(0, r.w) * Math.max(0, r.h);

function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w);
  const y1 = Math.min(a.y + a.h, b.y + b.h);
  return { x, y, w: Math.max(0, x1 - x), h: Math.max(0, y1 - y) };
}

const iou = (a: Rect, b: Rect): number => {
  const i = area(intersect(a, b));
  const u = area(a) + area(b) - i;
  return u > 0 ? i / u : 0;
};

/** Share of a that lies inside b. */
const within = (a: Rect, b: Rect): number => {
  const A = area(a);
  return A > 0 ? area(intersect(a, b)) / A : 0;
};

/** Gap between two rects, 0 when they touch or overlap. */
function gap(a: Rect, b: Rect): number {
  const dx = Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w));
  const dy = Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h));
  return Math.hypot(dx, dy);
}

const pad = (r: Rect, p: number): Rect => ({ x: r.x - p, y: r.y - p, w: r.w + 2 * p, h: r.h + 2 * p });

const holds = (outer: Rect, inner: Rect, slack = 4): boolean =>
  inner.x >= outer.x - slack &&
  inner.y >= outer.y - slack &&
  inner.x + inner.w <= outer.x + outer.w + slack &&
  inner.y + inner.h <= outer.y + outer.h + slack;

function pageRect(el: Element, v: View): Rect {
  const r = el.getBoundingClientRect();
  return { x: r.left + v.sx, y: r.top + v.sy, w: r.width, h: r.height };
}

const inViewport = (p: Point, v: View): boolean =>
  p.x >= v.sx && p.y >= v.sy && p.x < v.sx + v.vw && p.y < v.sy + v.vh;

/** A box in page px, and its part in the viewport as viewport px or null. Not clipped. */
export function briefBox(r: Rect, v: View): BriefBox {
  const page = roundRect(r);
  const vp = { x: r.x - v.sx, y: r.y - v.sy, w: r.w, h: r.h };
  const seen = vp.x < v.vw && vp.y < v.vh && vp.x + vp.w > 0 && vp.y + vp.h > 0;
  return { page, viewport: seen ? roundRect(vp) : null };
}

export const roundRect = (r: Rect): Rect => ({
  x: Math.round(r.x),
  y: Math.round(r.y),
  w: Math.round(r.w),
  h: Math.round(r.h),
});

// ---- element kinds ----------------------------------------------------------

const INTERACTIVE = new Set(['a', 'button', 'input', 'select', 'textarea', 'label', 'summary', 'option']);
const INTERACTIVE_ROLES = new Set([
  'button',
  'link',
  'checkbox',
  'radio',
  'switch',
  'tab',
  'menuitem',
  'option',
  'slider',
  'textbox',
  'combobox',
  'searchbox',
]);
const MEDIA = new Set(['img', 'svg', 'video', 'canvas', 'picture', 'iframe', 'audio', 'object', 'embed']);
const TEXT_BLOCK = new Set([
  'p',
  'li',
  'td',
  'th',
  'dt',
  'dd',
  'blockquote',
  'figcaption',
  'pre',
  'caption',
  'legend',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
]);
const NEVER = new Set(['html', 'body', 'head', 'script', 'style', 'template', 'noscript', 'br', 'wbr']);

const isInteractive = (el: Element): boolean =>
  INTERACTIVE.has(el.localName) || INTERACTIVE_ROLES.has(el.getAttribute('role') ?? '');
const isMedia = (el: Element): boolean => MEDIA.has(el.localName);
const isHeading = (el: Element): boolean => /^h[1-6]$/.test(el.localName);

/** Our own layer, its shadow tree and anything inside it. */
function isOurs(ctx: AnchorContext, el: Element): boolean {
  for (let e: Element | null = el; e; e = flatParent(e)) {
    if (ctx.isOurs?.(e) || e.localName === LAYER_TAG) return true;
  }
  return false;
}

function isBlock(el: Element): boolean {
  const d = el.ownerDocument.defaultView?.getComputedStyle(el).display ?? 'block';
  return !d.startsWith('inline') && d !== 'contents' && d !== 'none';
}

/** Small extra weight for elements that are what people usually point at. */
function kindBonus(el: Element): number {
  if (isInteractive(el) || isMedia(el)) return 0.08;
  if (isHeading(el)) return 0.05;
  if (TEXT_BLOCK.has(el.localName)) return 0.03;
  return 0;
}

// ---- finding elements -------------------------------------------------------

interface Cand {
  el: Element;
  r: Rect;
}

class Finder {
  readonly v: View;
  private rects = new Map<Element, Rect>();
  private scanned: Cand[] | null = null;

  constructor(readonly ctx: AnchorContext) {
    this.v = viewOf(ctx.doc);
  }

  rect(el: Element): Rect {
    let r = this.rects.get(el);
    if (!r) {
      r = pageRect(el, this.v);
      this.rects.set(el, r);
    }
    return r;
  }

  /** May this element be a target at all. */
  ok(el: Element, allowHuge = false): boolean {
    if (NEVER.has(el.localName) || isOurs(this.ctx, el)) return false;
    const r = this.rect(el);
    if (r.w <= 0 && r.h <= 0) return false;
    if (!allowHuge && area(r) > HUGE * this.v.vw * this.v.vh) return false;
    return true;
  }

  /** The deepest element at a page point. Off screen, the smallest scanned element there. */
  at(p: Point): Element | null {
    if (inViewport(p, this.v)) {
      const el = elementAt(this.ctx, p.x - this.v.sx, p.y - this.v.sy);
      return el && !isOurs(this.ctx, el) ? el : null;
    }
    let best: Element | null = null;
    let bestA = Number.POSITIVE_INFINITY;
    for (const { el, r } of this.scan()) {
      if (p.x < r.x || p.y < r.y || p.x > r.x + r.w || p.y > r.y + r.h) continue;
      const a = area(r);
      if (a > 0 && a <= bestA) {
        best = el;
        bestA = a;
      }
    }
    return best;
  }

  /**
   * Every element with a box in the document and its open (or reachable) shadow trees, with
   * its box. No cap: a mark far down a long page must still find its element. Boxes are read
   * once, in one pass with no writes, and every off screen point then compares numbers only.
   * A subtree is not skipped when its root's box misses the point, because floats and
   * positioned children often lie outside their parent's box.
   */
  private scan(): Cand[] {
    if (this.scanned) return this.scanned;
    const out: Cand[] = [];
    const walk = (root: Document | ShadowRoot | Element): void => {
      const tw = this.ctx.doc.createTreeWalker(root, 1, {
        acceptNode: (n) =>
          NEVER.has((n as Element).localName) || n.nodeName === LAYER_TAG.toUpperCase()
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_ACCEPT,
      });
      for (let n = tw.nextNode(); n; n = tw.nextNode()) {
        const el = n as Element;
        if (this.ctx.isOurs?.(el)) continue;
        const r = this.rect(el);
        if (r.w > 0 || r.h > 0) out.push({ el, r });
        const sr = shadowOf(this.ctx, el);
        if (sr) walk(sr);
      }
    };
    walk(this.ctx.doc.body ?? this.ctx.doc.documentElement);
    this.scanned = out;
    return out;
  }

  /** Elements at the points and all their ancestors below body, each once. */
  gather(points: Point[], allowHuge = false): Cand[] {
    const seen = new Set<Element>();
    const out: Cand[] = [];
    for (const p of points) {
      for (let e = this.at(p); e; e = flatParent(e)) {
        if (seen.has(e)) break;
        seen.add(e);
        if (this.ok(e, allowHuge)) out.push({ el: e, r: this.rect(e) });
      }
    }
    return out;
  }

  /**
   * The element people mean at a point: the nearest interactive element, picture or
   * heading above the hit, else the nearest text block, else the nearest block that is
   * not page layout.
   */
  sensible(el: Element): Element | null {
    let textBlock: Element | null = null;
    let block: Element | null = null;
    for (let e: Element | null = el; e; e = flatParent(e)) {
      if (NEVER.has(e.localName)) break;
      if (!this.ok(e)) continue;
      if (isInteractive(e) || isMedia(e) || isHeading(e)) return e;
      if (!textBlock && TEXT_BLOCK.has(e.localName)) textBlock = e;
      if (!block && isBlock(e)) block = e;
    }
    return textBlock ?? block ?? (this.ok(el) ? el : null);
  }

  /** The sensible element at a point, or the nearest one round it. */
  sensibleNear(p: Point): Element | null {
    const hit = this.at(p);
    const direct = hit ? this.sensible(hit) : null;
    if (direct) return direct;
    for (const r of NEAR_RADII.slice(0, 2)) {
      let best: Element | null = null;
      let bestD = Number.POSITIVE_INFINITY;
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const q = { x: p.x + r * Math.cos(a), y: p.y + r * Math.sin(a) };
        const h = this.at(q);
        const s = h ? this.sensible(h) : null;
        if (!s) continue;
        const d = gap(this.rect(s), { x: p.x, y: p.y, w: 0, h: 0 });
        if (d < bestD) {
          best = s;
          bestD = d;
        }
      }
      if (best) return best;
    }
    return null;
  }
}

/** n by n points inside a rect, away from its edges. */
function grid(r: Rect, n: number): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) out.push({ x: r.x + ((i + 0.5) / n) * r.w, y: r.y + ((j + 0.5) / n) * r.h });
  return out;
}

/** Points round a rect at a distance, on all four sides. */
function around(r: Rect, d: number): Point[] {
  const out: Point[] = [];
  for (const f of [0.1, 0.5, 0.9]) {
    out.push({ x: r.x + f * r.w, y: r.y - d }, { x: r.x + f * r.w, y: r.y + r.h + d });
    out.push({ x: r.x - d, y: r.y + f * r.h }, { x: r.x + r.w + d, y: r.y + f * r.h });
  }
  return out;
}

// ---- rules per gesture ------------------------------------------------------

interface Pick {
  el: Element;
  why: TargetWhy;
  score: number;
}

/** Best picks first, without the same element twice or an ancestor with nearly the same box. */
function best(f: Finder, picks: Pick[], max = MAX_TARGETS): Pick[] {
  const out: Pick[] = [];
  for (const p of [...picks].sort((a, b) => b.score - a.score)) {
    if (out.length >= max) break;
    if (out.some((o) => o.el === p.el || iou(f.rect(o.el), f.rect(p.el)) > 0.92)) continue;
    out.push(p);
  }
  return out;
}

const anchorBonus = (el: Element, anchor?: Element): number => (anchor && el === anchor ? 0.06 : 0);

/** Ring and box: the element the shape holds. */
function enclosed(f: Finder, box: Rect, anchor?: Element): Pick[] {
  const cands = f.gather(grid(box, 5));
  if (anchor && f.ok(anchor)) cands.push({ el: anchor, r: f.rect(anchor) });
  const picks = cands.map((c): Pick => {
    const inside = within(c.r, box);
    const score = iou(c.r, box) + (inside >= 0.9 ? 0.15 : 0) + kindBonus(c.el) + anchorBonus(c.el, anchor);
    return { el: c.el, why: inside >= 0.6 ? 'inside' : 'under', score };
  });
  return best(f, picks);
}

/** Scribble, cross, highlighter ink, a sketch over things: what the ink covers. */
function covered(f: Finder, box: Rect, anchor?: Element): Pick[] {
  const cands = f.gather(grid(box, 5));
  if (anchor && f.ok(anchor)) cands.push({ el: anchor, r: f.rect(anchor) });
  const picks = cands.map(
    (c): Pick => ({
      el: c.el,
      why: 'under',
      score: iou(c.r, box) + kindBonus(c.el) + anchorBonus(c.el, anchor),
    }),
  );
  return best(f, picks).filter((p) => p.score > 0.05);
}

/** Line boxes of an element's text, page px. Empty when it holds no text. */
function lineRects(el: Element, v: View): Rect[] {
  const doc = el.ownerDocument;
  const range = doc.createRange();
  range.selectNodeContents(el);
  const rows: Rect[] = [];
  for (const c of Array.from(range.getClientRects())) {
    if (c.width <= 0 || c.height <= 0) continue;
    const r = { x: c.left + v.sx, y: c.top + v.sy, w: c.width, h: c.height };
    const row = rows.find((q) => Math.abs(q.y - r.y) < 3 && Math.abs(q.h - r.h) < 6);
    if (!row) rows.push(r);
    else {
      const x1 = Math.max(row.x + row.w, r.x + r.w);
      row.x = Math.min(row.x, r.x);
      row.w = x1 - row.x;
    }
  }
  range.detach?.();
  return rows;
}

/** Underline and strike: the text the line runs along. */
function alongLine(
  f: Finder,
  box: Rect,
  kind: 'underline' | 'strike',
  strokes: Sample[][],
  anchor?: Element,
): Pick[] {
  const flat = strokes.flat();
  // A text mark has no strokes: its box is the text, and the line sits low in it or across its middle.
  const y = flat.length
    ? flat.reduce((s, p) => s + p.y, 0) / flat.length
    : box.y + box.h * (kind === 'underline' ? 0.9 : 0.5);
  const x0 = box.x;
  const x1 = box.x + box.w;
  const offsets = kind === 'underline' ? [-3, -7, -12, -18] : [0, -2, 2];
  const pts: Point[] = [];
  for (const dy of offsets)
    for (const fx of [0.1, 0.3, 0.5, 0.7, 0.9]) pts.push({ x: x0 + fx * box.w, y: y + dy });
  const cands = f.gather(pts);
  if (anchor && f.ok(anchor)) cands.push({ el: anchor, r: f.rect(anchor) });
  const picks: Pick[] = [];
  for (const c of cands) {
    const rows = lineRects(c.el, f.v);
    const lines = rows.length ? rows : [c.r];
    let top = 0;
    for (const r of lines) {
      const ov = Math.max(0, Math.min(x1, r.x + r.w) - Math.max(x0, r.x));
      if (ov <= 0) continue;
      const recall = ov / Math.max(1, x1 - x0);
      const precision = ov / Math.max(1, r.w);
      const fit = (2 * recall * precision) / (recall + precision);
      let v = 1;
      if (kind === 'underline') {
        const d = y - (r.y + r.h);
        if (d < -0.5 * r.h) v = Math.max(0, 1 - (-0.5 * r.h - d) / 10);
        else if (d > 14) v = Math.max(0, 1 - (d - 14) / 14);
      } else {
        const rel = (y - r.y) / Math.max(1, r.h);
        if (rel < 0.15) v = Math.max(0, 1 - (0.15 - rel) * 4);
        else if (rel > 0.85) v = Math.max(0, 1 - (rel - 0.85) * 4);
      }
      top = Math.max(top, fit * v);
    }
    if (top > 0)
      picks.push({ el: c.el, why: 'on-line', score: top + kindBonus(c.el) / 2 + anchorBonus(c.el, anchor) });
  }
  return best(f, picks).filter((p) => p.score > 0.1);
}

/** The two ends of a line, from its longest stroke: tail first, then tip. */
export function endsOf(strokes: Sample[][]): [Point, Point] | null {
  let long: Sample[] | null = null;
  let len = -1;
  for (const s of strokes) {
    let l = 0;
    for (let i = 1; i < s.length; i++) l += Math.hypot(s[i]!.x - s[i - 1]!.x, s[i]!.y - s[i - 1]!.y);
    if (l > len) {
      len = l;
      long = s;
    }
  }
  if (!long?.length) return null;
  const a = long[0]!;
  const b = long[long.length - 1]!;
  return [
    { x: a.x, y: a.y },
    { x: b.x, y: b.y },
  ];
}

/** Classes and tag that make two siblings "the same kind of block". */
function itemKey(el: Element): string {
  const cls = humanClasses(el).sort().join('.');
  return `${el.localName}.${cls}`;
}

/** Blocks that repeat with no class to tell them apart. */
const PLAIN_ITEMS = new Set(['li', 'tr', 'article', 'section', 'dt', 'dd', 'figure', 'details']);

/** True when the element has a sibling of the same kind: a card among cards, a row among rows. */
function repeats(el: Element): boolean {
  const parent = el.parentElement;
  if (!parent) return false;
  const key = itemKey(el);
  if (key.endsWith('.') && !PLAIN_ITEMS.has(el.localName)) return false;
  for (const s of Array.from(parent.children)) if (s !== el && itemKey(s) === key) return true;
  return false;
}

/**
 * The nearest block round an element that repeats among its siblings: a card, a list item,
 * a table row, a section. Null when there is none, or when it is the element's own box.
 */
function itemOf(f: Finder, el: Element): Element | null {
  let e = flatParent(el);
  for (let up = 0; e && up < ITEM_UP; up++, e = flatParent(e)) {
    if (NEVER.has(e.localName) || isOurs(f.ctx, e)) return null;
    if (!f.ok(e) || !isBlock(e) || !repeats(e)) continue;
    return iou(f.rect(e), f.rect(el)) > 0.92 ? null : e;
  }
  return null;
}

/**
 * Arrow: the element at the tail and the element at the tip. When an end sits inside a block
 * that repeats among its siblings (a card, a list item, a row), that block is a target too, so
 * the agent can tell "this text" from "this card".
 */
function arrowEnds(f: Finder, g: MarkGesture, strokes: Sample[][]): Pick[] {
  const ends = endsOf(strokes);
  const tail = g.from?.at ?? ends?.[0];
  const tip = g.to?.at ?? ends?.[1];
  const out: Pick[] = [];
  const t = tail ? f.sensibleNear(tail) : null;
  const h = tip ? f.sensibleNear(tip) : null;
  if (t) out.push({ el: t, why: 'arrow-tail', score: 1 });
  if (h && h !== t) out.push({ el: h, why: 'arrow-tip', score: 0.9 });
  const ti = t ? itemOf(f, t) : null;
  const hi = h ? itemOf(f, h) : null;
  // Both ends in the same block: the arrow moves something inside it, so the block says nothing.
  if (ti && ti !== hi && ti !== h) out.push({ el: ti, why: 'arrow-tail-item', score: 0.8 });
  if (hi && hi !== ti && hi !== t) out.push({ el: hi, why: 'arrow-tip-item', score: 0.7 });
  return out;
}

/** Frame: the smallest element that holds it, the block just above it, and blocks it covers. */
function framed(f: Finder, box: Rect): Pick[] {
  const out: Pick[] = [];
  // Container: climb from what is under the frame until an element holds all of it.
  let container: Element | null = null;
  const centre = { x: box.x + box.w / 2, y: box.y + box.h / 2 };
  for (let e = f.at(centre); e; e = flatParent(e)) {
    if (e.localName === 'html' || e.localName === 'body') break;
    if (isOurs(f.ctx, e) || NEVER.has(e.localName)) continue;
    if (holds(f.rect(e), box)) {
      container = e;
      break;
    }
  }
  const cRect = container ? f.rect(container) : null;
  if (container) out.push({ el: container, why: 'container', score: 3 });

  // After: the outermost block inside the container that ends just above the frame.
  let after: Element | null = null;
  let afterBottom = Number.NEGATIVE_INFINITY;
  for (const dy of [4, 12, 24, 48, 96, 160, 240, 320]) {
    for (const fx of [0.2, 0.5, 0.8]) {
      const hit = f.at({ x: box.x + fx * box.w, y: box.y - dy });
      if (!hit || isOurs(f.ctx, hit)) continue;
      let e: Element = hit;
      if (e === container || !f.ok(e)) continue;
      // It must end above the frame. Its ancestors end lower still, so try the next point.
      if (f.rect(e).y + f.rect(e).h > box.y + 4) continue;
      for (let p = flatParent(e); p && p !== container && !NEVER.has(p.localName); p = flatParent(p)) {
        const pr = f.rect(p);
        if (pr.y + pr.h > box.y + 4 || !f.ok(p)) break;
        if (cRect && !holds(cRect, pr)) break;
        e = p;
      }
      const bottom = f.rect(e).y + f.rect(e).h;
      if (f.ok(e) && bottom > afterBottom) {
        after = e;
        afterBottom = bottom;
      }
    }
    if (after) break;
  }
  if (after) out.push({ el: after, why: 'after', score: 2 });

  // Under: blocks the frame covers by more than half, outermost first.
  const cands = f.gather(grid(box, 4)).filter((c) => c.el !== container && c.el !== after);
  const covered = cands
    .filter((c) => within(c.r, box) > 0.5 && area(c.r) > 0.05 * area(box))
    .filter((c, _, all) => !all.some((o) => o !== c && o.el.contains(c.el)));
  for (const c of covered) out.push({ el: c.el, why: 'under', score: 1 + within(c.r, box) });
  return best(f, out);
}

/** Handwriting and a note written beside something: the nearest sensible element. */
function nearest(f: Finder, box: Rect, anchor?: Element): Pick[] {
  const markArea = Math.max(1, area(box));
  const seen = new Map<Element, number>();
  const consider = (el: Element | null): void => {
    if (!el || seen.has(el)) return;
    const r = f.rect(el);
    // An element that holds the whole mark and is much bigger is where it was written, not what it means.
    if (holds(r, box, 0) && area(r) > 4 * markArea && !isInteractive(el) && !isMedia(el)) return;
    seen.set(el, gap(r, box));
  };
  for (const p of grid(box, 3)) {
    const h = f.at(p);
    consider(h ? f.sensible(h) : null);
  }
  for (const d of NEAR_RADII) {
    for (const p of around(box, d)) {
      const h = f.at(p);
      consider(h ? f.sensible(h) : null);
    }
    if (seen.size) break;
  }
  if (anchor && f.ok(anchor)) consider(f.sensible(anchor));
  const picks = [...seen].map(
    ([el, g]): Pick => ({
      el,
      why: g === 0 && within(box, f.rect(el)) > 0.5 ? 'under' : 'near',
      score: 1 / (1 + g / 16) + kindBonus(el) + anchorBonus(el, anchor),
    }),
  );
  return best(f, picks, 2);
}

// ---- the target -----------------------------------------------------------------

function styleOf(el: Element): TargetStyle {
  const cs = el.ownerDocument.defaultView?.getComputedStyle(el);
  const g = (v: string | undefined): string => cleanText(v ?? '', 200);
  const out: TargetStyle = {
    color: g(cs?.color),
    background: g(cs?.backgroundColor),
    font: g(cs?.fontFamily),
    size: g(cs?.fontSize),
    weight: g(cs?.fontWeight),
    line: g(cs?.lineHeight),
    radius: g(cs?.borderRadius),
    padding: g(cs?.padding),
    margin: g(cs?.margin),
    display: g(cs?.display),
    border: g(cs?.border),
  };
  const shadow = cs?.boxShadow;
  if (shadow && shadow !== 'none') out.shadow = g(shadow);
  return out;
}

/** The tag name, lower case, only [a-z0-9-], cut to TAG_MAX. "element" when nothing is left. */
export function tagOf(el: Element): string {
  return (
    el.localName
      .toLowerCase()
      .replace(/[^a-z0-9-]/g, '')
      .slice(0, TAG_MAX) || 'element'
  );
}

/**
 * Everything a brief says about one element. Null when its selector or a shadow host's
 * selector is longer than PATH_MAX: an element no short selector reaches is left out.
 */
export function describeTarget(
  el: Element,
  why: TargetWhy,
  v: View = viewOf(el.ownerDocument),
): Target | null {
  const sel = selectorFor(el);
  if (sel.selector.length > PATH_MAX) return null;
  const shadow = hostChain(el);
  if (shadow.some((s) => s.length > PATH_MAX)) return null;
  const role = roleOf(el);
  const t: Target = {
    why,
    selector: sel.selector,
    selector_kind: sel.kind,
    tag: tagOf(el),
    box: briefBox(pageRect(el, v), v),
    style: styleOf(el),
    hints: sourceHints(el, (e) => {
      const s = selectorFor(e).selector;
      return s.length <= PATH_MAX ? s : '';
    }),
  };
  const xpath = xpathOf(el);
  if (xpath) t.xpath = xpath;
  // A role the page wrote itself is kept only when it is a known role word.
  if (role && KNOWN_ROLES.has(role)) t.role = role;
  const name = cleanText(nameOf(el, role), 120);
  if (name) t.name = name;
  const text = cleanText(visibleText(el), 200);
  if (text) t.text = text;
  if (shadow.length) t.shadow = shadow;
  return t;
}

/** The elements a mark's gesture means, best first, before they become targets. */
export function pickTargets(ctx: AnchorContext, input: TargetInput): { el: Element; why: TargetWhy }[] {
  const f = new Finder(ctx);
  const { box, gesture, strokes, anchor } = input;
  const usable = anchor && f.ok(anchor) ? anchor : undefined;
  let picks: Pick[];
  switch (gesture.kind) {
    case 'ring':
    case 'box':
      picks = enclosed(f, box, usable);
      break;
    case 'frame':
      picks = framed(f, box);
      break;
    case 'underline':
    case 'strike':
      picks = alongLine(f, box, gesture.kind, strokes, usable);
      break;
    case 'arrow':
      picks = arrowEnds(f, gesture, strokes);
      break;
    case 'scribble':
    case 'cross':
    case 'highlight':
      picks = covered(f, box, usable);
      break;
    case 'sketch': {
      const over = covered(f, box, usable);
      picks = over.length && over[0]!.score > 0.25 ? over : nearest(f, box, usable);
      break;
    }
    default:
      picks = nearest(f, box, usable);
  }
  // A text mark knows its words: the anchor element stands in when no rule found anything.
  if (!picks.length && usable) {
    const why: TargetWhy =
      gesture.kind === 'underline' || gesture.kind === 'strike'
        ? 'on-line'
        : gesture.kind === 'highlight'
          ? 'under'
          : 'near';
    picks = [{ el: usable, why, score: 0 }];
  }
  const max = gesture.kind === 'arrow' ? MAX_ARROW_TARGETS : MAX_TARGETS;
  return picks.slice(0, max).map((p) => ({ el: p.el, why: p.why }));
}

/** FindTargets: page elements one mark points at, best first, at most 3 (4 for an arrow). */
export const findTargets: FindTargets = (ctx, input) => {
  const v = viewOf(ctx.doc);
  return pickTargets(ctx, input)
    .map((p) => describeTarget(p.el, p.why, v))
    .filter((t): t is Target => t !== null);
};

/**
 * Boxes of page elements under and near some ink, page px, for the classifier's rules
 * that need an element (box or frame, underline, strike, writing).
 */
export function nearbyBoxes(ctx: AnchorContext, box: Rect, max = 12): Rect[] {
  const f = new Finder(ctx);
  const out: Rect[] = [];
  const seen = new Set<Element>();
  const add = (el: Element | null): void => {
    if (!el || seen.has(el) || !f.ok(el) || out.length >= max) return;
    seen.add(el);
    out.push(roundRect(f.rect(el)));
  };
  for (const p of [...grid(pad(box, 4), 3), ...around(box, 12)]) {
    const h = f.at(p);
    if (!h) continue;
    add(h);
    add(f.sensible(h));
  }
  return out;
}
