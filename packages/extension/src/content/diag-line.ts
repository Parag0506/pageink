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
import { NAME } from 'pageink-core/brand';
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
}

/** A stroke as one short item of the line. */
export function strokeText(s: Stroke, i: number): string {
  const p = (v: number) => v.toFixed(2).replace(/^0/, '');
  return (
    `${i + 1}) ${s.type} ev${s.events}/${s.samples} kept${s.kept} p${p(s.pmin)}-${p(s.pmax)} zero${s.zeros} ` +
    `gap${Math.round(s.gap)}ms out${s.outs} cancel${s.cancels} lost${s.lost} parts${s.parts} page${s.page} pass${s.passes}`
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
  /** The stroke of the first pointer, while it is down. */
  stroke: Stroke & { id: number; down: boolean; last: number };
}

const yes = (b: boolean | null) => (b === null ? '?' : b ? 'on' : 'off');

/**
 * Starts the line in the top frame. Hooks attachShadow first, so it can find the live canvas in
 * the viewer's closed shadow root when the viewer makes it.
 */
export function startLine(win: Window, api: Api, build: string, topOnly = true): DiagLine | undefined {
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
  const root = host.attachShadow({ mode: 'closed' });
  const box = doc.createElement('div');
  // Not hidden from accessibility: the simulator test reads it the way it reads the test pages.
  box.style.cssText =
    'position:fixed;left:0;right:0;top:env(safe-area-inset-top,0);z-index:2147483647;pointer-events:none;' +
    'font:11px/14px ui-monospace,Menlo,monospace;color:#111;background:rgba(255,246,200,.94);' +
    'padding:2px 6px;border-bottom:1px solid #c9b25a;white-space:normal;word-break:break-word;';
  root.append(box);
  const mount = () => {
    if (!host.isConnected) (doc.documentElement ?? doc).append(host);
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
      if (s.last) s.gap = Math.max(s.gap, q.timeStamp - s.last);
      s.last = q.timeStamp;
      if (p.type === 'pointerup' || p.type === 'pointercancel') continue;
      s.pmin = Math.min(s.pmin, q.pressure);
      s.pmax = Math.max(s.pmax, q.pressure);
      if (!q.pressure) s.zeros++;
    }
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
    const recs = records.filter((r) => r.where === 'page' && r.t0 >= g.t0 - 20 && r.t0 <= t1 + 5);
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
