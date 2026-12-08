/**
 * Frames with no PageInk inside, covered while Draw is on (content/cover.ts).
 *
 * When the top page turns Draw on, or a frame loads while it is on, the background asks every
 * frame of the tab where it is (scripting.executeScript into all frames). A frame where the stub
 * runs answers with its place among its parent's frames, from the top down, and how many frames
 * it holds. A frame the browser keeps extensions out of gives no answer. So for each page with
 * PageInk, the frames it holds that gave no answer are silent, and that page covers them. A
 * silent frame inside a silent frame is under its parent's cover.
 *
 * Nothing loads in a frame that answers: the question is a few lines that read its place.
 */
import type { Api } from '../api';
import { tellFrameClosed } from './tell';

/** What a frame says of itself. Null where the stub does not run. */
export interface Here {
  /** Its place among its parent's frames, then the parent's among its parent's, from the top down. */
  p: number[];
  /** How many frames it holds. */
  n: number;
}

/** Runs in every frame through scripting.executeScript, so it holds everything it needs. */
export function hereIn(): Here | null {
  // The stub keeps its modules in this object, in the extension's own world of the frame.
  if (!(globalThis as { __ink?: unknown }).__ink) return null;
  const p: number[] = [];
  for (let w: Window = window; w !== w.parent; w = w.parent) {
    // A parent's frames can be read across origins.
    const all = w.parent.frames;
    let i = 0;
    while (i < all.length && all[i] !== w) i++;
    p.unshift(i);
  }
  return { p, n: window.frames.length };
}

/**
 * For each frame with PageInk that holds silent frames: its frame id and their places among its
 * frames. `found` is every answer, with its frame id.
 */
export function silentFrames(found: { frameId: number; here: Here | null }[]): Map<number, number[]> {
  const known = new Set(found.flatMap((f) => (f.here ? [f.here.p.join('.')] : [])));
  const out = new Map<number, number[]>();
  for (const { frameId, here } of found) {
    if (!here) continue;
    const quiet: number[] = [];
    for (let i = 0; i < here.n; i++) if (!known.has([...here.p, i].join('.'))) quiet.push(i);
    if (quiet.length) out.set(frameId, quiet);
  }
  return out;
}

/**
 * Covers the silent frames of a tab, or takes every cover away. Resolves to how many it covered.
 * `light`: Draw is off and a pen was seen in the tab, so the covers take only the pen.
 */
export async function coverTab(api: Api, tabId: number, on: boolean | 'light'): Promise<number> {
  const sc = api.scripting;
  if (!sc?.executeScript) return 0;
  const all = { tabId, allFrames: true };
  // Covers from a look before go first: a frame may have come to life since.
  await sc
    .executeScript({
      target: all,
      func: () => (globalThis as { __ink?: { cover?: { stop(): void } } }).__ink?.cover?.stop(),
    })
    .catch(() => {});
  if (!on) return 0;
  // A frame the extension can script but where the stub did not run gets it now (healTab), so it
  // takes ink itself. Then every frame is asked where it is.
  await healTab(api, tabId);
  let res: chrome.scripting.InjectionResult<Here | null>[];
  try {
    res = (await sc.executeScript({
      target: all,
      func: hereIn,
    })) as chrome.scripting.InjectionResult<Here | null>[];
  } catch {
    return 0;
  }
  const quiet = silentFrames(
    res.map((r) => ({ frameId: r.frameId, here: (r.result as Here | null) ?? null })),
  );
  let n = 0;
  for (const [frameId, places] of quiet) {
    const target = { tabId, frameIds: [frameId] };
    try {
      await sc.executeScript({ target, files: ['content/cover.js'] });
      const [r] = await sc.executeScript({
        target,
        func: (p: number[], light: boolean) =>
          (
            globalThis as { __ink?: { cover?: { start(p: number[], l: boolean): number } } }
          ).__ink?.cover?.start(p, light) ?? 0,
        args: [places, on === 'light'],
      });
      n += Number(r?.result) || 0;
    } catch {
      // The frame went meanwhile.
    }
    // Draw on, and an app frame PageInk cannot get into: the page says what to turn on.
    if (on === true) await tellFrameClosed(api, tabId, frameId, places);
  }
  return n;
}

/** What a frame says of its place, for offsetOf. */
export interface Places {
  /** Its path from the top page down. */
  p: number[];
  /** Where each of its frames starts on its screen, by place among its frames. */
  r: ([number, number] | null)[];
  /** Its address. */
  u: string;
  /** Each of its embeds: the address it shows and where it starts on its screen. */
  e: [string, number, number][];
}

/** Runs in every frame: where it is, and where each of its frames starts on its screen. */
export function placesIn(): Places {
  const p: number[] = [];
  for (let w: Window = window; w !== w.parent; w = w.parent) {
    const all = w.parent.frames;
    let i = 0;
    while (i < all.length && all[i] !== w) i++;
    p.unshift(i);
  }
  const at = (el: Element): [number, number] => {
    const b = el.getBoundingClientRect();
    return [b.left + el.clientLeft, b.top + el.clientTop];
  };
  const els = [...document.querySelectorAll('iframe,frame,object')];
  const r: ([number, number] | null)[] = [];
  for (let i = 0; i < window.frames.length; i++) {
    const el = els.find((e) => (e as HTMLIFrameElement).contentWindow === window.frames[i]);
    r.push(el ? at(el) : null);
  }
  // An embed does not name its window, and the order of frames is the order they were made in.
  const e = [...document.querySelectorAll('embed')].map((el): [string, number, number] => [
    el.src,
    ...at(el),
  ]);
  return { p, r, u: location.href, e };
}

/**
 * Where the frame at path `p` starts on the top page's screen: the sum of where each frame on the
 * way starts on its parent's. A frame its parent does not find by its window is the embed that
 * shows its address, or the parent's only embed. Undefined when a page on the way does not answer.
 */
export async function offsetOf(
  api: Api,
  tabId: number,
  p: number[],
): Promise<{ x: number; y: number } | undefined> {
  const sc = api.scripting;
  if (!sc?.executeScript || !p.length) return undefined;
  try {
    const res = await sc.executeScript({ target: { tabId, allFrames: true }, func: placesIn });
    const by = new Map(
      res.map((x) => x.result as Places | null).flatMap((x) => (x ? [[x.p.join('.'), x] as const] : [])),
    );
    let x = 0;
    let y = 0;
    for (let j = 0; j < p.length; j++) {
      const up = by.get(p.slice(0, j).join('.'));
      const u = by.get(p.slice(0, j + 1).join('.'))?.u;
      const em = up?.e.find((e) => e[0] === u) ?? (up?.e.length === 1 ? up.e[0] : undefined);
      const at = up?.r[p[j]!] ?? em?.slice(1);
      if (!at) return undefined;
      x += at[0] as number;
      y += at[1] as number;
    }
    return { x, y };
  } catch {
    return undefined;
  }
}

/**
 * Puts the stub in every frame of a tab that the extension can script but where it did not run.
 * Chromium now and then leaves it out of an inline frame an ad script writes inside a blank one,
 * and a pen there would reach nothing. Asked when Draw turns on and when a pen writes in a frame.
 * Resolves to how many frames got it.
 */
export async function healTab(api: Api, tabId: number): Promise<number> {
  const sc = api.scripting;
  if (!sc?.executeScript) return 0;
  let res: chrome.scripting.InjectionResult<unknown>[];
  try {
    res = await sc.executeScript({
      target: { tabId, allFrames: true },
      func: () => !!(globalThis as { __ink?: unknown }).__ink,
    });
  } catch {
    return 0;
  }
  const bare = res.filter((r) => r.result === false).map((r) => r.frameId);
  if (!bare.length) return 0;
  try {
    await sc.executeScript({ target: { tabId, frameIds: bare }, files: ['stub.js'] });
  } catch {
    return 0;
  }
  return bare.length;
}

/**
 * The bar's keys in frames that have the focus. A frame focused by Tab alone loaded nothing, so it
 * hears no key. Each frame of the tab that has the focus, has the stub and has no PageInk keys yet
 * gets the reach chunk, which sends Escape, Undo, Redo and the tools' letters to the bar as a
 * guest's viewer would (content/reach.ts guestKeys). The pen it reads comes as every frame's does.
 * Nothing else loads. A frame with keys asks again when the focus leaves it, so Tab from frame to
 * frame keeps them. `tries`: looks for the focus that many times, 120 ms apart. Resolves to how many
 * frames got keys.
 */
export async function keysIn(api: Api, tabId: number, draw: boolean, tries = 4): Promise<number> {
  const sc = api.scripting;
  if (!sc?.executeScript) return 0;
  try {
    let frameIds: number[] = [];
    // The top page hears its blur before a frame in another process says it has the focus.
    for (let i = 0; i < tries && !frameIds.length; i++) {
      if (i) await new Promise((r) => setTimeout(r, 120));
      const res = await sc.executeScript({
        target: { tabId, allFrames: true },
        func: () => {
          const w = (globalThis as { __ink?: { keyed?: boolean } }).__ink;
          return !!w && !w.keyed && document.hasFocus();
        },
      });
      frameIds = res.filter((r) => r.frameId && r.result === true).map((r) => r.frameId);
    }
    if (!frameIds.length) return 0;
    const target = { tabId, frameIds };
    await sc.executeScript({ target, files: ['content/reach.js'] });
    const on = await sc.executeScript({ target, func: startKeys, args: [draw] });
    return on.filter((r) => r.result === true).length;
  } catch {
    return 0;
  }
}

/** Runs in a frame through scripting.executeScript, so it holds everything it needs. */
export function startKeys(draw: boolean): boolean {
  type Reach = { guestKeys(api: unknown, pen: () => unknown): unknown };
  const g = globalThis as {
    __ink?: { keyed?: boolean; reach?: Reach };
    browser?: typeof chrome;
    chrome?: typeof chrome;
  };
  const w = g.__ink;
  if (!w?.reach || w.keyed) return false;
  w.keyed = true;
  const api = (g.browser?.runtime?.id ? g.browser : g.chrome)!;
  let pen: unknown = { draw };
  api.runtime.onMessage.addListener((m: { ink?: string; m?: { k?: string; s?: unknown } }) => {
    if (m?.ink === 'down' && m.m?.k === 'pen') pen = m.m.s;
  });
  w.reach.guestKeys(api, () => pen);
  // Tab on into another frame: that one gets keys too.
  const next = (): void =>
    void (
      api.runtime.sendMessage({
        ink: 'keys',
        draw: !!(pen as { draw?: boolean })?.draw,
      }) as Promise<unknown>
    ).catch?.(() => {});
  addEventListener('blur', next);
  // Tab may have gone on before the keys were in, and then no blur comes here: ask at once.
  if (!document.hasFocus()) next();
  return true;
}
