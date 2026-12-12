/**
 * Boxes (FORMAT "Boxes"): ink over an embedded box whose content the page does not control, such
 * as an ad, a video player, a frame, a canvas, a map or a picture. Such ink belongs to the box,
 * not to whatever words the box shows now: a timer, a title, an ad's text. This is a chunk of its
 * own, loaded with the live text chunk. It has two halves.
 *
 * Writing (`boxed`): when most of the ink is over one box, or over a player or a slot that is
 * mainly one box, the note is tied to that box. Its anchor keeps how to find the box again
 * without its content: the box's path, its tag and stable id, the wrappers round it that are
 * mostly the box, one stable ancestor, the text just outside it, and the ink's place on each of
 * them as fractions, so it scales with the box. Words inside the box never become the quote.
 *
 * Finding (`boxStep`): one more rung after the words and live text, before the tray. A box from
 * outside the page (a frame, a video, a canvas, an embed or an object) is found by its box alone,
 * since its words and address change. The box is found by its id, its path and its tag, and the text outside it must
 * agree. Two boxes that agree as well are a guess, and a guess goes to the tray. When the box
 * itself is gone, the note climbs to the wrapper or the stable ancestor that is left, at its saved
 * place there. Pictures do not climb. The ink scales only with a box of the same shape; a box
 * that shows other content keeps the ink at its own size where it was on the page. A box of no
 * size, such as an ad slot that folded away, leaves its note shown where it was.
 *
 * Ink over a frame is a note of the page on the frame's box. In the top page, a note an earlier
 * version wrote inside a frame is drawn over that frame's element: `Anchor.frame.box` (FORMAT
 * "Frames").
 */
import type {
  Anchor,
  AnchorContext,
  BoxAnchor,
  BoxLevel,
  ClipEdge,
  Described,
  Point,
  Rect,
  Resolved,
  Resolver,
  ResolveStep,
} from '../types';
import { isStableId, pathOf, resolvePath } from './path';
import {
  around,
  flatParent,
  fold,
  getModel,
  posOf,
  type TextModel,
  toDoc,
  type View,
  viewOf,
  words,
} from './text';

/** Content the page does not control. Ink over it belongs to the box, and the box is looked for first. */
export const FOREIGN = new Set(['iframe', 'frame', 'video', 'canvas', 'embed', 'object']);
/** Every box a note can be tied to. Pictures keep their own ladder first and never climb. */
const BOXES = new Set([...FOREIGN, 'img', 'svg', 'picture']);
/** A wrapper is mostly the box when its area is at most this many times the box's. */
const WRAP = 1.5;
/** Smallest box, CSS px each way. */
const MIN = 24;
/** Most wrappers kept, the box included. A player can nest its video six deep. */
const MAX_WRAP = 6;
/** Longest text of an element over a box that still counts for the box: a title, a timer, a button. */
const OVERLAY_TEXT = 120;
/** Most elements of a tag weighed when a box is looked for by its tag alone. */
const MAX_TAG = 400;

const area = (r: DOMRect): number => r.width * r.height;
const r4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/**
 * The outermost ancestor of a box that is mostly the box: a player, a slot. At most MAX_WRAP levels.
 * An ancestor that holds the box alone, as a wide ad slot round a small ad, is the slot too.
 */
function wrapsOf(el: Element): Element[] {
  const out = [el];
  const a0 = area(el.getBoundingClientRect());
  const body = el.ownerDocument.body;
  for (let p = flatParent(el); p && p !== body && out.length < MAX_WRAP; p = flatParent(p)) {
    if (
      p === el.ownerDocument.documentElement ||
      (area(p.getBoundingClientRect()) > WRAP * a0 && (p.childElementCount > 1 || p.textContent!.trim()))
    )
      break;
    out.push(p);
  }
  return out;
}

/**
 * Where a level is measured from, in client space: its corner, or for an element that scrolls its
 * content, where that content starts, so a scroll inside it does not change the note's place.
 */
function cornerOf(el: Element): [number, number, boolean] {
  const r = el.getBoundingClientRect();
  const sc = /auto|scroll/.test(getComputedStyle(el).overflow);
  return sc
    ? [r.left + el.clientLeft - el.scrollLeft, r.top + el.clientTop - el.scrollTop, true]
    : [r.left, r.top, false];
}

const LANDMARK = /^(main|nav|header|footer|aside|article|section|form)$/;
/** The nearest ancestor with a stable id or a landmark tag, within a few steps. */
function stableAbove(el: Element): Element | null {
  let p = flatParent(el);
  for (let i = 0; p && i < 8 && p !== el.ownerDocument.body; i++, p = flatParent(p)) {
    if ((p.id && isStableId(p.id)) || LANDMARK.test(p.localName)) return p;
  }
  return null;
}

/** Numbers count as any number, with am or pm after them. */
const norm = (s: string): string => fold(s).replace(/\d+(?:[.,:]\d+)*(?:\s?[ap]\.?m\b\.?)?/gi, '0');

/**
 * How one side of a box agrees with its saved text: 1 when it does, 0 when the saved side holds
 * no words to tell by, -1 when it disagrees. Numbers count as any number.
 */
export function side(cur: string, saved: string, before: boolean): number {
  const s = norm(saved);
  if (words(s) < 3) return 0;
  const c = norm(cur);
  const k = Math.min(16, s.length);
  return (before ? c.endsWith(s.slice(-k)) : c.startsWith(s.slice(0, k))) ? 1 : -1;
}

/** A level of a box anchor for el, with the note origin o in document space. */
function level(el: Element, o: Point, v: View): BoxLevel {
  const r = el.getBoundingClientRect();
  const [cx, cy] = cornerOf(el);
  const L: BoxLevel = {
    tag: el.localName,
    x: r4(r.width ? (o.x - cx - v.sx) / r.width : 0),
    y: r4(r.height ? (o.y - cy - v.sy) / r.height : 0),
    w: r4(r.width),
    h: r4(r.height),
  };
  if (el.id && isStableId(el.id)) L.id = el.id;
  return L;
}

/**
 * A level the store keeps: a tag of at most 40 characters, and the note origin within ten of its
 * widths and heights (FORMAT "Boxes"). An inline element round a video is one line high, so a
 * note on the video is far more than ten of its heights away: such an element is no level.
 */
const keeps = (L: BoxLevel): boolean => L.tag.length < 41 && L.x * L.x <= 100 && L.y * L.y <= 100;

/**
 * The box part for el, with the note origin o in document space. The wrappers end before the
 * first one that is no level, and the stable ancestor is looked for above the last one kept.
 */
export function boxPart(ctx: AnchorContext, el: Element, o: Point): BoxAnchor {
  const v = viewOf(ctx.doc);
  const up = [level(el, o, v)];
  let w = el;
  for (const p of wrapsOf(el).slice(1)) {
    const L = level(p, o, v);
    if (!keeps(L)) break;
    up.push(L);
    w = p;
  }
  const n = up.length;
  const top = stableAbove(w);
  const L = top && level(top, o, v);
  if (L && keeps(L)) up.push(L);
  const t = around(getModel(ctx), w);
  return { up, n, pre: t?.pre ?? '', post: t?.post ?? '', path: pathOf(el) };
}

const outerSvg = (e: Element): Element => {
  let top = e;
  for (let p = flatParent(e); p && p.localName === 'svg'; p = flatParent(p)) top = p;
  return top;
};

/** True when t is in a fixed box that does not hold e. */
const apart = (t: Element, e: Element): boolean => {
  for (let x: Element | null = t; x && !x.contains(e); x = flatParent(x))
    if (getComputedStyle(x).position === 'fixed') return true;
  return false;
};

/** The box most of the ink is on, or null. Over a player or a slot, its overlays count for its box. */
export function boxUnder(ctx: AnchorContext, box: Rect): Element | null {
  const doc = ctx.doc;
  const win = doc.defaultView;
  if (!win) return null;
  const v = viewOf(doc);
  const steps = (v: number): number => Math.max(3, Math.min(7, Math.round(v)));
  const nx = steps(box.w / 16);
  const ny = steps(box.h / 14);
  const pts: Point[] = [{ x: box.x + box.w / 2, y: box.y + box.h / 2 }];
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++)
      pts.push({ x: box.x + (box.w * (i + 0.5)) / nx, y: box.y + (box.h * (j + 0.5)) / ny });
  const hits = new Map<Element, number>();
  let inView = 0;
  pts.forEach((p, i) => {
    const cx = p.x - v.sx;
    const cy = p.y - v.sy;
    if (cx < 0 || cy < 0 || cx >= win.innerWidth || cy >= win.innerHeight) return;
    inView++;
    const stack = doc.elementsFromPoint(cx, cy).filter((e) => !ctx.isOurs?.(e));
    const top = stack[0];
    if (!top) return;
    for (const raw of stack) {
      if (!BOXES.has(raw.localName)) continue;
      const e = raw.localName === 'svg' ? outerSvg(raw) : raw;
      const r = e.getBoundingClientRect();
      if (r.width < MIN || r.height < MIN) continue;
      // Over a player or a slot: its timer, title, buttons and any other layer with few words over
      // the box count for it, wherever the player keeps them. Not for pictures, and not a paragraph
      // laid over a video or a canvas behind the text: that is prose.
      // A layer in a fixed box of its own, as a player that floats over the page, is not the
      // box's: it lies over the box only while the page scrolls under it.
      const ok =
        e === top ||
        e.contains(top) ||
        (FOREIGN.has(e.localName) && (top.textContent ?? '').trim().length <= OVERLAY_TEXT && !apart(top, e));
      if (ok) hits.set(e, (hits.get(e) ?? 0) + (i ? 1 : 2));
      break;
    }
  });
  let best: Element | null = null;
  let most = 0;
  for (const [e, n] of hits)
    if (n > most) {
      best = e;
      most = n;
    }
  // A frame, a video or another box from outside the page takes the note from a quarter of its
  // samples: a note half over an ad and half over the page beside it is tied to the page's own part
  // round the ad (boxStep), never to the ad's frame by its address or its id.
  return best && (FOREIGN.has(best.localName) ? 4 : 2) * most > inView ? best : null;
}

const srcOf = (el: Element): string =>
  ((el as HTMLMediaElement).currentSrc || el.getAttribute('src') || el.getAttribute('data') || '').slice(
    0,
    2000,
  );

/**
 * The describe half. A note mostly over a box gets its box part. A note over the timer, title or
 * buttons of a player, or anything else over a frame, a video, a canvas or an embed, is tied to that
 * box instead of those words.
 */
export function boxed(ctx: AnchorContext): (d: Described, box: Rect) => Described {
  return (d, box) => {
    let out = d;
    const v = viewOf(ctx.doc);
    const el = boxUnder(ctx, box);
    // A surface the host marked (data-ink-media), such as a page of the PDF viewer, keeps its own anchor.
    if (el && !el.closest('[data-ink-media]')) {
      const p = pathOf(el);
      const mine = d.anchor.type === 'media' && d.anchor.path.xpath === p.xpath;
      if (mine || FOREIGN.has(el.localName)) {
        const r = el.getBoundingClientRect();
        const origin = mine ? d.origin : { x: r.left + v.sx, y: r.top + v.sy };
        const b = boxPart(ctx, el, origin);
        // Words inside a box from outside the page are not what the note is on: only the text round it.
        if (mine)
          out = {
            ...d,
            anchor: {
              ...d.anchor,
              ...(FOREIGN.has(el.localName) ? { quote: { exact: '', prefix: b.pre, suffix: b.post } } : {}),
              box: b,
            },
          };
        else {
          const m = getModel(ctx);
          const at = posOf(m, el) ?? { start: 0, end: 0 };
          const a: Anchor = {
            type: 'media',
            // Words inside the box are not what the note is on. The text outside it tells boxes apart.
            quote: { exact: '', prefix: b.pre, suffix: b.post },
            path: p,
            pos: { start: at.start, end: at.end },
            // No hash: the box has no text of its own. (Importing the hash helper here would split the viewer's code.)
            hash: '',
            place: 'on',
            media: { src: srcOf(el), alt: '', caption: '' },
            box: b,
          };
          for (const k of ['frac', 'scroller'] as const)
            if (d.anchor[k]) Object.assign(a, { [k]: d.anchor[k] });
          out = { anchor: a, frame: { ...d.frame, w: r.width, h: r.height }, origin };
        }
      }
    }
    return out;
  };
}

/** Painted now: not hidden, transparent or of no size. */
const painted = (el: Element): boolean =>
  area(el.getBoundingClientRect()) > 0 &&
  ((el as Element & { checkVisibility?(o: object): boolean }).checkVisibility?.({
    opacityProperty: true,
    visibilityProperty: true,
  }) ??
    true);

/** A box that changed shape by less than this share counts as the same shape, grown or shrunk evenly. */
const EVEN = 0.04;
/** A level whose width changed by at most this many CSS px kept its size. */
const SAME_PX = 2;

/**
 * The element of level j of b, for el found as level k: one of the wrappers, or the stable
 * ancestor above them, which is the nearest one with its tag and id.
 */
function levelEl(el: Element, b: BoxAnchor, k: number, j: number): Element | null {
  if (j < b.n) return upFrom(el, j - k);
  const L = b.up[j]!;
  return upFrom(el, b.n - 1 - k)?.parentElement?.closest(L.id ? `#${CSS.escape(L.id)}` : L.tag) ?? null;
}

/** The ancestor `k` steps above el. */
function upFrom(el: Element, k: number): Element | null {
  let e: Element | null = el;
  for (let i = 0; e && i < k; i++) e = flatParent(e);
  return e;
}

/**
 * How well el, as level k of b, agrees: below zero for no. The text outside the box and its
 * wrappers counts most, then the id, the path and the wrappers' tags. Text that disagrees rules a
 * candidate out. Only a box from outside the page, at its own path or id, may have one side that
 * disagrees when the other agrees: an ad's neighbour can be another ad.
 */
function score(m: TextModel, b: BoxAnchor, k: number, el: Element, onPath: boolean, loose: boolean): number {
  let s = onPath ? 2 : 0;
  const L = b.up[k]!;
  if (L.id) s += 3;
  // A box of about its size, shown: not a hidden twin, such as a second video a player keeps.
  const r = el.getBoundingClientRect();
  if (r.height > 0 && wide(r, L)) s++;
  if (painted(el)) s += 2;
  for (let j = k + 1; j < b.n; j++) if (upFrom(el, j - k)?.localName === b.up[j]!.tag) s++;
  const stable = b.up[b.n];
  if (stable?.id && k < b.n) {
    // One less, or one more when the stable ancestor is round it.
    s--;
    for (let e = flatParent(el), i = 0; e && i < 12; e = flatParent(e), i++)
      if (e.id === stable.id) {
        s += 2;
        break;
      }
  }
  let ev = 0;
  let against = 0;
  if (k < b.n) {
    const t = upFrom(el, b.n - 1 - k);
    const a = t && around(m, t);
    if (a) {
      for (const x of [side(a.pre, b.pre, true), side(a.post, b.post, false)]) {
        if (x > 0) ev++;
        if (x < 0) against++;
      }
    }
  } else {
    // The box and its wrappers are gone: the text that was round them is now in this ancestor, or,
    // for an ancestor that held only the box, as an empty ad slot, still right round it.
    const sp = m.spanOf(el);
    const t = sp ? norm(m.text.slice(sp.start, sp.end)) : '';
    const a = around(m, el);
    const xs = [norm(b.pre).slice(-16), norm(b.post).slice(0, 16)];
    xs.forEach((x, i) => {
      if (words(x) < 3) return;
      const by = a ? side(i ? a.post : a.pre, i ? b.post : b.pre, !i) : 0;
      t.includes(x) || by > 0 ? ev++ : against++;
    });
  }
  // The stable ancestor, at its own path and with its own id, is the part of the page round the box:
  // it keeps the ink where it was written whatever the text round it says now, as round an empty
  // ad slot or one another ad network filled with its own frame.
  if (against && !(loose && (ev || (onPath && L.id && k >= b.n)) && (onPath || L.id))) return -1;
  s += 2 * ev - against;
  // Found by tag alone, with nothing round it to agree: not enough.
  if (!onPath && !L.id && !ev) return -1;
  return s;
}

/** True when the text right round el, as the box of b, disagrees with the saved text. */
function against(m: TextModel, b: BoxAnchor, el: Element): boolean {
  const t = upFrom(el, b.n - 1);
  const a = t && around(m, t);
  return !!a && (side(a.pre, b.pre, true) < 0 || side(a.post, b.post, false) < 0);
}

/** The path of the element `k` steps above the one p names. */
/** About as wide as when written: within a quarter. */
const wide = (r: DOMRect, L: { w: number }): boolean => Math.abs(r.width - L.w) <= L.w / 4;

function trimPath(p: { css: string; xpath: string }, k: number): { css: string; xpath: string } | null {
  if (!k) return p;
  const css = p.css.split(' > ');
  const xp = p.xpath.split('/');
  // A part no longer than k steps leaves nothing of it.
  return css.length > k || xp.length > k + 1
    ? { css: css.slice(0, -k).join(' > '), xpath: xp.slice(0, -k).join('/') }
    : null;
}

/**
 * The stable ancestor of a box from outside the page: the page's own element round it, by its id,
 * or, without one, round the place the box's wrappers sat in. It holds the note at the distance it was written
 * at, so the note never waits for the frame, never follows it and never goes when it does.
 */
function stableOf(ctx: AnchorContext, b: BoxAnchor): { el: Element; k: number; f?: boolean } | null {
  const L = b.up[b.n];
  const p = L && trimPath(b.path, b.n);
  // One with an id is that element or gone: another element at its old path is not it.
  const el =
    L && (L.id ? ctx.doc.getElementById(L.id) : p && resolvePath(ctx, p).next().value?.closest(L.tag));
  // Shown and of about its width: not a slot container an ad script folded away, and not a nearer
  // element of its tag. Otherwise the box is looked for itself.
  return el && painted(el) && wide(el.getBoundingClientRect(), L) ? { el, k: b.n } : null;
}

/** Which level of b is on the page now, and its element. Null when none, or when two agree as well. */
function find(
  ctx: AnchorContext,
  b: BoxAnchor,
  climb: boolean,
): { el: Element; k: number; f?: boolean } | null {
  const m = getModel(ctx);
  const doc = ctx.doc;
  const levels = climb ? b.up.length : 1;
  let f = false;
  for (let k = 0; k < levels; k++) {
    const L = b.up[k]!;
    const cands = new Map<Element, boolean>();
    const p = trimPath(b.path, k);
    if (p) for (const e of resolvePath(ctx, k ? p : { ...p, id: undefined })) cands.set(e, true);
    if (L.id) {
      const e = doc.getElementById(L.id);
      if (e && !cands.has(e)) cands.set(e, false);
    }
    if (!k) {
      let i = 0;
      for (const e of doc.getElementsByTagName(L.tag)) {
        if (i++ > MAX_TAG) break;
        if (!cands.has(e)) cands.set(e, false);
      }
    }
    let best: Element | null = null;
    let top = -1;
    let tie = false;
    for (const [e, onPath] of cands) {
      if (e.localName !== L.tag || (L.id && e.id !== L.id) || ctx.isOurs?.(e)) continue;
      // Not the copy of a player that floats in a corner: the note was written in the page's flow.
      if (ctx.floats?.(e)) {
        f = true;
        continue;
      }
      const s = score(m, b, k, e, onPath, climb);
      if (s < 0) continue;
      if (s > top) {
        best = e;
        top = s;
        tie = false;
      } else if (s === top) tie = true;
    }
    if (tie) return null;
    if (best) return { el: best, k, f };
  }
  return null;
}

type Memo = {
  scroller(el: Element): Element | null;
  pinned(el: Element): boolean;
  clips(el: Element): ClipEdge[];
};

/**
 * The box rung. In the top page, a frame note goes only to its frame's box: its words are the
 * frame's, not this page's. A note on a box from outside the page looks for the box first, a
 * picture after its own ladder.
 */
export function boxStep(ctx: AnchorContext, top: boolean): ResolveStep {
  /** True for a note written in another layout: another window width. */
  let turned = false;
  const place = (b: BoxAnchor, memo: Memo, inFrame: boolean): Resolved | null => {
    const climb = inFrame || FOREIGN.has(b.up[0]!.tag);
    // A box from outside the page is placed by the page's own part round it when that is there,
    // whatever the box holds or when.
    const hit = (climb && stableOf(ctx, b)) || find(ctx, b, climb);
    if (!hit) return null;
    const { el, k } = hit;
    const L = b.up[k]!;
    const v = viewOf(ctx.doc);
    const r = el.getBoundingClientRect();
    const c = cornerOf(el);
    let x = c[0];
    let y = c[1];
    let w = r.width;
    let h = r.height;
    if (inFrame && !k) {
      x += el.clientLeft;
      y += el.clientTop;
      w = el.clientWidth;
      h = el.clientHeight;
    }
    // The ink scales only with a box that grew or shrank evenly, as with the page's width, a turn
    // of the device or a zoom: the same shape. A box of another shape or size, as when a slot shows
    // another ad, a smaller one or none, never squeezes or stretches it. The ink keeps its size and
    // its place on the page, measured from the nearest level, this one or one above it, that kept
    // its size: the slot, its wrappers, the stable part of the page round them.
    // A side of no size makes the ratio 0 or not a number, which is never the same shape.
    // The element and its box that the result names: the level found, or the box itself below.
    let at = el;
    let rr = r;
    let even = Math.abs((w * L.h) / (h * L.w) - 1) < EVEN;
    let k2 = even ? w / L.w : 1;
    let ox = x + L.x * L.w * k2;
    let oy = y + L.y * L.h * k2;
    // Another layout (a turn of the device, another window width) scaled the box itself evenly,
    // as a site sizes its ads and its player with the screen: the box places the note at its new
    // scale, wherever the page round it put it. The page's own part round it took another shape,
    // so its own place says nothing of where the box went. Not a copy of the box that floats.
    const z = !even && k && climb && turned && Math.abs(w - L.w) > SAME_PX ? find(ctx, b, false) : null;
    if (z && !z.k) {
      const L0 = b.up[0]!;
      const q = z.el.getBoundingClientRect();
      const c0 = cornerOf(z.el);
      if (q.width > 0 && q.height > 0 && Math.abs((q.width * L0.h) / (q.height * L0.w) - 1) < EVEN) {
        even = true;
        k2 = q.width / L0.w;
        ox = c0[0] + L0.x * L0.w * k2;
        oy = c0[1] + L0.y * L0.h * k2;
        at = z.el;
        rr = q;
      }
    }
    if (!even) {
      // The page round the box took another layout (another width, a zoom, a turn): the box or a
      // wrapper that kept its width, where the page put it now, places the note.
      const low = k >= b.n && Math.abs(w - L.w) > SAME_PX ? find(ctx, b, true) : null;
      const f = low && low.k < k ? low : hit;
      let kept = false;
      for (let j = f.k; j < b.up.length; j++) {
        const e = levelEl(f.el, b, f.k, j);
        if (!e) break;
        const q = e.getBoundingClientRect();
        const Lj = b.up[j]!;
        if (Math.abs(q.width - Lj.w) > SAME_PX) continue;
        const [qx, qy] = cornerOf(e);
        ox = qx + Lj.x * Lj.w;
        oy = qy + Lj.y * Lj.h;
        kept = true;
        break;
      }
      // The player floats and no level left in the page kept its size: the slot's place is not known,
      // and the floating copy is not where the note was written.
      if (
        !kept &&
        (hit.f ||
          (climb &&
            Math.abs(w - L.w) > SAME_PX &&
            [...resolvePath(ctx, b.path)].some((e) => ctx.floats?.(e))))
      )
        return null;
    }
    const out: Resolved = {
      origin: { x: ox + v.sx, y: oy + v.sy },
      scale: k2,
      box: toDoc(rr, v),
      el: at,
      method: 'box',
      score: 0.6,
    };
    // A level that scrolls its content holds the note in that content: the box was inside it.
    const s =
      at === el && c[2] && (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1)
        ? el
        : memo.scroller(at);
    if (s) out.scroller = s;
    if (memo.pinned(at)) out.pinned = true;
    // A box folded away for now, as a slot between two ads, leaves the note shown where it was:
    // a note never goes and comes back as ads are swapped.
    const clips = memo.clips(at);
    if (clips.length) out.clips = clips;
    return out;
  };
  return (a, f, ladder, memo) => {
    const m = memo as Memo;
    turned = Math.abs((ctx.doc.defaultView?.innerWidth ?? f.viewportW) - f.viewportW) > 1;
    if (top && a.frame) return a.frame.box ? place(a.frame.box, m, true) : null;
    const b = a.box;
    if (!b?.up.length) return ladder();
    // A box from outside the page is found by its box alone: a frame or a video with the same file
    // name in another slot is another box. A picture keeps its own ladder first.
    if (FOREIGN.has(b.up[0]!.tag)) return place(b, m, false);
    // A picture found by its path, or the page's only one at the note's address, is taken wherever
    // the page put it now. One found otherwise, by a file name alone (a rotating ad shows other
    // pictures under one name), its caption, its alt or the text round it, must not sit where the
    // text right round its box now disagrees: a look-alike card in a list. Then the box decides, or
    // the tray.
    const r = ladder();
    const mt = getModel(ctx);
    const s = a.media?.src;
    const at = (e: Element) =>
      !!s && ((e as HTMLImageElement).currentSrc || (e as HTMLImageElement).src) === s;
    if (
      r &&
      (r.method === 'path' ||
        (at(r.el) && mt.media.filter((x) => at(x.el)).length < 2) ||
        !against(mt, b, r.el))
    )
      return r;
    return place(b, m, false);
  };
}

/** Adds the box rung to a viewer's resolver, and the describe half to its context. `frame`: the viewer is in a subframe. */
export function useBox(resolver: Resolver, ctx: AnchorContext, frame?: unknown): void {
  ctx.boxed = boxed(ctx);
  resolver.use?.(() => boxStep(ctx, !frame));
}
