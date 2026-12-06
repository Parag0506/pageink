/**
 * The view chunk. It loads the page record and paints it. Drawing tools arrive
 * later through a dynamic import (CONTRACT 3, DESIGN 5 promise 1), so this file
 * imports concrete files and never the capture, ui or notes folders, nor the
 * describe half of anchor.
 */
import { pageIdentity } from '../anchor/identity';
import { createResolver, useFuzzy } from '../anchor/resolve';
import { LAYER_TAG } from '../brand';
import { CFG_KEY, hashKey, pageKeyOf } from '../hash';
import { createPlacer } from '../place/placer';
import { createLayer, type InkLayer } from '../render/layer';
import { merge } from '../store/merge';
import { applyPatch, emptyRecord, showsInk } from '../store/patch';
import { BadRecordError, viewStore } from '../store/store';
import type {
  Anchor,
  AnchorContext,
  AttachTools,
  CreateViewer,
  InkConfig,
  InkState,
  InkWarning,
  Layer,
  Note,
  PageIdentity,
  PageRecord,
  Placed,
  Placer,
  Point,
  TrayItem,
  Viewer,
  ViewerInternals,
  ViewerOptions,
} from '../types';
import { fingersDraw } from './fingers';
import { memoryOverKV } from './memkv';

/** Shown in the bar while ink is kept in memory only. */
export const SAVE_WARN = 'Not saved yet. Your ink stays on this page and is saved on your next change.';
export const FULL_WARN =
  'Not saved: storage is full. Delete notes you no longer need in the settings, then write again.';
/** Shown only when the stored record is from a newer version of the format. */
export const RECORD_WARN =
  'Not saved: this page has ink from a newer version. Update the extension to save here.';
/** Shown when draw mode comes back on by itself at a site where the reader left it on. */
export const DRAW_TIP = 'Draw mode is on for this site. Press Esc or Draw to stop.';
/**
 * Shown instead on a phone or a tablet where the reader chose "One finger writes". There draw
 * mode makes that finger write, not scroll, so it comes back only when the reader taps Draw.
 */
export const DRAW_OFFER = 'You left Draw on at this site. Tap Draw to write with a finger.';
/** Shown on a phone or a tablet when draw mode comes back on and fingers scroll. Ends as ui.ts OFFER. */
export const DRAW_TIP_SCROLL =
  'Draw is on for this site. Fingers scroll. Tap the finger on the bar to write with one.';

/**
 * True when the part of the page a note was written in is gone. That part is the first of its
 * references, the page's own element nearest to it, and the element with a stable id round its
 * anchor: for a note on a box, the page's own part round the box; for one on words, the element
 * round those words, unless they are live text, which a script keeps changing, or the note keeps
 * its place in the flow (references with `k`): its anchor may be on content that is not the page's
 * own, as a player's title, and an id in its path may be a slot's. Either one no longer in the
 * document says so. Late or changing content leaves both there.
 */
export function sectionGone(doc: Document, a: Anchor): boolean {
  const b = a.box;
  const id = b ? b.up[b.n]?.id : a.live || a.refs?.some((f) => f.k) ? 0 : /^#([\w-]+)/.exec(a.path.css)?.[1];
  return (!!id && !doc.getElementById(id)) || (!!a.refs?.[0] && !doc.querySelector(a.refs[0].css));
}

/**
 * True when the browser has translated the page. Chromium marks <html> with a class.
 * Chromium, Firefox (123 and later) and Safari change an existing `lang` on <html>, so a
 * `lang` that differs from the one the page had at load counts too. Edge marks the
 * translated text with its own attributes. A page with no `lang` that Firefox or Safari
 * translates shows no sign we can read.
 */
export function isTranslated(doc: Document, lang0: string): boolean {
  const html = doc.documentElement;
  if (html.classList.contains('translated-ltr') || html.classList.contains('translated-rtl')) return true;
  const lang = html.getAttribute('lang') ?? '';
  if (lang0 && lang && lang.toLowerCase() !== lang0.toLowerCase()) return true;
  return !!doc.querySelector('[_msttexthash]');
}

/** True when the screen takes touch: an iPad, a phone, a laptop with a touch screen. */
export function hasTouchScreen(win: Window): boolean {
  try {
    return (win.navigator.maxTouchPoints ?? 0) > 0 || !!win.matchMedia?.('(any-pointer: coarse)').matches;
  } catch {
    return false;
  }
}

/**
 * True on a phone or a tablet, where a finger is how the page is scrolled: the main pointer is
 * coarse, or the platform is one, whatever pointer is attached. An iPad with a trackpad or a mouse
 * may report a fine main pointer, and it is still a tablet. Read from the browser alone, with no
 * network and no permission:
 * - iPhone, iPad or iPod in the platform or the user agent;
 * - Safari on an iPad, which names itself a Mac but has more than one touch point, as no Mac has;
 * - Android, in userAgentData or the user agent.
 * A laptop with a touch screen, Windows or ChromeOS, has a mouse or a trackpad as its main pointer
 * and is none of these.
 */
export function touchFirst(win: Window): boolean {
  try {
    if (win.matchMedia?.('(pointer: coarse)').matches) return true;
    const nav = win.navigator as Navigator & { userAgentData?: { mobile?: boolean; platform?: string } };
    const ua = nav.userAgent ?? '';
    const platform = nav.platform ?? '';
    if (/iPhone|iPad|iPod/.test(platform) || /iPhone|iPad|iPod/.test(ua)) return true;
    if (/^Mac/.test(platform) && (nav.maxTouchPoints ?? 0) > 1) return true;
    const data = nav.userAgentData;
    if (data?.mobile || data?.platform === 'Android' || /Android/.test(ua)) return true;
    return false;
  } catch {
    return false;
  }
}

/** True for a write that failed because storage is full. Browsers word this differently. */
export const isQuotaError = (err: unknown): boolean => {
  const e = err as { name?: string; message?: string } | null;
  const text = `${e?.name ?? ''} ${e?.message ?? String(err)}`;
  // QUOTA_BYTES and NS_ERROR_DOM_QUOTA_REACHED are matched by "quota", case ignored.
  return /quota|storage is full|disk is full/i.test(text);
};
/** The page counts as settled after its load event and this long without DOM changes. */
export const QUIET_MS = 1000;
/**
 * A page that never goes quiet, with a clock, a ticker or a live feed, or never fires its load
 * event, counts as settled this long after notes went missing. Otherwise its moved notes would
 * show no badge and no marker at all.
 */
export const SETTLE_MAX_MS = 4000;

type Tools = ReturnType<AttachTools>;

/** What the quiet handle waits on: the load event, then an idle slice. */
interface HandleWait {
  load?: (() => void) | undefined;
  idle?: number;
  timer?: number;
}

const BASE_STATE: InkState = {
  draw: false,
  tool: 'pen',
  color: 'ink-1',
  canUndo: false,
  canRedo: false,
  notes: 0,
  tray: 0,
  selected: [],
  theme: 'light',
  off: false,
};

/** Cheap change test for a note. applyPatch and merge both move updatedAt on any change. */
const sig = (n: Note): string =>
  `${n.updatedAt}|${n.strokes.length}|${n.strokes[n.strokes.length - 1]?.id ?? ''}`;

const isOff = (cfg: InkConfig, id: PageIdentity): boolean => cfg.off.includes(id.host);

/**
 * A viewer that also shows its record. The extension reads it to tell whether
 * the page has notes inside frames, so it wakes frames only when it must.
 */
export interface InkViewer extends Viewer {
  /** The page record as shown now. Null while ink is off for the site. */
  record(): PageRecord | null;
  /**
   * The frame notes that frames show, as the top page gave them out (pickFrames in
   * pageink-core/anchor). In a subframe: the ones this frame shows, as ViewerOptions.claims. In the
   * top document: every one some frame shows. The others wait in its tray, so a note no frame
   * can show is still seen and can be deleted or placed on the page.
   */
  claim?(ids: string[]): void;
}

export const createViewer: CreateViewer = (opts) => createInkViewer(opts);

export async function createInkViewer(opts: ViewerOptions): Promise<InkViewer> {
  const doc = opts.doc ?? document;
  const win = (doc.defaultView ?? window) as Window & typeof globalThis;
  const hooks = opts.hooks ?? {};
  // Timings go to the host. The extension's bench build turns them into performance marks.
  const now = opts.now ? (): number => opts.now!() : (): number => performance.now();
  const t0 = now();
  hooks.onTiming?.('view.start', 0);

  // Each problem goes to the host once, so a full disk does not flood it.
  const told = new Set<string>();
  const tell = (w: InkWarning): void => {
    const k = `${w.kind}|${w.key}`;
    if (told.has(k)) return;
    told.add(k);
    hooks.onWarn?.(w);
  };
  const onBadRecord = (key: string, message: string): void => tell({ kind: 'record', key, message });
  // A private window writes nothing until it knows the reader asked to keep private ink.
  let kv = opts.private ? memoryOverKV(opts.kv) : opts.kv;
  let store = viewStore(kv, { onBadRecord });
  const identityNow = (): PageIdentity => opts.identity ?? pageIdentity(win.location.href, doc);
  let id = identityNow();
  // Settings and the record are read together: one storage round trip instead of two.
  let [stored, loaded] = await Promise.all([store.config(), store.load(id)]);
  const memoryOnly = !!opts.private && !{ ...stored, ...opts.config }.privateKeep;
  if (opts.private && !memoryOnly) {
    kv = opts.kv;
    store = viewStore(kv, { onBadRecord });
    [stored, loaded] = await Promise.all([store.config(), store.load(id)]);
  }
  // Host overrides apply in memory only. Nothing writes this object back.
  const config: InkConfig = { ...stored, ...opts.config };
  // Ink is off for the site: a viewer that touches nothing, in a chunk of its own (app/off.ts).
  if (!opts.hideSiteOff && isOff(config, id))
    return (await import('./off')).offViewer(store, id, opts, BASE_STATE, createInkViewer);
  // A new device id is stored behind this load, and another tab may store its own first. The
  // stored one is kept, and this viewer writes with it from then on. Nothing waits for this.
  // Who draws on a touch screen follows the stored settings too, as another tab or the settings
  // page changes them. So does whether a stylus touch was seen.
  const adopt = (): void =>
    void store.config().then(
      (c) => {
        if (!opts.config?.device) config.device = c.device;
        for (const k of ['touchDraw', 'stylusSeen'] as const)
          if (!opts.config || !(k in opts.config)) (config as unknown as Record<string, unknown>)[k] = c[k];
        if (!destroyed) setState(who());
      },
      () => {},
    );
  adopt();
  const unCfg = kv.onChange?.((c) => {
    if (CFG_KEY in c) adopt();
  });

  let layer: Layer | null = null;
  let placer: Placer | null = null;
  const ctx: AnchorContext = {
    doc,
    isOurs: (el) => el === layer?.host || el.localName === LAYER_TAG,
  };
  if (opts.shadowRootOf) ctx.shadowRootOf = opts.shadowRootOf;
  if (opts.now) ctx.now = now;
  const resolver = createResolver(ctx);

  // Every note belongs to the top page. A guest (a frame) shows none: what is written over a frame
  // is the page's, drawn by the top page over the frame's box. A note written inside a frame by an
  // earlier version is drawn the same way when it knows the frame's box and the box chunk is in
  // (overFrame); the others wait in the top page's tray, where they can be placed or deleted.
  // Without ViewerOptions.guest, a frame shows the notes written at its own address, as before.
  // An ink note the merge left with no strokes shows nothing and is not counted.
  const f = opts.frame;
  let claims = opts.claims && new Set(opts.claims);
  const overFrame = (n: Note): boolean => !!(ctx.boxed && n.anchor.frame?.box);
  const mine = (n: Note): boolean => {
    const a = n.anchor.frame;
    if (opts.guest) return false;
    return f
      ? !!a && (!!claims?.has(n.id) || (a.url === f.url && (!claims || a.path?.xpath === f.path.xpath)))
      : !a || overFrame(n);
  };
  const visible = (n: Note): boolean => showsInk(n) && mine(n);
  /** In the top document: the frame notes none is drawn over. They wait in the tray. */
  const strays = (): Note[] =>
    f ? [] : rec.notes.filter((n) => n.anchor.frame && showsInk(n) && !overFrame(n));

  let rec: PageRecord = loaded ?? emptyRecord(id, doc.title);
  let destroyed = false;

  // ---- state ---------------------------------------------------------------

  const touch = opts.touchScreen ?? hasTouchScreen(win);
  const fingerFirst = opts.touchFirst ?? touchFirst(win);
  const who = (): Partial<InkState> => ({
    touch,
    touchDraw: config.touchDraw ?? 'auto',
    fingers: fingersDraw(config),
  });
  let st: InkState = { ...BASE_STATE, ...who(), ...(memoryOnly ? { memoryOnly: true } : {}) };
  const subs = new Set<(s: InkState) => void>();
  const emit = (): void => {
    for (const cb of [...subs]) cb(st);
    hooks.onState?.(st);
  };
  const setState = (p: Partial<InkState>): void => {
    st = { ...st, ...p };
    emit();
  };
  const countNotes = (): number => rec.notes.filter(visible).length;

  // ---- tray ------------------------------------------------------------------

  let settled = false;
  let settleMo: MutationObserver | null = null;
  let quietTimer = 0;
  let capTimer = 0;
  let onLoadEv: (() => void) | null = null;
  /** Notes the placer could not place. With the strays they make up the tray. */
  let lost: Note[] = [];
  let unplaced: Note[] = [];

  // ---- translated pages ------------------------------------------------------
  // While the browser shows a translation, notes whose words no longer match are held, not
  // missing: the tray lists them apart, and they return when the original is shown.
  const lang0 = doc.documentElement.getAttribute('lang') ?? '';
  let translated = isTranslated(doc, lang0);
  const langMo = new MutationObserver(() => {
    const t = isTranslated(doc, lang0);
    if (t === translated) return;
    translated = t;
    resolver.invalidate();
    placer?.refresh('translated');
    updateTray();
  });
  langMo.observe(doc.documentElement, { attributes: true, attributeFilter: ['class', 'lang'] });
  /** Notes out of place for good reason: none, unless the page is translated. */
  const held = (): Note[] => (translated ? unplaced : []);
  const missing = (): Note[] => (translated ? [] : unplaced);

  const trayItems = (): TrayItem[] =>
    unplaced
      .map((note): TrayItem => {
        const it: TrayItem = {
          note,
          state: translated ? 'translated' : settled ? 'missing' : 'waiting',
          quote: note.anchor.quote.exact,
          relY: Math.min(1, Math.max(0, note.anchor.frac?.y ?? 0)),
        };
        if (note.anchor.link) it.link = note.anchor.link;
        if (note.thumb) it.thumb = note.thumb;
        return it;
      })
      .sort((a, b) => a.relY - b.relY);

  const stopSettle = (): void => {
    settleMo?.disconnect();
    settleMo = null;
    win.clearTimeout(quietTimer);
    win.clearTimeout(capTimer);
    quietTimer = capTimer = 0;
    if (onLoadEv) win.removeEventListener('load', onLoadEv);
    onLoadEv = null;
  };

  const settle = (): void => {
    stopSettle();
    settled = true;
    updateTray();
  };

  const quiet = (): void => {
    win.clearTimeout(quietTimer);
    quietTimer = win.setTimeout(settle, QUIET_MS);
  };

  /**
   * Waits for the load event, then for a quiet spell, and no longer than SETTLE_MAX_MS in all.
   * Runs only while notes are missing.
   */
  const watchSettle = (): void => {
    if (settled || settleMo || onLoadEv || destroyed) return;
    capTimer = win.setTimeout(settle, SETTLE_MAX_MS);
    const begin = (): void => {
      onLoadEv = null;
      if (settled || destroyed) return;
      settleMo = new MutationObserver((list) => {
        for (const r of list) {
          if (layer && (r.target === layer.host || layer.host.contains(r.target))) continue;
          quiet();
          return;
        }
      });
      settleMo.observe(doc.documentElement, { childList: true, subtree: true, characterData: true });
      quiet();
    };
    if (doc.readyState === 'complete') begin();
    else {
      onLoadEv = begin;
      win.addEventListener('load', begin, { once: true });
    }
  };

  const openTray = (id?: string, byKey?: boolean): void => {
    void loadTools()
      .then((t) => t.openTray?.(id, byKey))
      .catch(() => {});
  };

  /** Page edge markers for moved notes (DESIGN 7.4 step 5). Shown once the page has settled. */
  const updateMarkers = (): void => {
    const l = layer as InkLayer | null;
    if (!l) return;
    const items = settled ? trayItems().filter((it) => it.state !== 'translated') : [];
    l.setMarkers(
      items.map((it) => ({
        id: it.note.id,
        relY: it.relY,
        label: it.quote ? `Moved note: “${it.quote}”` : 'Moved note',
      })),
      openTray,
    );
  };

  function updateTray(): void {
    if (unplaced.length) {
      // Strays need the layer for their badge and markers, also where the top page has no ink.
      ensure();
      if (!settled) watchSettle();
    } else stopSettle();
    // Edge marks text, not <html>, so a page with notes out of place is checked again here.
    if (!translated && unplaced.length && isTranslated(doc, lang0)) translated = true;
    const n = missing().length;
    const h = held().length;
    const heldChanged = h !== (st.held ?? 0);
    if (heldChanged) st = { ...st, held: h };
    // The badge waits until the page has settled, so late content does not flash it.
    // Once the tools are in, the bar shows its own count and the badge steps aside.
    layer?.setBadge(settled && !toolsNow ? n : 0, () => openTray());
    updateMarkers();
    const theme = layer?.theme() ?? st.theme;
    if (n !== st.tray || theme !== st.theme || heldChanged) setState({ tray: n, theme });
    else if (settled) emit();
  }

  // ---- drawing ---------------------------------------------------------------

  let readyFn: () => void = () => {};
  const ready = new Promise<void>((r) => {
    readyFn = r;
  });
  let firstPass: (() => void) | null = readyFn;
  let passWaiters: (() => void)[] = [];
  let firstInk = false;

  /** Lists the tray again from the placer's notes and the strays. True when it changed or was forced. */
  const relist = (force?: boolean): boolean => {
    let u = lost.concat(strays());
    // A guest has no tray. Its notes out of place go to the top page, which draws them over the frame.
    if (opts.guest) {
      hooks.onLost?.(u.map((n) => n.id));
      u = [];
    }
    if (!force && u.length === unplaced.length && u.every((n, i) => n === unplaced[i])) return false;
    unplaced = u;
    updateTray();
    return true;
  };

  // Live text (anchor/live.ts) and boxes (anchor/box.ts): chunks loaded when notes are missing,
  // when one sits on live text or a box, or when the tools load. They find notes whose words
  // changed, and notes on embedded boxes, such as an ad or a video, whose content changed.
  // Approximate search (anchor/fuzzy.ts) comes with them: it finds a note whose words changed.
  let live = false;
  let chunksIn = false;
  let boxUp: ((placed: Placed[]) => void) | undefined;
  const needLive = (): void => {
    if (live) return;
    live = true;
    Promise.all([
      import('../anchor/live'),
      import('../anchor/box'),
      import('../anchor/refs'),
      import('../anchor/fuzzy'),
      import('../anchor/inframe'),
    ]).then(
      ([m, b, r, z, w]) => {
        chunksIn = true;
        if (destroyed) return;
        useFuzzy(z);
        m.useLive(resolver, ctx, () => rec, commit);
        b.useBox(resolver, ctx, f);
        // In the top page: references round notes that are not on words (anchor/refs.ts).
        if (!f) {
          r.useRefs(resolver, ctx, () => rec, commit, hashKey, on);
          // A frame whose document the top page can read: its notes follow its words.
          w.useInFrame(resolver, ctx, () => placer?.refresh());
          // A note written over a frame, a video or a canvas before the box chunk came in has no box
          // part, and no read path could place it once the box shows other content: it gets one when
          // it is placed, from where it is drawn.
          boxUp = (placed) => {
            const up: Note[] = [];
            for (const p of placed) {
              const n = rec.notes.find((x) => x.id === p.id);
              const a = n?.anchor;
              const el = a?.type === 'media' && !a.box && resolver.locate?.(a);
              if (el && b.FOREIGN.has(el.localName))
                up.push({ ...n!, anchor: { ...a, box: b.boxPart(ctx, el, p.origin) } });
            }
            if (up.length) commit({ update: up });
          };
          // A note that only its references place, whose own part of the page is gone, is truly gone:
          // the tray, not a place the rest of the page guesses (ANCHORING 8, "Truly gone").
          resolver.use?.(() => (a, _f, ladder) => {
            const res = ladder();
            return res?.method === 'refs' && sectionGone(doc, a) ? null : res;
          });
        }
        void show();
      },
      // Without the chunks, the notes that waited for them are tried as they are.
      () => {
        chunksIn = true;
        void show();
      },
    );
  };

  const onChange = (placed: Placed[], un: Note[]): void => {
    lost = un;
    if (un.length) needLive();
    boxUp?.(placed);
    // A note the first pass did not find may be found by the chunks: words that changed, live
    // text, a box. Until they are in, the ink drawn stays hidden, so the notes show together. So it
    // does while notes near the screen wait for the next frame because the pass's budget ran out.
    const hold = !!firstPass && ((un.length > 0 && !chunksIn) || !!placer?.near?.());
    layer?.hold?.(hold);
    // The page may have grown or shrunk, so the markers follow its new height.
    if (!relist(layer?.theme() !== st.theme) && unplaced.length && settled) updateMarkers();
    hooks.onPass?.(placed, placer?.hidden?.() ?? [], unplaced, hold);
    ctx.placed?.(placed);
    // A pass is complete for its waiters once every note is decided.
    if (placer?.waiting?.() || hold) return;
    firstPass?.();
    firstPass = null;
    const w = passWaiters;
    passWaiters = [];
    for (const f of w) f();
  };

  const onTiming = (name: string, ms: number): void => {
    hooks.onTiming?.(name, ms);
    if (name === 'place.first' && !firstInk) {
      firstInk = true;
      hooks.onTiming?.('view.first-ink', now() - t0);
    } else if (name === 'place.all') {
      hooks.onTiming?.('view.placed', now() - t0);
    }
  };

  const ensure = (): { layer: Layer; placer: Placer } => {
    if (!layer || !placer) {
      layer = createLayer(doc, { theme: config.theme });
      placer = createPlacer({ doc, resolver, layer, onChange, onTiming, ...(opts.now ? { now } : {}) });
      st = { ...st, theme: layer.theme() };
    }
    return { layer, placer };
  };

  const nextPass = (): Promise<void> => new Promise((r) => passWaiters.push(r));

  /** Bring the placer in line with a new record. Only notes that changed are touched. */
  const sync = (
    prev: PageRecord,
    next: PageRecord,
    known?: Record<string, { origin: Point; scale: number }>,
  ) => {
    const old = new Map<string, Note>();
    for (const n of prev.notes) if (visible(n)) old.set(n.id, n);
    const keep = new Set<string>();
    for (const n of next.notes) {
      if (!visible(n)) continue;
      keep.add(n.id);
      const o = old.get(n.id);
      if (o === n || (o && sig(o) === sig(n) && !known?.[n.id])) continue;
      ensure().placer.upsert(n, known?.[n.id]);
    }
    for (const oid of old.keys()) if (!keep.has(oid)) placer?.remove(oid);
    // A removed note leaves no pass behind it, so the tray drops a note that was waiting there now.
    lost = lost.filter((n) => keep.has(n.id));
    relist();
    const notes = countNotes();
    if (notes !== st.notes) setState({ notes });
  };

  // ---- saving ----------------------------------------------------------------

  // A save starts as soon as there is a change, so a tab closed right after a
  // stroke still keeps it. Changes made while a save runs go out in one write
  // when it ends. A failed save keeps the change in memory, shows a quiet
  // warning and is tried again on the next change or when the tab is hidden.
  let dirty = false;
  let busy = false;
  let saving: Promise<void> = Promise.resolve();

  const absorb = (incoming: PageRecord): void => {
    if (destroyed || incoming.key !== rec.key) return;
    const prev = rec;
    rec = merge(rec, incoming);
    sync(prev, rec);
  };

  const flush = (): Promise<void> => {
    if (busy || !dirty) return saving;
    dirty = false;
    busy = true;
    const snap = rec;
    const sid = id;
    saving = store
      .save(snap, sid)
      .then(absorb)
      .then(
        () => {
          busy = false;
          told.delete(`save|${pageKeyOf(snap.key)}`);
          if (st.warn && !destroyed) setState({ warn: undefined });
          if (dirty) void flush();
        },
        (err: unknown) => {
          busy = false;
          dirty = true;
          if (destroyed) return;
          const bad = err instanceof BadRecordError;
          const warn = bad ? RECORD_WARN : isQuotaError(err) ? FULL_WARN : SAVE_WARN;
          if (st.warn !== warn) setState({ warn });
          if (!bad)
            tell({ kind: 'save', key: pageKeyOf(snap.key), message: String((err as Error)?.message ?? err) });
        },
      );
    return saving;
  };

  const scheduleSave = (): void => {
    dirty = true;
    void flush();
  };

  // A page frozen in the back-forward cache or in a background tab misses storage events.
  // When it comes back, it reads its record again and places its notes afresh.
  const resync = (): void => {
    if (destroyed) return;
    const key = rec.key;
    void store
      .load(id)
      .then((r) => {
        if (r && r.key === key) absorb(r);
      })
      .catch(() => {});
    placer?.refresh('resume');
  };
  const onHide = (): void => void flush();
  const onShow = (e: PageTransitionEvent): void => {
    if (e.persisted) resync();
  };
  const onVis = (): void => {
    if (doc.visibilityState === 'hidden') void flush();
    else resync();
  };
  // These listeners go with the signal when the viewer is destroyed.
  const gone = new AbortController();
  const on = { signal: gone.signal };
  win.addEventListener('pagehide', onHide, on);
  win.addEventListener('pageshow', onShow, on);
  doc.addEventListener('visibilitychange', onVis, on);
  doc.addEventListener('resume', resync, on);

  const commit: ViewerInternals['commit'] = (patch, known) => {
    if (destroyed) return;
    const prev = rec;
    rec = applyPatch(rec, patch);
    sync(prev, rec, known);
    scheduleSave();
  };

  // ---- other tabs, frames and folder sync -------------------------------------

  let unwatch = (): void => {};
  const watch = (): void => {
    unwatch();
    unwatch = store.watch(rec.key, (remote) => {
      if (remote) absorb(remote);
    });
  };
  watch();

  // ---- tools -------------------------------------------------------------------

  const swapSubs = new Set<() => void>();
  let tools: Promise<Tools> | null = null;
  let toolsNow: Tools | null = null;
  const viewer: InkViewer = {
    ready,
    state: () => st,
    record: () => (destroyed ? null : rec),
    tools: () => loadTools().then((t) => t.cmd),
    adopt(events) {
      void loadTools()
        .then((t) => t.adopt(events))
        .catch(() => {});
    },
    reload,
    destroy,
    claim(ids) {
      // The same notes as before: nothing to place again. Frames ask often, as ads load.
      if (destroyed || (claims && ids.join() === [...claims].join())) return;
      claims = new Set(ids);
      if (!f) needLive();
      void show();
      relist();
    },
  };

  function internals(): ViewerInternals {
    const { layer: l, placer: p } = ensure();
    return {
      opts,
      doc,
      store,
      layer: l,
      placer: p,
      resolver,
      ctx,
      config,
      touch,
      touchFirst: fingerFirst,
      identity: () => id,
      record: () => rec,
      mine,
      commit,
      setState,
      state: () => st,
      subscribe(cb) {
        subs.add(cb);
        return () => subs.delete(cb);
      },
      tray: trayItems,
      onSwap(cb) {
        swapSubs.add(cb);
        return () => swapSubs.delete(cb);
      },
      destroy,
    };
  }

  function loadTools(): Promise<Tools> {
    const gone = new Error('ink: viewer is gone');
    if (destroyed) return Promise.reject(gone);
    tools ??= (opts.loadTools ?? (() => import('./tools')))().then((m) => {
      if (destroyed) throw gone;
      toolsNow = m.attachTools(internals());
      needLive();
      dropHandle();
      if (unplaced.length) updateTray();
      return toolsNow;
    });
    return tools;
  }

  // ---- quiet handle ------------------------------------------------------------------
  // Touch and mouse readers have no pen to wake the tools. Once the page is idle, a small
  // handle shows where the bar would be. The tools load only when it is used.

  let handleWait = null as HandleWait | null;
  const dropHandle = (): void => {
    const w = handleWait;
    handleWait = null;
    if (w?.load) win.removeEventListener('load', w.load);
    if (w?.idle) win.cancelIdleCallback?.(w.idle);
    if (w?.timer) win.clearTimeout(w.timer);
    (layer as Partial<InkLayer> | null)?.setHandle?.(null);
  };
  const showHandleSoon = (): void => {
    if (!opts.showHandle || tools || handleWait) return;
    const w: HandleWait = {};
    handleWait = w;
    const show = (): void => {
      if (handleWait !== w || destroyed || tools) return;
      (ensure().layer as Partial<InkLayer>).setHandle?.(() => void loadTools().catch(() => {}));
    };
    const idle = (): void => {
      w.load = undefined;
      if (win.requestIdleCallback) w.idle = win.requestIdleCallback(show, { timeout: 2000 });
      else w.timer = win.setTimeout(show, 200);
    };
    if (doc.readyState === 'complete') idle();
    else {
      w.load = idle;
      win.addEventListener('load', idle, { once: true });
    }
  };

  // ---- navigation and teardown ----------------------------------------------------

  async function reload(): Promise<void> {
    if (destroyed) return;
    await flush();
    // A change made during that save went out in a follow-up write. Wait for it too.
    await saving;
    const next = identityNow();
    const loaded = await store.load(next);
    if (destroyed) return;
    id = next;
    if (loaded && loaded.key === rec.key) {
      absorb(loaded);
      return;
    }
    if (!loaded && next.key === rec.key) return;
    rec = loaded ?? emptyRecord(next, doc.title);
    watch();
    stopSettle();
    settled = false;
    resolver.invalidate();
    for (const cb of [...swapSubs]) cb();
    lost = [];
    relist();
    await show();
  }

  /** Hands the placer the notes to show now, and waits for its pass when it has any. */
  async function show(): Promise<void> {
    const notes = rec.notes.filter(visible);
    let pass: Promise<void> | undefined;
    if (placer || notes.length) {
      pass = nextPass();
      ensure().placer.setNotes(notes);
    }
    setState({ notes: notes.length });
    await pass;
  }

  function destroy(): void {
    if (destroyed) return;
    void flush();
    dropHandle();
    destroyed = true;
    unwatch();
    unCfg?.();
    langMo.disconnect();
    stopSettle();
    gone.abort();
    toolsNow?.destroy();
    toolsNow = null;
    placer?.destroy();
    layer?.destroy();
    placer = null;
    layer = null;
    firstPass?.();
    for (const f of passWaiters) f();
    passWaiters = [];
    subs.clear();
    swapSubs.clear();
  }

  // ---- first paint -------------------------------------------------------------------

  // The record says which chunks its notes need: live text, boxes (a note an earlier version wrote
  // inside a frame is drawn here by the box chunk) and references (anchor/refs.ts), which a note
  // that is not on words gets once the page is seen. When a shown note needs one, the first pass
  // waits for them, so every note of the page is placed in that one pass and none is painted first
  // by a rule its chunk would change. A page whose notes are all on words waits for nothing.
  const shown = rec.notes.filter(visible);
  st = { ...st, notes: shown.length };
  const need = ({ anchor: a }: Note): unknown => a.type !== 'text' || a.live || a.refs || a.frame;
  if (rec.notes.some((n) => need(n) && (visible(n) || n.anchor.frame))) needLive();
  if (shown.length) {
    // The chunks' first pass places them all.
    if (!shown.some(need)) ensure().placer.setNotes(shown);
  } else {
    firstPass?.();
    firstPass = null;
  }
  relist();
  showHandleSoon();
  // Draw mode left on at this site comes back on, with the bar up and saying so. A finger writes
  // with Draw on only where the reader chose "One finger writes". On a phone or a tablet
  // (touchFirst) that would take the finger from scrolling on every visit, so there the bar only
  // offers it. Everywhere else, fingers scroll with Draw on, so it comes back on.
  // A guest takes Draw from the bar in the top page.
  if (!opts.guest && config.rememberDraw !== false && config.drawOn?.includes(id.host)) {
    void loadTools()
      .then((t) => {
        if (destroyed || st.draw) return;
        if (fingerFirst && fingersDraw(config)) {
          setState({ tip: DRAW_OFFER });
          return;
        }
        t.cmd.setDraw(true);
        setState({ tip: fingerFirst ? DRAW_TIP_SCROLL : DRAW_TIP });
      })
      .catch(() => {});
  }
  return viewer;
}
