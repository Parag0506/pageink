/**
 * One bar for the whole page (the bar chunk). Only the top page shows PageInk controls: the bar,
 * its tips, the tray, the corner count and the markers. A subframe runs its viewer as a guest
 * (ViewerOptions.guest): it shows its notes and takes ink, and shows nothing else.
 *
 * - The top page's bar sends its pen to every frame (`down`): Draw, the tool, the colour and who
 *   writes on a touch screen. A frame asks for it when its viewer starts (`up`, k 'pen').
 * - A frame sends each change the reader makes there to the bar as an undo step (`up`, k 'step'),
 *   so Undo and Redo on the bar follow the true order of strokes across the page and its frames.
 *   Steps wait in the frame until the bar has them. With each new note goes where it starts on the
 *   frame, and the top page keeps the note's place on the frame element (Anchor.frame.box).
 * - A pen that writes in a frame brings the bar up in the top page (`barUp`). It never turns
 *   Draw on.
 * - Turning Draw on loads nothing in frames. Each frame's stub keeps the pen it was sent, and the
 *   first pointer that goes down in a frame while Draw is on loads its viewer and tools there,
 *   with the gesture kept for them. Frames with no PageInk inside are covered (content/cover.ts).
 * - Selections and keys in frames: the reach chunk (./reach.ts).
 *
 * Messages go through the background (runtime.sendMessage and tabs.sendMessage with a frame id),
 * which every browser has, Safari included.
 */
import { LAYER_TAG } from 'pageink-core/brand';
import type { HostHooks, InkCommands, InkState, Note, PageRecord, Patch, Point } from 'pageink-core/types';
import type { InkViewer } from 'pageink-core/view';
import type { Api } from '../api';
import type { BarUp, Pen, ToBackground, ToContent } from '../messages';

const send = <R>(api: Api, m: ToBackground) => api.runtime.sendMessage(m) as Promise<R>;

/** The notes a patch changes or removes, as they are in rec: what Undo needs to put them back. */
export function beforeOf(rec: PageRecord, patch: Patch): Note[] {
  const ids = new Set([...(patch.update ?? []).map((n) => n.id), ...(patch.del ?? [])]);
  return rec.notes.filter((n) => ids.has(n.id) || n.strokes.some((s) => ids.has(s.id)));
}

/** Where this frame is among its parent's frames, when its parent is the top page. Else -1. */
export function frameIndex(win: Window = window): number {
  try {
    if (win.parent !== win.top) return -1;
    const all = win.parent.frames;
    for (let i = 0; i < all.length; i++) if (all[i] === win) return i;
  } catch {
    // No parent to look in.
  }
  return -1;
}

/** The pen of a viewer's state. */
export const penOf = (v: {
  state(): { draw: boolean; tool: Pen['tool']; color: Pen['color']; touchDraw?: Pen['touchDraw'] };
}): Pen => {
  const s = v.state();
  return { draw: s.draw, tool: s.tool, color: s.color, ...(s.touchDraw ? { touchDraw: s.touchDraw } : {}) };
};

/** The bar's side, in the top page, once its tools are in. `share` sends the pen when it changed. */
export function topBar(api: Api, v: InkViewer, cmd: InkCommands): { share(): void; stop(): void } {
  let last = '';
  // Steps from frames are taken one after another, in the order they came.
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
  /** The frame element that holds the frame at place i among this page's frames. */
  const frameEl = (i: number): Element | null => {
    const w = i >= 0 ? window.frames[i] : undefined;
    if (!w) return null;
    for (const el of document.querySelectorAll('iframe,frame'))
      if ((el as HTMLIFrameElement).contentWindow === w) return el;
    return null;
  };
  const step = async (m: Extract<BarUp, { k: 'step' }>): Promise<true> => {
    const el = frameEl(m.i);
    const add = m.patch.add ?? [];
    let save: Patch | undefined;
    let patch = m.patch;
    if (el && add.some((n) => m.o[n.id])) {
      // Where the new notes are on the frame element, so this page can draw them over it.
      const b = await import('pageink-core/anchor/box');
      const ctx = { doc: document, isOurs: (e: Element) => e.localName === LAYER_TAG };
      const box = b.frameBoxOf(ctx, el);
      const view = { sx: 0, sy: 0 };
      const done = add.map((n) => {
        const o = m.o[n.id];
        const f = n.anchor.frame;
        return o && f ? { ...n, anchor: { ...n.anchor, frame: { ...f, box: b.frameAt(box, o, view) } } } : n;
      });
      patch = { ...m.patch, add: done };
      save = { add: done.filter((n, i) => n !== add[i]) };
    }
    cmd.took?.(patch, m.before, save);
    return true;
  };
  const onMsg = (msg: ToContent, _s: unknown, reply: (r?: unknown) => void): true | undefined => {
    if (msg?.ink !== 'up') return;
    const m = msg.m;
    if (m.k === 'pen') reply(penOf(v));
    else if (m.k === 'step') {
      queue = queue.then(() => step(m).then(reply, () => reply(false)));
      return true;
    } else void reach.then((r) => r.up(m, msg.id));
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

/** A step a frame keeps until the bar has it. */
type Held = Extract<BarUp, { k: 'step' }>;

/**
 * A subframe's side: hooks for its guest viewer, and the link to the bar. `start` takes the viewer
 * once it is made.
 */
export function guestBar(
  api: Api,
  first?: Pen,
): { hooks: HostHooks; start(v: InkViewer): void; stop(): void; state(s: InkState): void } {
  let v: InkViewer | undefined;
  let cmd: InkCommands | undefined;
  // The pen the stub heard before this frame's viewer loaded, so the first gesture uses it.
  let pen: Pen | undefined = first;
  let reach: ReturnType<typeof import('./reach').guestReach> | undefined;
  let heard = false;
  let applying = false;
  let askedAt = Number.NEGATIVE_INFINITY;
  const held: Held[] = [];
  let sending = false;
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
    // frame too small to write in, such as a tracking pixel; a pen there still loads them.
    // 24 px: as MIN_FRAME in ./stub.ts.
    else if (p.draw && innerWidth >= 24 && innerHeight >= 24) void v?.tools().catch(() => {});
    flush();
  };
  /** Sends the held steps, oldest first. A step the bar did not take waits for the bar. */
  const flush = (): void => {
    if (sending || !held.length) return;
    sending = true;
    void up<boolean>(held[0]!)
      .catch(() => false)
      .then((ok) => {
        sending = false;
        if (ok !== true) return;
        held.shift();
        flush();
      });
  };
  const ask = (): void => void up<Pen | undefined>({ k: 'pen' }).then(take, () => {});
  const onMsg = (m: ToContent): void => {
    if (m?.ink !== 'down') return;
    if (m.m?.k === 'pen') take(m.m.s);
    else reach?.down(m.m);
  };
  const hooks: HostHooks = {
    onTools(c) {
      cmd = c;
      apply();
    },
    onStep(patch, before, known) {
      const o: Record<string, Point> = {};
      for (const n of patch.add ?? []) {
        const at = known?.[n.id]?.origin;
        if (at) o[n.id] = { x: at.x - window.scrollX, y: at.y - window.scrollY };
      }
      held.push({ k: 'step', patch, before: beforeOf(before, patch), o, i: frameIndex() });
      flush();
    },
    onWake() {
      // A pen in this frame. Until the bar answers, the top page is asked to show it, now and then.
      if (applying || heard) return;
      const t = performance.now();
      if (t - askedAt < 3000) return;
      askedAt = t;
      void send(api, { ink: 'barUp' }).catch(() => {});
    },
  };
  return {
    hooks,
    start(viewer) {
      v = viewer;
      api.runtime.onMessage.addListener(onMsg);
      ask();
      void import('./reach').then((r) => {
        reach = r.guestReach(
          api,
          () => cmd,
          () => pen,
        );
        if (v) reach.state(v.state());
      });
    },
    stop() {
      api.runtime.onMessage.removeListener(onMsg);
      reach?.stop();
    },
    state(s) {
      reach?.state(s);
    },
  };
}
