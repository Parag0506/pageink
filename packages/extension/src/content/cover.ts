/**
 * The cover chunk: a frame with no PageInk inside never swallows a stroke while Draw is on.
 *
 * Pointer events over a frame go to the frame's own page, never to the page around it. A frame
 * the browser keeps extensions out of (an error page, another extension's page, a frame on a
 * site the reader did not allow in Safari, a blank or inline frame in a Safari before 18.4) has
 * no PageInk to take them. While Draw is on, the page that holds such a frame lays a clear cover
 * over it. A stroke on the cover is a stroke on this page, over the frame's box, so it is kept as
 * a note on that box like any other.
 *
 * The background finds those frames (background/cover.ts) and runs this file in the page that
 * holds them, with their places among its frames. It is a plain script with no imports, so it
 * runs in a frame whose viewer never loaded. Draw off takes every cover away.
 */
import { LAYER_TAG } from 'pageink-core/brand';

/** A frame smaller than this on either side is not covered: no one writes there. As stub.ts MIN_FRAME. */
const MIN = 24;

/** One less than the layer's own, so ink and the bar draw over a cover. */
const Z = 2147483646;

export interface Cover {
  /** Covers the frames at these places among this page's frames. The list replaces the last one. */
  start(places: number[]): number;
  stop(): void;
}

export function makeCover(win: Window = window): Cover {
  const doc = win.document;
  let shown: { el: HTMLIFrameElement; c: HTMLElement }[] = [];
  let raf = 0;
  let timer = 0;
  const place = (): void => {
    raf = 0;
    for (const { el, c } of shown) {
      const r = el.getBoundingClientRect();
      const st = win.getComputedStyle(el);
      const off = r.width < MIN || r.height < MIN || st.visibility === 'hidden' || !el.isConnected;
      c.style.display = off ? 'none' : 'block';
      c.style.left = `${r.left}px`;
      c.style.top = `${r.top}px`;
      c.style.width = `${r.width}px`;
      c.style.height = `${r.height}px`;
    }
  };
  const soon = (): void => {
    if (!raf) raf = win.requestAnimationFrame(place);
  };
  const opts = { capture: true, passive: true };
  const stop = (): void => {
    for (const { c } of shown) c.remove();
    shown = [];
    win.removeEventListener('scroll', soon, opts);
    win.removeEventListener('resize', soon, opts);
    win.clearInterval(timer);
    win.cancelAnimationFrame(raf);
    timer = raf = 0;
  };
  return {
    start(places) {
      stop();
      const frames = [...doc.querySelectorAll<HTMLIFrameElement>('iframe,frame')];
      for (const i of places) {
        const w = win.frames[i];
        const el = w && frames.find((f) => f.contentWindow === w);
        if (!el) continue;
        // The layer's own tag: PageInk looks through it to the frame when it finds what ink is on.
        const c = doc.createElement(LAYER_TAG);
        c.setAttribute('aria-hidden', 'true');
        c.style.cssText =
          `all:initial;position:fixed;display:none;z-index:${Z};margin:0;padding:0;border:0;` +
          'background:transparent;pointer-events:auto;touch-action:none;cursor:crosshair';
        doc.documentElement.append(c);
        shown.push({ el, c });
      }
      if (!shown.length) return 0;
      place();
      win.addEventListener('scroll', soon, opts);
      win.addEventListener('resize', soon, opts);
      // A frame moves when the page around it changes, as ads push the words down.
      timer = win.setInterval(soon, 500);
      return shown.length;
    },
    stop,
  };
}

const g = globalThis as { __ink?: { cover?: Cover } };
const ink = g.__ink ?? {};
g.__ink = ink;
ink.cover ??= makeCover();
