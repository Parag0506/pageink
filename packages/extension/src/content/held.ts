/**
 * The ink a frame draws on its own content for the top page (Held, pageink-core
 * anchor/framed.ts), in its document's space, so the browser moves it with that content in every
 * frame of a scroll of the document, a fling included. Used by ./watch.ts.
 *
 * The ink passes under the app's own bars, as its content does: boxes that stay at the top or
 * bottom of the screen (sticky or fixed) and hide what is under them. On the document, first by
 * the browser's own stacking: the ink stays in the document at the level just under the app's
 * lowest bar, while no box of the app's content is painted at that level or above where the notes
 * are. Else the ink is in a box fixed to the screen that the bars cut out, and the browser moves
 * the ink in it by the document's scroll (a scroll timeline), so no script runs while it scrolls.
 * A sticky bar is cut out from the start, before it sticks: its hole moves on the same timeline,
 * with the content up to where the bar sticks, held at the edge while it is stuck, and with the
 * content again once its box lets it go. Without scroll timelines, and in an element that
 * scrolls, the ink goes under the bars by their z-index, sticky bars that have not stuck yet
 * included.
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
/**
 * Each host's box that the bars cut, the two that the document's scroll moves, and the pairs of
 * boxes that cut out a sticky bar each; and the moves of the two.
 */
const inner = new WeakMap<Element, HTMLElement[]>();
const moves = new WeakMap<Element, Animation[]>();
/** The styles each host's boxes were given last. */
const set = new WeakMap<Element, string>();
/** Each host's holes for the sticky bars: what they were made for, and their moves. */
const holes = new WeakMap<Element, { k: string; a: Animation[] }>();
/** How many sticky bars of the document are cut out as they move: the nearest to the screen. */
const HOLES = 4;
/** Far past any screen, px: the corner of a hole's box that cuts nothing else. */
const F = 99999;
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
      if (opaque(cs)) op = e;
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

/** Whether a box paints an opaque background: a colour at least half opaque, or an image. */
const opaque = (cs: CSSStyleDeclaration): boolean =>
  (parseRgb(cs.backgroundColor)?.[3] ?? 0) > 0.5 || cs.backgroundImage !== 'none';

/** The element whose scroll moves a sticky element: the nearest that clips its overflow, else null for the document. */
const portOf = (e: Element): Element | null => {
  const d = e.ownerDocument;
  for (let x = e.parentElement; x && x !== d.body && x !== d.documentElement; x = x.parentElement) {
    const cs = d.defaultView!.getComputedStyle(x);
    if (/auto|scroll|hidden/.test(cs.overflowX + cs.overflowY)) return x;
  }
  return null;
};

/** Where each sticky element starts in the flow, in the document, when last seen there. */
const flowAt = new WeakMap<Element, number>();

/** A sticky bar, the part of it that hides what is under it (from its top), and where its top goes. */
export type Path = [Element, DOMRect, number[][]];

/**
 * Where a sticky bar of the document has its top on the screen at each scroll offset: points
 * `[scroll, top]`, between which it moves in a line. Up to the offset at which it sticks it moves
 * with the content; while stuck it stays at its inset; past the end of its box it goes with the
 * content again. Its place in the flow is read where it is not stuck; else it is the bottom of
 * what comes before it in the flow, and never past where it sticks now.
 */
export function pathOf(el: Element, op?: DOMRect): Path | undefined {
  const d = el.ownerDocument;
  const v = d.defaultView!;
  const cs = v.getComputedStyle(el);
  const r = el.getBoundingClientRect();
  const vh = d.documentElement.clientHeight;
  const s = v.scrollY;
  const y = r.top;
  const h = r.height;
  const px = (k: string) => Number.parseFloat(k) || 0;
  const T = Number.parseFloat(cs.top);
  const B = Number.parseFloat(cs.bottom);
  if (!h || h > vh / 2 || (Number.isNaN(T) && Number.isNaN(B))) return undefined;
  const p = el.parentElement!;
  const pc = v.getComputedStyle(p);
  const pr = p.getBoundingClientRect();
  const pt = pr.top + s + p.clientTop + px(pc.paddingTop);
  const pb = pt - px(pc.paddingTop) + p.clientHeight - px(pc.paddingBottom);
  const mt = px(cs.marginTop);
  const mb = px(cs.marginBottom);
  // The bottom of what comes before it in the flow, with the margins between.
  const before = (): number => {
    let q = el.previousElementSibling;
    while (q && /absolute|fixed|none/.test(v.getComputedStyle(q).position + v.getComputedStyle(q).display))
      q = q.previousElementSibling;
    if (!q) return pt + mt;
    const qs = v.getComputedStyle(q);
    const qt =
      qs.position === 'sticky'
        ? (flowAt.get(q) ?? q.getBoundingClientRect().top + s)
        : q.getBoundingClientRect().top + s;
    const m = /flex|grid/.test(pc.display) ? px(qs.marginBottom) + mt : Math.max(px(qs.marginBottom), mt);
    return qt + q.getBoundingClientRect().height + m;
  };
  let f: (x: number) => number;
  let at: number[];
  if (!Number.isNaN(T)) {
    if (y > T + 0.5) flowAt.set(el, y + s);
    const N = flowAt.get(el) ?? Math.min(before(), T + s);
    const go = Math.max(0, pb - mb - h - N);
    f = (x) => N - x + Math.min(Math.max(T - N + x, 0), go);
    at = [N - T, N - T + go];
  } else {
    const e = vh - B - h;
    if (y < e - 0.5) flowAt.set(el, y + s);
    const N = flowAt.get(el) ?? Math.max(before(), y + s);
    const up = Math.max(0, N - mt - pt);
    f = (x) => N - x + Math.min(Math.max(e - N + x, -up), 0);
    at = [N - e - up, N - e];
  }
  const k = [...new Set([0, ...at.map((x) => Math.min(Math.max(x, 0), RANGE)), RANGE])].sort((m, n) => m - n);
  const o = op ?? r;
  return [el, new DOMRect(o.left, o.top - r.top, o.width, o.height), k.map((x) => [x, f(x)])];
}

/**
 * The app's sticky bars that its own scroll moves (`port`, null for the document), stuck or not:
 * a sticky element at most half the screen high with an opaque background.
 */
export function stickyIn(root: Element, port: Element | null): Element[] {
  const v = root.ownerDocument.defaultView!;
  return [...root.querySelectorAll('*')].filter((e) => {
    const cs = v.getComputedStyle(e);
    return cs.position === 'sticky' && opaque(cs) && !e.hasAttribute(OURS) && portOf(e) === port;
  });
}

/** Whether a box forms a stacking context, with the style of its parent. */
const stacks = (cs: CSSStyleDeclaration, pc: CSSStyleDeclaration): boolean => {
  const c = cs as CSSStyleDeclaration & Record<string, string | undefined>;
  return (
    /fixed|sticky/.test(cs.position) ||
    (cs.zIndex !== 'auto' && (cs.position !== 'static' || /flex|grid/.test(pc.display))) ||
    +cs.opacity < 1 ||
    cs.mixBlendMode !== 'normal' ||
    cs.isolation === 'isolate' ||
    [
      'transform',
      'filter',
      'perspective',
      'clipPath',
      'maskImage',
      'translate',
      'rotate',
      'scale',
      'backdropFilter',
    ].some((k) => (c[k] ?? 'none') !== 'none') ||
    /paint|layout|strict|content/.test(cs.contain) ||
    /size/.test(c.containerType ?? '') ||
    /transform|opacity|filter|perspective|z-index|clip|mask|isolation|translate|rotate|scale/.test(
      cs.willChange,
    )
  );
};

/**
 * A box of the app that is painted in a layer of the document's own stacking order: the box, its
 * level there (its z-index; 0 for none), and whether it forms a stacking context (else it is
 * positioned, painted at level 0 after the content that is not).
 */
export type Layer = [Element, number, boolean];

/**
 * The boxes of the app that take part in the document's stacking order on their own: those that
 * form a stacking context and are in none, and the positioned ones that are in none. What is in
 * a stacking context is painted with it, at its level.
 */
export function layersOf(doc: Document): Layer[] {
  const b = doc.body;
  const v = doc.defaultView!;
  const out: Layer[] = [];
  const shut = new Set<Element>();
  for (const e of b ? [b, ...b.querySelectorAll('*')] : []) {
    const p = e.parentElement!;
    if (shut.has(p) || e.hasAttribute(OURS)) {
      shut.add(e);
      continue;
    }
    const cs = v.getComputedStyle(e);
    if (stacks(cs, v.getComputedStyle(p))) {
      out.push([e, Number.parseInt(cs.zIndex, 10) || 0, true]);
      shut.add(e);
    } else if (cs.position !== 'static') out.push([e, 0, false]);
  }
  return out;
}

/**
 * The level a box of the app is painted at in the document's stacking order: the z-index of the
 * outermost stacking context it is in, read as it is now.
 */
export const levelOf = (e: Element): number => {
  const v = e.ownerDocument.defaultView!;
  let z = 0;
  for (let x: Element | null = e; x?.parentElement; x = x.parentElement) {
    const cs = v.getComputedStyle(x);
    if (stacks(cs, v.getComputedStyle(x.parentElement))) z = Number.parseInt(cs.zIndex, 10) || 0;
  }
  return z;
};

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
    // The box the bars cut, the boxes the document's scroll moves, down then across, and the boxes
    // that cut out a sticky bar each (holder), nested: the first in the second and so on.
    const bx = Array.from({ length: 3 + 2 * HOLES }, () => doc.createElement('div'));
    for (const b of bx) style(b, BOX);
    let at = bx[0]!;
    for (const b of [...bx.slice(3), bx[1]!, bx[2]!]) {
      at.append(b);
      at = b;
    }
    at.append(svg);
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
 * On the document, the ink stays in the document under the app's bars by the browser's own
 * stacking when that is safe (the native way). Else it is in a box fixed to the screen with the
 * app's bars cut out of it, and a scroll timeline of the document moves it as the content: the
 * browser does both in each frame (the clip way). Without scroll timelines, or where the root
 * makes fixed boxes scroll, the ink stays in the document and goes under the bars that have a
 * z-index of 1 or more (one less than the lowest), as it does in an element that scrolls; over
 * bars with none. The bars are read again when the layout, the content or the window's size
 * changes, after a scroll and after a transition.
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
  /** The app's sticky bars, read again when its nodes, classes or styles change; at most each 100 ms. */
  let sticky: Element[] = [];
  /** The boxes that take part in the document's stacking order, read with the sticky bars. */
  let layers: Layer[] = [];
  let dirty = true;
  let read = Number.NEGATIVE_INFINITY;
  let due = false;
  let soon = 0;
  /**
   * Reads the bars in the next animation frame, once: after the browser has moved that frame's
   * scroll, and before it paints. A switch to the clip way made between frames would put the
   * ink's box where the scroll is then, and the move that follows the scroll runs only from the
   * frame after next: in the frame between, a scroll that went on (a fling) would show the ink
   * that far off its row.
   */
  const frame = (): void => {
    if (due) return;
    due = true;
    doc.defaultView?.requestAnimationFrame(() => {
      due = false;
      cut();
    });
  };
  /** Reads the app's bars and puts the ink under them: cut out of its box, or by z-index. */
  const cut = (): void => {
    const r = doc.documentElement;
    const v = doc.defaultView;
    if (!r || !v) return;
    const sc = e ? scrollerOf(doc, e) : null;
    const T = (v as unknown as { ScrollTimeline?: new (o: object) => AnimationTimeline }).ScrollTimeline;
    const cs = v.getComputedStyle(r);
    const own = sc && !/fixed|sticky/.test(v.getComputedStyle(sc).position) ? sc : null;
    const now = v.performance.now();
    if (dirty && now - read < 100) {
      if (!soon)
        soon = setTimeout(() => {
          soon = 0;
          frame();
        }, 100) as unknown as number;
    } else if (dirty) {
      sticky = stickyIn(own ?? doc.body ?? r, own);
      layers = own ? [] : layersOf(doc);
      dirty = false;
      read = now;
    }
    const bars = barsOf(doc, [
      new DOMRect(0, 0, r.clientWidth, r.clientHeight),
      ...(own ? [own.getBoundingClientRect()] : []),
    ]);
    // In the box fixed to the screen only while the app has bars, and only where fixed boxes stay
    // on the screen: the root does not hold them.
    const can =
      !sc &&
      !!T &&
      cs.transform + cs.filter + cs.perspective === 'nonenonenone' &&
      !/paint|layout|strict|content/.test(cs.contain) &&
      !/transform|filter|perspective/.test(cs.willChange);
    // Sticky bars the document's scroll moves, stuck or not yet: each cut out where it goes.
    const go: Path[] = [];
    if (can)
      for (const [b, o] of [...bars, ...sticky.map((x): [Element, DOMRect?] => [x])]) {
        const p =
          !go.some((m) => m[0] === b) && v.getComputedStyle(b).position === 'sticky' && !portOf(b)
            ? pathOf(b, o)
            : undefined;
        if (p) go.push(p);
      }
    // Those on the screen first (found at its edges), then the nearest to it.
    const near = (p: Path): number =>
      bars.some((b) => b[0] === p[0]) ? -1 : Math.abs(p[0].getBoundingClientRect().top);
    go.sort((m, n) => near(m) - near(n)).splice(HOLES);
    const still = bars.filter(([b]) => !go.some((m) => m[0] === b));
    // First, by the browser's own stacking: the ink stays in the document, which the browser
    // scrolls, at the level just under the app's lowest bar; at level 0 it comes before the app's
    // content, so every positioned box of the app is painted over it. Only while no box of the
    // app's content (not one that stays on the screen) is painted at that level or above where
    // the notes are: the ink would be under it.
    const all = [...bars.map(([b]) => b), ...sticky];
    const lv = all.map((b) => levelOf(b));
    const low = Math.min(...lv);
    // Without either way, under the bars of level 1 or more (one less than the lowest).
    const zs = lv.filter((z) => z > 0);
    const ink: DOMRect[] = [];
    for (const h of els)
      for (const g of inner.get(h)![0]!.querySelectorAll('g'))
        if (g.getAttribute('visibility') !== 'hidden') ink.push(g.getBoundingClientRect());
    const meets = (a: DOMRect): boolean =>
      ink.some((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom);
    const native =
      !own &&
      !!all.length &&
      low >= 0 &&
      !!doc.body &&
      !layers.some(
        ([x, l]) =>
          l >= low &&
          !/fixed|sticky/.test(v.getComputedStyle(x).position) &&
          meets(x.getBoundingClientRect()),
      );
    // Else cut out of the screen, where scroll timelines run.
    const fix = can && all.length > 0 && !native;
    // The ink's boxes after the app's content, or before it at level 0.
    let moved = false;
    for (const h of els)
      if (h.parentNode === r && doc.body) {
        const after = h.compareDocumentPosition(doc.body) & 2;
        if (native && !low ? after : !after) {
          moved = true;
          if (after) r.insertBefore(h, doc.body);
          else r.append(h);
        }
      }
    // Not a change of the app's: unless it changed something too.
    if (
      moved &&
      (back
        .takeRecords()
        .some(
          (m) =>
            m.target !== r || ![...m.addedNodes, ...m.removedNodes].every((n) => els.includes(n as Element)),
        ) ||
        els.some((h) => !h.isConnected))
    ) {
      dirty = true;
      queueMicrotask(() => put(1));
    }
    const line = (): AnimationTimeline => new T!({ source: doc.scrollingElement ?? r, axis: 'block' });
    const on = (el: HTMLElement, k: Keyframe[]): Animation =>
      el.animate(k, {
        timeline: line(),
        fill: 'both',
        rangeStart: '0px',
        rangeEnd: `${RANGE}px`,
      } as KeyframeAnimationOptions);
    const key = fix ? JSON.stringify(go.map((m) => [m[1].x, m[1].y, m[1].width, m[1].height, m[2]])) : '';
    for (const h of els) {
      const [w, my, mx, ...rest] = inner.get(h)!;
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
        ).map(([el, axis, d]) => {
          // Where the move puts it now, until the move runs; not important, so the move wins. A
          // switch from the native way neither moves the ink nor hides it.
          el.style.transform = `translate${d}(${-(d === 'Y' ? v.scrollY : v.scrollX)}px)`;
          return el.animate({ transform: [`translate${d}(0)`, `translate${d}(-${RANGE}px)`] }, {
            timeline: new T!({ source: doc.scrollingElement ?? r, axis }),
            fill: 'both',
            rangeStart: '0px',
            rangeEnd: `${RANGE}px`,
          } as KeyframeAnimationOptions);
        });
        moves.set(h, a);
      } else if (!fix && a) {
        for (const x of a) x.cancel();
        my!.style.removeProperty('transform');
        mx!.style.removeProperty('transform');
        moves.delete(h);
      }
      // Each sticky bar's hole: a box the timeline moves where the bar goes, whose clip path cuts
      // the bar out, and in it a box the timeline moves back, so the ink stays put. Only boxes move,
      // as the ink's own box does, so the browser runs them with the scroll. The pairs are nested:
      // the ink shows only outside every hole.
      const ch = holes.get(h);
      if ((ch?.k ?? '') !== key) {
        for (const x of ch?.a ?? []) x.cancel();
        const an: Animation[] = [];
        (fix ? go : []).forEach(([, o, k], i) => {
          const [m, n] = [rest[2 * i]!, rest[2 * i + 1]!];
          m.style.setProperty(
            'clip-path',
            `polygon(evenodd,-${F}px -${F}px,${F}px -${F}px,${F}px ${F}px,-${F}px ${F}px,-${F}px -${F}px,${o.left}px ${o.top}px,${o.right}px ${o.top}px,${o.right}px ${o.bottom}px,${o.left}px ${o.bottom}px,${o.left}px ${o.top}px,-${F}px -${F}px)`,
            'important',
          );
          for (const [el, g] of [
            [m, 1],
            [n, -1],
          ] as const)
            an.push(
              on(
                el,
                k.map(([x, y]) => ({ offset: x! / RANGE, transform: `translateY(${g * y!}px)` })),
              ),
            );
        });
        for (const m of rest.slice(2 * (fix ? go.length : 0))) m.style.removeProperty('clip-path');
        holes.set(h, { k: key, a: an });
      }
      // Only what changed, as this runs again on each class or style the app changes.
      const css = `${fix ? `${BOX};position:fixed;width:auto;height:auto;right:0;bottom:0` : BOX};clip-path:${fix ? cutOut(still.map((b) => b[1])) : 'none'}|${native ? Math.max(low - 1, 0) : fix || !zs.length ? MAX : Math.min(...zs) - 1}`;
      if (set.get(h) !== css) {
        set.set(h, css);
        const [c, z] = css.split('|') as [string, string];
        style(w!, c);
        style(h as HTMLElement, `z-index:${z}`);
      }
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
  /** Puts the boxes back in their place; reads the bars at once when called in a frame (`now`), else in the next. */
  const put = (now?: number): void => {
    const r = doc.documentElement;
    if (!r) return;
    const sc = e ? scrollerOf(doc, e) : null;
    if (!sc) {
      wrap?.remove();
      for (const h of els) {
        if (h.parentNode !== r) r.append(h);
        style(h as HTMLElement, 'left:0;top:0');
      }
      now ? cut() : frame();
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
    now ? cut() : frame();
  };
  // A script that replaces the document's nodes, the page that removes ours, or an app that makes
  // its scroller again or changes what is in it: the ink goes back to its place.
  const back = new MutationObserver((list) => {
    if (list.every((m) => els.includes(m.target as Element) || m.target === wrap)) return;
    dirty = true;
    put();
  });
  // A class or a style that makes a box sticky or fixed, or moves it, as the app's script scrolls:
  // read again before that frame is painted.
  const marks = new MutationObserver((list) => {
    if (list.every((m) => (m.target as Element).hasAttribute(OURS))) return;
    dirty = true;
    frame();
  });
  const sizes = new ResizeObserver(() => {
    dirty = true;
    cut();
    doc.defaultView?.requestAnimationFrame(() => put(1));
  });
  let settle = 0;
  // After a scroll (a sticky bar that has stuck or come loose), a transition, or a new window size.
  const again = (): void => {
    clearTimeout(settle);
    settle = setTimeout(frame, 150) as unknown as number;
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
      marks.observe(doc, { subtree: true, attributes: true, attributeFilter: ['class', 'style'] });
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
