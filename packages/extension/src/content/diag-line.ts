/**
 * The diagnostics line for the device check. Only a build made with INK_DIAG_ORIGIN set carries
 * this file (build/targets.ts): every other build compiles it out, and test/diag.test.ts checks
 * that no trace of it is left in them.
 *
 * One fixed line at the top of every page says what decides who writes, and what the last five
 * touches did: the version and the commit of the build, the saved touchDraw, penNeedsToggle and
 * stylusSeen, whether Draw is on, and for each touch its pointerType, its Touch.touchType, and
 * whether it ended as ink or as a scroll, and why. The person reads it off the iPad's screen or
 * takes a screenshot. It takes no pointer events, so it is never in the way.
 *
 * For a Pencil stroke it also checks, while the stroke is drawn, whether the live ink is under
 * the tip: a few frames after each move it reads the live canvas's pixels where the event says
 * the tip is.
 *
 * For the last three strokes it says what the browser sent and what PageInk made of it, so a
 * picture of the line tells a pen that skips from a product that breaks strokes (Stroke). These
 * are kept in the extension's storage, so they are still on the line after the page loads again. The page is read only from events the browser sent. Nothing leaves the device by
 * this route: on the check page the line hands each touch to the page, which decides what to send.
 */
import { NAME, OURS } from 'pageink-core/brand';
import { CFG_KEY } from 'pageink-core/hash';
import type { InkState } from 'pageink-core/types';
import type { Api } from '../api';
import type { DiagRecord } from './diag';
import { diagOf } from './modules';

/** Tag on messages to the check page, as in diag.ts. */
const DIAG_TAG = 'ink-diag';
/** How many touches the line shows. */
const SHOW = 5;
/** After the last finger lifts, how long a gesture may still scroll, zoom or send its record. */
const SETTLE_MS = 450;
/** Half the side of the square read around the tip, in CSS pixels. */
const TIP_PX = 5;
/** How many strokes the line describes in full, and the storage key that keeps them. */
const STROKES = 3;
export const STROKES_KEY = 'diag:strokes';
/** Frames read after a pen's lift for the hand-over from the wet ink to the note: under SETTLE_MS. */
const HAND_FRAMES = 20;
/** How far round the stroke's own box the hand-over looks, CSS px. */
const HAND_PAD = 40;

export interface Gesture {
  /** Pointer types in the order they came, such as ["pen"] or ["touch", "touch"]. */
  pointers: string[];
  /** Touch.touchType of the touches in it: stylus, direct, or none when no touch event came. */
  touchType: string;
  /** ink, scroll, zoom, tap, cancel, skip or none. */
  ended: string;
  why: string;
  /** For a Pencil stroke: frames read while it was drawn, and how many had ink under the tip. */
  tip?: { read: number; under: number };
  /** Draw as the line knew it when the touch ended. Null before the viewer said. */
  draw: boolean | null;
  /** The page's zoom at the start and at the end. */
  zoom: [number, number];
  scrolled: number;
  t0: number;
  t1: number;
  at: number;
}

/**
 * One stroke from pointerdown to pointerup of its first pointer, as the browser sent it and as
 * PageInk wrote it. A pen that skips shows as zero pressure samples or long gaps between events
 * with one part; PageInk breaking a stroke shows as more than one part for one press.
 */
export interface Stroke {
  /** The pointerType. */
  type: string;
  /** Pointer events (down, moves, up), and the samples they carried with coalesced ones. */
  events: number;
  samples: number;
  /** Points kept in the strokes PageInk wrote for it. */
  kept: number;
  /** Lowest and highest pressure while down, and how many samples said 0. */
  pmin: number;
  pmax: number;
  zeros: number;
  /** Longest time between two samples, in ms. */
  gap: number;
  /** pointerout events while down, pointercancel, and lostpointercapture. */
  outs: number;
  cancels: number;
  lost: number;
  /** Strokes PageInk wrote for this one press: 1 when it stayed whole, 0 when nothing was ink. */
  parts: number;
  /** Changes to the page's content while down, and placing passes. */
  page: number;
  passes: number;
  /**
   * After the lift, frames read (HAND_FRAMES at most) for the hand-over from the wet ink to the
   * note: frames that showed both, the largest distance between their boxes in CSS px, the page's
   * zoom, and the most drawn paths any one note had round the stroke. One stroke shown twice reads
   * as an offset of more than 1 or as paths2. Missing in records kept by an older build.
   */
  both?: number;
  off?: number;
  zoom?: number;
  paths?: number;
}

/** A stroke as one short item of the line. */
export function strokeText(s: Stroke, i: number): string {
  const p = (v: number) => v.toFixed(2).replace(/^0/, '');
  return (
    `${i + 1}) ${s.type} ev${s.events}/${s.samples} kept${s.kept} p${p(s.pmin)}-${p(s.pmax)} zero${s.zeros} ` +
    `gap${Math.round(s.gap)}ms out${s.outs} cancel${s.cancels} lost${s.lost} parts${s.parts} page${s.page} pass${s.passes}` +
    (s.both === undefined ? '' : ` wet${s.both}f off${s.off} z${s.zoom} paths${s.paths}`)
  );
}

export interface LineState {
  version: string;
  build: string;
  touchDraw: string;
  penNeedsToggle: boolean;
  stylusSeen: boolean;
  draw: boolean | null;
  fingers: boolean | null;
  zoom: number;
}

/** What the viewer tells the line. Kept in the content script world, as the stub and the viewer share it. */
export interface DiagLine {
  state(s: InkState): void;
  record(r: DiagRecord): void;
  /** The latest placing decisions (diag-place.ts). */
  place(text: string): void;
  /** A placing pass ran (diag-place.ts). */
  pass(): void;
  /** The line as shown now. */
  text(): string;
}

interface Open {
  pointers: Map<number, string>;
  order: string[];
  touchTypes: Set<string>;
  t0: number;
  zoom0: number;
  scroll0: string;
  cancelled: boolean;
  lastUp: number;
  tip: { read: number; under: number };
  moves: number;
  /** Where the stroke's samples went on the screen, client px. */
  box: { l: number; t: number; r: number; b: number } | null;
  /** The stroke of the first pointer, while it is down. */
  stroke: Stroke & { id: number; down: boolean; last: number };
}

const yes = (b: boolean | null) => (b === null ? '?' : b ? 'on' : 'off');

/**
 * Starts the line in the top frame. The PDF viewer asks for it in the top layer, above its bar. Hooks attachShadow first, so it can find the live canvas in
 * the viewer's closed shadow root when the viewer makes it.
 */
export function startLine(
  win: Window,
  api: Api,
  build: string,
  topOnly = true,
  topLayer = false,
): DiagLine | undefined {
  if (topOnly && win !== win.top) return undefined;
  const doc = win.document;
  let layer: ShadowRoot | null = null;
  const El = (win as Window & typeof globalThis).Element;
  const attach = El.prototype.attachShadow;
  El.prototype.attachShadow = function (this: Element, init: ShadowRootInit): ShadowRoot {
    const r = attach.call(this, init);
    if (this.localName === 'ink-layer') layer = r;
    return r;
  };

  const st: LineState = {
    version: api.runtime.getManifest().version,
    build,
    touchDraw: 'unset',
    penNeedsToggle: false,
    stylusSeen: false,
    draw: null,
    fingers: null,
    zoom: 1,
  };
  const done: Gesture[] = [];
  /** The last strokes, newest last. */
  let strokes: Stroke[] = [];
  let placeText = '';
  const records: DiagRecord[] = [];
  let open: Open | null = null;
  /** Touch types of a touchstart that came before its pointerdown. */
  let early: { t: number; kinds: string[] } | null = null;

  const vv = win.visualViewport;
  const zoom = () => Math.round((vv?.scale ?? 1) * 100) / 100;
  const view = () =>
    `${Math.round(win.scrollX)},${Math.round(win.scrollY)},${Math.round(vv?.offsetLeft ?? 0)},${Math.round(vv?.offsetTop ?? 0)}`;
  const onCheck = win.location.origin === __INK_DIAG_ORIGIN__;
  const post = (kind: string, data: Record<string, unknown>) => {
    if (onCheck) win.postMessage({ [DIAG_TAG]: kind, ...data }, __INK_DIAG_ORIGIN__);
  };

  // ---- the line ------------------------------------------------------------------

  const host = doc.createElement('ink-diag-line');
  host.setAttribute(OURS, '');
  const root = host.attachShadow({ mode: 'closed' });
  const box = doc.createElement('div');
  // Not hidden from accessibility: the simulator test reads it the way it reads the test pages.
  box.style.cssText =
    'position:fixed;left:0;right:0;top:env(safe-area-inset-top,0);z-index:2147483647;pointer-events:none;' +
    'font:11px/14px ui-monospace,Menlo,monospace;color:#111;background:rgba(255,246,200,.94);' +
    'padding:2px 6px;border-bottom:1px solid #c9b25a;white-space:normal;word-break:break-word;';
  root.append(box);
  const mount = () => {
    if (host.isConnected) return;
    (doc.documentElement ?? doc).append(host);
    // The PDF viewer keeps its bar in the top layer: the line goes there too, above it.
    if (!topLayer) return;
    try {
      host.popover = 'manual';
      host.showPopover();
    } catch {
      // No top layer: the line stays a fixed element.
    }
  };

  // ---- what changes while a pointer is down ------------------------------------------

  /** Changes to the page's own content, counted only while a gesture is open. PageInk's are left out. */
  const ours = (n: Node | null) => !!n && n.nodeType === 1 && (n as Element).localName.startsWith('ink-');
  const MO = (win as Window & typeof globalThis).MutationObserver;
  const changed = (list: MutationRecord[], g: Open | null) => {
    if (g) for (const m of list) if (!ours(m.target) && ![...m.addedNodes].some(ours)) g.stroke.page++;
  };
  const watch = MO ? new MO((list) => changed(list, open?.stroke.down ? open : null)) : null;

  const describe = (g: Gesture, i: number): string => {
    const tip = g.tip?.read ? `, tip ${g.tip.under}/${g.tip.read}` : '';
    return `${i + 1}) ${g.pointers.join('+')}/${g.touchType} ${g.ended}: ${g.why}${tip}`;
  };
  const render = () => {
    st.zoom = zoom();
    const head =
      `${NAME} ${st.version} ${st.build} | saved touchDraw=${st.touchDraw} penNeedsToggle=${yes(st.penNeedsToggle)} ` +
      `stylusSeen=${yes(st.stylusSeen)} | Draw ${yes(st.draw)}, fingers ${st.fingers === null ? '?' : st.fingers ? 'write' : 'scroll'}, zoom ${st.zoom}`;
    const last = done.slice(-SHOW).reverse().map(describe);
    const placing = placeText ? ` | ${placeText}` : '';
    const lines = strokes.slice(-STROKES).reverse().map(strokeText);
    const said = lines.length ? ` | strokes: ${lines.join(' | ')}` : '';
    box.textContent = `${head} | ${last.length ? last.join(' | ') : 'no touches yet'}${said}${placing}`;
    mount();
    post('line', { state: { ...st }, gestures: done.slice(-SHOW), strokes: strokes.slice(-STROKES) });
  };

  // ---- the saved settings ----------------------------------------------------------

  const readCfg = (c: unknown) => {
    const o = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
    st.touchDraw = typeof o.touchDraw === 'string' ? o.touchDraw : 'unset';
    st.penNeedsToggle = o.penNeedsToggle === true;
    st.stylusSeen = o.stylusSeen === true;
  };
  void api.storage.local.get([CFG_KEY, STROKES_KEY]).then(
    (r) => {
      readCfg(r[CFG_KEY]);
      // Strokes kept from before this load come first, then any made since it.
      const kept = r[STROKES_KEY];
      if (Array.isArray(kept)) strokes = [...(kept as Stroke[]), ...strokes].slice(-STROKES);
      render();
    },
    () => {},
  );
  api.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !(CFG_KEY in changes)) return;
    readCfg(changes[CFG_KEY]?.newValue);
    render();
  });

  // ---- the live ink under the tip ----------------------------------------------------

  /** Whether the live canvas has ink within TIP_PX of a point in the coordinates of the event. */
  function inkAt(x: number, y: number): boolean | null {
    const c = layer?.querySelector('canvas');
    if (!c?.width || !c.height) return null;
    const r = c.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const kx = c.width / r.width;
    const ky = c.height / r.height;
    const px = Math.round((x - r.left - TIP_PX) * kx);
    const py = Math.round((y - r.top - TIP_PX) * ky);
    const w = Math.max(1, Math.round(2 * TIP_PX * kx));
    const h = Math.max(1, Math.round(2 * TIP_PX * ky));
    if (px + w <= 0 || py + h <= 0 || px >= c.width || py >= c.height) return false;
    try {
      const data = c.getContext('2d')?.getImageData(Math.max(0, px), Math.max(0, py), w, h).data;
      if (!data) return null;
      for (let i = 3; i < data.length; i += 4) if (data[i]! > 0) return true;
      return false;
    } catch {
      return null;
    }
  }

  // ---- the touches -------------------------------------------------------------------

  const begin = (t: number): Open => ({
    pointers: new Map(),
    order: [],
    touchTypes: new Set(),
    t0: t,
    zoom0: zoom(),
    scroll0: view(),
    cancelled: false,
    lastUp: 0,
    tip: { read: 0, under: 0 },
    moves: 0,
    box: null,
    stroke: {
      id: -1,
      down: false,
      last: 0,
      type: '',
      events: 0,
      samples: 0,
      kept: 0,
      pmin: 1,
      pmax: 0,
      zeros: 0,
      gap: 0,
      outs: 0,
      cancels: 0,
      lost: 0,
      parts: 0,
      page: 0,
      passes: 0,
    },
  });

  /** The samples of one pointer event, coalesced ones included, into the open stroke. */
  function sample(g: Open, p: PointerEvent): void {
    const s = g.stroke;
    s.events++;
    let list: PointerEvent[] = [];
    try {
      list = p.type === 'pointermove' ? (p.getCoalescedEvents?.() ?? []) : [];
    } catch {}
    // A lift says pressure 0 by rule, so only its time counts.
    for (const q of list.length ? list : [p]) {
      s.samples++;
      const b = g.box;
      g.box = b
        ? {
            l: Math.min(b.l, q.clientX),
            t: Math.min(b.t, q.clientY),
            r: Math.max(b.r, q.clientX),
            b: Math.max(b.b, q.clientY),
          }
        : { l: q.clientX, t: q.clientY, r: q.clientX, b: q.clientY };
      if (s.last) s.gap = Math.max(s.gap, q.timeStamp - s.last);
      s.last = q.timeStamp;
      if (p.type === 'pointerup' || p.type === 'pointercancel') continue;
      s.pmin = Math.min(s.pmin, q.pressure);
      s.pmax = Math.max(s.pmax, q.pressure);
      if (!q.pressure) s.zeros++;
    }
  }

  // ---- the hand-over from the wet ink to the note ----------------------------------------

  type Box = { l: number; t: number; r: number; b: number };
  const meets = (a: Box, b: Box) => a.l <= b.r && b.l <= a.r && a.t <= b.b && b.t <= a.b;
  const join = (a: Box | null, b: Box): Box =>
    a ? { l: Math.min(a.l, b.l), t: Math.min(a.t, b.t), r: Math.max(a.r, b.r), b: Math.max(a.b, b.b) } : b;

  /** The box of the wet ink inside `near`, client px, read from the live canvas's pixels there. */
  function wetIn(near: Box): Box | null {
    const c = layer?.querySelector('canvas');
    if (!c?.width || !c.height) return null;
    const r = c.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const kx = c.width / r.width;
    const ky = c.height / r.height;
    const x0 = Math.max(0, Math.floor((near.l - r.left) * kx));
    const y0 = Math.max(0, Math.floor((near.t - r.top) * ky));
    const x1 = Math.min(c.width, Math.ceil((near.r - r.left) * kx));
    const y1 = Math.min(c.height, Math.ceil((near.b - r.top) * ky));
    if (x1 <= x0 || y1 <= y0) return null;
    let d: Uint8ClampedArray | undefined;
    try {
      d = c.getContext('2d')?.getImageData(x0, y0, x1 - x0, y1 - y0).data;
    } catch {
      return null;
    }
    if (!d) return null;
    const w = x1 - x0;
    let out: Box | null = null;
    for (let i = 3; i < d.length; i += 4) {
      if (d[i]! < 64) continue;
      const x = ((i - 3) / 4) % w;
      const y = Math.floor((i - 3) / 4 / w);
      out = join(out, {
        l: r.left + (x0 + x) / kx,
        t: r.top + (y0 + y) / ky,
        r: r.left + (x0 + x + 1) / kx,
        b: r.top + (y0 + y + 1) / ky,
      });
    }
    return out;
  }

  /**
   * For HAND_FRAMES frames after a pen's lift: whether the wet ink and the drawn note show
   * together round the stroke, how far apart, and how many paths each note has there.
   */
  function handOver(g: Open): void {
    const s = g.stroke;
    const b = g.box;
    if (!b) return;
    const near = { l: b.l - HAND_PAD, t: b.t - HAND_PAD, r: b.r + HAND_PAD, b: b.b + HAND_PAD };
    s.both = 0;
    s.off = 0;
    s.paths = 0;
    s.zoom = zoom();
    let n = 0;
    const look = () => {
      const per = new Map<string, number>();
      let ink: Box | null = null;
      for (const p of layer?.querySelectorAll('g[data-note] path') ?? []) {
        const r = p.getBoundingClientRect();
        if (!(r.width > 0 && r.height > 0)) continue;
        const pb = { l: r.left, t: r.top, r: r.right, b: r.bottom };
        if (!meets(pb, near)) continue;
        const id = p.closest('g[data-note]')?.getAttribute('data-note') ?? '';
        per.set(id, (per.get(id) ?? 0) + 1);
        ink = join(ink, pb);
      }
      for (const k of per.values()) s.paths = Math.max(s.paths ?? 0, k);
      const wet = wetIn(near);
      if (wet && ink) {
        s.both = (s.both ?? 0) + 1;
        const d = Math.max(
          Math.abs(wet.l - ink.l),
          Math.abs(wet.t - ink.t),
          Math.abs(wet.r - ink.r),
          Math.abs(wet.b - ink.b),
        );
        s.off = Math.max(s.off ?? 0, Math.round(d * 10) / 10);
      }
      if (++n < HAND_FRAMES) win.requestAnimationFrame(look);
    };
    win.requestAnimationFrame(look);
  }

  function why(g: Open, rec: DiagRecord | undefined, scrolled: boolean): [string, string] {
    const kinds = new Set(g.order);
    const pen = kinds.has('pen');
    const touches = g.order.filter((k) => k === 'touch').length;
    if (rec?.outcome === 'ink') {
      if (rec.pointerType === 'pen') return ['ink', 'a pen writes'];
      if (rec.pointerType === 'touch') return ['ink', 'One finger writes is chosen'];
      return ['ink', 'a mouse writes with Draw on'];
    }
    if (rec?.outcome === 'skip') {
      const r = rec.reason;
      const words =
        r === 'needs-toggle'
          ? 'the pen waits for Draw'
          : r === 'ui'
            ? 'on the bar'
            : r === 'ignored'
              ? 'on a control the page keeps'
              : r === 'off'
                ? 'ink is off for this site'
                : 'a pen button';
      return [scrolled ? 'scroll' : 'skip', words];
    }
    if (rec?.outcome === 'cancel') return ['cancel', 'a second finger or the browser took it'];
    if (rec?.outcome === 'tap') return ['tap', 'left to the page'];
    const moved = zoom() !== g.zoom0 ? 'zoom' : scrolled || g.cancelled ? 'scroll' : 'none';
    if (pen) return [moved, 'no record from capture'];
    if (touches > 1) return [moved, 'two fingers scroll and zoom'];
    if (st.draw === false) return [moved, 'Draw is off'];
    if (st.draw === null) return [moved, 'the tools are not in yet'];
    return [
      moved,
      st.fingers ? 'One finger writes, yet capture took nothing' : 'fingers scroll with Draw on',
    ];
  }

  function finish(g: Open): void {
    const t1 = g.lastUp;
    // The probe of the gesture: the one that started while it was down.
    const recs = records.filter((r) => r.t0 >= g.t0 - 20 && r.t0 <= t1 + 5);
    const rec = recs[recs.length - 1];
    const scrolled = view() !== g.scroll0;
    const [ended, because] = why(g, rec, scrolled);
    const out: Gesture = {
      pointers: g.order,
      touchType: g.touchTypes.size ? [...g.touchTypes].join('+') : 'none',
      ended,
      why: because,
      draw: st.draw,
      zoom: [g.zoom0, zoom()],
      scrolled: scrolled ? 1 : 0,
      t0: Math.round(g.t0),
      t1: Math.round(t1),
      at: Date.now(),
    };
    if (g.order.includes('pen') && ended === 'ink') out.tip = { ...g.tip };
    done.push(out);
    if (done.length > 50) done.shift();
    const { id: _id, down: _down, last: _last, ...s } = g.stroke;
    const ink = recs.filter((r) => r.outcome === 'ink');
    s.parts = ink.length;
    s.kept = ink.reduce((n, r) => n + r.samples, 0);
    if (s.pmin > s.pmax) s.pmin = s.pmax = 0;
    strokes = [...strokes, s].slice(-STROKES);
    void Promise.resolve()
      .then(() => api.storage.local.set({ [STROKES_KEY]: strokes }))
      .catch(() => {});
    post('gesture', { gesture: out });
    render();
  }

  const on = (type: string, fn: (e: Event) => void, target: EventTarget = win) =>
    target.addEventListener(type, fn, { capture: true, passive: true });
  on('pointerdown', (e) => {
    const p = e as PointerEvent;
    if (!open) {
      open = begin(p.timeStamp);
      if (early && p.timeStamp - early.t < 100) for (const k of early.kinds) open.touchTypes.add(k);
      early = null;
    }
    if (!open.pointers.has(p.pointerId)) {
      open.pointers.set(p.pointerId, p.pointerType);
      open.order.push(p.pointerType);
    }
    const s = open.stroke;
    if (s.id < 0) {
      s.id = p.pointerId;
      s.type = p.pointerType;
      s.down = true;
      watch?.observe(doc.documentElement, { childList: true, characterData: true, subtree: true });
      sample(open, p);
    }
  });
  /** The open gesture when this event is its first pointer's, while that is down. */
  const mine = (e: Event): Open | null => {
    const g = open;
    return g?.stroke.down && (e as PointerEvent).pointerId === g.stroke.id ? g : null;
  };
  on('pointerout', (e) => {
    const g = mine(e);
    if (g) g.stroke.outs++;
  });
  on('lostpointercapture', (e) => {
    const g = mine(e);
    if (g) g.stroke.lost++;
  });
  on('pointermove', (e) => {
    const p = e as PointerEvent;
    const g = open;
    const own = mine(e);
    if (own) sample(own, p);
    if (!g || p.pointerType !== 'pen' || !p.buttons) return;
    // Every third move is enough, and a long stroke reads at most 80 frames.
    if (g.moves++ % 3 || g.tip.read >= 80) return;
    const { clientX: x, clientY: y } = p;
    // Two frames on, the live stroke has painted this point.
    win.requestAnimationFrame(() =>
      win.requestAnimationFrame(() => {
        const hit = inkAt(x, y);
        if (hit === null) return;
        g.tip.read++;
        if (hit) g.tip.under++;
      }),
    );
  });
  const up = (e: Event) => {
    const p = e as PointerEvent;
    const g = open;
    if (!g?.pointers.has(p.pointerId)) return;
    if (e.type === 'pointercancel') g.cancelled = true;
    if (mine(e)) {
      sample(g, p);
      if (e.type === 'pointercancel') g.stroke.cancels++;
      g.stroke.down = false;
      if (p.pointerType === 'pen' && e.type === 'pointerup') handOver(g);
      // Changes made before the lift whose records have not been handed over yet.
      if (watch) changed(watch.takeRecords(), g);
      watch?.disconnect();
    }
    g.pointers.delete(p.pointerId);
    g.lastUp = p.timeStamp;
    if (g.pointers.size) return;
    open = null;
    win.setTimeout(() => finish(g), SETTLE_MS);
  };
  on('pointerup', up);
  on('pointercancel', up);
  on('touchstart', (e) => {
    const kinds = Array.from((e as TouchEvent).changedTouches).map(
      (t) => (t as Touch & { touchType?: string }).touchType ?? 'none',
    );
    if (open) for (const k of kinds) open.touchTypes.add(k);
    else early = { t: e.timeStamp, kinds };
  });
  if (vv) {
    on('resize', render, vv);
  }

  // The check page asks again when it loaded after the line first spoke.
  if (onCheck)
    win.addEventListener('message', (e) => {
      if (
        e.origin === __INK_DIAG_ORIGIN__ &&
        (e.data as Record<string, unknown> | null)?.['ink-check'] === 'line'
      )
        render();
    });
  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', render, { once: true });
  else render();

  const line: DiagLine = {
    state(s) {
      if (st.draw === s.draw && st.fingers === !!s.fingers) return;
      st.draw = s.draw;
      st.fingers = !!s.fingers;
      render();
    },
    record(r) {
      records.push(r);
      if (records.length > 50) records.shift();
    },
    place(text) {
      placeText = text;
      render();
    },
    pass() {
      if (open?.stroke.down) open.stroke.passes++;
    },
    text: () => box.textContent ?? '',
  };
  diagOf().line = line;
  return line;
}
