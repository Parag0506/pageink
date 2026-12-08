/**
 * The ink a frame draws on its own content for the top page (Held, pageink-core
 * anchor/framed.ts), in its document's space, so the browser moves it with that content in every
 * frame of a scroll of the document, a fling included. Used by ./watch.ts.
 */
import { PREFIX } from 'pageink-core/brand';
import type { Held } from 'pageink-core/types';

const SVG = 'http://www.w3.org/2000/svg';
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
 * own content. Returns the boxes that hold it.
 */
export function drawHeld(doc: Document, d: Held, was?: Element[]): Element[] {
  for (const e of was ?? []) e.remove();
  const out: Element[] = [];
  for (const k of [1, 0]) {
    const host = doc.createElement(`${PREFIX}-held`);
    const svg = doc.createElementNS(SVG, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    style(host, `${BOX};z-index:2147483647${k ? `;mix-blend-mode:${d.b}` : ''}`);
    style(svg, BOX);
    for (const [hk, tf, ...ps] of d.g) {
      if (hk !== k) continue;
      const gr = doc.createElementNS(SVG, 'g');
      gr.setAttribute('transform', tf);
      for (const [f, p] of ps) {
        const e = doc.createElementNS(SVG, 'path');
        e.setAttribute('fill', f);
        e.setAttribute('d', p);
        gr.append(e);
      }
      svg.append(gr);
    }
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

/**
 * Draws on this document the ink each call gives it, and puts the boxes back when the page takes
 * them away or a script replaces the document's nodes. Returns the version shown. A drawing for a
 * scroller (Held `e`) goes into that element, in a box of no size the browser scrolls with its
 * content: placed at the start of its content when the element is positioned, else after its
 * last child. When the element is not found, or no longer scrolls, the ink is drawn on the
 * document as for content of the document itself.
 */
export function holder(doc: Document): (d: Held) => number {
  let els: Element[] = [];
  let v = 0;
  let e: string | undefined;
  let wrap: HTMLElement | undefined;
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
  return (d) => {
    // Words can pass each other on the way: only a newer drawing replaces the one shown.
    if (d.v > v) {
      els = drawHeld(doc, d, els);
      v = d.v;
      e = d.e;
      put();
      back.observe(doc, { childList: true, subtree: true });
      const sc = e && scrollerOf(doc, e);
      if (sc) sizes.observe(sc);
    }
    return v;
  };
}
