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
/**
 * The layer's own tag, as pageink-core/brand names it (LAYER_TAG; a test checks they agree). Not
 * imported: that module's other names would come into this small chunk with it.
 */
export const COVER_TAG = 'ink-layer';

/** A frame smaller than this on either side is not covered: no one writes there. As stub.ts MIN_FRAME. */
const MIN = 24;

/** One less than the layer's own, so ink and the bar draw over a cover. */
const Z = 2147483646;

export interface Cover {
  /**
   * Covers the frames at these places among this page's frames. The list replaces the last one.
   * `light`: Draw is off. A light cover takes only the pen. It steps aside for the first mouse,
   * finger or wheel event on this page or on it, so they reach the frame, and comes back when a pen
   * is seen on this page again. The tools, which ask for covers, are in mostly because a pen wrote.
   */
  start(places: number[], light?: boolean): number;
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
  // Light covers: up for a pen, aside for anything else. Covers' own events reach the window too.
  const pass = (e: Event): void => {
    const up = (e as PointerEvent).pointerType === 'pen';
    for (const { c } of shown) c.style.pointerEvents = up ? 'auto' : 'none';
  };
  const listen = (m: 'addEventListener' | 'removeEventListener', light?: boolean): void => {
    win[m]('scroll', soon, opts);
    win[m]('resize', soon, opts);
    if (light) for (const t of ['pointerdown', 'pointermove', 'wheel']) win[m](t, pass, opts);
  };
  const stop = (): void => {
    for (const { c } of shown) c.remove();
    shown = [];
    listen('removeEventListener', true);
    win.clearInterval(timer);
    win.cancelAnimationFrame(raf);
    timer = raf = 0;
  };
  return {
    start(places, light) {
      stop();
      const frames = [...doc.querySelectorAll<HTMLIFrameElement>('iframe,frame')];
      for (const i of places) {
        const w = win.frames[i];
        const el = w && frames.find((f) => f.contentWindow === w);
        if (!el) continue;
        // The layer's own tag: PageInk looks through it to the frame when it finds what ink is on.
        const c = doc.createElement(COVER_TAG);
        c.setAttribute('aria-hidden', 'true');
        // A light cover lets a finger scroll the page and shows the page's own pointer.
        c.style.cssText =
          `all:initial;position:fixed;display:none;z-index:${Z};margin:0;padding:0;border:0;` +
          `background:transparent;${light ? '' : 'touch-action:none;cursor:crosshair'}`;
        doc.documentElement.append(c);
        shown.push({ el, c });
      }
      if (!shown.length) return 0;
      place();
      listen('addEventListener', light);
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
