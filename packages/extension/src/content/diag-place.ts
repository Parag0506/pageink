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
  /** The note's origin, document pixels to a tenth: two steps that place it apart show here. */
  o?: [number, number];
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
 * How what is at the bottom of the screen is built: from the element under the middle of the
 * bottom edge, past the ink layer, up to the root, each with its tag, id, computed position, a
 * transform or will-change when it has one, and its box on the screen. Structure only, never the
 * page's words: a bar fixed or sticky at the bottom, and what moves it, shows here.
 */
export function bottomChain(doc: Document | undefined = globalThis.document): string {
  const win = doc?.defaultView;
  if (!doc || !win) return '';
  const el = doc
    .elementsFromPoint(win.innerWidth / 2, win.innerHeight - 30)
    .find((e) => e.localName !== 'ink-layer' && e !== doc.documentElement && e !== doc.body);
  const out: string[] = [];
  for (let e: Element | null = el ?? null; e && e !== doc.documentElement; e = e.parentElement) {
    const cs = win.getComputedStyle(e);
    const r = e.getBoundingClientRect();
    const id = e.id ? `#${e.id.slice(0, 32)}` : '';
    const tf = cs.transform !== 'none' ? ' tf' : '';
    const wc = cs.willChange !== 'auto' ? ` wc:${cs.willChange}` : '';
    const ins = cs.position === 'fixed' || cs.position === 'sticky' ? ` b:${cs.bottom} t:${cs.top}` : '';
    out.push(
      `${e.localName}${id} ${cs.position}${ins}${tf}${wc} ${round({ x: r.left, y: r.top, w: r.width, h: r.height }).join(',')}`,
    );
  }
  return `vh ${win.innerHeight} ch ${doc.documentElement.clientHeight} sy ${Math.round(win.scrollY)}: ${out.join(' < ')}`;
}

const rectOf = (e: Element): [number, number, number, number] => {
  const r = e.getBoundingClientRect();
  return round({ x: r.left, y: r.top, w: r.width, h: r.height });
};

/** A short name for an element: its tag, id and first class, no words. */
const nameOf = (e: Element): string =>
  `${e.localName}${e.id ? `#${e.id.slice(0, 32)}` : ''}${typeof e.className === 'string' && e.className.trim() ? `.${e.className.trim().split(/\s+/)[0]!.slice(0, 24)}` : ''}`;

/**
 * What lies under a note's ink box, as the refs chunk samples it when the note is written: 7 by
 * 7 points over the box, the page's element on top at each, and the box that stays on the screen
 * it is held in (the nearest fixed or sticky element up). Per such box: how many points hit it,
 * its share of the ink box, its place in document pixels, its z order, pointer events and
 * visibility when not the usual, the element most often on top in it (an iframe of another
 * origin says so), and the fixed or sticky elements round it up to the root. Then the points on
 * the page. Structure only, never the page's words.
 */
export function underInk(
  box: { x: number; y: number; w: number; h: number },
  doc: Document | undefined = globalThis.document,
): string {
  const win = doc?.defaultView;
  if (!doc || !win) return '';
  const up = (e: Element): Element | null =>
    e.parentElement ?? ((e.getRootNode() as ShadowRoot).host as Element | undefined) ?? null;
  const pinned = (e: Element): boolean => /fixed|sticky/.test(win.getComputedStyle(e).position);
  const hits = new Map<Element | null, Map<Element, number>>();
  for (let i = 0; i < 49; i++) {
    const x = box.x + (box.w * ((i % 7) + 0.5)) / 7 - win.scrollX;
    const y = box.y + (box.h * (((i / 7) | 0) + 0.5)) / 7 - win.scrollY;
    const e = doc.elementsFromPoint(x, y).find((n) => n.localName !== 'ink-layer');
    if (!e) continue;
    let h: Element | null = e;
    while (h && h !== doc.documentElement && !pinned(h)) h = up(h);
    if (h === doc.documentElement) h = null;
    const m = hits.get(h) ?? new Map<Element, number>();
    m.set(e, (m.get(e) ?? 0) + 1);
    hits.set(h, m);
  }
  const out: string[] = [];
  for (const [h, m] of hits) {
    const n = [...m.values()].reduce((a, b) => a + b, 0);
    const topEl = [...m.entries()].sort((a, b) => b[1] - a[1])[0]![0];
    let frame = '';
    if (topEl.localName === 'iframe') {
      let same = false;
      try {
        same = !!(topEl as HTMLIFrameElement).contentDocument;
      } catch {}
      frame = same ? ' frame:same' : ' frame:other';
    }
    if (!h) {
      out.push(`page hits${n} top ${nameOf(topEl)}${frame}`);
      continue;
    }
    const cs = win.getComputedStyle(h);
    const q = h.getBoundingClientRect();
    const r = { x: q.left + win.scrollX, y: q.top + win.scrollY, w: q.width, h: q.height };
    const w = Math.min(box.x + box.w, r.x + r.w) - Math.max(box.x, r.x);
    const t = Math.min(box.y + box.h, r.y + r.h) - Math.max(box.y, r.y);
    const share = w > 0 && t > 0 ? Math.round((100 * w * t) / (box.w * box.h)) : 0;
    const ring: string[] = [];
    for (let e = up(h); e && e !== doc.documentElement; e = up(e))
      if (pinned(e)) ring.push(`${nameOf(e)} ${win.getComputedStyle(e).position} ${rectOf(e).join(',')}`);
    out.push(
      `${nameOf(h)} ${cs.position} hits${n} share${share} ${round(r).join(',')} z${cs.zIndex}` +
        `${cs.pointerEvents !== 'auto' ? ` pe:${cs.pointerEvents}` : ''}${cs.visibility !== 'visible' ? ` vis:${cs.visibility}` : ''}` +
        `${cs.transform !== 'none' ? ' tf' : ''} top ${nameOf(topEl)}${frame}${ring.length ? ` in ${ring.join(' < ')}` : ''}`,
    );
  }
  return `ink ${round(box).join(',')} sy ${Math.round(win.scrollY)} vh ${win.innerHeight}: ${out.join(' | ')}`;
}

/** What a note's anchor names and which of it is in the page now: ids and kinds, no words. */
export function anchorFacts(n: Note | undefined, doc: Document | undefined = globalThis.document): string {
  const a = n?.anchor as
    | {
        type?: string;
        box?: BoxLike & { up?: Level[] };
        refs?: { css: string; k?: number; e?: string; f?: number; x?: number; y?: number }[];
        path?: { css?: string };
      }
    | undefined;
  if (!a || !doc) return '';
  const has = (css: string): string => {
    try {
      return doc.querySelector(css) ? 'y' : 'n';
    } catch {
      return '?';
    }
  };
  const up = (a.box?.up ?? []).map(
    (L, k) =>
      `${L.tag}${L.id ? `#${L.id.slice(0, 32)}${doc.getElementById(L.id) ? '+' : '-'}` : ''}${k === a.box?.n ? '*' : ''}`,
  );
  // Each reference's stored offset and, when found, its box in the document now: two loads that
  // place a note apart by its references show which one moved.
  const at = (css: string): string => {
    try {
      const e = doc.querySelector(css);
      const v = doc.defaultView;
      if (!e || !v) return '';
      const r = e.getBoundingClientRect();
      return ` [${[r.left + v.scrollX, r.top + v.scrollY, r.width, r.height].map((n) => Math.round(n * 10) / 10).join(',')}]`;
    } catch {
      return '';
    }
  };
  const off = (f: { x?: number; y?: number }) => `@${f.x ?? '-'},${f.y ?? '-'}`;
  const refs = (a.refs ?? []).map(
    (f) =>
      `k${f.k ?? 0}${f.e ? `:${f.e}` : ''}${f.f ? 'f' : ''}${f.k === 4 ? '' : has(f.css)}${off(f)}${f.k === 4 ? '' : at(f.css)}`,
  );
  return `anchor ${a.type} path ${has(a.path?.css ?? '')} box ${up.join('<') || '-'} n${a.box?.n ?? '-'} refs ${refs.join(',') || '-'}`;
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
  const noted = new Set<string>();
  let chain: Promise<unknown> = Promise.resolve();
  const save = (fresh: PlaceEntry[]): void => {
    chain = chain
      .then(async () => {
        const r = await api.storage.local.get(PLACE_KEY);
        const list = Array.isArray(r[PLACE_KEY]) ? (r[PLACE_KEY] as PlaceEntry[]) : [];
        await api.storage.local.set({ [PLACE_KEY]: [...list, ...fresh].slice(-KEEP) });
      })
      .catch(() => {});
  };
  // How the bottom of the screen is built, at moments of the load and while it is open: an ad bar
  // that comes late, is swapped or moved shows as a change here.
  let lastChain = '';
  const looks = (): void => {
    const c = bottomChain();
    if (!c || c === lastChain) return;
    lastChain = c;
    save([{ at: Date.now(), ms: Math.round(performance.now()), load, id: 'bottom', step: 'chain', why: c }]);
  };
  for (const t of [300, 1000, 2000, 4000, 8000, 15000, 30000]) setTimeout(looks, t);
  globalThis.addEventListener?.('scrollend', looks);
  return (placed, hidden, tray) => {
    diagOf().line?.pass();
    const notes = new Map((record()?.notes ?? []).map((n) => [n.id, n]));
    const now = new Map<string, Omit<PlaceEntry, 'at' | 'ms' | 'load' | 'id'>>();
    for (const p of placed) {
      now.set(p.id, {
        step: STEP[p.method] ?? p.method,
        box: round(p.anchorBox),
        why: whyOf(p, notes.get(p.id)),
        o: [Math.round(p.origin.x * 10) / 10, Math.round(p.origin.y * 10) / 10],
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
    // A note just written: what lay under its ink then, and what its anchor names.
    for (const p of placed) {
      const n = notes.get(p.id);
      if (!n || noted.has(p.id) || !(Date.now() - n.createdAt < 30_000)) continue;
      noted.add(p.id);
      let path = '';
      try {
        const el = document.querySelector((n.anchor as { path?: { css?: string } }).path?.css ?? '');
        // The element and the ones round it up to the body, with their boxes: how the page
        // holds what the note is on, structure only.
        const up: string[] = [];
        for (let e = el; e && e !== document.body && up.length < 8; e = e.parentElement) {
          const r = e.getBoundingClientRect();
          up.push(
            `${nameOf(e)} ${Math.round(r.width)}x${Math.round(r.height)}@${Math.round(r.left + scrollX)},${Math.round(r.top + scrollY)}`,
          );
        }
        path = el ? ` path el ${up.join(' < ')}` : ' path el none';
      } catch {}
      fresh.push({
        at: Date.now(),
        ms: Math.round(performance.now()),
        load,
        id: p.id.slice(0, 6),
        step: 'under',
        why: `${underInk(p.bbox)}; ${anchorFacts(n)}${path}`,
      });
    }
    for (const [id, e] of now) {
      // A box that moves by a pixel or two as the page settles is the same decision.
      const key = `${e.step}|${e.box?.map((v) => Math.round(v / 4)).join(',') ?? ''}|${e.why}`;
      if (last.get(id) === key) continue;
      if (e.step === 'gone') last.delete(id);
      else last.set(id, key);
      // What the anchor names and finds, when a note goes to the tray or is placed by references.
      const facts = e.step === 'tray' || e.step === 'refs' ? `; ${anchorFacts(notes.get(id))}` : '';
      fresh.push({
        at: Date.now(),
        ms: Math.round(performance.now()),
        load,
        id: id.slice(0, 6),
        ...e,
        why: e.why + facts,
      });
    }
    if (!fresh.length) return;
    for (const f of fresh) shown.push(`${f.id} ${f.step}${f.box ? ` ${f.box.join(',')}` : ''}`);
    diagOf().line?.place(`load ${load.slice(-4)}: ${shown.slice(-4).join('; ')}`);
    save(fresh);
    looks();
  };
}
