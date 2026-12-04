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

/** Covers the silent frames of a tab, or takes every cover away. Resolves to how many it covered. */
export async function coverTab(api: Api, tabId: number, on: boolean): Promise<number> {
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
  let res: chrome.scripting.InjectionResult<Here | null>[];
  try {
    res = (await sc.executeScript({ target: all, func: hereIn })) as chrome.scripting.InjectionResult<Here | null>[];
  } catch {
    return 0;
  }
  const quiet = silentFrames(res.map((r) => ({ frameId: r.frameId, here: (r.result as Here | null) ?? null })));
  let n = 0;
  for (const [frameId, places] of quiet) {
    const target = { tabId, frameIds: [frameId] };
    try {
      await sc.executeScript({ target, files: ['content/cover.js'] });
      const [r] = await sc.executeScript({
        target,
        func: (p: number[]) =>
          (globalThis as { __ink?: { cover?: { start(p: number[]): number } } }).__ink?.cover?.start(p) ?? 0,
        args: [places],
      });
      n += Number(r?.result) || 0;
    } catch {
      // The frame went meanwhile.
    }
  }
  return n;
}
