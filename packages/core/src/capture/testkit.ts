// Test input that works in every engine the browser tests run in.
// In Chromium all input is real, through the Chrome DevTools Protocol, so the browser's own
// default actions (scrolling, text selection, coalescing) happen too. In WebKit and Firefox a
// mouse is real too, through Playwright (the realMouse command in vitest.commands.ts). Pen and
// touch have no such channel there, so their events are built and dispatched by hand at the
// element under the point, in the order Chromium sends them. Tests that need the browser's
// default actions for pen or touch run in Chromium only, with NEEDS_CDP as the reason.
import { cdp, commands, server } from 'vitest/browser';
import { frame } from '../testkit';

declare module 'vitest/browser' {
  interface BrowserCommands {
    realMouse(type: MouseType, x: number, y: number, modifiers: number): Promise<void>;
    reducedMotion(on: boolean): Promise<void>;
    touches(steps: { type: TouchType; touchPoints: TouchPoint[]; timestamp: number }[]): Promise<void>;
  }
}

export type Engine = 'chromium' | 'webkit' | 'firefox';
export const engine = server.browser as Engine;
export const isChromium = engine === 'chromium';

/** Why a test runs in Chromium only. Synthetic events carry no default actions. */
export const NEEDS_CDP = 'needs trusted input through CDP: native scrolling, selection or coalescing';

type Session = { send(method: string, params?: Record<string, unknown>): Promise<unknown> };
export const session = (): Session => cdp() as unknown as Session;

export type Kind = 'pen' | 'mouse';
export type MouseType = 'mousePressed' | 'mouseMoved' | 'mouseReleased';
export const ALT = 1;
const CTRL = 2;
const META = 4;
const SHIFT = 8;

// ---- the input clock -------------------------------------------------------------
//
// Capture reads the timing of a gesture from the times of its events: a pen that lifts within
// TAP_MS without moving is a tap, a second finger within TWO_FINGER_MS makes two fingers, strokes
// within 1.5 s of each other are one note. Left alone, an event's time is the moment the browser
// got it, so on a busy machine the gaps between events grow and a test sees another gesture.
// So every event made here carries a time of its own:
// - with no `gap` it is the real time, as before;
// - with a `gap` it is that many ms after the last event made here, or the real time if that
//   is sooner. The helpers that make one gesture (a stroke, a tap) pass STEP_MS for every event
//   after the first;
// - no event is ever stamped ahead of the real clock, so real input that comes later (the
//   mouse through Playwright) still comes after it.
// A pause between gestures is a real wait: the real clock only makes it longer.

/** The gap between two events of one gesture on the input clock, in ms. */
export const STEP_MS = 4;
/** How long fingers rest before they lift. Chromium takes a finger still for 80 ms as stopped. */
export const REST_MS = 120;
let lastInput = 0;

/** The time of the next event, in ms since 1970: `gap` ms after the last one, or now if that is sooner. */
export function stamp(gap = Number.POSITIVE_INFINITY): number {
  const now = Date.now();
  lastInput = lastInput ? Math.min(now, lastInput + gap) : now;
  return lastInput;
}

/** The time synthetic events get while one input event is being dispatched. */
let eventTime: number | undefined;

/** Run a synthetic dispatch with its events stamped `at`, in ms since 1970. */
function stamped(at: number, dispatch: () => void): void {
  eventTime = at;
  try {
    dispatch();
  } finally {
    eventTime = undefined;
  }
}

/** Events this file built and dispatched. */
const made = new WeakSet<Event>();

/** Dispatch an event built here and remember it, so `fromTest` accepts it. */
function send<E extends Event>(el: EventTarget, e: E): E {
  made.add(e);
  // The same clock as trusted events: ms since the page's time origin.
  if (eventTime !== undefined)
    Object.defineProperty(e, 'timeStamp', { value: eventTime - performance.timeOrigin });
  el.dispatchEvent(e);
  return e;
}

/**
 * The `real` test seam for hosts: input the browser made, and input this file made in place
 * of a pen or touch the engine cannot drive. Events a test builds itself, the way a page
 * script would, still do not count.
 */
export const fromTest = (e: Event): boolean => e.isTrusted || made.has(e);

/** One macrotask, like the round trip of a CDP call, so frames and timers can run. */
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** The element a real pointer would hit, inside open shadow roots too, as the browser does. */
/**
 * Closed shadow roots a test may look into, by their host: the ink layer's, which holds the bar
 * and the selection's grab area. A real pointer lands on what is inside them; so does input built
 * here, once the test has named the root (app/testkit.ts does for every viewer with tools).
 */
export const closedRoots = new WeakMap<Element, ShadowRoot>();

function targetAt(x: number, y: number): Element {
  let el = document.elementFromPoint(x, y) ?? document.documentElement;
  const inside = (e: Element) => (e.shadowRoot ?? closedRoots.get(e))?.elementFromPoint(x, y);
  for (let inner = inside(el); inner && inner !== el; ) {
    el = inner;
    inner = inside(el);
  }
  return el;
}

function common(a: Element, b: Element): Element {
  for (let n: Element | null = a; n; n = n.parentElement) if (n.contains(b)) return n;
  return document.documentElement;
}

interface Press {
  target: Element;
  prevented: boolean;
}
const pressed = new Map<Kind, Press>();
const hovered = new Map<Kind | 'touch', Element>();
const POINTER_ID: Record<Kind, number> = { mouse: 1, pen: 2 };

function mods(m: number) {
  return { altKey: !!(m & ALT), ctrlKey: !!(m & CTRL), metaKey: !!(m & META), shiftKey: !!(m & SHIFT) };
}

function over(kind: Kind | 'touch', el: Element, init: PointerEventInit): void {
  if (hovered.get(kind) === el) return;
  hovered.set(kind, el);
  send(el, new PointerEvent('pointerover', { ...init, bubbles: true, cancelable: true, composed: true }));
}

function fire(el: Element, type: string, init: PointerEventInit): PointerEvent {
  return send(el, new PointerEvent(type, { ...init, bubbles: true, cancelable: true, composed: true }));
}

function fireMouse(el: Element, type: string, init: MouseEventInit): void {
  send(el, new MouseEvent(type, { ...init, bubbles: true, cancelable: true, composed: true }));
}

/** Synthetic pointer input in the order Chromium sends it for one CDP mouse event. */
export function synthMouse(
  type: MouseType,
  x: number,
  y: number,
  kind: Kind,
  o: { down?: boolean; force?: number; modifiers?: number; button?: number; buttons?: number },
): void {
  const el = targetAt(x, y);
  const held = type === 'mousePressed' || (type === 'mouseMoved' && !!o.down);
  const base: PointerEventInit = {
    pointerType: kind,
    pointerId: POINTER_ID[kind],
    isPrimary: true,
    clientX: x,
    clientY: y,
    screenX: x,
    screenY: y,
    pressure: held ? (o.force ?? 0.5) : 0,
    button: type === 'mouseMoved' ? -1 : (o.button ?? 0),
    buttons: held ? (o.buttons ?? 1) : 0,
    detail: type === 'mouseMoved' ? 0 : 1,
    view: window,
    ...mods(o.modifiers ?? 0),
  };
  over(kind, el, base);
  const mouse: MouseEventInit = { ...base, button: base.button === -1 ? 0 : base.button };
  if (type === 'mousePressed') {
    const down = fire(el, 'pointerdown', base);
    pressed.set(kind, { target: el, prevented: down.defaultPrevented });
    if (!down.defaultPrevented) fireMouse(el, 'mousedown', mouse);
  } else if (type === 'mouseMoved') {
    fire(el, 'pointermove', base);
    if (!pressed.get(kind)?.prevented) fireMouse(el, 'mousemove', mouse);
  } else {
    const p = pressed.get(kind);
    pressed.delete(kind);
    fire(el, 'pointerup', base);
    if (!p?.prevented) fireMouse(el, 'mouseup', mouse);
    // The click goes to the nearest element that holds both the press and the release.
    fireMouse(p ? common(p.target, el) : el, 'click', mouse);
  }
}

/**
 * A whole pen stroke dispatched in one task, so every move and the lift land in the same
 * frame, as a fast flick can. Synthetic in every engine.
 */
export function penBurst(pts: [number, number][]): void {
  const [x0, y0] = pts[0]!;
  stamped(stamp(), () => synthMouse('mouseMoved', x0, y0, 'pen', {}));
  stamped(stamp(STEP_MS), () => synthMouse('mousePressed', x0, y0, 'pen', { force: 0.5 }));
  for (const [x, y] of pts.slice(1))
    stamped(stamp(STEP_MS), () => synthMouse('mouseMoved', x, y, 'pen', { down: true, force: 0.6 }));
  const [x1, y1] = pts[pts.length - 1]!;
  stamped(stamp(STEP_MS), () => synthMouse('mouseReleased', x1, y1, 'pen', {}));
}

/** One Pencil sample: a client point and the pressure the browser reports for it. */
export interface PenPoint {
  x: number;
  y: number;
  p: number;
}

/** What ipadPen dispatched, for a test to check the gesture against. */
export interface PenRun {
  /** Every sample the moves carried, coalesced ones included, with the press point first. */
  sent: PenPoint[];
  /** pointerout events sent while the pen touched. */
  outs: number;
}

/**
 * A Pencil stroke the way WebKit on iPad sends it, synthetic in every engine. Each move carries
 * `per` coalesced samples, 1000 / rate ms apart. Its boundary events are those Mobile Safari sends
 * once the touch lost its capture, as when the page took out the element it began on (seen in the
 * simulator, apple/sim/pages/pointerlog.html): when the element under the tip changes, a pointerout
 * goes to the one it left and a pointerover to the one it reached, with no related target, and the
 * pointerout says buttons 0 although the tip still touches. `each` runs before every move, for a test that changes the page
 * under the pen. Returns what was sent.
 */
export function ipadPen(
  pts: PenPoint[],
  o: { rate?: number; per?: number; each?: (i: number) => void; id?: number } = {},
): PenRun {
  const step = 1000 / (o.rate ?? 240);
  const per = Math.max(1, o.per ?? 2);
  const id = o.id ?? 2;
  // Dated back so that it ends about now, after the last event made: never ahead of the real clock
  // unless the last event already is.
  const at0 = Math.max(lastInput + 1, Date.now() - step * pts.length);
  let t = 0;
  const base = (q: PenPoint, buttons: number): PointerEventInit => ({
    pointerType: 'pen',
    pointerId: id,
    isPrimary: true,
    clientX: q.x,
    clientY: q.y,
    pressure: q.p,
    button: -1,
    buttons,
    view: window,
  });
  const run: PenRun = { sent: [], outs: 0 };
  let under: Element | null = null;
  const reach = (q: PenPoint): Element => {
    const el = targetAt(q.x, q.y);
    if (under && under !== el && under.isConnected) {
      // A removed element hears nothing: WebKit sends no pointerout to a node out of the page.
      stamped(at0 + t, () => fire(under!, 'pointerout', { ...base(q, 0), relatedTarget: null }));
      run.outs++;
    }
    if (under !== el) stamped(at0 + t, () => fire(el, 'pointerover', base(q, 1)));
    under = el;
    return el;
  };
  const first = pts[0]!;
  stamped(at0, () => fire(reach(first), 'pointerdown', { ...base(first, 1), button: 0 }));
  run.sent.push(first);
  for (let i = 1; i < pts.length; i += per) {
    o.each?.(i);
    const batch = pts.slice(i, i + per);
    t += step * batch.length;
    const last = batch[batch.length - 1]!;
    const el = reach(last);
    // Each coalesced sample at its own time, the last at the time of the move.
    const list = batch.map((q, k) => {
      const c = new PointerEvent('pointermove', base(q, 1));
      const when = at0 + t - step * (batch.length - 1 - k) - performance.timeOrigin;
      Object.defineProperty(c, 'timeStamp', { value: when });
      return c;
    });
    stamped(at0 + t, () =>
      fire(el, 'pointermove', { ...base(last, 1), coalescedEvents: list } as PointerEventInit),
    );
    run.sent.push(...batch);
  }
  const end = pts[pts.length - 1]!;
  t += step;
  stamped(at0 + t, () => fire(under ?? targetAt(end.x, end.y), 'pointerup', { ...base(end, 0), button: 0 }));
  lastInput = at0 + t;
  return run;
}

/**
 * One pointer event made here, at the element under the point, as the browser would send it: for a
 * test that drives a pointer by hand, as a second finger or a move it times.
 */
export function sendPointer(
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  x: number,
  y: number,
  o: { id?: number; touch?: boolean; buttons?: number } = {},
): void {
  const at = Math.max(lastInput + 1, Date.now());
  lastInput = at;
  stamped(at, () =>
    fire(targetAt(x, y), type, {
      pointerType: o.touch ? 'touch' : 'pen',
      pointerId: o.id ?? 2,
      isPrimary: !o.id,
      clientX: x,
      clientY: y,
      pressure: type === 'pointerup' || type === 'pointercancel' ? 0 : 0.5,
      button: type === 'pointermove' ? -1 : 0,
      buttons: o.buttons ?? (type === 'pointerup' || type === 'pointercancel' ? 0 : 1),
      view: window,
    }),
  );
}

/** What a step of a live Pencil stroke may add to what WebKit sends (ipadPenLive). */
export interface PenExtras {
  /** Points the move's getPredictedEvents returns. */
  predicted?: PenPoint[];
  /** Events sent just before the move, at the element under its point. */
  before?: ('pointerleave' | 'pointerout' | 'pointerdown' | 'touchstart' | 'touchmove' | 'hover')[];
}

/**
 * The stroke of ipadPen spread over real frames: a frame passes after every move, so a test can
 * look at the screen while the pen writes. A hover comes first, as a Pencil near the glass sends.
 * `extra` may add what Safari was suspected to send beside the moves: predicted samples, a
 * pointerleave, a pointerout with buttons 0, a second pointerdown of the same pointer, touch
 * events of the same contact, a hover move with nothing held. `each` runs before every move and
 * may wait. Times are the real clock's.
 */
export async function ipadPenLive(
  pts: PenPoint[],
  o: {
    per?: number;
    id?: number;
    each?: (i: number) => unknown;
    extra?: (i: number) => PenExtras | undefined;
    /** Sent after the lift: the same pointer's lost capture, cancel or leave, or the window's blur or pagehide. */
    after?: ('lostpointercapture' | 'pointercancel' | 'pointerleave' | 'blur' | 'pagehide')[];
    /** A finger instead of the Pencil: pointerType touch, no hover before it. */
    touch?: boolean;
    /** How it ends: a lift, or a pointercancel as when the browser takes the touch. */
    end?: 'up' | 'cancel';
  } = {},
): Promise<PenRun> {
  const per = Math.max(1, o.per ?? 2);
  const id = o.id ?? (o.touch ? 7 : 2);
  const type = o.touch ? 'touch' : 'pen';
  const now = () => Math.max(lastInput + 1, Date.now());
  const base = (q: PenPoint, buttons: number): PointerEventInit => ({
    pointerType: type,
    pointerId: id,
    isPrimary: true,
    clientX: q.x,
    clientY: q.y,
    pressure: q.p,
    button: -1,
    buttons,
    view: window,
  });
  const run: PenRun = { sent: [], outs: 0 };
  let under: Element | null = null;
  const reach = (q: PenPoint, at: number): Element => {
    const el = targetAt(q.x, q.y);
    if (under && under !== el && under.isConnected) {
      stamped(at, () => fire(under!, 'pointerout', { ...base(q, 0), relatedTarget: null }));
      run.outs++;
    }
    if (under !== el) stamped(at, () => fire(el, 'pointerover', base(q, 1)));
    under = el;
    return el;
  };
  const touch = (el: Element, type: string, q: PenPoint): void => {
    if (typeof Touch !== 'function') return;
    try {
      const t = new Touch({ identifier: id, target: el, clientX: q.x, clientY: q.y });
      Object.defineProperty(t, 'touchType', { value: 'stylus' });
      send(el, new TouchEvent(type, { touches: [t], changedTouches: [t], bubbles: true, cancelable: true }));
    } catch {
      // An engine with no Touch constructor sends no touch events here.
    }
  };
  const first = pts[0]!;
  if (!o.touch) {
    const hover = { ...first, x: first.x - 3, y: first.y - 3, p: 0 };
    stamped(now(), () => fire(targetAt(hover.x, hover.y), 'pointermove', base(hover, 0)));
    await frame();
  }
  const t0 = now();
  stamped(t0, () => fire(reach(first, t0), 'pointerdown', { ...base(first, 1), button: 0 }));
  run.sent.push(first);
  await frame();
  for (let i = 1; i < pts.length; i += per) {
    await o.each?.(i);
    const batch = pts.slice(i, i + per);
    const last = batch[batch.length - 1]!;
    const at = now();
    const el = reach(last, at);
    const x = o.extra?.(i);
    for (const b of x?.before ?? [])
      stamped(at, () => {
        if (b === 'touchstart' || b === 'touchmove') touch(el, b, last);
        else if (b === 'hover') fire(el, 'pointermove', base(last, 0));
        else if (b === 'pointerdown') fire(el, 'pointerdown', { ...base(last, 1), button: 0 });
        else fire(el, b, { ...base(last, 0), relatedTarget: null });
      });
    const step = 1000 / 240;
    const list = batch.map((q, k) => {
      const c = new PointerEvent('pointermove', base(q, 1));
      Object.defineProperty(c, 'timeStamp', {
        value: at - step * (batch.length - 1 - k) - performance.timeOrigin,
      });
      return c;
    });
    stamped(at, () => {
      const e = new PointerEvent('pointermove', {
        ...base(last, 1),
        coalescedEvents: list,
        bubbles: true,
        cancelable: true,
        composed: true,
      } as PointerEventInit);
      if (x?.predicted) {
        const pred = x.predicted.map((q) => new PointerEvent('pointermove', base(q, 1)));
        Object.defineProperty(e, 'getPredictedEvents', { value: () => pred });
      }
      send(el, e);
    });
    run.sent.push(...batch);
    await frame();
  }
  const end = pts[pts.length - 1]!;
  const t1 = now();
  // An element the page took out hears nothing: the lift goes to what is under the tip now.
  const u = under as Element | null;
  const last = u?.isConnected ? u : targetAt(end.x, end.y);
  stamped(t1, () =>
    fire(last, o.end === 'cancel' ? 'pointercancel' : 'pointerup', { ...base(end, 0), button: 0 }),
  );
  for (const a of o.after ?? [])
    stamped(t1, () => {
      if (a === 'blur') send(window, new FocusEvent('blur'));
      else if (a === 'pagehide') send(window, new PageTransitionEvent('pagehide', { persisted: true }));
      else fire(last, a, base(end, 0));
    });
  lastInput = t1;
  return run;
}

/**
 * One mouse or pen event at a client point: real in Chromium, synthetic elsewhere. `gap` puts
 * it that many ms after the last event on the input clock (see above). Without it the event
 * has the real time. A mouse outside Chromium goes through Playwright and always has the real time.
 */
export async function mouseInput(
  type: MouseType,
  x: number,
  y: number,
  kind: Kind,
  o: { down?: boolean; force?: number; modifiers?: number; gap?: number } = {},
): Promise<void> {
  if (!isChromium && kind === 'mouse') {
    await commands.realMouse(type, x, y, o.modifiers ?? 0);
    stamp();
    return;
  }
  const at = stamp(o.gap);
  if (!isChromium) {
    stamped(at, () => synthMouse(type, x, y, kind, o));
    await tick();
    return;
  }
  const p: Record<string, unknown> = {
    type,
    x,
    y,
    pointerType: kind,
    modifiers: o.modifiers ?? 0,
    timestamp: at / 1000,
  };
  if (type !== 'mouseMoved') {
    p.button = 'left';
    p.clickCount = 1;
  } else if (o.down) {
    p.button = 'left';
    p.buttons = 1;
  }
  if (o.force !== undefined) p.force = o.force;
  await session().send('Input.dispatchMouseEvent', p);
}

export type TouchPoint = { x: number; y: number; id: number };
export type TouchType = 'touchStart' | 'touchMove' | 'touchEnd';
const fingers = new Map<number, { target: Element; x: number; y: number }>();

function touchEvent(type: string, el: Element, changed: TouchPoint[]): void {
  // WebKit on the Mac and Firefox without touch have no Touch constructor.
  if (typeof Touch !== 'function' || typeof TouchEvent !== 'function') return;
  try {
    const mk = (p: TouchPoint) =>
      new Touch({ identifier: p.id, target: fingers.get(p.id)?.target ?? el, clientX: p.x, clientY: p.y });
    const all = [...fingers.entries()].map(([id, f]) => mk({ id, x: f.x, y: f.y }));
    send(
      el,
      new TouchEvent(type, {
        touches: all,
        targetTouches: all,
        changedTouches: changed.map(mk),
        bubbles: true,
        cancelable: true,
        composed: true,
      }),
    );
  } catch {
    // No touch events in this engine. Pointer events carry the gesture.
  }
}

function touchInit(p: TouchPoint, held: boolean): PointerEventInit {
  return {
    pointerType: 'touch',
    pointerId: 100 + p.id,
    isPrimary: p.id === [...fingers.keys()][0],
    clientX: p.x,
    clientY: p.y,
    pressure: held ? 0.5 : 0,
    button: 0,
    buttons: held ? 1 : 0,
    width: 10,
    height: 10,
    view: window,
  };
}

/** Synthetic touch input with CDP's meaning: the points listed are the fingers on the screen. */
function synthTouch(type: 'touchStart' | 'touchMove' | 'touchEnd', points: TouchPoint[]): void {
  if (type === 'touchStart') {
    for (const p of points) {
      if (fingers.has(p.id)) continue;
      const el = targetAt(p.x, p.y);
      fingers.set(p.id, { target: el, x: p.x, y: p.y });
      const init = touchInit(p, true);
      over('touch', el, init);
      fire(el, 'pointerdown', init);
      touchEvent('touchstart', el, [p]);
    }
  } else if (type === 'touchMove') {
    const moved: TouchPoint[] = [];
    for (const p of points) {
      const f = fingers.get(p.id);
      if (!f || (f.x === p.x && f.y === p.y)) continue;
      f.x = p.x;
      f.y = p.y;
      moved.push(p);
      fire(f.target, 'pointermove', { ...touchInit(p, true), button: -1 });
    }
    const first = moved[0];
    if (first) touchEvent('touchmove', fingers.get(first.id)!.target, moved);
  } else {
    const keep = new Set(points.map((p) => p.id));
    for (const [id, f] of [...fingers]) {
      if (keep.has(id)) continue;
      const p = { id, x: f.x, y: f.y };
      fire(f.target, 'pointerup', touchInit(p, false));
      fingers.delete(id);
      touchEvent('touchend', f.target, [p]);
    }
    hovered.delete('touch');
  }
}

/**
 * One touch event, CDP style: real in Chromium, synthetic pointer and touch events elsewhere.
 * `gap` is as for mouseInput. A gesture the browser itself must read (a scroll, two fingers,
 * a tap) goes through touchGesture, which a busy machine cannot turn into a long press.
 */
export async function touchInput(type: TouchType, touchPoints: TouchPoint[], gap?: number): Promise<void> {
  const at = stamp(gap);
  if (!isChromium) {
    stamped(at, () => synthTouch(type, touchPoints));
    await tick();
    return;
  }
  await session().send('Input.dispatchTouchEvent', { type, touchPoints, timestamp: at / 1000 });
}

/** One step of a touch gesture: the fingers on the screen, `gap` ms after the step before (STEP_MS when left out). */
export interface TouchStep {
  type: TouchType;
  points: TouchPoint[];
  gap?: number;
}

/** A finger this far from where it landed has left the browser's slop: the gesture is a move, not a press. */
const HEAD_PX = 24;

/**
 * A touch gesture, step by step on the input clock. The browser reads a gesture from real
 * time too: a finger that lands and waits half a second is a long press, and a long press
 * scrolls nothing. Sent event by event, each with a round trip, a busy machine put that wait
 * between the touch and its first move. So the head of the gesture goes to Chromium at once:
 * the touch and every step up to the first one that takes a finger HEAD_PX from where it
 * landed, or the whole gesture when no finger gets that far (a tap). Their times are dated back
 * from now by their gaps. The steps after that go one by one, each after a real wait of its
 * gap and stamped that gap after the one before. Once the fingers move, a wait between two
 * steps changes nothing: a slow machine only makes the gesture slower.
 * (All of a long gesture at once is no way out: dated back, its touch is a long press before
 * its first move is read, dated ahead, the browser holds the scroll back, and two fingers
 * whose moves come in one piece do not scroll at all.)
 * Other engines get the synthetic events touchInput makes, with the same times.
 */
export async function touchGesture(steps: TouchStep[]): Promise<void> {
  const landed = new Map<number, TouchPoint>();
  let head = steps.length;
  for (let i = 0; i < steps.length && head === steps.length; i++) {
    for (const p of steps[i]!.points) {
      const o = landed.get(p.id);
      if (!o) landed.set(p.id, p);
      else if (Math.hypot(p.x - o.x, p.y - o.y) >= HEAD_PX) head = i + 1;
    }
  }
  const gap = (i: number): number => (i ? (steps[i]!.gap ?? STEP_MS) : 0);
  const send = async (batch: { type: TouchType; touchPoints: TouchPoint[]; at: number }[]): Promise<void> => {
    if (isChromium) {
      await commands.touches(
        batch.map((s) => ({ type: s.type, touchPoints: s.touchPoints, timestamp: s.at / 1000 })),
      );
      return;
    }
    for (const s of batch) {
      stamped(s.at, () => synthTouch(s.type, s.touchPoints));
      await tick();
    }
  };
  // The head ends now, so it starts a little in the past, but after the last event made.
  let span = 0;
  for (let i = 1; i < head; i++) span += gap(i);
  const short = lastInput + 1 - (Date.now() - span);
  if (short > 0) await new Promise((r) => setTimeout(r, short));
  let at = Date.now() - span;
  const first = steps.slice(0, head).map((s, i) => {
    at += gap(i);
    return { type: s.type, touchPoints: s.points, at };
  });
  lastInput = at;
  await send(first);
  for (let i = head; i < steps.length; i++) {
    // The real wait keeps the input clock from running ahead of the real one.
    await new Promise((r) => setTimeout(r, gap(i)));
    await send([{ type: steps[i]!.type, touchPoints: steps[i]!.points, at: stamp(gap(i)) }]);
  }
}

/**
 * Fingers moving together along paths of the same length, as one gesture: moves 16 ms apart,
 * then a rest before the lift, so the page does not coast after it. Finger ids count from 1.
 */
export function swipeAlong(paths: [number, number][][]): Promise<void> {
  const at = (i: number): TouchPoint[] => paths.map((p, f) => ({ x: p[i]![0], y: p[i]![1], id: f + 1 }));
  const steps: TouchStep[] = [{ type: 'touchStart', points: at(0) }];
  for (let i = 1; i < paths[0]!.length; i++) steps.push({ type: 'touchMove', points: at(i), gap: 16 });
  steps.push({ type: 'touchEnd', points: [], gap: REST_MS });
  return touchGesture(steps);
}

export interface FakeTouch {
  identifier: number;
  target: EventTarget;
  clientX: number;
  clientY: number;
  /** iPad Safari: 'stylus' for the Pencil, 'direct' for a finger. */
  touchType: 'stylus' | 'direct';
  force?: number;
}

/**
 * A cancelable touch event carrying the given touches, as iPad Safari would deliver it.
 * Uses TouchEvent where the engine can build one. WebKit on the Mac and Firefox cannot,
 * so there it is a plain Event with the touch lists set on it, which is all capture reads.
 */
export function touchEventOf(type: string, changed: FakeTouch[], all: FakeTouch[] = changed): Event {
  const lists = { changedTouches: changed, touches: all, targetTouches: all };
  let e: Event | null = null;
  if (typeof Touch === 'function' && typeof TouchEvent === 'function') {
    try {
      const mk = (t: FakeTouch) => {
        const real = new Touch({
          identifier: t.identifier,
          target: t.target,
          clientX: t.clientX,
          clientY: t.clientY,
          force: t.force ?? 0,
        });
        // Only Safari has touchType, so it is added by hand.
        Object.defineProperty(real, 'touchType', { value: t.touchType });
        return real;
      };
      e = new TouchEvent(type, {
        changedTouches: changed.map(mk),
        touches: all.map(mk),
        targetTouches: all.map(mk),
        bubbles: true,
        cancelable: true,
        composed: true,
      });
    } catch {
      e = null;
    }
  }
  if (!e) {
    e = new Event(type, { bubbles: true, cancelable: true, composed: true });
    for (const [k, v] of Object.entries(lists)) Object.defineProperty(e, k, { value: v });
  }
  made.add(e);
  return e;
}

/** Touch emulation, so Chromium sends touch events. Other engines get synthetic ones anyway. */
export async function touchEmulation(on: boolean): Promise<void> {
  if (!isChromium) return;
  await session().send(
    'Emulation.setTouchEmulationEnabled',
    on ? { enabled: true, maxTouchPoints: 5 } : { enabled: false },
  );
}
