/**
 * The placement log of the diagnostics build. Only a build made with INK_DIAG_ORIGIN set carries
 * this file (build/targets.ts): every other build compiles it out.
 *
 * After each placing pass in the top page, it notes for each note what placed it, when that
 * changed since the last pass: the rung of the ladder (words, live text, box, media or the
 * screen), the box it matched and why the ink has the size it has, or that the note is hidden
 * with its element, or that it went to the tray. A note that leaves the page is noted too. Each
 * load gets its own number, so a note that blinks out between two loads, or in one, shows.
 *
 * The entries are kept in the extension's storage, the last few hundred only, and the line at
 * the top of the page shows the latest ones. They hold note ids, rungs, boxes and times, never
 * page content. The check page gets them with the gesture records and decides what to send.
 */
import type { Note, PageRecord, Placed, ResolveMethod } from 'pageink-core/types';
import type { Api } from '../api';
import { diagOf } from './modules';

/** Storage key of the entries. */
export const PLACE_KEY = 'diag:place';
/** How many entries are kept: a long session on the iPad, read once at its end. */
const KEEP = 2000;

export interface PlaceEntry {
  /** Wall clock. */
  at: number;
  /** Time since this page started loading, ms: the first entry of a note says when it showed. */
  ms: number;
  /** This page load, the same for every entry of one load. */
  load: string;
  /** The first characters of the note's id. */
  id: string;
  /** words, live, box, media, screen, hidden, tray, waiting or gone. */
  step: string;
  /** The box the note was placed on, in document pixels, rounded. */
  box?: [number, number, number, number];
  /** Where the ink went on the box and at what size. */
  why: string;
}

const STEP: Record<ResolveMethod, string> = {
  path: 'words',
  exact: 'words',
  fuzzy: 'words',
  live: 'live',
  box: 'box',
  refs: 'refs',
  media: 'media',
  viewport: 'screen',
};

const round = (r: { x: number; y: number; w: number; h: number }): [number, number, number, number] => [
  Math.round(r.x),
  Math.round(r.y),
  Math.round(r.w),
  Math.round(r.h),
];

/** The size the box had when the note was written, from the note's own anchor. */
function written(n: Note | undefined): { w: number; h: number } | undefined {
  const a = n?.anchor as
    | { box?: { up?: { w: number; h: number }[] }; frame?: { box?: { up?: { w: number; h: number }[] } } }
    | undefined;
  return (a?.box ?? a?.frame?.box)?.up?.[0];
}

type Level = { tag: string; id?: string; w: number; h: number };
type BoxLike = { up?: Level[]; n?: number; pre?: string; post?: string; path?: { css?: string } };

/**
 * For a note on a box that no rung found: what the page holds at each level of its box, from the
 * box up. p: elements at its path less that many steps, id: its id is in the page, t: elements of
 * its tag of about its width, shown. Then whether the words before and after it are in the page.
 * Counts only, never the page's words.
 */
export function trayWhy(n: Note | undefined, doc: Document | undefined = globalThis.document): string {
  const a = n?.anchor as { box?: BoxLike; frame?: { box?: BoxLike } } | undefined;
  const b = a?.box ?? a?.frame?.box;
  if (!b?.up?.length || !doc) return 'no rung found it';
  const css = (b.path?.css ?? '').split(' > ');
  const count = (sel: string): number => {
    try {
      return sel ? doc.querySelectorAll(sel).length : 0;
    } catch {
      return -1;
    }
  };
  const levels = b.up.map((L, k) => {
    const p = k < css.length ? count(css.slice(0, css.length - k).join(' > ')) : 0;
    const id = L.id ? (doc.getElementById(L.id) ? 'y' : 'n') : '-';
    let t = 0;
    for (const e of doc.getElementsByTagName(L.tag)) {
      const r = e.getBoundingClientRect();
      if (r.height > 0 && Math.abs(r.width - L.w) <= L.w / 4) t++;
    }
    return `${k}:${L.tag}${k === b.n ? '(stable)' : ''} p${p} id${id} t${t}`;
  });
  const text = doc.body?.textContent ?? '';
  const pre = b.pre ? (text.includes(b.pre) ? 'y' : 'n') : '-';
  const post = b.post ? (text.includes(b.post) ? 'y' : 'n') : '-';
  return `no rung found it; ${levels.join(', ')}; words before ${pre}, after ${post}`;
}

/** Why the ink of a placed note is where it is and at its size. */
export function whyOf(p: Placed, n: Note | undefined): string {
  const how = p.method === 'path' ? 'by its element' : p.method === 'exact' ? 'by its words' : p.method;
  if (p.method !== 'box') return `${how}, scale ${p.scale.toFixed(2)}`;
  const w = written(n);
  const b = p.anchorBox;
  if (!w) return `box, scale ${p.scale.toFixed(2)}`;
  if (Math.abs(b.w - w.w) < 1 && Math.abs(b.h - w.h) < 1) return 'box of the same size';
  if (Math.abs((b.w * w.h) / (b.h * w.w) - 1) < 0.02)
    return `box of the same shape, scale ${p.scale.toFixed(2)}`;
  return `box now ${Math.round(b.w)}x${Math.round(b.h)}, written ${Math.round(w.w)}x${Math.round(w.h)}: the ink keeps its size`;
}

/**
 * Returns the hook for ViewerOptions.hooks.onPass. `record`: the page's record as the viewer holds
 * it, for the notes' anchors.
 */
export function placeLog(
  api: Api,
  record: () => PageRecord | null | undefined,
): (placed: readonly Placed[], hidden: readonly Note[], tray: readonly Note[]) => void {
  const load = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  const last = new Map<string, string>();
  const shown: string[] = [];
  let chain: Promise<unknown> = Promise.resolve();
  return (placed, hidden, tray) => {
    const notes = new Map((record()?.notes ?? []).map((n) => [n.id, n]));
    const now = new Map<string, Omit<PlaceEntry, 'at' | 'ms' | 'load' | 'id'>>();
    for (const p of placed) {
      now.set(p.id, {
        step: STEP[p.method] ?? p.method,
        box: round(p.anchorBox),
        why: whyOf(p, notes.get(p.id)),
      });
    }
    for (const n of hidden)
      now.set(n.id, { step: 'hidden', why: 'its element is in the page but not shown' });
    for (const n of tray) now.set(n.id, { step: 'tray', why: trayWhy(notes.get(n.id)) });
    for (const id of last.keys()) {
      if (now.has(id)) continue;
      // In no list: still being decided, or no longer a note of the page.
      if (notes.has(id)) now.set(id, { step: 'waiting', why: 'not decided in this pass' });
      else now.set(id, { step: 'gone', why: 'not in the page record now' });
    }
    const fresh: PlaceEntry[] = [];
    for (const [id, e] of now) {
      // A box that moves by a pixel or two as the page settles is the same decision.
      const key = `${e.step}|${e.box?.map((v) => Math.round(v / 4)).join(',') ?? ''}|${e.why}`;
      if (last.get(id) === key) continue;
      if (e.step === 'gone') last.delete(id);
      else last.set(id, key);
      fresh.push({ at: Date.now(), ms: Math.round(performance.now()), load, id: id.slice(0, 6), ...e });
    }
    if (!fresh.length) return;
    for (const f of fresh) shown.push(`${f.id} ${f.step}${f.box ? ` ${f.box.join(',')}` : ''}`);
    diagOf().line?.place(`load ${load.slice(-4)}: ${shown.slice(-4).join('; ')}`);
    chain = chain
      .then(async () => {
        const r = await api.storage.local.get(PLACE_KEY);
        const list = Array.isArray(r[PLACE_KEY]) ? (r[PLACE_KEY] as PlaceEntry[]) : [];
        await api.storage.local.set({ [PLACE_KEY]: [...list, ...fresh].slice(-KEEP) });
      })
      .catch(() => {});
  };
}
