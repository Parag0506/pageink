/**
 * The ink a frame draws on its own content for the top page (Held, pageink-core
 * anchor/framed.ts), in its document's space, so the browser moves it with that content in every
 * frame of a scroll of the document, a fling included. Used by ./watch.ts.
 */
import type { Move } from 'pageink-core/anchor/frameref';
import { PREFIX } from 'pageink-core/brand';
import type { Held, Rect } from 'pageink-core/types';

const SVG = 'http://www.w3.org/2000/svg';
/** The transform each note's group was given, before the frame moves it. */
const asGiven = new WeakMap<SVGGElement, string>();
/** Rules for the boxes that hold the ink: nothing of the page's styles applies to them. */
const BOX =
  'position:absolute;left:0;top:0;width:1px;height:1px;overflow:visible;margin:0;padding:0;border:0;pointer-events:none;display:block';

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
    const svg = doc.createElementNS(SVG, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    style(host, `${BOX};z-index:2147483647${k ? `;mix-blend-mode:${d.b}` : ''}`);
    style(svg, BOX);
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
    host.attachShadow({ mode: 'closed' }).append(svg);
    out.push(host);
  }
  doc.documentElement.append(...out);
  return out;
}

/** The element a scroller key (FrameContent `e`) names, while it still scrolls; else null. */
export function scrollerOf(doc: Document, e: string): Element | null {
  const k = e.split(',').slice(4).join(',');
  try {
    const el = doc.querySelector(k);
    if (!el) return null;
    const cs = doc.defaultView!.getComputedStyle(el);
    const o = (v: string) => /auto|scroll/.test(v);
    return o(cs.overflowX) || o(cs.overflowY) ? el : null;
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
 * last child. When the element is not found, or no longer scrolls, the ink is drawn on the
 * document as for content of the document itself.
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
  /** How far a scroller's content has scrolled since the note was written, when last placed. */
  let by = [0, 0];
  const since = (): number[] => {
    const sc = e && scrollerOf(doc, e);
    const w = e?.split(',').map(Number) ?? [];
    return sc ? [sc.scrollLeft - w[2]!, sc.scrollTop - w[3]!] : [0, 0];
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
      return;
    }
    if (!wrap) {
      wrap = doc.createElement(`${PREFIX}-held`);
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
  };
  // A script that replaces the document's nodes, the page that removes ours, or an app that makes
  // its scroller again or changes what is in it: the ink goes back to its place.
  const back = new MutationObserver((list) => {
    if (list.every((m) => els.includes(m.target as Element) || m.target === wrap)) return;
    put();
  });
  const sizes = new ResizeObserver(() => doc.defaultView?.requestAnimationFrame(put));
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
      return g?.getBoundingClientRect();
    },
  });
}
