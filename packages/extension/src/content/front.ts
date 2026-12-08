/**
 * Keeps the layer of the top page, with its bar and its ink, where a person can see and reach it.
 *
 * - A page that removes nodes it did not add, as some app shells do on each render, takes the
 *   layer's host with it: it goes back at once.
 * - A modal dialog or an open popover of the page sits in the browser's top layer, above every
 *   z-index, and a modal dialog makes the rest of the page inert, so the bar under it could be
 *   neither seen nor tapped. While one is open, the host is shown in the top layer too, after the
 *   page's own, as a manual popover; for a modal dialog it is put inside the dialog, so it is not
 *   inert. Its boxes keep their places: the host is then a box of no size at the start of the
 *   document, as the layer's own top layer hosts are. Once they close it is as before.
 */
import { LAYER_TAG } from 'pageink-core/brand';

/** What the host's own rules change while it is in the top layer. */
const LIFT: [string, string][] = [
  ['display', 'block'],
  ['position', 'absolute'],
  ['left', '0'],
  ['top', '0'],
  ['width', '0'],
  ['height', '0'],
];

export function keepFront(doc: Document): () => void {
  let host: HTMLElement | undefined;
  let seen: Element | null = null;
  const ours = (e: Node): boolean => (e as Element).localName === LAYER_TAG;
  /** The layer's host: shown as its contents. Its other hosts are popovers of their own. */
  const isHost = (e: Node): e is HTMLElement => ours(e) && (e as HTMLElement).style.display === 'contents';
  const front = (): void => {
    const r = doc.documentElement;
    if (!r) return;
    // A script that wrote a new document: its root is watched instead.
    if (r !== seen) {
      seen = r;
      mo.observe(r, OPTS);
    }
    host ??= [...r.children].find(isHost);
    const h = host;
    if (!h) return;
    const m = [...doc.querySelectorAll('dialog')].reverse().find((d) => d.matches(':modal'));
    const lift =
      !!h.showPopover &&
      (!!m || [...doc.querySelectorAll('[popover]')].some((e) => !ours(e) && e.matches(':popover-open')));
    const to = m ?? r;
    if (h.parentNode !== to) to.append(h);
    try {
      if (h.matches(':popover-open')) h.hidePopover();
    } catch {
      // Closed by the browser already.
    }
    if (lift) {
      h.setAttribute('popover', 'manual');
      for (const [k, v] of LIFT) h.style.setProperty(k, v, 'important');
      try {
        h.showPopover();
      } catch {
        // Not shown: the next change tries again.
      }
    } else if (h.hasAttribute('popover')) {
      h.removeAttribute('popover');
      for (const [k] of LIFT) h.style.removeProperty(k);
      h.style.setProperty('display', 'contents', 'important');
    }
  };
  const mo = new MutationObserver((list) => {
    for (const x of list) {
      // The host taken away by the page, not moved here, or a dialog that opened or closed.
      const gone = [...x.removedNodes].find((n) => isHost(n) || n === host);
      if (gone && !gone.isConnected) {
        host = gone as HTMLElement;
        return front();
      }
      if (x.type === 'attributes') return front();
    }
  });
  const OPTS: MutationObserverInit = {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['open'],
  };
  mo.observe(doc, { childList: true });
  const toggle = (e: Event): void => {
    if (!ours(e.target as Node)) front();
  };
  doc.addEventListener('toggle', toggle, true);
  front();
  return () => {
    mo.disconnect();
    doc.removeEventListener('toggle', toggle, true);
  };
}
