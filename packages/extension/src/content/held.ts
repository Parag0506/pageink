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

/**
 * Draws on this document the ink each call gives it, and puts the boxes back when the page takes
 * them away or a script replaces the document's nodes. Returns the version shown.
 */
export function holder(doc: Document): (d: Held) => number {
  let els: Element[] = [];
  let v = 0;
  const back = new MutationObserver(() => {
    const r = doc.documentElement;
    if (!r) return;
    if (els.some((e) => e.parentNode !== r)) r.append(...els);
    back.observe(r, { childList: true });
  });
  return (d) => {
    // Words can pass each other on the way: only a newer drawing replaces the one shown.
    if (d.v > v) {
      els = drawHeld(doc, d, els);
      v = d.v;
      back.observe(doc, { childList: true });
      back.observe(doc.documentElement, { childList: true });
    }
    return v;
  };
}
