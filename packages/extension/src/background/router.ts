/**
 * Background message handling. The background only wakes for pages with ink,
 * for frames, for the popup and for the options page.
 */
import type { ElementPath } from 'pageink-core/types';
import type { Api } from '../api';
import { framePathIn } from '../content/frame-path';
import type { BarUp, PlaceReply, StateReply, ToBackground, ToContent, ToPlace, TopReply } from '../messages';
import { type Attention, BADGE } from './attention';
import { coverTab, healTab, keysIn, offsetOf } from './cover';
import type { Syncer } from './syncer';
import { tellFrameClosed, tellPageClosed } from './tell';
import { watchTab } from './watch';

/**
 * The path of the frame element of frame `frameId`, asked of every frame of the tab. Only a
 * browser that can name a frame element answers (framePathIn). Elsewhere, and when a frame
 * refuses, it is undefined and the frame uses its place among its parent's frames.
 */
export async function framePathFrom(
  api: Api,
  tabId: number,
  frameId: number,
): Promise<ElementPath | undefined> {
  const sc = api.scripting;
  if (!sc?.executeScript || typeof (api.runtime as { getFrameId?: unknown }).getFrameId !== 'function')
    return undefined;
  try {
    const res = await sc.executeScript({
      target: { tabId, allFrames: true },
      func: framePathIn,
      args: [frameId],
    });
    return (res ?? []).map((r) => r.result as ElementPath | null).find((p) => !!p) ?? undefined;
  } catch {
    return undefined;
  }
}

export interface RouterDeps {
  api: Api;
  syncer: Syncer;
  /** Work out what the action should ask for, show it, and return it. */
  attention?: () => Promise<Attention>;
  /** Record what the reader did with the backup prompt. */
  nudge?: (act: 'dismiss' | 'export' | 'chosen') => Promise<void>;
  /** A page with ink reported in, from this address. */
  onPage?: (url: string) => void;
  /** The connect screen's messages. */
  place?: (m: ToPlace) => Promise<PlaceReply>;
  /** Extra handlers, used by the e2e build. */
  extra?: (m: { ink: string }) => Promise<unknown> | undefined;
}

type Sender = chrome.runtime.MessageSender;

/** The last pointer that went on into another frame, per tab (`here`). */
const here = new Map<number, ToContent>();

const toTab = (api: Api, tabId: number, m: ToContent, frameId?: number) =>
  (frameId === undefined
    ? api.tabs.sendMessage(tabId, m)
    : api.tabs.sendMessage(tabId, m, { frameId })) as Promise<unknown>;

/**
 * A frame's word for the one bar, which the top frame did not take. When the top frame has ink off
 * for its site, or has no PageInk at all (a page the browser keeps the extension out of, as a site
 * the reader did not allow in Safari), no bar can ever take it: the frame is told ink is off, so its
 * PageInk lets go of the stroke it holds and leaves the pen to the page from then on, as it does on
 * a site where ink is off. Otherwise the top frame's tools are on their way and the frame asks again.
 */
async function upOrOff(api: Api, tabId: number, frameId: number, m: BarUp): Promise<unknown> {
  const r = await toTab(api, tabId, { ink: 'up', id: frameId, m }, 0).catch(() => undefined);
  if (r !== undefined) return r;
  const st = (await toTab(api, tabId, { ink: 'state' }, 0).catch(() => null)) as StateReply | null;
  if (st && !st.off) return undefined;
  await toTab(api, tabId, { ink: 'site', on: false }, frameId).catch(() => {});
  // No PageInk in the page itself: the browser keeps it out, which a person can change. A pen wrote
  // in the frame: the frame says so where it wrote. Ink off for the site was the person's choice.
  if (!st) {
    const s = m.k === 'ink' ? m.g.samples.at(-1) : undefined;
    await tellPageClosed(api, tabId, frameId, s);
  }
  return false;
}

/** Set draw in the top frame of a tab. Missing stubs (browser pages) are ignored. */
export const drawIn = (api: Api, tabId: number, on?: boolean) =>
  toTab(api, tabId, on === undefined ? { ink: 'draw' } : { ink: 'draw', on }, 0).catch(() => undefined);

/** Number of notes on the action button for one tab. Zero clears it. */
export async function setBadge(api: Api, tabId: number, n: number): Promise<void> {
  const action = api.action;
  if (!action?.setBadgeText) return;
  const text = n > 0 ? (n > 99 ? '99+' : String(n)) : '';
  try {
    await action.setBadgeText({ tabId, text });
    if (text) {
      await action.setBadgeBackgroundColor?.({ tabId, color: BADGE.note });
      await action.setBadgeTextColor?.({ tabId, color: BADGE.text });
    }
  } catch {
    // The tab closed meanwhile.
  }
}

/** The extension's own pages that may change the place, the lock and the settings. */
const OWN_PAGES = ['popup.html', 'options.html'];

/** The path of an extension address, without query or fragment, or null when it is not one. */
function extensionPath(api: Api, url: string | undefined): string | null {
  if (!url) return null;
  let base: string;
  try {
    base = api.runtime.getURL('/');
  } catch {
    return null;
  }
  if (!url.startsWith(base)) return null;
  return url.slice(base.length).split(/[?#]/)[0]!;
}

/**
 * True only for the popup or the options page itself, at the top of its window or tab. Not a
 * content script, and not another extension page such as pdf.html, which any site may show in
 * a frame.
 */
export function ownPage(api: Api, s: Sender): boolean {
  const path = extensionPath(api, s.url);
  if (path === null || !OWN_PAGES.includes(path)) return false;
  if (s.tab) {
    // Inside a tab: the tab's own top frame, showing that page.
    if ((s.frameId ?? 0) !== 0) return false;
    const top = extensionPath(api, s.tab.url);
    if (s.tab.url !== undefined && (top === null || !OWN_PAGES.includes(top))) return false;
  }
  return true;
}

/** True when the sender is another extension page, such as pdf.html. */
const otherExtensionPage = (api: Api, s: Sender): boolean => {
  const path = extensionPath(api, s.url);
  return path !== null && !OWN_PAGES.includes(path);
};

/** True when the sender is the top frame of the active tab of its window. */
async function activeTop(api: Api, s: Sender): Promise<boolean> {
  const tab = s.tab;
  if (!tab || tab.id === undefined || (s.frameId ?? 0) !== 0 || tab.active === false) return false;
  try {
    const [now] = await api.tabs.query({ active: true, windowId: tab.windowId });
    return now?.id === tab.id;
  } catch {
    return false;
  }
}

const NOT_ALLOWED = { error: 'not allowed' };

/**
 * Safari: the bytes of the last PDF each tab handed to the viewer page, as base64, kept while the
 * background runs so a reload of the viewer opens it again at once. At most a few tabs. A viewer
 * page that finds nothing loads the PDF address again, and the PDF chunk hands it over anew.
 */
const keptPdf = new Map<number, { url: string; parts: string[]; n: number }>();
const KEEP_TABS = 4;

/** The viewer page at the top of its tab, never pdf.html in a frame of some site. */
function topViewer(api: Api, s: Sender): boolean {
  return extensionPath(api, s.url) === 'pdf.html' && (s.frameId ?? 0) === 0 && s.tab?.id !== undefined;
}

/** Hand-off of a PDF from the PDF chunk to the viewer page in the same tab (handoff.ts). */
function pdfHandoff(api: Api, m: ToBackground, s: Sender): Promise<unknown> | undefined {
  const tabId = s.tab?.id;
  if (m.ink === 'pdfKeep') {
    // From the content script on the PDF address, in the top frame of its tab.
    if (tabId === undefined || (s.frameId ?? 0) !== 0 || extensionPath(api, s.url) !== null) return undefined;
    const n = m.parts ?? 1;
    const i = m.part ?? 0;
    if (
      typeof m.url !== 'string' ||
      typeof m.data !== 'string' ||
      s.url?.split('#')[0] !== m.url.split('#')[0] ||
      !(Number.isInteger(n) && n >= 1 && Number.isInteger(i) && i >= 0 && i < n)
    )
      return Promise.resolve(false);
    // Part 0 starts the PDF anew. A later part must follow the parts before it, of the same PDF.
    const was = keptPdf.get(tabId);
    if (i > 0 && !(was && was.url === m.url && was.n === n && was.parts.length === i))
      return Promise.resolve(false);
    const kept = i > 0 && was ? was : { url: m.url, parts: [], n };
    kept.parts.push(m.data);
    keptPdf.delete(tabId);
    keptPdf.set(tabId, kept);
    for (const k of keptPdf.keys()) if (keptPdf.size > KEEP_TABS) keptPdf.delete(k);
    return Promise.resolve(true);
  }
  if (m.ink === 'pdfTake') {
    if (!topViewer(api, s)) return Promise.resolve(undefined);
    const kept = keptPdf.get(tabId!);
    if (!kept || kept.url !== m.url || kept.parts.length !== kept.n) return Promise.resolve(undefined);
    if (m.part === undefined) return Promise.resolve(kept.n === 1 ? kept.parts[0] : undefined);
    const data = kept.parts[m.part];
    return Promise.resolve(data === undefined ? undefined : { data, parts: kept.n });
  }
  return undefined;
}

export function route(d: RouterDeps, m: ToBackground, s: Sender): Promise<unknown> | undefined {
  const { api } = d;
  const tabId = s.tab?.id;
  if (m.ink === 'pdfKeep' || m.ink === 'pdfTake') return pdfHandoff(api, m, s);
  // pdf.html can be shown in a frame by any site. It needs the picture of its tab, nothing else.
  if (otherExtensionPage(api, s) && m.ink !== 'capture') return undefined;
  switch (m.ink) {
    case 'top': {
      const r: TopReply = { url: s.tab?.url ?? '', frameId: s.frameId ?? 0 };
      return Promise.resolve(r);
    }
    case 'framePath':
      if (tabId === undefined) return Promise.resolve(undefined);
      return framePathFrom(api, tabId, m.frameId);
    case 'wakeFrames':
      if (tabId === undefined) return Promise.resolve(undefined);
      return toTab(api, tabId, { ink: 'wake' }).catch(() => undefined);
    case 'frame':
      // A subframe tells the top frame, which gives out the frame notes, where it is.
      if (tabId === undefined || !s.frameId) return Promise.resolve(undefined);
      return toTab(
        api,
        tabId,
        { ink: 'frame', id: s.frameId, url: m.url, path: m.path, ...(m.lost ? { lost: m.lost } : {}) },
        0,
      ).catch(() => undefined);
    case 'up':
      // A subframe's message for the one bar, which only the top frame has.
      if (tabId === undefined || !s.frameId) return Promise.resolve(undefined);
      return upOrOff(api, tabId, s.frameId, m.m);
    case 'down':
      // The bar's pen, from the top frame only, to every frame of its tab.
      if (tabId === undefined || s.frameId) return Promise.resolve(undefined);
      return toTab(api, tabId, { ink: 'down', m: m.m }).catch(() => undefined);
    case 'here':
      // A pointer went on into another frame. A frame whose tools come in later asks for the last word.
      if (tabId === undefined) return Promise.resolve(undefined);
      if (!m.k) return Promise.resolve(here.get(tabId));
      if (here.size > 99) here.clear();
      here.set(tabId, { ink: 'here', k: m.k, t: m.t ?? 0 });
      return toTab(api, tabId, { ink: 'here', k: m.k, t: m.t ?? 0 }).catch(() => undefined);
    case 'barUp':
      // A pen wrote in a subframe: the top frame shows the bar. It never turns Draw on. Frames the
      // stub did not get into get it now, so the next stroke there is taken.
      if (tabId === undefined || !s.frameId) return Promise.resolve(undefined);
      void healTab(api, tabId);
      return toTab(api, tabId, { ink: 'wake', t: 1 }, 0).catch(() => undefined);
    case 'cover':
      // Draw turned on or off in the top frame: frames with no PageInk inside are covered or not.
      if (tabId === undefined || s.frameId) return Promise.resolve(0);
      // The focus may be in a frame already, by Tab before Draw turned on, so no blur comes: one look.
      if (m.on === true) void keysIn(api, tabId, true, 1);
      // Draw on, and an app frame PageInk cannot get into: the page says what to turn on.
      return coverTab(
        api,
        tabId,
        m.on,
        m.on === true ? (f, p) => tellFrameClosed(api, tabId, f, p) : undefined,
      );
    case 'keys':
      // The focus went into a frame, from the top page or from another frame: the bar's keys work there too.
      if (tabId === undefined) return Promise.resolve(0);
      return keysIn(api, tabId, m.draw);
    case 'watch':
      // The top frame asks to hear from the frames its notes are on.
      if (tabId === undefined || s.frameId || !Array.isArray(m.w)) return Promise.resolve(undefined);
      return watchTab(api, tabId, m.w.map(String), m.d && typeof m.d === 'object' ? m.d : undefined);
    case 'fc':
      // A frame says what it shows, for the top frame only.
      if (tabId === undefined || !s.frameId) return Promise.resolve(undefined);
      return toTab(api, tabId, { ink: 'fc', c: m.c }, 0).catch(() => undefined);
    case 'offset':
      // Where a frame some levels down starts on the top page's screen, for the top frame's bar.
      if (tabId === undefined || s.frameId) return Promise.resolve(undefined);
      return offsetOf(api, tabId, m.p);
    case 'claims':
      // Only the top frame gives out frame notes, and only to a subframe.
      if (tabId === undefined || s.frameId || !m.frameId) return Promise.resolve(undefined);
      return toTab(api, tabId, { ink: 'claims', ids: m.ids }, m.frameId).catch(() => undefined);
    case 'capture': {
      // Safari on iPad may have no captureVisibleTab. Then there is no picture, not an error.
      // Only for the top frame of the active tab that asks: a frame never gets a picture of
      // the page around it, and a tab in the background never gets one of another tab.
      const tab = s.tab;
      if (!tab || typeof api.tabs.captureVisibleTab !== 'function') return Promise.resolve(undefined);
      return activeTop(api, s)
        .then((ok) => (ok ? api.tabs.captureVisibleTab(tab.windowId, { format: 'png' }) : undefined))
        .catch(() => undefined);
    }
    case 'draw':
      // From the popup only: a page never switches draw on in another tab.
      if (!ownPage(api, s)) return Promise.resolve(NOT_ALLOWED);
      return drawIn(api, m.tabId, m.on);
    case 'badge':
      if (tabId === undefined) return Promise.resolve(undefined);
      if (m.n > 0 && s.tab?.url && (s.frameId ?? 0) === 0) d.onPage?.(s.tab.url);
      return setBadge(api, tabId, m.n);
    case 'sync':
      if (!ownPage(api, s)) return Promise.resolve(NOT_ALLOWED);
      return d.syncer.full();
    case 'attention':
      if (!ownPage(api, s)) return Promise.resolve(NOT_ALLOWED);
      return d.attention?.() ?? Promise.resolve(undefined);
    case 'reconnected':
      if (!ownPage(api, s)) return Promise.resolve(NOT_ALLOWED);
      return d.syncer.full().then(async (r) => {
        await d.attention?.();
        return r;
      });
    case 'nudge':
      if (!ownPage(api, s)) return Promise.resolve(NOT_ALLOWED);
      return (d.nudge?.(m.act) ?? Promise.resolve()).then(() => d.attention?.());
    case 'place':
    case 'connect':
    case 'useFolder':
    case 'disconnect':
    case 'copyAll':
    case 'lock':
      // Only the popup and the options page may, never a content script or a framed page.
      if (!ownPage(api, s)) return Promise.resolve(NOT_ALLOWED);
      return (d.place?.(m) ?? Promise.resolve({ error: 'none' })).then(async (r) => {
        if (m.ink !== 'place') await d.attention?.();
        return r;
      });
    default:
      return d.extra?.(m);
  }
}

export function listen(d: RouterDeps): void {
  d.api.runtime.onMessage.addListener((m: ToBackground, s: Sender, reply: (r?: unknown) => void) => {
    if (!m || typeof m.ink !== 'string') return;
    // A handler that throws must still answer, or the sender waits for a reply that never comes.
    let p: Promise<unknown> | undefined;
    try {
      p = route(d, m, s);
    } catch (e) {
      p = Promise.reject(e);
    }
    if (!p) return;
    p.then(reply, (e) => reply({ error: String(e) }));
    return true;
  });
  // Safari on iPad has no keyboard commands. The draw toggle is in the popup there.
  d.api.commands?.onCommand?.addListener(async (name: string, tab?: chrome.tabs.Tab) => {
    if (name !== 'toggle-draw') return;
    const id = tab?.id ?? (await d.api.tabs.query({ active: true, currentWindow: true }))[0]?.id;
    if (id !== undefined) await drawIn(d.api, id);
  });
}
