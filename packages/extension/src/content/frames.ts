/**
 * The frames chunk: which frame shows each note written inside a frame. It loads only where that
 * matters: in a subframe that runs a viewer, and in a top page whose record has frame notes. Pages
 * with no frame notes never load it, so the viewer stays as small as before.
 */
import { type FramePlace, pickFrames } from 'pageink-core/anchor';
import type { ElementPath, PageRecord } from 'pageink-core/types';
import type { InkViewer } from 'pageink-core/view';
import type { Api } from '../api';
import type { FramePathReply, FrameReply, ToBackground, ToContent, TopReply } from '../messages';

const send = <R>(api: Api, m: ToBackground) => api.runtime.sendMessage(m) as Promise<R>;

/**
 * Where this frame is among its parent's frames, as an XPath over the parent page. For a browser
 * that cannot name the frame element (runtime.getFrameId: Chrome, Edge and Safari have none), so
 * two frames with the same address are still told apart. A frame can compare its parent's
 * frames with itself across origins.
 */
export function framePlace(win: Window = window): ElementPath {
  try {
    const all = win.parent.frames;
    for (let i = 0; i < all.length; i++)
      if (all[i] === win) return { css: '', xpath: `(//iframe|//frame)[${i + 1}]` };
  } catch {
    // No parent to look in.
  }
  return { css: '', xpath: '' };
}

/**
 * Tells the top frame where this subframe is, and the notes it was given that it cannot place now.
 * The answer is the notes it shows, when the top has a viewer.
 */
export const tellTop = (api: Api, place: FramePlace, lost?: string[]): Promise<FrameReply> =>
  send<FrameReply>(api, {
    ink: 'frame',
    url: place.url,
    path: place.path,
    ...(lost?.length ? { lost } : {}),
  }).then(
    (ids) => (Array.isArray(ids) ? ids : undefined),
    () => undefined,
  );

/**
 * A subframe's side of the frame notes. It tells the top page where it is once it listens, and
 * again each time the top page wakes its frames, when a frame loads or a frame note arrives. The
 * top page sends the notes this frame shows when they change. Leaving the page tells the top page
 * the frame is gone. `lost` tells it which of them this frame cannot place, so the top page draws
 * them over the frame instead.
 */
export function joinTop(
  api: Api,
  v: InkViewer,
  place: FramePlace,
): { stop(): void; lost(ids: string[]): void } {
  let out: string[] = [];
  const ask = (): void =>
    void tellTop(api, place, out).then((ids) => {
      if (ids) v.claim?.(ids);
    });
  const onMsg = (m: ToContent): void => {
    if (m?.ink === 'claims') v.claim?.(m.ids);
    else if (m?.ink === 'wake') ask();
  };
  // A page kept in the back-forward cache comes back with its frames.
  const bye = (e: PageTransitionEvent): void => {
    if (!e.persisted) void send(api, { ink: 'frame' }).catch(() => {});
  };
  api.runtime.onMessage.addListener(onMsg);
  window.addEventListener('pagehide', bye);
  // The notes may have been given out again, to a frame that came later, before this one listened.
  ask();
  return {
    stop() {
      api.runtime.onMessage.removeListener(onMsg);
      window.removeEventListener('pagehide', bye);
    },
    lost(ids) {
      if (ids.join() === out.join()) return;
      out = ids;
      ask();
    },
  };
}

/**
 * The top frame's side: the subframes that run a viewer, and the frame notes each one shows
 * (pickFrames). A frame note no frame shows waits in the top page's tray. `share` gives the notes
 * out again after the record changed; it does nothing while the record and the frames are as before.
 */
export function frameDesk(api: Api, v: InkViewer): { share(): void; stop(): void } {
  const places = new Map<number, FramePlace>();
  const told = new Map<number, string>();
  // Notes each frame was given and cannot place. This page draws them over their frame.
  const lost = new Map<number, string[]>();
  let seen: PageRecord | null = null;
  const give = (asker?: number): string[] => {
    const rec = v.record();
    seen = rec;
    if (!rec) return [];
    // Notes with no ink may be given out too: no viewer shows them either way.
    const pick = pickFrames(rec.notes, places);
    for (const id of places.keys()) {
      const ids = pick.get(id) ?? [];
      const key = ids.join();
      if (told.get(id) === key) continue;
      told.set(id, key);
      if (id !== asker) void send(api, { ink: 'claims', frameId: id, ids }).catch(() => {});
    }
    const out = new Set([...lost.values()].flat());
    v.claim?.([...pick.values()].flat().filter((i) => !out.has(i)));
    return pick.get(asker ?? -1) ?? [];
  };
  const onMsg = (m: ToContent, _s: unknown, reply: (r: FrameReply) => void): true | undefined => {
    if (m?.ink !== 'frame') return;
    told.delete(m.id);
    lost.set(m.id, m.lost ?? []);
    if (m.url && m.path) places.set(m.id, { url: m.url, path: m.path });
    else places.delete(m.id);
    reply(give(m.id));
    return true;
  };
  api.runtime.onMessage.addListener(onMsg);
  return {
    share: () => {
      if (v.record() !== seen) give();
    },
    stop: () => api.runtime.onMessage.removeListener(onMsg),
  };
}

/**
 * What a subframe needs before its first paint: the top page's address, this frame's place in its
 * parent, and the notes the top page gives this frame. Undefined when the background has no tab
 * address.
 */
export async function frameParts(
  api: Api,
): Promise<{ top: string; frame: FramePlace; claims: string[] | undefined } | undefined> {
  const top = await send<TopReply | undefined>(api, { ink: 'top' });
  if (!top?.url) return undefined;
  const path = await send<FramePathReply>(api, { ink: 'framePath', frameId: top.frameId }).catch(
    () => undefined,
  );
  const frame = { url: location.href.split('#')[0]!, path: path ?? framePlace() };
  return { top: top.url, frame, claims: await tellTop(api, frame) };
}

/**
 * Frames load nothing until the top page with ink wakes them. A frame that
 * is still loading misses the first wake, so each frame load sends another.
 * Frames already awake ignore it.
 */
export function wakeFrames(api: Api, doc: Document): () => void {
  const wake = () => void send(api, { ink: 'wakeFrames' }).catch(() => {});
  if (doc.querySelector('iframe,frame')) wake();
  const onLoad = (e: Event) => {
    const n = (e.target as Element | null)?.localName;
    if (n === 'iframe' || n === 'frame') wake();
  };
  // Frame load events do not bubble, so listen in the capture phase.
  const cap = { capture: true };
  doc.addEventListener('load', onLoad, cap);
  return () => doc.removeEventListener('load', onLoad, cap);
}
