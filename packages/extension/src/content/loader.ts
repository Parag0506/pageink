/**
 * The view chunk entry. Loaded when the host has ink, on pen-down or on the
 * draw toggle. Builds ViewerOptions for this frame and keeps the viewer in
 * step with in-page navigation (CONTRACT 6).
 */
import { pageIdentity } from 'pageink-core/anchor';
import { acceptRecord, showsInk } from 'pageink-core/store';
import type {
  FrameContent,
  Held,
  HostHooks,
  InkState,
  KV,
  Note,
  PageIdentity,
  PageRecord,
  Viewer,
  ViewerOptions,
} from 'pageink-core/types';
import { createInkViewer, type InkViewer } from 'pageink-core/view';
import { localKV } from '../adapters/kv';
import type { Api } from '../api';
import type { ToBackground, ToContent } from '../messages';
import { agentViewer } from './agent';
import { FIRST_PASS_CHUNKS } from './chunks';
import { probeFor } from './diag';
import { placeLog } from './diag-place';
import { hereNow, paintedTheme } from './here';
import { diagOf, type LoaderStart, world } from './modules';
import { watchNavigation } from './nav';

// The first read lives in boot.js, which runs before this file (./boot.ts). Kept here for tests.
export { boot, bootKeys } from './boot';

const send = <R>(api: Api, m: ToBackground) => api.runtime.sendMessage(m) as Promise<R>;

/** Closed shadow roots are open to extensions. Chromium and Firefox name it differently. */
export function shadowAccessor(api: Api): (el: Element) => ShadowRoot | null {
  const dom = (api as { dom?: { openOrClosedShadowRoot?(el: HTMLElement): ShadowRoot | null } }).dom;
  return (el) => {
    try {
      const fx = (el as Element & { openOrClosedShadowRoot?(): ShadowRoot | null }).openOrClosedShadowRoot;
      if (fx) return fx.call(el);
      if (dom?.openOrClosedShadowRoot) return dom.openOrClosedShadowRoot(el as HTMLElement);
    } catch {
      // Not an element that can host a shadow root.
    }
    return el.shadowRoot;
  };
}

export function hooksFor(api: Api): HostHooks {
  return {
    captureVisible: () => send<string | undefined>(api, { ink: 'capture' }).catch(() => undefined),
  };
}

/** The bar chunk: one bar for the page and its frames (./bar.ts). */
const barChunk = (): Promise<typeof import('./bar')> => import('./bar');
const frontChunk = (): Promise<typeof import('./front')> => import('./front');

/** True in a private (incognito) window. Content scripts can read this in every browser that has it. */
export const inPrivate = (api: Api): boolean =>
  !!(api as { extension?: { inIncognitoContext?: boolean } }).extension?.inIncognitoContext;

/** Notes on the page, frames included. A note the merge left with no strokes shows nothing. */
const total = (v: InkViewer | undefined, s: InkState): number => {
  const rec = v?.record();
  return rec ? rec.notes.filter(showsInk).length : s.notes;
};

/**
 * A KV that answers a read from items already read, once per key, when it holds every key
 * asked for. Anything else, and every key after its first use or a change, goes to storage.
 */
export function primedKV(kv: KV, items: Record<string, unknown>): KV {
  const known = new Map(Object.entries(items));
  kv.onChange?.((c) => {
    for (const k of Object.keys(c)) known.delete(k);
  });
  return {
    ...kv,
    get(keys) {
      if (!keys.length || !keys.every((k) => known.has(k))) return kv.get(keys);
      const out: Record<string, unknown> = {};
      for (const k of keys) {
        const v = known.get(k);
        known.delete(k);
        if (v !== undefined) out[k] = v;
      }
      return Promise.resolve(out);
    },
    set(items) {
      for (const k of Object.keys(items)) known.delete(k);
      return kv.set(items);
    },
    remove(keys) {
      for (const k of keys) known.delete(k);
      return kv.remove(keys);
    },
  };
}

/** True when the check left out a note or a tombstone of the raw record. */
const lostParts = (raw: unknown, rec: PageRecord): boolean => {
  const r = raw as Partial<PageRecord>;
  return r.notes?.length !== rec.notes.length || r.deleted?.length !== rec.deleted.length;
};

/**
 * The stub read these items straight from storage. A page record among them is handed on only
 * as the clean copy the store's own check returns for this page; otherwise it is left out, so
 * the viewer reads it again through the store, which reports it and leaves it alone.
 * Settings and the site index are not passed through raw either: the store checks them on read.
 */
export function checkedPre(pre: Record<string, unknown>, id: PageIdentity): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(pre)) {
    if (k.startsWith('p:') && v !== undefined) {
      const rec = acceptRecord(v, id);
      // A record that lost a part in the check goes through the store, which reports it once.
      if (rec && !lostParts(v, rec)) out[k] = rec;
      continue;
    }
    out[k] = v;
  }
  return out;
}

/** Timing marks for the bench. Release builds leave them out. */
const benchMarks = (): HostHooks['onTiming'] => {
  if (!__INK_BENCH__) return undefined;
  const p = performance;
  // Measures take times, not mark names: looking a mark up by name walks the page's whole
  // timeline, which would add to the time the bench measures.
  let start = 0;
  return (name, ms) => {
    if (name === 'view.start') start = p.mark('ink:view-start').startTime;
    // Pen-down to the first pixel of the live stroke.
    else if (name === 'live.first') p.measure('ink:pen-first-pixel', { start: p.now() - ms, duration: ms });
    else if (name === 'view.first-ink' || name === 'view.placed') {
      const m = name === 'view.placed' ? 'ink:placed' : 'ink:first-ink';
      p.measure(m, { start, end: p.mark(m).startTime });
    }
  };
};

export async function start(ctx: LoaderStart): Promise<Viewer> {
  const { api, top } = ctx;
  const got = await ctx.pre?.catch(() => undefined);
  // The stub passes on the keys it knows. When it used the boot read, the other keys that read
  // holds come too, so the viewer's first load goes to storage for none of them.
  const early = world().early;
  const raw =
    got && early && early.key in got ? { ...(await early.items.catch(() => undefined)), ...got } : got;
  const pre = raw ? checkedPre(raw, pageIdentity(location.href, document)) : undefined;
  // Notes the viewer's first pass waits for chunks for (not on words, live text, references, frame
  // notes): on hosts with ink the chunks came with the viewer; an injected viewer asks for them now,
  // so the first pass is not held up by them more than it must.
  const a = ({ anchor: x }: { anchor: Note['anchor'] }) => x.type !== 'text' || x.live || x.refs || x.frame;
  if (top && pre && Object.values(pre).some((v) => (v as PageRecord | undefined)?.notes?.some?.(a)))
    for (const c of FIRST_PASS_CHUNKS)
      void world()
        .need?.(c)
        ?.catch(() => {});
  const kv: KV = pre ? primedKV(localKV(api), pre) : localKV(api);
  let viewer: InkViewer | undefined;
  // The one bar: in the top page once its tools are in; in a subframe, the guest's link to it.
  let bar: { share(): void } | undefined;
  const guest = top ? undefined : (await barChunk()).guestBar(api, ctx.pen);
  // In a frame: what ink is on there (./frefs.ts), asked for now and used once it is in.
  if (guest)
    void world()
      .need?.('frefs')
      ?.then(() => world().frefs?.watch(document))
      .catch(() => {});
  let shown = 0;
  // The action badge. Sent only when the count changes, so a page that never
  // has ink never wakes the background for it.
  const badge = (n: number) => {
    if (!top || n === shown) return;
    shown = n;
    void send(api, { ink: 'badge', n }).catch(() => {});
  };
  // A pointer that went down in another frame is here: the frame where it went down ends its stroke.
  // Each frame hears the word, also from itself, where nothing is open older than the word.
  let away: ((m: ToContent) => void) | undefined;
  // The top page: what PageInk in its frames says they show, with each gesture made there and,
  // once asked, as their content scrolls. Kept until the frame chunk is in (pageink-core
  // anchor/framed.ts), which takes it before the gesture is made on the page.
  let said: ((c: FrameContent) => void) | undefined;
  const told: FrameContent[] = [];
  const fc = (m: ToContent): void => {
    const c = m?.ink === 'fc' ? m.c : m?.ink === 'up' && m.m?.k === 'ink' ? m.m.g?.c : undefined;
    if (!c) return;
    if (said) said(c);
    else if (told.push(c) > 9) told.shift();
  };
  const want = new Set<string>();
  /** The ink each frame draws on its own content, by its place. */
  const holds: Record<string, Held> = {};
  let asking = 0;
  const ask = (q: number[]): void => {
    want.add(q.join('.'));
    clearTimeout(asking);
    asking = setTimeout(
      () => void send(api, { ink: 'watch', w: [...want], d: holds }).catch(() => {}),
    ) as unknown as number;
  };
  const hooks: HostHooks = {
    ...hooksFor(api),
    onArrive: (k, t) => void send(api, { ink: 'here', k, t }).catch(() => {}),
    onTiming: benchMarks(),
    ...(__INK_DIAG__ ? { probe: probeFor(api, 'page') } : {}),
    ...(__INK_DIAG__ && top ? { onPass: placeLog(api, () => viewer?.record()) } : {}),
    onState(s) {
      if (__INK_DIAG__) diagOf().line?.state(s);
      if (s.off) {
        badge(0);
        ctx.off?.();
        return;
      }
      if (viewer) badge(total(viewer, s));
      bar?.share();
    },
    ...guest?.hooks,
    // A gesture made in a frame says what the frame showed then, under the middle of the stroke,
    // and what the ink is on there once ./frefs.ts is in. It goes on at once, in this task: a
    // gesture that waited for that script would be placed where the page has scrolled to by then.
    ...(guest
      ? {
          onGesture: (g) => {
            const c = hereNow(g.samples[g.samples.length >> 1], g.samples);
            let r: FrameContent['r'];
            try {
              r = world().frefs?.at(document, g.samples, c);
            } catch {
              // No reference: the note is laid on its content later, as one written before them.
            }
            return guest.hooks.onGesture!({ ...g, c: r ? { ...c, r } : c });
          },
        }
      : {}),
    ...(top
      ? {
          onFrames(s) {
            said = s;
            for (const c of told.splice(0)) s(c);
            return ask;
          },
          onHold(q, d) {
            // One drawing for the frame's document, one for each scroller in it.
            holds[q.join('.') + (d.e ? `|${d.e}` : '')] = d;
            ask(q);
          },
        }
      : {}),
    onTools(cmd) {
      guest?.hooks.onTools?.(cmd);
      away = (m) => m?.ink === 'here' && cmd.away?.(m.k, m.t);
      api.runtime.onMessage.addListener(away);
      // A word sent while these tools were on their way.
      void send<ToContent | undefined>(api, { ink: 'here' }).then(
        (m) => m && away?.(m),
        () => {},
      );
      if (top)
        void barChunk().then((b) => {
          if (!viewer || bar) return;
          const t = b.topBar(api, viewer, cmd);
          bar = t;
          stops.push(t.stop);
        });
    },
  };
  if (top) api.runtime.onMessage.addListener(fc);
  const opts: ViewerOptions = {
    kv,
    shadowRootOf: shadowAccessor(api),
    hooks,
  };
  // A private window: the viewer keeps ink in memory unless the reader chose to keep it.
  if (inPrivate(api)) opts.private = true;
  if (ctx.front) opts.front = ctx.front;
  // A subframe shows no controls of its own: the top page's bar drives it.
  // It shows no notes either: what is written over a frame is the top page's (./bar.ts). It reads no
  // record of its own address, so a note an earlier version kept there never shows in a frame.
  // Its live stroke takes the colours of what is painted in the frame, as the note will.
  if (!top)
    Object.assign(opts, {
      guest: true,
      identity: pageIdentity('about:blank'),
      config: { theme: paintedTheme() },
    });
  // The agent build attaches its agent link. Other builds carry none of it: the constant is false there.
  const v = __INK_AGENT__ ? await agentViewer(api, opts, top, createInkViewer) : await createInkViewer(opts);
  viewer = v;
  const stops: (() => void)[] = [];
  let ended = false;

  const end = (): void => {
    ended = true;
    if (away) api.runtime.onMessage.removeListener(away);
    api.runtime.onMessage.removeListener(fc);
    for (const f of stops.splice(0)) f();
  };
  if (!top) {
    guest?.start(v);
    if (guest) stops.push(guest.stop);
    return {
      ...v,
      destroy() {
        end();
        v.destroy();
      },
    };
  }

  badge(total(v, v.state()));
  // The layer, its bar and its ink stay where a person can see and reach them (./front.ts).
  void frontChunk()
    .then((f) => !ended && stops.push(f.keepFront(document)))
    .catch(() => {});
  stops.push(
    watchNavigation(window, () => {
      void v.reload().then(() => badge(total(v, v.state())));
    }),
  );
  return {
    ...v,
    state: () => {
      const s = v.state();
      return { ...s, notes: total(v, s) };
    },
    destroy() {
      end();
      badge(0);
      v.destroy();
    },
  };
}
