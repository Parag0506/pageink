/**
 * One bar for the whole page (the bar chunk). Only the top page shows PageInk controls and notes.
 * A subframe runs its viewer as a guest (ViewerOptions.guest): it takes the pen there and shows
 * nothing of its own.
 *
 * - Ink over a frame belongs to the page the reader is on. A frame sends each gesture to the bar
 *   (`up`, k 'ink'), and the top page writes, erases or selects with it over the frame's box, as
 *   if it had been made on the page. So it comes back on every load of the page, whichever ad the
 *   frame shows, never on another page that shows the same ad, and Undo, Clear and the tray cover
 *   it like any note of the page. The frame keeps the ink drawn until the top page has it, and
 *   sends again until it does, so a stroke made before the top page loaded its tools is never lost.
 * - The top page's bar sends its pen to every frame (`down`): Draw, the tool, the colour and who
 *   writes on a touch screen. A frame asks for it when its viewer starts (`up`, k 'pen').
 * - A pen that writes in a frame brings the bar up in the top page (`barUp`). It never turns
 *   Draw on.
 * - Turning Draw on loads nothing in frames. Each frame's stub keeps the pen it was sent, and the
 *   first pointer that goes down in a frame while Draw is on loads its viewer and tools there,
 *   with the gesture kept for them. Frames with no PageInk inside are covered (content/cover.ts).
 * - Keys in frames, and the covers: the reach chunk (./reach.ts).
 *
 * Messages go through the background (runtime.sendMessage and tabs.sendMessage with a frame id),
 * which every browser has, Safari included.
 */
import type { Gesture, HostHooks, InkCommands, Point } from 'pageink-core/types';
import type { InkViewer } from 'pageink-core/view';
import type { Api } from '../api';
import type { BarUp, Pen, ToBackground, ToContent } from '../messages';

const send = <R>(api: Api, m: ToBackground) => api.runtime.sendMessage(m) as Promise<R>;

/** This frame's place among its parent's frames, then its parent's, from the top page down. */
export function framePath(win: Window = window): number[] {
  const p: number[] = [];
  for (let w = win; w.parent && w !== w.parent; w = w.parent) {
    // A parent's frames can be read across origins.
    const all = w.parent.frames;
    let i = 0;
    while (i < all.length && all[i] !== w) i++;
    p.unshift(i);
  }
  return p;
}

/**
 * Climbs from win through parents of the same origin, below the top page, adding where each frame
 * sits on its parent's screen. Returns the frame it reached and that sum.
 */
export function lift(win: Window): { w: Window; d: Point } {
  let w = win;
  const d = { x: 0, y: 0 };
  while (w.parent !== w.top) {
    let el: Element | null = null;
    try {
      el = w.frameElement;
    } catch {
      // Another origin: the top page or the background measures from here.
    }
    if (!el) break;
    const r = el.getBoundingClientRect();
    d.x += r.left + el.clientLeft;
    d.y += r.top + el.clientTop;
    w = w.parent;
  }
  return { w, d };
}

/** The pen of a viewer's state. */
export const penOf = (v: {
  state(): { draw: boolean; tool: Pen['tool']; color: Pen['color']; touchDraw?: Pen['touchDraw'] };
}): Pen => {
  const s = v.state();
  return { draw: s.draw, tool: s.tool, color: s.color, touchDraw: s.touchDraw };
};

/**
 * Scales a gesture by k, moves it by d and puts its times on this page's clock. A frame's clock
 * starts at its own time origin, o, not the top page's. So the parts of a stroke that crossed a
 * frame's edge keep their real order and join.
 */
export function shifted(g: Gesture, d: Point, o: number, k = 1): Gesture {
  const dt = o - performance.timeOrigin;
  return {
    ...g,
    t0: g.t0 + dt,
    t1: g.t1 + dt,
    samples: g.samples.map((s) => ({ ...s, x: s.x * k + d.x, y: s.y * k + d.y, t: s.t + dt })),
  };
}

/** The bar's side, in the top page, once its tools are in. `share` sends the pen when it changed. */
export function topBar(api: Api, v: InkViewer, cmd: InkCommands): { share(): void; stop(): void } {
  let last = '';
  // Gestures from frames are taken one after another, in the order they came.
  let queue: Promise<unknown> = Promise.resolve();
  const reach = import('./reach').then((r) =>
    r.topReach(api, v, cmd, () => {
      last = '';
      share();
    }),
  );
  const share = (): void => {
    void reach.then((r) => r.state(v.state()));
    const s = penOf(v);
    const k = JSON.stringify(s);
    if (k === last) return;
    last = k;
    void send(api, { ink: 'down', m: { k: 'pen', s } }).catch(() => {});
  };
  /** Where the frame at path p starts on this page's screen, and k, how much a CSS transform scales it. */
  const at = async (p: number[]): Promise<(Point & { k?: number }) | undefined> => {
    // A page shown in an object is a frame too.
    const el =
      p.length === 1 &&
      [...document.querySelectorAll<HTMLIFrameElement>('iframe,frame,object')].find(
        (f) => f.contentWindow === window.frames[p[0]!],
      );
    if (el) {
      const r = el.getBoundingClientRect();
      const k = r.width / el.offsetWidth || 1;
      return { x: r.left + el.clientLeft * k, y: r.top + el.clientTop * k, k };
    }
    // Deeper, or an embed, which does not name its window: each page on the way says where its
    // frame is, through the background.
    return send<Point | undefined>(api, { ink: 'offset', p }).catch(() => undefined);
  };
  const ink = async (m: Extract<BarUp, { k: 'ink' }>): Promise<boolean> => {
    const o = await at(m.p);
    // The bench build marks each gesture a frame handed over, and one whose frame was not found.
    if (__INK_BENCH__)
      performance.mark(o ? `ink:frame-ink-${m.p.length}` : `ink:frame-ink-lost-${m.p.length}`);
    if (!o || !cmd.gesture) return false;
    cmd.gesture(shifted(m.g, { x: o.x + scrollX, y: o.y + scrollY }, m.o, o.k));
    return true;
  };
  const onMsg = (msg: ToContent, _s: unknown, reply: (r?: unknown) => void): true | undefined => {
    if (msg?.ink !== 'up') return;
    const m = msg.m;
    if (m.k === 'pen') reply(penOf(v));
    else if (m.k === 'ink') {
      if (__INK_BENCH__) performance.mark(`ink:frame-ink-got-${m.p.join('.')}`);
      queue = queue.then(() => ink(m).then(reply, () => reply(false)));
      return true;
    } else void reach.then((r) => r.up(m));
    return;
  };
  api.runtime.onMessage.addListener(onMsg);
  share();
  return {
    share,
    stop() {
      api.runtime.onMessage.removeListener(onMsg);
      void reach.then((r) => r.stop());
    },
  };
}

/** A gesture a frame keeps until the bar has it, and what to do then. */
type Held = { m: Extract<BarUp, { k: 'ink' }>; done: () => void };

/**
 * A subframe's side: hooks for its guest viewer, and the link to the bar. `start` takes the viewer
 * once it is made. `first`: the pen the stub heard before the viewer loaded.
 */
export function guestBar(
  api: Api,
  first?: Pen,
): { hooks: HostHooks; start(v: InkViewer): void; stop(): void } {
  let v: InkViewer | undefined;
  let cmd: InkCommands | undefined;
  let pen: Pen | undefined = first;
  let heard = false;
  let applying = false;
  let askedAt = Number.NEGATIVE_INFINITY;
  const held: Held[] = [];
  let sending = false;
  let retry = 0;
  let keys: { stop(): void } | undefined;
  let gone = false;
  const up = <R>(m: BarUp) => send<R>(api, { ink: 'up', m });

  const apply = (): void => {
    if (!cmd || !pen) return;
    applying = true;
    try {
      // A colour picks its own tool, so the tool comes after it.
      cmd.setColor(pen.color);
      cmd.setTool(pen.tool);
      if (pen.touchDraw) cmd.setTouchDraw?.(pen.touchDraw);
      cmd.setDraw(pen.draw);
    } finally {
      applying = false;
    }
  };
  const take = (p: Pen | undefined): void => {
    if (!p || typeof p !== 'object') return;
    pen = p;
    heard = true;
    if (cmd) apply();
    // Draw on: this frame takes ink from a finger or a mouse too, so its tools load now. Not in a
    // frame too small to write in (24 px: MIN_FRAME in ./stub.ts); a pen there still loads them.
    else if (p.draw && innerWidth >= 24 && innerHeight >= 24) void v?.tools().catch(() => {});
    flush();
  };
  const barUp = (): void => {
    // Until the bar answers, the top page is asked to show it, now and then.
    if (applying || heard) return;
    const t = performance.now();
    if (t - askedAt < 3000) return;
    askedAt = t;
    void send(api, { ink: 'barUp' }).catch(() => {});
  };
  /**
   * Sends the held gestures, oldest first. One the bar did not take waits: for the bar's pen, which
   * comes when it is up, and is sent again a moment later anyway.
   */
  const flush = (): void => {
    if (sending || !held.length) return;
    sending = true;
    clearTimeout(retry);
    void up<boolean>(held[0]!.m)
      .catch(() => false)
      .then((ok) => {
        sending = false;
        if (__INK_BENCH__) performance.mark(`ink:guest-sent-${ok === true ? 'ok' : 'no'}`);
        if (ok !== true) {
          heard = false;
          barUp();
          retry = setTimeout(flush, 700) as unknown as number;
          return;
        }
        held.shift()!.done();
        flush();
      });
  };
  const ask = (): void => void up<Pen | undefined>({ k: 'pen' }).then(take, () => {});
  const onMsg = (m: ToContent): void => {
    if (m?.ink === 'down' && m.m?.k === 'pen') take(m.m.s);
  };
  const hooks: HostHooks = {
    onTools(c) {
      cmd = c;
      apply();
    },
    onGesture(g) {
      // On the screen of the highest frame this one can measure itself in: up through parents of
      // its own origin, as an ad's frames sit in its container. The top page adds where that frame
      // is on its own screen.
      const { w, d } = lift(window);
      const m: Held['m'] = {
        k: 'ink',
        g: {
          ...g,
          // A frame's samples are points on its screen (capture), so its page's scroll plays no part.
          samples: g.samples.map((s) => ({ ...s, x: s.x + d.x, y: s.y + d.y })),
        },
        p: framePath(w),
        // Its clock's start, for the top page's clock (shifted).
        o: performance.timeOrigin,
      };
      return new Promise<void>((done) => {
        held.push({ m, done });
        flush();
      });
    },
    onWake: barUp,
  };
  return {
    hooks,
    start(viewer) {
      v = viewer;
      api.runtime.onMessage.addListener(onMsg);
      ask();
      void import('./reach').then((r) => {
        // Keys may be on already, from the focus coming in by Tab (background/cover.ts keysIn).
        const w = globalThis as { __ink?: { keyed?: boolean } };
        if (gone || w.__ink?.keyed) return;
        keys = r.guestKeys(api, () => pen);
        // Tab on into another frame: that one gets keys too.
        addEventListener('blur', () => void send(api, { ink: 'keys', draw: !!pen?.draw }).catch(() => {}));
      });
    },
    stop() {
      gone = true;
      api.runtime.onMessage.removeListener(onMsg);
      clearTimeout(retry);
      keys?.stop();
    },
  };
}
