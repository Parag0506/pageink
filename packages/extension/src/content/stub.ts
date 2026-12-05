/**
 * The stub. The only code on every page (DESIGN 5, promise 1; CONTRACT 4).
 * Top frame: one storage read and one pen listener. Subframes: no read.
 * It never touches the DOM, reads layout or messages the background unless
 * the page has ink, a pen touches down or the reader asks to draw.
 */
import { hashKey, idxKey } from 'pageink-core/hash';
import type { Front, FrontType, InkCommands, InkConfig, Viewer } from 'pageink-core/types';
import type { Api } from '../api';
import type { Pen, StateReply, ToContent } from '../messages';
import { diagOf, type Load, world } from './modules';

export interface StubEnv {
  win: Window;
  api: Api;
  load: Load;
  /** Build default for cfg.penReady. */
  penReady: boolean;
  /** Test seam. Without it only events the browser made count, never ones a page script made. */
  real?: (e: Event) => boolean;
}

/**
 * Window listeners added at document start, before the page's scripts, so a
 * page that stops events at the window cannot hide them from the ink. Not
 * pointerrawupdate: in a same-process frame it carries the top page's coordinates.
 * And dragstart: while the tools load, a pen stroke that began on a picture or a link would drag
 * it, and the browser then keeps the rest of the stroke and its lift from the page.
 */
const FRONT: (FrontType | 'dragstart' | 'selectstart')[] = [
  'pointerdown',
  'pointermove',
  'pointerup',
  'pointercancel',
  'click',
  'dragstart',
  'selectstart',
];

/** The stylus listeners, which hold a Pencil touch back before the tools load. */
const TOUCH = ['touchstart', 'touchmove'];

/**
 * A frame smaller than this on either side loads nothing when the top page wakes its frames:
 * tracking pixels are 0 or 1 px, and the smallest ad unit in use (88 by 31) is larger.
 */
export const MIN_FRAME = 24;

/**
 * True when a stored host list holds the host. Settings are read raw here, so a list of the
 * wrong type counts as empty: a string would match by substring.
 */
const listed = (v: unknown, host: string): boolean => Array.isArray(v) && v.includes(host);

export function startStub(env: StubEnv): void {
  const { win, api, load } = env;
  const local = api.storage.local;
  const real = env.real ?? ((e: Event) => e.isTrusted);
  let spent = 0;
  const t0 = __INK_BENCH__ ? win.performance.now() : 0;
  // When the stub starts: after the browser has parsed and run the whole content script.
  if (__INK_BENCH__) win.performance.mark('ink:stub-start', { startTime: t0 });
  const top = win === win.top;
  const host = win.location.hostname;
  // Not passive: a stroke swallows the click that follows it, and pointer events never block scrolling.
  const cap = true;
  const block = { capture: true, passive: false };
  let cfg: Partial<InkConfig> | undefined;
  let off = false;
  let viewer: Promise<Viewer> | undefined;
  let ready: Promise<[Viewer, InkCommands]> | undefined;
  let buf: PointerEvent[] | undefined;
  /**
   * In a subframe: the pen of the one bar in the top page, as it last sent it. With Draw on, any
   * pointer that goes down here loads the viewer and the tools, and the gesture is kept for them.
   * Until then the frame loads nothing, however many frames the page has.
   */
  let bar: Pen | undefined;
  const subs: Partial<Record<string, ((e: Event) => void)[]>> = {};
  const front: Front = {
    on(type, fn) {
      subs[type] ??= [];
      const list = subs[type];
      list.push(fn);
      // Not found: -1 becomes a place past the end, and nothing goes.
      return () => void list.splice(list.indexOf(fn) >>> 0, 1);
    },
  };

  // The bench build times the stub. Release builds leave this out.
  const done = (t: number) => {
    if (!__INK_BENCH__) return;
    spent += win.performance.now() - t;
    win.performance.measure('ink:stub', { start: t0, duration: spent });
  };
  // Before the tools are in, a pen-down loads them and the gesture is kept for them.
  const route = (e: Event) => {
    if (!real(e)) return;
    const list = subs[e.type];
    // A pointer may come here held, from another document it went down in: a stroke that leaves a
    // frame, or enters one. Its first held move counts as its pen-down (capture: move).
    if (e.type === FRONT[0] || (!ready && (e as PointerEvent).buttons)) {
      // While the tools load, more pen-downs join the buffer. Once they are in, capture has them.
      if (!list?.length && (!ready || buf)) pen(e as PointerEvent);
    } else if (buf && e.type !== FRONT[4]) {
      // A drag or a text selection is stopped only while a stroke is truly starting: a pointer that
      // writes went down and is held. A selection dragged on would scroll the boxes round the frame.
      if ((e as PointerEvent).pointerId >= 0) buf.push(e as PointerEvent);
      else buf.length && e.preventDefault();
    }
    // A consumer that stops the event, such as a stroke swallowing its click, stops the rest.
    if (list) for (const f of [...list]) if (!e.cancelBubble) f(e);
  };
  const listen = (
    on: boolean,
    types: string[],
    fn: (e: never) => void,
    o: boolean | AddEventListenerOptions,
  ) => {
    for (const t of types) win[on ? 'addEventListener' : 'removeEventListener'](t, fn as EventListener, o);
  };

  const view = (pre?: Promise<Record<string, unknown>>, withTools?: boolean) => {
    viewer ??= load('loader', withTools).then((m) =>
      m.start({ api, cfg, top, off: halt, front, pre, pen: bar }),
    );
    return viewer;
  };

  // Load the viewer and the tools. Pointer events seen meanwhile are handed over.
  const tools = (e?: PointerEvent) => {
    if (off) return;
    // Only while the tools load: a later call, as Draw turned off from the popup, keeps nothing,
    // or a drag or a text selection would be stopped from then on. With no load under way there is
    // no buffer: the two are set and cleared together.
    if (!ready) buf = [];
    if (e) buf?.push(e);
    if (__INK_DIAG__ && e && !diagOf().downAt) diagOf().downAt = e.timeStamp;
    ready ??= view(undefined, true).then(async (v) => {
      const cmd = await v.tools();
      // Capture owns input from here on, through the front.
      listen(false, TOUCH, stylus, block);
      const b = buf ?? [];
      buf = undefined;
      if (__INK_DIAG__) {
        diagOf().buffered = b.length;
        diagOf().adoptedAt = win.performance.now();
      }
      v.adopt(b);
      return [v, cmd];
    });
    // A load that failed lets go of what it held, so no drag is stopped and no event kept for it.
    ready.catch(() => (buf = ready = undefined));
    return ready;
  };

  function pen(e: PointerEvent) {
    if (off) return;
    const mod = cfg?.modifier ?? 'Alt';
    if (
      bar?.draw ||
      e.pointerType === 'pen' ||
      // A modifier of 'none' is no key: getModifierState is false for it.
      (e.pointerType === 'mouse' && e.getModifierState(mod))
    )
      tools(e);
  }

  /**
   * In a frame, the bar's pen draws with one finger too. Not in the top page: its tools come in by
   * the popup, so this listener stays, and capture leaves a finger's tap to the page's controls.
   */
  const fingers = () => !top && bar?.draw && bar.touchDraw === 'finger';

  // A Pencil touch would scroll before the tools load. Block it for stylus only, and for a finger
  // that writes (fingers).
  function stylus(e: TouchEvent) {
    if (!real(e)) return;
    if (
      fingers() ||
      [...e.changedTouches].some((t) => (t as Touch & { touchType?: string }).touchType === 'stylus')
    ) {
      e.preventDefault();
      if (__INK_DIAG__) {
        const d = diagOf();
        d.stylus++;
        if (e.defaultPrevented) d.stylusCancelled++;
      }
    }
  }

  // Ink switched off for the site: the ink leaves the page and the stub goes quiet.
  function halt() {
    off = true;
    listen(false, FRONT, route, cap);
    listen(false, TOUCH, stylus, block);
    viewer?.then(
      (v) => v.destroy(),
      () => {},
    );
    viewer = ready = buf = undefined;
  }

  // Top frame: one read of the index and settings. Subframes: no read.
  const begin = () => {
    off = false;
    listen(true, FRONT, route, cap);
    if (!top) {
      if (env.penReady) listen(true, TOUCH, stylus, block);
      return;
    }
    const key = idxKey(host);
    local.get([key, 'cfg']).then((r) => {
      const t = __INK_BENCH__ ? win.performance.now() : 0;
      cfg = r.cfg as Partial<InkConfig> | undefined;
      // The browser's PDF viewer: no ink here. The PDF chunk may hand it to the extension's viewer.
      // Safari keeps its own viewer, so its build has no PDF chunk.
      const PDF = 'application/pdf';
      if (listed(cfg?.off, host) || (__INK_TARGET__ === 'safari' && win.document.contentType === PDF)) halt();
      else if (__INK_TARGET__ !== 'safari' && win.document.contentType === PDF) {
        halt();
        load('pdf').then((m) => m.start({ api, cfg }));
      } else {
        // A pen that needs the draw toggle must still scroll the page like a finger.
        if ((cfg?.penReady ?? env.penReady) && !cfg?.penNeedsToggle) listen(true, TOUCH, stylus, block);
        // The page's record is read while the loader is fetched, so the viewer starts with it.
        // The index maps the hash of an address to the hash of its record key.
        // The record read here is only a hint: the loader hands it on only after the store's check.
        const ix = r[key] as { m?: Record<string, string> } | undefined;
        const sk = `p:${ix?.m?.[hashKey(win.location.href.split('#')[0]!)]}`;
        // On hosts with ink the boot script has usually started this read already.
        const e = world().early;
        if (ix)
          view(
            (e?.key === sk ? e.items : local.get(sk)).then((p) => ({
              [key]: ix,
              cfg,
              [sk]: p[sk],
            })),
          );
        // Draw mode left on at this site: the viewer turns it back on.
        else if (cfg?.rememberDraw !== false && listed(cfg?.drawOn, host)) view();
      }
      done(t);
    });
  };

  // Only this extension's own messages reach here, and each has `ink`.
  api.runtime.onMessage.addListener((m: ToContent, _s, reply: (r?: unknown) => void) => {
    if (m?.ink === 'state') {
      const r: StateReply = { loaded: false, off, draw: false, notes: 0 };
      if (!viewer || off) return reply(r);
      // The whole state goes: the popup reads the fields of StateReply in it.
      viewer.then(
        (v) => reply({ ...r, ...v.state(), loaded: true }),
        () => reply(r),
      );
      return true;
    }
    if (m.ink === 'site') {
      if (!m.on) halt();
      else if (off) begin();
      return;
    }
    if (off) return;
    if (m.ink === 'draw') {
      tools()?.then(
        ([v, cmd]) => reply(cmd.setDraw(m.on ?? !v.state().draw)),
        () => reply(),
      );
      return true;
    } else if (m.ink === 'down') {
      bar = m.m.s;
      // Draw on with one finger writing: in a frame whose tools are not in, a finger would scroll
      // the page and the browser would take the stroke from it. Its touches are held back too.
      if (fingers()) listen(true, TOUCH, stylus, block);
    } else if (m.ink === 'wake') {
      // With t, in the top frame: a pen wrote in a frame, so the one bar shows here. A frame too
      // small to write in, or hidden, loads nothing.
      if (m.t) tools();
      else if (win.innerWidth >= MIN_FRAME && win.innerHeight >= MIN_FRAME) view();
    }
  });

  begin();
  // A script that writes a blank frame's page with document.open() takes every listener off its
  // window, as ad scripts do. The page's nodes going is the sign: the listeners go on again.
  if (!top)
    new (win as Window & typeof globalThis).MutationObserver(() => off || begin()).observe(win.document, {
      childList: true,
    });
  done(t0);
}
