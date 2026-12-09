/**
 * The ink a frame draws on its own content for the top page (Held, pageink-core
 * anchor/framed.ts), in its document's space, so the browser moves it with that content in every
 * frame of a scroll of the document, a fling included. Used by ./watch.ts.
 *
 * The ink passes under the app's own bars, as its content does: boxes that stay at the top or
 * bottom of the screen (sticky or fixed) and hide what is under them. On the document, the ink is
 * in a box fixed to the screen that the bars cut out, and the browser moves the ink in it by the
 * document's scroll (a scroll timeline), so no script runs while it scrolls. Without scroll
 * timelines, and in an element that scrolls, the ink goes under the bars by their z-index.
 */
import type { Move } from 'pageink-core/anchor/frameref';
import { OURS, PREFIX } from 'pageink-core/brand';
import { parseRgb } from 'pageink-core/render';
import type { Held, Rect } from 'pageink-core/types';

const SVG = 'http://www.w3.org/2000/svg';
const MAX = 2147483647;
/** The scroll, in px, over which the ink's box moves as far: 1 px for 1 px, whatever the page's height. */
const RANGE = 1e6;
/** The transform each note's group was given, before the frame moves it. */
const asGiven = new WeakMap<SVGGElement, string>();
/** Each host's box that the bars cut and the two that the document's scroll moves, and their moves. */
const inner = new WeakMap<Element, HTMLElement[]>();
const moves = new WeakMap<Element, Animation[]>();
/** Rules for the boxes that hold the ink: nothing of the page's styles applies to them. */
const BOX =
  'position:absolute;left:0;top:0;width:1px;height:1px;overflow:visible;margin:0;padding:0;border:0;pointer-events:none;display:block';

/** A box of the app that stays on the screen (sticky or fixed), and the part of it that hides what is under it. */
export type Bar = [Element, DOMRect];

/**
 * The app's bars along the top and bottom edges of each area (the screen, an element that
 * scrolls): what a point just inside the edge is in, when that is in a sticky or fixed box at
 * most half the screen high with an opaque background; then what is right next to that bar.
 * Read from the layout as it is now, never on its own while the content scrolls.
 */
export function barsOf(doc: Document, areas: DOMRect[]): Bar[] {
  const v = doc.defaultView!;
  const out: Bar[] = [];
  const at = (x: number, y: number): Bar | undefined => {
    let op: Element | undefined;
    for (
      let e = doc.elementFromPoint(x, y);
      e && e !== doc.body && e !== doc.documentElement;
      e = e.parentElement
    ) {
      const cs = v.getComputedStyle(e);
      if ((parseRgb(cs.backgroundColor)?.[3] ?? 0) > 0.5 || cs.backgroundImage !== 'none') op = e;
      if (/fixed|sticky/.test(cs.position)) {
        const r = op?.getBoundingClientRect();
        return r && r.height <= v.innerHeight / 2 ? [e, r] : undefined;
      }
    }
    return undefined;
  };
  for (const a of areas)
    for (const down of [1, 0])
      for (let k = 1; k < 10; k += 2) {
        let y = down ? a.top + 1 : a.bottom - 1;
        for (let n = 0; n < 4 && y > a.top && y < a.bottom; n++) {
          const b = at(a.left + (a.width * k) / 10, y);
          if (!b) break;
          const r = b[1];
          if (!out.some((o) => o[1].top === r.top && o[1].left === r.left && o[1].right === r.right))
            out.push(b);
          y = down ? r.bottom + 1 : r.top - 1;
        }
      }
  return out;
}

/** A clip-path of the screen with the bars' boxes cut out, in px of a box at the screen's corner. */
export function cutOut(rs: DOMRect[]): string {
  const ys = [...new Set(rs.flatMap((r) => [r.top, r.bottom]))].sort((a, b) => a - b);
  let p = '';
  // Bands between the boxes' edges, each with its runs of boxes joined, so no two holes overlap.
  for (let i = 1; i < ys.length; i++) {
    const a = ys[i - 1]!;
    const b = ys[i]!;
    let run: number[] | undefined;
    for (const x of [
      ...rs
        .filter((r) => r.top <= a && r.bottom >= b)
        .map((r) => [r.left, r.right])
        .sort((m, n) => m[0]! - n[0]!),
      undefined,
    ]) {
      if (run && x && x[0]! <= run[1]!) run[1] = Math.max(run[1]!, x[1]!);
      else {
        if (run)
          p += `,${run[0]}px ${a}px,${run[1]}px ${a}px,${run[1]}px ${b}px,${run[0]}px ${b}px,${run[0]}px ${a}px,0 0`;
        run = x;
      }
    }
  }
  return p ? `polygon(evenodd,0 0,100% 0,100% 100%,0 100%,0 0${p})` : 'none';
}

/** Sets rules one by one, which a page's policy on inline styles allows. */
const style = (e: HTMLElement | SVGElement, rules: string): void => {
  for (const r of rules.split(';')) {
    const [n, v] = r.split(':') as [string, string];
    e.style.setProperty(n, v, 'important');
  }
};

/**
 * Draws the ink it was given on this document, the highlighter's under the pen's, over the page's
 * own content. Returns the boxes that hold it. With `notes`, each note's groups are listed there by
 * note id, so the note can be moved or hidden alone.
 */
export function drawHeld(
  doc: Document,
  d: Held,
  was?: Element[],
  notes?: Map<string, SVGGElement[]>,
): Element[] {
  for (const e of was ?? []) e.remove();
  const out: Element[] = [];
  for (const k of [1, 0]) {
    const host = doc.createElement(`${PREFIX}-held`);
    host.setAttribute(OURS, '');
    const svg = doc.createElementNS(SVG, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    style(host, `${BOX};z-index:${MAX}${k ? `;mix-blend-mode:${d.b}` : ''}`);
    style(svg, BOX);
    // The box the bars cut, and the boxes the document's scroll moves, down then across (holder).
    const bx = [0, 0, 0].map(() => doc.createElement('div'));
    for (const b of bx) style(b, BOX);
    bx[2]!.append(svg);
    bx[1]!.append(bx[2]!);
    bx[0]!.append(bx[1]!);
    inner.set(host, bx);
    d.g.forEach(([hk, tf, ...ps], j) => {
      if (hk !== k) return;
      const gr = doc.createElementNS(SVG, 'g');
      gr.setAttribute('transform', tf);
      for (const [f, p] of ps) {
        const e = doc.createElementNS(SVG, 'path');
        e.setAttribute('fill', f);
        e.setAttribute('d', p);
        gr.append(e);
      }
      const id = d.i?.[j];
      svg.append(gr);
      if (notes && id !== undefined) {
        asGiven.set(gr, tf);
        notes.set(id, [...(notes.get(id) ?? []), gr]);
      }
    });
    host.attachShadow({ mode: 'closed' }).append(bx[0]!);
    out.push(host);
  }
  doc.documentElement.append(...out);
  return out;
}

/**
 * The element a scroller key (FrameContent `e`) names, while it still scrolls or stays on the
 * screen (a bar of the app, sticky or fixed); else null.
 */
export function scrollerOf(doc: Document, e: string): Element | null {
  const k = e.split(',').slice(4).join(',');
  try {
    const el = doc.querySelector(k);
    if (!el) return null;
    const cs = doc.defaultView!.getComputedStyle(el);
    const o = (v: string) => /auto|scroll/.test(v);
    return o(cs.overflowX) || o(cs.overflowY) || /fixed|sticky/.test(cs.position) ? el : null;
  } catch {
    return null;
  }
}

/** Draws what it is given; says where its notes are when the frame places them (FrameContent `p`). */
export interface Holder {
  (d: Held): number;
  /**
   * Where the frame found each note now, by id. From the first call on, a note the page gave
   * with references or without them yet (Held `n`) shows only where it is found.
   */
  at(p: Record<string, Move>): void;
  /** The notes given, by id (Held `n`). */
  notes(): NonNullable<Held['n']>;
  /** A note's ink box as given, in this document's space now. */
  box(id: string): Rect | undefined;
  /** Where a note's ink is shown on this document's screen now; undefined while hidden. */
  where(id: string): DOMRect | undefined;
}

/**
 * Draws on this document the ink each call gives it, and puts the boxes back when the page takes
 * them away or a script replaces the document's nodes. Returns the version shown. A drawing for a
 * scroller (Held `e`) goes into that element, in a box of no size the browser scrolls with its
 * content: placed at the start of its content when the element is positioned, else after its
 * last child. A drawing for a bar of the app (sticky or fixed) goes into the bar the same way, and
 * moves with it. When the element is not found, or no longer scrolls or stays, the ink is drawn on
 * the document as for content of the document itself.
 *
 * On the document, the ink is in a box fixed to the screen with the app's bars cut out of it, and
 * a scroll timeline of the document moves it as the content: the browser does both in each frame.
 * Without scroll timelines, or where the root makes fixed boxes scroll, the ink stays in the
 * document and goes under the bars that have a z-index of 1 or more (one less than the lowest),
 * as it does in an element that scrolls; over bars with none. The bars are read again when the
 * layout, the content or the window's size changes, after a scroll and after a transition.
 *
 * Once the frame places notes by what they are on (`at`), each note is moved from where the page
 * drew it to where the frame found it, or hidden while it is not found.
 */
export function holder(doc: Document): Holder {
  let els: Element[] = [];
  let v = 0;
  let e: string | undefined;
  let wrap: HTMLElement | undefined;
  let given: Held | undefined;
  const notes = new Map<string, SVGGElement[]>();
  let found: Record<string, Move> | undefined;
  /**
   * How far a scroller's or a bar's content has moved up and left in the document since the note
   * was written (its scroll, a sticky bar's place), when last placed.
   */
  let by = [0, 0];
  const since = (): number[] => {
    const sc = e && scrollerOf(doc, e);
    if (!sc) return [0, 0];
    const w = e!.split(',').map(Number);
    const b = sc.getBoundingClientRect();
    const v = doc.defaultView!;
    return [
      w[0]! - w[2]! - b.left - sc.clientLeft - v.scrollX + sc.scrollLeft,
      w[1]! - w[3]! - b.top - sc.clientTop - v.scrollY + sc.scrollTop,
    ];
  };
  /** Reads the app's bars and puts the ink under them: cut out of its box, or by z-index. */
  const cut = (): void => {
    const r = doc.documentElement;
    const v = doc.defaultView;
    if (!r || !v) return;
    const sc = e ? scrollerOf(doc, e) : null;
    const T = (v as unknown as { ScrollTimeline?: new (o: object) => AnimationTimeline }).ScrollTimeline;
    const cs = v.getComputedStyle(r);
    const bars = barsOf(doc, [
      new DOMRect(0, 0, r.clientWidth, r.clientHeight),
      ...(sc && !/fixed|sticky/.test(v.getComputedStyle(sc).position) ? [sc.getBoundingClientRect()] : []),
    ]);
    // In the box fixed to the screen only while the app shows bars, and only where fixed boxes
    // stay on the screen: the root does not hold them.
    const fix =
      bars.length > 0 &&
      !sc &&
      !!T &&
      cs.transform + cs.filter + cs.perspective === 'nonenonenone' &&
      !/paint|layout|strict|content/.test(cs.contain) &&
      !/transform|filter|perspective/.test(cs.willChange);
    const zs = bars
      .map(([b]) => {
        let z = 0;
        for (let x: Element | null = b; x && !x.contains(sc ?? r); x = x.parentElement) {
          const n = +v.getComputedStyle(x).zIndex;
          if (!Number.isNaN(n)) z = n;
        }
        return z;
      })
      .filter((z) => z > 0);
    for (const h of els) {
      const [w, my, mx] = inner.get(h)!;
      let a = moves.get(h);
      if (
        fix &&
        (!a || (a[0]!.timeline as unknown as { source?: Element }).source !== (doc.scrollingElement ?? r))
      ) {
        for (const x of a ?? []) x.cancel();
        // The ink's box moves up and left as the document scrolls down and right, 1 px per px.
        a = (
          [
            [my!, 'block', 'Y'],
            [mx!, 'inline', 'X'],
          ] as const
        ).map(([el, axis, d]) =>
          el.animate({ transform: [`translate${d}(0)`, `translate${d}(-${RANGE}px)`] }, {
            timeline: new T!({ source: doc.scrollingElement ?? r, axis }),
            fill: 'both',
            rangeStart: '0px',
            rangeEnd: `${RANGE}px`,
          } as KeyframeAnimationOptions),
        );
        moves.set(h, a);
      } else if (!fix && a) {
        for (const x of a) x.cancel();
        moves.delete(h);
      }
      style(w!, fix ? `${BOX};position:fixed;width:auto;height:auto;right:0;bottom:0` : BOX);
      w!.style.setProperty('clip-path', fix ? cutOut(bars.map((b) => b[1])) : 'none', 'important');
      style(h as HTMLElement, `z-index:${fix || !zs.length ? MAX : Math.min(...zs) - 1}`);
    }
  };
  const place = (): void => {
    for (const [id, gs] of notes) {
      const w = given?.n?.[id]?.w;
      const m = found?.[id];
      // Where the frame found it: its origin as written, moved (s times, plus t). The page's own
      // drawing of the note may be anywhere meanwhile, so its transform is not used.
      const tf =
        m && w
          ? `translate(${m[0] + m[2] * w[0] + by[0]!} ${m[1] + m[2] * w[1] + by[1]!}) scale(${m[2]})`
          : '';
      for (const g of gs) {
        g.setAttribute('transform', tf || asGiven.get(g)!);
        g.setAttribute('visibility', w && found && !m ? 'hidden' : 'visible');
      }
    }
  };
  const put = (): void => {
    const r = doc.documentElement;
    if (!r) return;
    const sc = e ? scrollerOf(doc, e) : null;
    if (!sc) {
      wrap?.remove();
      for (const h of els) {
        if (h.parentNode !== r) r.append(h);
        style(h as HTMLElement, 'left:0;top:0');
      }
      cut();
      return;
    }
    if (!wrap) {
      wrap = doc.createElement(`${PREFIX}-held`);
      wrap.setAttribute(OURS, '');
      wrap.setAttribute('aria-hidden', 'true');
    }
    const at = doc.defaultView!.getComputedStyle(sc).position === 'static' ? 'relative' : 'absolute';
    style(
      wrap,
      `display:block;position:${at};left:0;top:0;width:0;height:0;overflow:visible;margin:0;padding:0;border:0;pointer-events:none`,
    );
    if (wrap.parentNode !== sc || wrap !== sc.lastElementChild) sc.append(wrap);
    for (const h of els) if (h.parentNode !== wrap) wrap.append(h);
    // Where the box is in the element's content, and where the ink was when written: the ink's
    // place in the document then, less where the content started, plus its scroll then.
    const w = wrap.getBoundingClientRect();
    const b = sc.getBoundingClientRect();
    const [l, t, x, y] = e!.split(',').map(Number) as [number, number, number, number];
    const dx = x - l - (w.left - b.left - sc.clientLeft + sc.scrollLeft);
    const dy = y - t - (w.top - b.top - sc.clientTop + sc.scrollTop);
    for (const h of els) style(h as HTMLElement, `left:${dx}px;top:${dy}px`);
    cut();
  };
  // A script that replaces the document's nodes, the page that removes ours, or an app that makes
  // its scroller again or changes what is in it: the ink goes back to its place.
  const back = new MutationObserver((list) => {
    if (list.every((m) => els.includes(m.target as Element) || m.target === wrap)) return;
    put();
  });
  const sizes = new ResizeObserver(() => {
    cut();
    doc.defaultView?.requestAnimationFrame(put);
  });
  let settle = 0;
  // After a scroll (a sticky bar that has stuck or come loose), a transition, or a new window size.
  const again = (): void => {
    clearTimeout(settle);
    settle = setTimeout(cut, 150) as unknown as number;
  };
  for (const k of ['scroll', 'transitionend', 'animationend', 'resize'])
    doc.defaultView?.addEventListener(k, again, { capture: true, passive: true });
  const hold = (d: Held): number => {
    // Words can pass each other on the way: only a newer drawing replaces the one shown.
    if (d.v > v) {
      notes.clear();
      els = drawHeld(doc, d, els, notes);
      given = d;
      v = d.v;
      e = d.e;
      put();
      place();
      back.observe(doc, { childList: true, subtree: true });
      const sc = e && scrollerOf(doc, e);
      if (sc) sizes.observe(sc);
      sizes.observe(doc.documentElement);
    }
    return v;
  };
  return Object.assign(hold, {
    at(p: Record<string, Move>) {
      found = p;
      by = since();
      place();
    },
    notes: () => given?.n ?? {},
    box(id: string) {
      const gs = notes.get(id);
      const w = given?.n?.[id]?.w;
      if (!gs?.length || !w) return undefined;
      // The paths' box in the note's own units, at its origin as written.
      let x0 = Number.POSITIVE_INFINITY;
      let y0 = x0;
      let x1 = -x0;
      let y1 = -x0;
      for (const g of gs) {
        const b = g.getBBox();
        if (!b.width && !b.height) continue;
        x0 = Math.min(x0, b.x);
        y0 = Math.min(y0, b.y);
        x1 = Math.max(x1, b.x + b.width);
        y1 = Math.max(y1, b.y + b.height);
      }
      const [dx, dy] = since();
      return x1 > x0 ? { x: w[0] + x0 - dx!, y: w[1] + y0 - dy!, w: x1 - x0, h: y1 - y0 } : undefined;
    },
    where(id: string) {
      const g = notes.get(id)?.find((x) => x.getAttribute('visibility') !== 'hidden');
      const r = g?.getBoundingClientRect();
      const h = els.find((x) => inner.get(x)?.[2]?.contains(g!));
      if (!r || !h) return r;
      // In the box fixed to the screen, the scroll moves the ink when the frame is painted; until
      // then a read gives the place of the last frame. The host scrolls with the document now.
      const o = h.getBoundingClientRect();
      const m = inner.get(h)![2]!.getBoundingClientRect();
      return new DOMRect(r.left + o.left - m.left, r.top + o.top - m.top, r.width, r.height);
    },
  });
}
