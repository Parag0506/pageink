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

/** How long a light cover stays up after the pen's last event. */
const PEN_MS = 1000;

export interface Cover {
  /**
   * Covers the frames at these places among this page's frames. The list replaces the last one.
   * `light`: Draw is off. A light cover takes only the pen. It steps aside for the first mouse,
   * finger or wheel event on this page or on it, and a second after the pen's last event, so they
   * reach the frame. It comes back when a pen is seen on this page again, and when a pen goes into a
   * covered frame, and then stays up until a mouse, a finger or a wheel. The tools, which ask for
   * covers, are in mostly because a pen wrote.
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
      Object.assign(c.style, {
        display: off ? 'none' : 'block',
        left: `${r.left}px`,
        top: `${r.top}px`,
        width: `${r.width}px`,
        height: `${r.height}px`,
      });
    }
  };
  const soon = (): void => {
    if (!raf) raf = win.requestAnimationFrame(place);
  };
  // The capture phase. Listeners on the window are passive by default, so none holds up a scroll.
  const opts = true;
  // Light covers: up for a pen, aside for anything else. Covers' own events reach the window too.
  // A pen keeps them up while it writes. A second after its last event they step aside, so a finger
  // that taps the frame next, as on a video's play button, reaches it the first time. While the
  // page's PageInk writes, it keeps the pen's pointer events to itself, so the pen is heard by its
  // raw moves (Chrome, Edge and Firefox) and by its touches (touchType "stylus", Safari).
  // A pen that goes into a frame while its cover is aside is heard by a pen over that frame's element
  // (where the browser tells the page round a frame, as Firefox and Safari do with a mouse), or by
  // the frame taking the focus while the pen was the last pointer heard (Chrome). The covers then
  // stay up until a mouse, a finger or a wheel is heard, so only that first stroke is the frame's.
  let drop = 0;
  let pen = false;
  let stay = false;
  const show = (up: boolean): void => {
    for (const { c } of shown) c.style.pointerEvents = up ? 'auto' : 'none';
  };
  const set = (up: boolean, keep?: boolean): void => {
    show(up);
    win.clearTimeout(drop);
    pen = up;
    stay = up && (stay || !!keep);
    if (up && !stay) drop = win.setTimeout(show, PEN_MS, false);
  };
  // A pen's pointerType is "pen", and its touches' touchType "stylus". No other value holds "pen" or "st".
  const pass = (e: Event): void => {
    const p = /pen|st/.test(
      `${(e as PointerEvent).pointerType ?? (e as { changedTouches?: { touchType?: string }[] }).changedTouches?.[0]?.touchType}`,
    );
    // Chrome sends a mouse's pointerover when what is under a still pointer changes, as when a cover
    // steps aside: only a pen's counts.
    if (p || e.type !== 'pointerover') set(p, p && on(e.target));
    // A pen that writes on this page takes the focus from a covered frame, as a click there would if
    // PageInk did not keep the pen's press to itself. So the frame takes it again at the next pen.
    if (p && ((e as PointerEvent).buttons || e.type[0] === 't') && on(doc.activeElement))
      (doc.activeElement as HTMLElement).blur();
  };
  /** This is a covered frame. */
  const on = (t: unknown): boolean => shown.some(({ el }) => el === t);
  const cold = (): void => {
    if (pen && on(doc.activeElement)) set(true, true);
  };
  const listen = (m: 'addEventListener' | 'removeEventListener', light?: boolean): void => {
    win[m]('scroll', soon, opts);
    win[m]('resize', soon, opts);
    if (light) {
      for (const t of ['pointerover', 'pointermove', 'pointerrawupdate', 'touchstart', 'wheel'])
        win[m](t, pass, opts);
      win[m]('blur', cold, opts);
    }
  };
  const stop = (): void => {
    for (const { c } of shown) c.remove();
    shown = [];
    listen('removeEventListener', true);
    win.clearInterval(timer);
    win.clearTimeout(drop);
    win.cancelAnimationFrame(raf);
    timer = raf = 0;
    stay = false;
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
        // A light cover lets a finger scroll the page and shows the page's own pointer. Chrome sends a
        // pointer to a frame of another process by what was painted over it, and a cover that paints
        // nothing is not counted once that frame has gone to a new page. A clear gradient is painted.
        c.style.cssText =
          `all:initial;position:fixed;display:none;z-index:${Z};` +
          `background:linear-gradient(#0000,#0000);${light ? '' : 'touch-action:none;cursor:crosshair'}`;
        doc.documentElement.append(c);
        shown.push({ el, c });
      }
      if (!shown.length) return 0;
      place();
      listen('addEventListener', light);
      // Laid because the tools are in, mostly after a pen wrote: up for that pen at first.
      if (light) set(true);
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
