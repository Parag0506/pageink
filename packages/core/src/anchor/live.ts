/**
 * Live text (FORMAT "Live text"): words that change while the page is open, such as a clock, a
 * counter, a price, a score or "3 minutes ago". This is a chunk of its own. The viewer loads it
 * when a note's words are gone, when a note is known to sit on live text, and when the drawing
 * tools load. It wraps the resolver's ladder (Resolver.use) with two rungs:
 *
 * 1. Numbers masked. Each number in the quote and in its context counts as any number, together
 *    with "am", "pm" or a time unit right after it. A match is taken only when the words of its
 *    own row agree with the saved context, and no other match agrees as well. Look-alike rows
 *    (a price list, two clocks) are told apart by their labels, never by a guess. A long quote may
 *    differ in a few more words beside the whole context of one side. When the ladder found the
 *    same number in another row, this rung wins if its surroundings agree better.
 * 2. The element. For a note this page placed earlier while it was open, the same element node
 *    keeps it. For an anchor known to be on live text (`Anchor.live`), the element is found again
 *    by its path, or anywhere on the page, by the words around it. The note keeps its place on it.
 *
 * The ladder runs first, except for an anchor known to be live, where rung 1 does. When the words
 * under a note change while the page is open, its anchor gets `live`.
 */

import type {
  Anchor,
  AnchorContext,
  LiveAnchor,
  NoteFrame,
  PageRecord,
  Patch,
  Point,
  Quote,
  Rect,
  Resolved,
  Resolver,
  ResolveStep,
} from '../types';
import type { StyleMemo, View } from './geom';
import { resolvePath } from './path';
import type { Parts } from './resolve';
import { contextScore } from './search';
import { flatParent, fold, getModel, hasModel, isWordChar, type Span, TextModel } from './text';

/** Characters of context kept on each side, as quoteAt keeps them. */
export const SIDE = 32;
/** Characters of a row read on each side of a match. */
const READ = 256;
/** Most matches of a masked quote that are weighed. */
const MAX_HITS = 500;
/** Lowest context score that lets a row agree only as far as it reaches. */
const NEAR_CONTEXT = 0.8;
/** Context lead the best match needs over the next one that agrees as well. */
const MARGIN = 0.1;
/**
 * A long quote may hold words that change too, a weekday beside a clock. Such a quote is matched
 * with this share of its masked characters changed at most, and only beside the whole saved
 * context of one side, in one place on the page.
 */
const NEAR_EDITS = 0.25;
/** Shortest masked quote matched that way. */
const NEAR_LEN = 12;

/**
 * A number, with its decimal and thousands marks, and am, pm or a time unit right after it. Each
 * one becomes "0", so 9:59pm and 10:00am, $9.99 and $10.00, "3 minutes" and "1 hour" are alike.
 */
const NUM =
  /\d+(?:[.,]\d+)*(?:\s?(?:[ap]\.?m\.?|seconds?|secs?|minutes?|mins?|hours?|hrs?|days?|weeks?|wks?|months?|years?|yrs?|[smhdwy])(?![\p{L}\p{N}]))?/giu;
const LETTERS = /\p{L}/gu;

export interface Masked {
  /** The text with every number as "0". */
  t: string;
  /** For each character of t, its offset in the text; one more entry for the end. */
  at: Int32Array;
}

/** The text with each number masked, and where each masked character came from. */
export function mask(s: string): Masked {
  const at = new Int32Array(s.length + 1);
  const parts: string[] = [];
  let n = 0;
  let i = 0;
  NUM.lastIndex = 0;
  for (let m = NUM.exec(s); m; m = NUM.exec(s)) {
    parts.push(s.slice(i, m.index), '0');
    for (let k = i; k < m.index; k++) at[n++] = k;
    at[n++] = m.index;
    i = m.index + m[0].length;
  }
  parts.push(s.slice(i));
  for (let k = i; k < s.length; k++) at[n++] = k;
  at[n] = s.length;
  return { t: parts.join(''), at: at.subarray(0, n + 1) };
}

const masks = new WeakMap<TextModel, Masked>();
const maskOf = (m: TextModel): Masked => {
  let k = masks.get(m);
  if (!k) {
    k = mask(m.text);
    masks.set(m, k);
  }
  return k;
};

const letters = (s: string): number => s.match(LETTERS)?.length ?? 0;

// Small facts that geom.ts also has. Written here so this chunk imports nothing from geom.ts or
// resolve.ts: a chunk that did would make the bundler split the viewer's shared code apart.
const viewOf = (doc: Document): View => ({
  sx: doc.defaultView?.scrollX ?? 0,
  sy: doc.defaultView?.scrollY ?? 0,
});
const toDoc = (r: DOMRect, v: View): Rect => ({ x: r.left + v.sx, y: r.top + v.sy, w: r.width, h: r.height });
/** The first line box of a range. */
const firstRect = (r: Range): DOMRect | undefined => [...r.getClientRects()].find((q) => q.height > 0);

/** The words of a row on each side of a span, and whether each side ends where the row does. */
interface Sides {
  pre: string;
  post: string;
  /** The row starts within READ characters before the span, and ends within READ after it. */
  preWhole: boolean;
  postWhole: boolean;
}

/**
 * The row of a span: the nearest element round it that holds words outside it. A price cell's
 * row holds its label, a clock's row holds the line that names the city. Numbers, with am, pm
 * or a unit after them, are not words. Null when no element below <html> does.
 */
export function sides(m: TextModel, el: Element | null, s: number, e: number): Sides | null {
  const t = m.text;
  for (let a = el; a && a !== m.doc.documentElement; a = flatParent(a)) {
    const sp = m.spanOf(a);
    if (!sp || sp.start > s || sp.end < e) continue;
    const pre = t.slice(Math.max(sp.start, s - READ), s);
    const post = t.slice(e, Math.min(sp.end, e + READ));
    // Words, not "pm" or "minutes" after a number.
    if (letters(mask(pre).t) || letters(mask(post).t) || a === m.doc.body)
      return { pre, post, preWhole: sp.start >= s - READ, postWhole: sp.end <= e + READ };
  }
  return null;
}

/**
 * How well one side of a row agrees with a saved side. 2: the saved words are all there. 1: the
 * row is shorter than the saved words, and the row's words are their end (before) or start
 * (after), cut at a space. 0: the saved side holds no words to tell by. -1: it disagrees.
 * `whole` says the saved side is all of its row, so the row must be exactly it.
 */
export function agree(
  cur: string,
  curWhole: boolean,
  saved: string,
  whole: boolean,
  before: boolean,
): number {
  const ms = mask(saved).t;
  if (letters(ms) < 2) return 0;
  const mc = mask(cur).t;
  if (whole) return curWhole && mc === ms ? 2 : -1;
  if (mc.length >= ms.length) return (before ? mc.endsWith(ms) : mc.startsWith(ms)) ? 2 : -1;
  if (!curWhole || letters(mc) < 2) return -1;
  const ok = before ? ms.endsWith(mc) : ms.startsWith(mc);
  const edge = before ? ms[ms.length - mc.length - 1] : ms[mc.length];
  return ok && (edge === ' ' || mc[before ? 0 : mc.length - 1] === ' ') ? 1 : -1;
}

/** Evidence from two sides: the better one, unless neither has words. */
const both = (p: number, n: number): number => Math.max(p, n);

/** The deepest element that holds a model span. */
function elementOf(m: TextModel, s: number, e: number): Element | null {
  const r = m.range(s, e);
  const n = r?.commonAncestorContainer;
  return !n ? null : n.nodeType === 1 ? (n as Element) : n.parentElement;
}

/**
 * The saved row of a live anchor agrees with the row round el: one side has all its saved words,
 * and the other does not disagree. A neighbour that took the place of a removed element agrees on
 * one side only, so it never takes the note.
 */
function rowAgrees(m: TextModel, el: Element, live: LiveAnchor): boolean {
  const span = m.spanOf(el);
  const sd = span && sides(m, el, span.start, span.end);
  if (!sd) return false;
  const p = agree(sd.pre, sd.preWhole, live.pre, live.pre.length < SIDE, true);
  const n = agree(sd.post, sd.postWhole, live.post, live.post.length < SIDE, false);
  return both(p, n) > 1 && p * n >= 0;
}

interface Hit {
  s: number;
  e: number;
  /** The smallest element round the match. */
  el: Element;
  ev: number;
  ctx: number;
}

/** Rung 1: the quote with its numbers masked, in the row whose words agree. */
function masked(m: TextModel, a: Anchor, places: Parts['near']): Hit | null {
  const q = a.quote;
  if (!q.exact) return null;
  const mq = mask(q.exact).t;
  // Only numbers are masked. A quote with none was already looked for as it is.
  if (mq === q.exact) return null;
  const mp = mask(q.prefix).t;
  const mx = mask(q.suffix).t;
  const M = maskOf(m);
  const T = M.t;
  const mctx = { exact: mq, prefix: mp, suffix: mx };
  const hits: Hit[] = [];
  let seen = 0;
  for (let i = T.indexOf(mq); i >= 0 && seen < MAX_HITS; i = T.indexOf(mq, i + 1)) {
    const j = i + mq.length;
    // Whole words only.
    if (isWordChar(T[i - 1]) && isWordChar(T[i])) continue;
    if (isWordChar(T[j]) && isWordChar(T[j - 1])) continue;
    // A row that agrees shows it right next to the match. Others are not worth a closer look.
    if (T.slice(Math.max(0, i - 3), i) !== mp.slice(-3) && T.slice(j, j + 3) !== mx.slice(0, 3)) continue;
    seen++;
    const s = M.at[i]!;
    const e = M.at[j]!;
    const el = elementOf(m, s, e);
    const sd = el && sides(m, el, s, e);
    if (!sd) continue;
    const ev = both(
      agree(sd.pre, sd.preWhole, q.prefix, false, true),
      agree(sd.post, sd.postWhole, q.suffix, false, false),
    );
    if (ev < 1) continue;
    hits.push({ s, e, el: el!, ev, ctx: contextScore(T, i, j, mctx) });
  }
  if (!hits.length && mq.length >= NEAR_LEN) return near(m, M, a, mq, mctx, places);
  hits.sort((x, y) => y.ev - x.ev || y.ctx - x.ctx);
  const best = hits[0];
  if (!best) return null;
  const next = hits[1];
  if (best.ev === 2) {
    // The saved context is all there. Two such places are told apart only by what lies beyond.
    return next?.ev === 2 && best.ctx - next.ctx < MARGIN ? null : best;
  }
  // Rows that agree only as far as they reach. Two of them have the same label: a guess, and a
  // guess goes to the tray.
  if (next) return null;
  if (best.ctx >= NEAR_CONTEXT) return best;
  // The rest of the page moved. The row saved with a live anchor must agree.
  return a.live && rowAgrees(m, best.el, a.live) ? best : null;
}

/**
 * A long masked quote with some of its other words changed (a clock and the date under it, a day
 * later). Taken only where the saved context of one side is all there, round its own row, and
 * nowhere else on the page.
 */
function near(
  m: TextModel,
  M: Masked,
  a: Anchor,
  mq: string,
  mctx: Quote,
  nearPlaces: Parts['near'],
): Hit | null {
  const q = a.quote;
  const T = M.t;
  const places = nearPlaces(T, mq, Math.floor(mq.length * NEAR_EDITS));
  let best: Hit | null = null;
  let runnerUp = false;
  for (const f of places) {
    const s = M.at[f.start]!;
    const e = M.at[f.end]!;
    const el = elementOf(m, s, e);
    const sd = el && sides(m, el, s, e);
    if (!sd) continue;
    const ev = both(
      agree(sd.pre, sd.preWhole, q.prefix, false, true),
      agree(sd.post, sd.postWhole, q.suffix, false, false),
    );
    if (ev < 2) continue;
    if (best) runnerUp = true;
    else best = { s, e, el: el!, ev, ctx: contextScore(T, f.start, f.end, mctx) };
  }
  return best && !runnerUp ? best : null;
}

/** First masked character at or after the text offset k. */
function maskedAt(M: Masked, k: number): number {
  let lo = 0;
  let hi = M.at.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (M.at[mid]! < k) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** How well the saved context agrees round the text span [s, e), numbers masked. */
function maskedContext(m: TextModel, a: Anchor, s: number, e: number): number {
  const M = maskOf(m);
  const q = a.quote;
  return contextScore(M.t, maskedAt(M, s), maskedAt(M, e), {
    exact: mask(q.exact).t,
    prefix: mask(q.prefix).t,
    suffix: mask(q.suffix).t,
  });
}

/**
 * Where a note is measured from on el: its text start, or the corner a block anchor uses. With the
 * element whose font size scales the note there, as the resolver takes it: the block itself, or
 * the element round that text.
 */
function baseOf(m: TextModel, a: Anchor, el: Element, v: View): (Point & { f: Element }) | null {
  const rect = el.getBoundingClientRect();
  if (a.type === 'block') {
    return {
      x: (a.place === 'right' ? rect.right : rect.left) + v.sx,
      y: (a.place === 'below' ? rect.bottom : rect.top) + v.sy,
      f: el,
    };
  }
  const span = m.spanOf(el);
  const r = span && m.range(span.start, Math.min(span.end, span.start + 8));
  const f = r ? firstRect(r) : null;
  return f
    ? { x: f.left + v.sx, y: f.top + v.sy, f: r!.startContainer.parentElement ?? el }
    : { x: rect.left + v.sx, y: rect.top + v.sy, f: el };
}

/** A note held on el at `off` from its base point. */
function holdOn(
  m: TextModel,
  memo: StyleMemo,
  a: Anchor,
  frame: NoteFrame,
  el: Element,
  off: Point,
  v: View,
): Resolved | null {
  const b = baseOf(m, a, el, v);
  if (!b) return null;
  const scale = frame.fontPx > 0 ? memo.fontPx(b.f) / frame.fontPx : 1;
  const out: Resolved = {
    origin: { x: b.x + off.x * scale, y: b.y + off.y * scale },
    scale,
    box: toDoc(el.getBoundingClientRect(), v),
    el,
    method: 'live',
    score: 0.7,
  };
  const span = m.spanOf(el);
  const range = span && m.range(span.start, span.end);
  if (range) out.range = range;
  const sc = memo.scroller(el);
  if (sc) out.scroller = sc;
  if (memo.pinned(el)) out.pinned = true;
  const clips = memo.clips(el);
  if (clips.length) out.clips = clips;
  return out;
}

/** What this page saw of a note while it was open. */
interface Seen {
  el: Element;
  /** The page's address then. */
  at: string;
  /** The element's words. */
  text: string;
  /** The anchor's live part as it would be saved now. */
  live: LiveAnchor;
}

const r1 = (n: number): number => Math.round(n * 10) / 10;

/** The smallest element round the words: a price cell, not its table; a clock, not its page. */
function smallest(a: Anchor, r: Resolved): Element | null {
  const n = a.type === 'text' ? r.range?.commonAncestorContainer : r.el;
  return !n ? null : n.nodeType === 1 ? (n as Element) : n.parentElement;
}

function see(m: TextModel, a: Anchor, r: Resolved, v: View): Seen | null {
  const el = smallest(a, r);
  const b = el && baseOf(m, a, el, v);
  if (!b || !(r.scale > 0)) return null;
  const span = m.spanOf(el);
  const sd = span && sides(m, el, span.start, span.end);
  return {
    el,
    at: m.doc.defaultView?.location.href ?? '',
    text: span ? m.text.slice(span.start, span.end) : '',
    live: {
      tag: el.localName,
      x: r1((r.origin.x - b.x) / r.scale),
      y: r1((r.origin.y - b.y) / r.scale),
      pre: sd ? sd.pre.slice(-SIDE) : '',
      post: sd ? sd.post.slice(0, SIDE) : '',
    },
  };
}

/** True when a live part has words on either side to tell its row by. */
const hasWords = (l: LiveAnchor): boolean => letters(mask(l.pre).t) >= 2 || letters(mask(l.post).t) >= 2;

/** Rung 2: the element that held the words. */
function element(
  ctx: AnchorContext,
  m: TextModel,
  a: Anchor,
  was: Seen | undefined,
): { el: Element; off: Point } | null {
  const live = a.live ?? was?.live;
  if (!live || !hasWords(live)) return null;
  const tag = live.tag;
  // Found again in the element its path names, then anywhere by the row round it. Exactly one
  // may agree.
  const found = new Set<Element>();
  const pre = mask(live.pre).t.slice(-3);
  const post = mask(live.post).t.slice(0, 3);
  const t = m.text;
  // A row that agrees shows it right next to the element. Others are not worth a closer look.
  const near = (sp: Span): boolean =>
    (pre.length === 3 && mask(t.slice(Math.max(0, sp.start - 12), sp.start)).t.endsWith(pre)) ||
    (post.length === 3 && mask(t.slice(sp.end, sp.end + 12)).t.startsWith(post)) ||
    (pre.length < 3 && post.length < 3);
  const look = (el: Element, all: boolean): void => {
    if (found.has(el) || el.localName !== tag || !el.isConnected || ctx.isOurs?.(el)) return;
    const sp = m.spanOf(el);
    if (!sp || (all && !near(sp))) return;
    if (rowAgrees(m, el, live)) found.add(el);
  };
  for (const b of resolvePath(ctx, a.path)) {
    look(b, false);
    for (const el of b.getElementsByTagName(tag)) look(el, false);
  }
  if (!found.size) for (const el of ctx.doc.getElementsByTagName(tag)) look(el, true);
  if (found.size !== 1) return null;
  const [el] = found;
  return { el: el!, off: live };
}

/** Called with an anchor whose words changed while the page was open, and its live part. */
export type OnLive = (anchor: Anchor, live: LiveAnchor) => void;

/**
 * The live text step for a resolver. It runs the two rungs when the ladder found nothing, keeps
 * what it saw of each note, and tells `onLive` once the words under a note changed.
 */
export function liveStep(
  ctx: AnchorContext,
  { finish, blockFor, near: places }: Parts,
  onLive?: OnLive,
): ResolveStep {
  // By quote: storing the live part makes a new anchor with the same quote, and what was seen stays.
  const seen = new WeakMap<Quote, Seen>();
  const told = new WeakSet<Anchor>();
  return (a, frame, ladder, memo) => {
    if (a.type !== 'text' && a.type !== 'block') return ladder();
    const v = viewOf(ctx.doc);
    const was = seen.get(a.quote);
    const done = (hit: Hit | null): Resolved | null => {
      if (!hit) return null;
      const m = getModel(ctx);
      const f = finish(
        m,
        memo as StyleMemo,
        a,
        frame,
        {
          el: blockFor(m, a, hit.s),
          method: 'live',
          score: 0.6 + 0.4 * hit.ctx,
          match: { start: hit.s, end: hit.e, score: hit.ctx, quote: 1, context: hit.ctx },
        },
        v,
      );
      // A symbol: the page changed under the match. The next pass tries again.
      return typeof f === 'symbol' ? null : f;
    };
    // Words known to be live are looked for with their numbers masked first: their row's label
    // tells look-alikes apart, which the ladder's exact match on a number may not.
    let out = a.live ? (done(masked(getModel(ctx), a, places)) ?? ladder()) : ladder();
    const m = getModel(ctx);
    if (!a.live) {
      if (!out) out = done(masked(m, a, places));
      else if (out.method !== 'path' && out.range) {
        // The ladder found the same number elsewhere, as when one counter now shows what the
        // other showed. With numbers masked, the surroundings of its own row may agree better.
        const hit = masked(m, a, places);
        const r = out.range;
        const k = m.offsetOf(r.startContainer, r.startOffset);
        const j = m.offsetOf(r.endContainer, r.endOffset);
        if (hit && k >= 0 && j >= k && k !== hit.s && hit.ctx >= maskedContext(m, a, k, j) + MARGIN)
          out = done(hit) ?? out;
      }
    }
    // The node this page saw the note on is still there and is shown to be the same: in the same row
    // (its words changed under the note), or with the same words as then, numbers masked, wherever
    // the page moved it, as a reordered row of clocks does. Words, not a number alone, which any
    // reused node would show. It keeps the note, also when the ladder found a look-alike where the
    // note was, while its words are shown: a hidden node hides the note with it. Else the element is
    // looked for by its row, only when the ladder found nothing.
    const same = was?.el;
    const sl = was?.live;
    const mt = mask(was?.text ?? '').t;
    const held =
      same?.isConnected &&
      m.spanOf(same) &&
      !same.contains(out && smallest(a, out)) &&
      (!hasWords(sl!) ||
        rowAgrees(m, same, sl!) ||
        (letters(mt) > 1 && mask(fold(same.textContent!)).t === mt))
        ? { el: same, off: sl! }
        : out
          ? null
          : element(ctx, m, a, was);
    if (held) out = holdOn(m, memo as StyleMemo, a, frame, held.el, held.off, v);
    if (!out) return null;
    // The words under the note changed while the page was open: they are live. Other words
    // of its element may change without that, a clock's seconds beside its minutes. Words that
    // changed with the page's address are a single-page app showing another page in the same
    // elements, not live text.
    const moved = out.method === 'live' || (!!out.range && fold(out.range.toString()) !== a.quote.exact);
    // The same words on the same element as before, or words already known to be live: nothing new
    // to keep. A page that changes all the time runs a pass after every change, so this is most
    // passes, and they stay cheap.
    if (was && (a.live || (!moved && was.el === smallest(a, out)))) return out;
    const now = see(m, a, out, v);
    if (now) {
      seen.set(a.quote, now);
      if (
        // Words that say a time of day are live from the first sight: a clock changes them every
        // minute, and the step that places the note would change the first time it ticks.
        (CLOCK.test(a.quote.exact) ||
          (moved && was && was.at === now.at && was.text !== now.text)) &&
        !a.live &&
        !told.has(a) &&
        hasWords(now.live)
      ) {
        told.add(a);
        onLive?.(a, now.live);
      }
    }
    return out;
  };
}

/** A time of day in words: hours and minutes, as a clock shows them. */
const CLOCK = /(?<!\d)\d{1,2}:\d{2}(?!\d)/;

/** Most blocks one change brings up to date in the document text. Past that, it is built again. */
const MAX_BLOCKS = 8;

/**
 * Brings the document text up to date after changes to the page made in these nodes, instead of
 * building it again (AnchorContext.patch). Live text changes all the time, and a page may be long.
 * Each block the text holds round a changed node is walked again as the whole text walks it, and
 * its part of the text, its text nodes, its blocks and its media take the place of the old ones;
 * all after it move by as much. False when that cannot be promised: no text is built, the change
 * is outside every block but <body>, a block is no longer shown, or there are too many of them.
 */
export function patch(ctx: AnchorContext, nodes: readonly Node[]): boolean {
  if (!hasModel(ctx)) return false;
  const m = getModel(ctx);
  const doc = ctx.doc;
  const seen = new Set<Node>();
  for (const n of nodes) {
    // What is not in the page or is in <head> is not in the text.
    if (!n.isConnected || doc.head?.contains(n)) continue;
    let b: Node | null = n;
    while (b && !m.blocks.has(b as Element)) b = b.parentNode;
    if (!b || b === doc.body) return false;
    if (seen.has(b)) continue;
    seen.add(b);
    if (seen.size > MAX_BLOCKS || !splice(ctx, m, b as Element)) return false;
  }
  masks.delete(m);
  return true;
}

type Shown = Element & { checkVisibility(o?: { visibilityProperty?: boolean }): boolean };

/** Walks block b again and puts what it holds now in place of what it held in the text. */
function splice(ctx: AnchorContext, m: TextModel, b: Element): boolean {
  const el = b as Shown;
  if (typeof el.checkVisibility !== 'function' || !el.checkVisibility()) return false;
  const { start: s, end: e } = m.blocks.get(b)!;
  const t = m.text;
  const sub = new TextModel(ctx, {
    root: { el: b, shown: el.checkVisibility({ visibilityProperty: true }) },
  });
  const n = sub.text;
  // A block's text is followed by a space unless it ends in one.
  const end = e + (t.charCodeAt(e - 1) === 32 ? 0 : 1);
  const sep = n && n.charCodeAt(n.length - 1) !== 32 ? ' ' : '';
  const d = n.length + sep.length - (end - s);
  m.text = t.slice(0, s) + n + sep + t.slice(end);
  for (const g of sub.segs) g.start += s;
  const tail = m.segs.slice(m.segAt(e - 1) + 1);
  for (const g of tail) g.start += d;
  m.segs = [...m.segs.slice(0, m.segAt(s - 1) + 1), ...sub.segs, ...tail];
  m.starts = Int32Array.from(m.segs, (g) => g.start);
  m.nodeIndex = new Map(m.segs.map((g, i) => [g.node, i]));
  m.blockList = [...new Set(m.segs.map((g) => g.block))];
  const blocks = new Map<Element, Span>();
  for (const [k, q] of m.blocks) {
    // What b held, and what was taken out of the page.
    if (b.contains(k) || !k.isConnected) continue;
    const a = q.start >= end ? q.start + d : q.start;
    const z = q.end >= e ? q.end + d : q.end;
    if (z > a) blocks.set(k, { start: a, end: z });
  }
  for (const [k, q] of sub.blocks) if (q.end > q.start) blocks.set(k, { start: q.start + s, end: q.end + s });
  m.blocks = blocks;
  const out = (x: { el: Element }) => x.el === b || (x.el.isConnected && !b.contains(x.el));
  m.media = [
    ...m.media.filter((x) => out(x) && x.at <= s),
    ...sub.media.map((x) => ({ el: x.el, at: x.at + s })),
    ...m.media.filter((x) => out(x) && x.at > s).map((x) => ({ el: x.el, at: x.at + d })),
  ];
  m.shadowRoots.push(...sub.shadowRoots);
  // The text nodes each block holds itself, worked out again when asked.
  (m as unknown as { own: null }).own = null;
  return true;
}

/** Adds the live text step to a viewer's resolver. Live parts are stored in the viewer's record. */
export function useLive(
  resolver: Resolver,
  ctx: AnchorContext,
  record: () => PageRecord,
  commit: (p: Patch) => void,
): void {
  resolver.use?.((p: Parts) => liveStep(ctx, p, storeLive(record, commit)));
  // The document text kept up to date as live text changes, not built again each time.
  ctx.patch = (nodes) => patch(ctx, nodes);
}

/**
 * An OnLive that stores the live part in the note that holds the anchor, once, as a note update.
 * It waits for the placement pass to end.
 */
export function storeLive(record: () => PageRecord, commit: (p: Patch) => void): OnLive {
  const told = new WeakSet<Anchor>();
  return (a, live) => {
    if (told.has(a)) return;
    told.add(a);
    setTimeout(() => {
      const n = record().notes.find((x) => x.anchor === a);
      if (n && !n.anchor.live) commit({ update: [{ ...n, anchor: { ...n.anchor, live } }] });
    });
  };
}
