/**
 * Shared parts of the ad notes tests (e2e/ad-notes-*.spec.ts, cases in e2e/ad-notes/README.md).
 *
 * - A browser with the bench build and a small probe extension (e2e/ad-notes/probe). The probe
 *   reads the closed layer every 50 ms, right after a frame is painted, and every frame for the
 *   first 15 s: when each note first shows, its box, how many of its strokes show, the boxes of
 *   the page's own landmarks (elements with data-lm) and the moved notes count and markers.
 * - The ad lab page (e2e/pages/adlab), set up through localStorage so its address never changes.
 * - A standard set of notes written once per run with real pen input over, across and beside the
 *   slots and frames. The record is kept for the run and seeded into each test's fresh profile.
 * - A judge that turns the probe's samples into plain findings: later than the plain note, gaps,
 *   moves against the landmark, split notes, the tray.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { BrowserContext, Frame, Page } from '@playwright/test';
import { pageKeyOf } from 'pageink-core/hash';
import { seed } from '../src/testing/records';
import {
  barClick,
  test as base,
  benchDir,
  dropProfile,
  expect,
  type InkNote,
  inLayer,
  launch,
  layerInfo,
  line,
  newProfile,
  type Pt,
  readStorage,
  ring,
  seedStorage,
  stroke,
  stubDone,
  tabId,
  textBox,
  touch,
  workerOf,
} from './fixtures';

export { barClick, expect };

export const probeExtDir = resolve(import.meta.dirname, 'ad-notes/probe');

/** How much later than the plain note a note near a box may first show, in ms. About three frames. */
export const MARGIN_MS = 50;
/** How far a note may sit from its place against the page's own landmark, in CSS px. */
export const TOL_PX = 2;

type Origin = { a: string; b: string };

/**
 * Slow devices. INK_CPU_THROTTLE=4 or 6 slows every page's CPU that many times (fixtures.ts), and
 * INK_NET=slow4g slows the lab page's network to Chromium's slow 4G. Time bounds and the windows the
 * probe samples grow with the CPU factor, so a slower page has the same chance to show its notes;
 * the outcomes and their margins stay the same.
 */
export const CPU = Math.max(1, Number(process.env.INK_CPU_THROTTLE ?? 1));
export const NET = process.env.INK_NET ?? '';
export const SLOW = Math.max(1, CPU / 2);
/** A time bound for a test, grown for a slow device. */
export const budget = (ms: number): number => Math.round(ms * CPU * (NET ? 1.5 : 1));

/** Slow 4G as Chromium's tools define it. */
const SLOW_4G = {
  offline: false,
  latency: 150,
  downloadThroughput: (1.6 * 1024 * 1024) / 8,
  uploadThroughput: (750 * 1024) / 8,
};

async function slowNetwork(page: Page): Promise<void> {
  if (NET !== 'slow4g') return;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', SLOW_4G);
  // The session stays open for the page's life: closing it ends the throttling.
}

export const labUrl = (o: Origin): string => `${o.a}/adlab/index.html?ads=${encodeURIComponent(o.b)}`;

// ---------------------------------------------------------------------------
// Browsers

/** A browser with the bench build and the probe, in a fresh profile. */
export async function labBrowser(): Promise<{ ctx: BrowserContext; close: () => Promise<void> }> {
  const profile = newProfile();
  const ctx = await launch(profile, [probeExtDir], benchDir);
  return {
    ctx,
    close: async () => {
      try {
        await ctx.close();
      } finally {
        dropProfile(profile);
      }
    },
  };
}

export type Written = {
  origin: Origin;
  items: Record<string, unknown>;
  refs: NoteRef[];
  /** Word landmarks: the words a note sits on or under, by the block that holds them. */
  ranges?: Record<string, { sel: string; text: string }>;
};

export const test = base.extend<{ written: Written }>({
  context: [
    // biome-ignore lint/correctness/noEmptyPattern: Playwright reads fixture needs from this pattern.
    async ({}, use) => {
      const b = await labBrowser();
      try {
        await use(b.ctx);
      } finally {
        await b.close();
      }
    },
    { scope: 'test', timeout: 180_000 },
  ],
  // The standard set, written once per run and kept in the run's folder.
  written: [
    async ({ origin }, use) => {
      await use(await standardSet(origin));
    },
    { timeout: budget(240_000) },
  ],
});

// ---------------------------------------------------------------------------
// The page

export type SlotCfg = {
  at?: number | 'never' | 'scroll';
  creative?: 'fixed' | 'random' | number;
  size?: 'fixed' | 'random' | [number, number];
  frame?: 'cross' | 'same' | 'blank' | 'sandbox' | 'nest2' | 'nest3' | 'silent' | 'div';
  collapse?: number;
  expand?: number;
  replace?: number;
  move?: number;
  remove?: number;
  insert?: 'random';
  boot?: number;
};
export type LabCfg = {
  slots?: Partial<Record<'sa' | 'sb' | 'sc' | 'sd' | 'se' | 'sp', SlotCfg>>;
  swap?: number;
  reserve?: boolean;
  banner?: { at?: number; h?: number; off?: number };
  notice?: { h?: number; off?: number };
  image?: number;
  inner?: { at?: number; h?: number };
  font?: number;
  tick?: boolean;
  same?: boolean;
  reorder?: number;
  rtl?: boolean;
  rerender?: number;
  gone?: number;
  video?: { at?: number };
  doc?: { change?: number; gone?: boolean };
  doc2?: { change?: number };
  rail?: { at?: number; drop?: boolean };
  silent?: string;
  float?: { kind?: FloatKind; swap?: number };
  /** Below 900 px wide the video frame is 0.8 times as big (lab.js, turn). */
  turn?: boolean;
  band?: boolean;
};
/** How the lab floats a player when its slot scrolls out of view (lab.js). */
export type FloatKind = 'a' | 'a-bare' | 'b' | 'b-bare' | 'c' | 'c-paused' | 'd' | 'd-bare' | 'e' | 'e-bare';

/** Open the lab in a new tab, set up so. */
export async function openLab(
  ctx: BrowserContext,
  origin: Origin,
  cfg: LabCfg = {},
  o: { fast?: boolean } = {},
): Promise<Page> {
  const page = await ctx.newPage();
  if (!o.fast) await slowNetwork(page);
  await page.goto(`${origin.a}/plain.html`);
  await page.evaluate((c) => {
    localStorage.setItem('adlab', JSON.stringify(c));
    localStorage.removeItem('adlab-loads');
  }, cfg);
  await page.goto(labUrl(origin));
  await stubDone(page);
  return page;
}

/** Set the lab up for its next load. */
export const configure = (page: Page, cfg: LabCfg): Promise<void> =>
  page.evaluate((c) => localStorage.setItem('adlab', JSON.stringify(c)), cfg);

// ---------------------------------------------------------------------------
// The probe

/** One note in a sample: x, y, w, h (client px), shown (0 or 1), strokes shown, strokes in all. */
export type NoteState = [number, number, number, number, number, number, number];
export type Sample = {
  t: number;
  n: Record<string, NoteState>;
  lm: Record<string, [number, number, number, number]>;
  /** Badge shown, badge text, ids of moved note markers, tray count. */
  tr: [number, string, string[], string];
};
export type Dump = {
  first: Record<string, number>;
  samples: Sample[];
  taken: number;
  /** Samples skipped as never painted, and of those, how many because the window's size changed. */
  skips: number;
  sized: number;
  now: number;
};

export async function dump(page: Page): Promise<Dump> {
  const d = await page.evaluate(
    () =>
      new Promise<unknown>((done) => {
        const on = (e: MessageEvent) => {
          if (e.source !== window || !e.data?.adProbeData) return;
          removeEventListener('message', on);
          done(e.data.adProbeData);
        };
        addEventListener('message', on);
        postMessage({ adProbe: 'dump' }, '*');
        setTimeout(() => done(null), 5000);
      }),
  );
  if (!d) throw new Error('the probe did not answer');
  return d as Dump;
}

/** Clear the probe's samples, so a dump holds only what comes after. */
export const clearSamples = (page: Page): Promise<void> =>
  page.evaluate(() => {
    postMessage({ adProbe: 'clear' }, '*');
  });

export type Action = { at: number; run: (page: Page) => Promise<unknown> };

/**
 * One load: set up, scroll to the top, reload (or the given navigation), run the actions at their
 * times after the load started, and dump what the probe saw over `ms`.
 */
export async function cycle(
  page: Page,
  o: { cfg?: LabCfg; ms?: number; actions?: Action[]; nav?: (page: Page) => Promise<unknown> } = {},
): Promise<Dump> {
  if (o.cfg) await configure(page, o.cfg);
  await page.evaluate(() => scrollTo(0, 0));
  const t0 = Date.now();
  await (o.nav ? o.nav(page) : page.reload({ waitUntil: 'commit' }));
  for (const a of [...(o.actions ?? [])].sort((x, y) => x.at - y.at)) {
    const wait = a.at - (Date.now() - t0);
    if (wait > 0) await page.waitForTimeout(wait);
    await a.run(page);
  }
  const rest = (o.ms ?? 5000) * SLOW - (Date.now() - t0);
  if (rest > 0) await page.waitForTimeout(rest);
  return dump(page);
}

// ---------------------------------------------------------------------------
// Notes and their places

/** A note of a test, with its place against a landmark of the page when it was written. */
export type NoteRef = {
  name: string;
  id: string;
  /** The landmark: the data-lm name of a page-owned element. */
  lm: string;
  /** Which corner of the landmark the place is measured from. */
  corner: 'tl' | 'bl';
  /** Note box corner less the landmark corner, and the note's size, CSS px. */
  rel: [number, number];
  size: [number, number];
  /** On the first screen at load, so its first time counts against the plain note. */
  screen: boolean;
};

const cornerOf = (r: [number, number, number, number], c: 'tl' | 'bl'): [number, number] =>
  c === 'tl' ? [r[0], r[1]] : [r[0], r[1] + r[3]];

/** The places of notes, from the last sample of a dump. */
export function placesFrom(d: Dump, notes: Omit<NoteRef, 'rel' | 'size'>[]): NoteRef[] {
  const s = d.samples.at(-1)!;
  return notes.map((n) => {
    const v = s.n[n.id];
    const lm = s.lm[n.lm];
    if (!v?.[4]) throw new Error(`note ${n.name} is not drawn when its place is taken`);
    if (!lm) throw new Error(`no landmark ${n.lm}`);
    const [lx, ly] = cornerOf(lm, n.corner);
    return { ...n, rel: [v[0] - lx, v[1] - ly], size: [v[2], v[3]] };
  });
}

export type Verdict = {
  name: string;
  first: number | null;
  late: number | null;
  gaps: string[];
  moves: string[];
  splits: string[];
  drift: number;
  /** How far from its place the note was the first time it showed, CSS px. */
  firstOff: number | null;
  shownAtEnd: boolean;
};

export type JudgeOpts = {
  /** Only samples in this window count, ms after the load started. */
  from?: number;
  to?: number;
  tol?: number;
  /** Notes that may show fewer strokes than they have, as a note cut by its scrolling box. */
  mayClip?: string[];
  /** Notes judged only for what they show, not for when they first show. */
  noTiming?: string[];
  /** Notes not measured against their landmark, as notes on words when the words themselves move. */
  noDrift?: string[];
  /** Notes whose size may change, as ink on words grows with the font. */
  noSize?: string[];
};

/** What the probe saw, note by note. */
export function judge(d: Dump, refs: NoteRef[], o: JudgeOpts = {}): Verdict[] {
  const tol = o.tol ?? TOL_PX;
  const from = o.from ?? 0;
  const to = o.to ?? Number.POSITIVE_INFINITY;
  const plain = refs.find((r) => r.name === 'plain');
  const plainFirst = plain ? (d.first[plain.id] ?? null) : null;
  const samples = d.samples.filter((s) => s.t <= to);
  return refs.map((r) => {
    const first = d.first[r.id] ?? null;
    const v: Verdict = {
      name: r.name,
      first,
      late:
        first !== null &&
        plainFirst !== null &&
        r.name !== 'plain' &&
        r.screen &&
        !o.noTiming?.includes(r.name)
          ? Math.round(first - plainFirst)
          : null,
      gaps: [],
      moves: [],
      splits: [],
      drift: 0,
      firstOff: null,
      shownAtEnd: false,
    };
    let gapAt: number | null = null;
    let move: { at: number; max: number } | null = null;
    let split: number | null = null;
    let seen = false;
    for (const s of samples) {
      const n = s.n[r.id];
      const shown = !!n?.[4];
      if (shown) seen = true;
      if (s.t < from || !seen) continue;
      if (!shown) {
        if (gapAt === null) gapAt = s.t;
        if (move) {
          v.moves.push(
            `${Math.round(move.max * 10) / 10} px at ${Math.round(move.at)} ms for ${Math.round(s.t - move.at)} ms`,
          );
          move = null;
        }
        continue;
      }
      if (gapAt !== null) {
        v.gaps.push(`${Math.round(gapAt)} to ${Math.round(s.t)} ms`);
        gapAt = null;
      }
      if (!o.mayClip?.includes(r.name) && n[5] < n[6]) {
        if (split === null) split = s.t;
      } else if (split !== null) {
        v.splits.push(`${Math.round(split)} to ${Math.round(s.t)} ms`);
        split = null;
      }
      const lm = s.lm[r.lm];
      if (!lm || o.noDrift?.includes(r.name)) continue;
      const [lx, ly] = cornerOf(lm, r.corner);
      if (v.firstOff === null)
        v.firstOff =
          Math.round(Math.max(Math.abs(n[0] - lx - r.rel[0]), Math.abs(n[1] - ly - r.rel[1])) * 10) / 10;
      const dv = Math.max(
        Math.abs(n[0] - lx - r.rel[0]),
        Math.abs(n[1] - ly - r.rel[1]),
        o.mayClip?.includes(r.name) || o.noSize?.includes(r.name) ? 0 : Math.abs(n[2] - r.size[0]),
        o.mayClip?.includes(r.name) || o.noSize?.includes(r.name) ? 0 : Math.abs(n[3] - r.size[1]),
      );
      v.drift = Math.max(v.drift, Math.round(dv * 10) / 10);
      if (dv > tol) {
        if (!move) move = { at: s.t, max: dv };
        else move.max = Math.max(move.max, dv);
      } else if (move) {
        v.moves.push(
          `${Math.round(move.max * 10) / 10} px at ${Math.round(move.at)} ms for ${Math.round(s.t - move.at)} ms`,
        );
        move = null;
      }
    }
    const end = samples.at(-1)?.t ?? 0;
    if (gapAt !== null) v.gaps.push(`${Math.round(gapAt)} ms to the end`);
    if (move)
      v.moves.push(
        `${Math.round(move.max * 10) / 10} px at ${Math.round(move.at)} ms, to the end (${Math.round(end)} ms)`,
      );
    if (split !== null) v.splits.push(`${Math.round(split)} ms to the end`);
    const last = samples.at(-1)?.n[r.id];
    v.shownAtEnd = !!last?.[4];
    return v;
  });
}

/** How many notes wait in the tray, by the bar's count, else the corner badge, else the markers. */
export function trayNumber(tr: Sample['tr']): number {
  const [badge, text, marks, cnt] = tr;
  return Number(cnt) || (badge ? Number(text) || 0 : 0) || marks.length;
}

/** Moments the tray, its count or a moved note marker showed, in the window. */
export function trayShown(d: Dump, o: { from?: number; to?: number } = {}): string[] {
  const out: string[] = [];
  let was = '';
  for (const s of d.samples) {
    if (s.t < (o.from ?? 0) || s.t > (o.to ?? Number.POSITIVE_INFINITY)) continue;
    const [badge, text, marks, cnt] = s.tr;
    const now =
      badge || marks.length || (cnt && cnt !== '0')
        ? `badge ${badge ? text : 'off'}, markers ${marks.length}, tray ${cnt || 0}`
        : '';
    if (now && now !== was) out.push(`${Math.round(s.t)} ms: ${now}`);
    was = now;
  }
  return out;
}

/** Findings of one load as plain lines: empty when every outcome holds. */
export function findings(d: Dump, refs: NoteRef[], o: JudgeOpts & { tray?: boolean } = {}): string[] {
  const out: string[] = [];
  for (const v of judge(d, refs, o)) {
    if (v.first === null) out.push(`${v.name}: never shown`);
    if (v.late !== null && v.late > MARGIN_MS)
      out.push(`${v.name}: first shown ${v.late} ms after the plain note`);
    for (const g of v.gaps) out.push(`${v.name}: gap ${g}`);
    for (const m of v.moves) out.push(`${v.name}: moved ${m}`);
    for (const s of v.splits) out.push(`${v.name}: split ${s}`);
    if (v.first !== null && !v.shownAtEnd) out.push(`${v.name}: not shown at the end`);
  }
  if (o.tray !== false) for (const t of trayShown(d, o)) out.push(`tray: ${t}`);
  return out;
}

/** A line per note with the numbers, for the report. */
export function numbers(d: Dump, refs: NoteRef[], o: JudgeOpts = {}): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const v of judge(d, refs, o))
    out[v.name] = {
      first: v.first === null ? null : Math.round(v.first),
      late: v.late,
      drift: v.drift,
      firstOff: v.firstOff,
      gaps: v.gaps.length,
      moves: v.moves.length,
    };
  return out;
}

/**
 * Collects the findings of a test's loads and fails once at the end with all of them, so one run
 * tells every way the outcomes broke. Every load's numbers go to the report output.
 */
export class Outcomes {
  private lines: string[] = [];
  constructor(private row: string) {}
  load(label: string, d: Dump, refs: NoteRef[], o: JudgeOpts & { tray?: boolean } = {}): void {
    const f = findings(d, refs, o);
    for (const l of f) this.lines.push(`${label}: ${l}`);
    console.log(
      `ADNOTES ${JSON.stringify({ row: this.row, load: label, notes: numbers(d, refs, o), skips: d.skips, sized: d.sized, findings: f })}`,
    );
  }
  add(label: string, line: string): void {
    this.lines.push(`${label}: ${line}`);
    console.log(`ADNOTES ${JSON.stringify({ row: this.row, load: label, findings: [line] })}`);
  }
  check(): void {
    expect(this.lines, this.row).toEqual([]);
  }
}

// ---------------------------------------------------------------------------
// Storage

export const notesOf = async (ext: Page, url: string): Promise<InkNote[]> => {
  const key = pageKeyOf(url);
  return ((await readStorage(ext, [key]))[key] as { notes: InkNote[] } | undefined)?.notes ?? [];
};

/** A page of the extension, for storage and messages. */
export async function extPage(ctx: BrowserContext): Promise<Page> {
  const sw = await workerOf(ctx);
  const p = await ctx.newPage();
  await p.goto(`chrome-extension://${new URL(sw.url()).host}/pdf.html`);
  return p;
}

export const setDraw = async (ext: Page, page: Page, origin: Origin, on: boolean): Promise<void> => {
  const tab = await tabId(ext, `${origin.a}/adlab/*`);
  await ext.evaluate(
    ([t, o]) => chrome.tabs.sendMessage(t as number, { ink: 'draw', on: o }, { frameId: 0 }),
    [tab, on] as const,
  );
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(on);
};

/** Storage items written under one origin pair, for another. */
export function moveItems(items: Record<string, unknown>, from: Origin, to: Origin): Record<string, unknown> {
  if (from.a === to.a && from.b === to.b) return items;
  const out: Record<string, unknown> = {};
  for (const v of Object.values(items)) {
    const rec = v as { key?: string; notes?: unknown[] };
    if (!rec?.key || !rec.notes) continue;
    const text = JSON.stringify(rec)
      .split(from.a)
      .join(to.a)
      .split(encodeURIComponent(from.b))
      .join(encodeURIComponent(to.b))
      .split(from.b)
      .join(to.b);
    Object.assign(out, seed(JSON.parse(text)));
  }
  return out;
}

/** Seed the standard set into a fresh profile, for this test's origins. */
export async function seedWritten(ext: Page, w: Written, origin: Origin): Promise<void> {
  await seedStorage(ext, moveItems(w.items, w.origin, origin));
}

// ---------------------------------------------------------------------------
// Writing

/** A small zigzag scribble around a point. */
export const scribble = (c: Pt, w = 70, h = 30): Pt[] => [
  ...line({ x: c.x - w / 2, y: c.y - h / 2 }, { x: c.x - w / 6, y: c.y + h / 2 }),
  ...line({ x: c.x - w / 6, y: c.y + h / 2 }, { x: c.x + w / 6, y: c.y - h / 2 }),
  ...line({ x: c.x + w / 6, y: c.y - h / 2 }, { x: c.x + w / 2, y: c.y + h / 2 }),
];

/** A wavy line from a to b, never straight enough to be a text mark. */
export const wave = (a: Pt, b: Pt, amp = 10): Pt[] => {
  const n = Math.max(8, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 6));
  return Array.from({ length: n + 1 }, (_, i) => {
    const f = i / n;
    const nx = -(b.y - a.y);
    const ny = b.x - a.x;
    const len = Math.hypot(nx, ny) || 1;
    const s = Math.sin(f * Math.PI * 4) * amp;
    return { x: a.x + (b.x - a.x) * f + (nx / len) * s, y: a.y + (b.y - a.y) * f + (ny / len) * s };
  });
};

export type Box = { x: number; y: number; w: number; h: number };

export async function boxOf(page: Page, sel: string): Promise<Box> {
  const b = await page.locator(sel).first().boundingBox();
  if (!b) throw new Error(`no box for ${sel}`);
  return { x: b.x, y: b.y, w: b.width, h: b.height };
}

/** The frame whose element matches the selector. */
export async function frameOf(page: Page, sel: string): Promise<Frame> {
  const f = await (await page.locator(sel).elementHandle())?.contentFrame();
  if (!f) throw new Error(`no frame ${sel}`);
  return f;
}

/** Scroll so the element is near the top of the window. */
export const scrollNear = (page: Page, sel: string, top = 160): Promise<void> =>
  page.evaluate(
    ([s, t]) => {
      const el = document.querySelector(s as string);
      if (el) scrollTo(0, el.getBoundingClientRect().top + scrollY - (t as number));
    },
    [sel, top] as const,
  );

export type Pen = { kind?: 'pen' | 'mouse' | 'touch' };

/** One probe of a test: how to write it, and what it is measured from. */
export type ProbeSpec = {
  name: string;
  lm: string;
  corner?: 'tl' | 'bl';
  /** Element to scroll near before writing; none keeps the top of the page. */
  near?: string;
  tool?: 'pen' | 'hi';
  /**
   * A stroke that crosses the edge of a frame is written with a finger, Draw on: in Chromium a
   * synthetic pen or mouse that crosses into or out of a frame sends the rest of the stroke to the
   * other document, so the page never sees it end (W02 covers that case on its own).
   */
  input?: 'pen' | 'touch';
  /**
   * The same note measured from other landmarks too, kept as `<name>@<also.name>`, for a case where
   * the rule says it follows something else (F08 to F10). Tests leave these out unless they ask.
   */
  also?: { name: string; lm: string; corner?: 'tl' | 'bl' }[];
  /**
   * A note beside words is measured from the words it sits on or under: the line of this block
   * level with the note, or the nearest line above it, and the first words of that line. The
   * landmark is the start of those words, wherever they wrap to. Its name is `<name>-words`.
   */
  words?: string;
  /** The strokes, in client px, read from the page as it is now. Several strokes make one note. */
  strokes: (page: Page) => Promise<Pt[][]>;
};

/**
 * The first words of the line of a block that a note's middle is level with, or of the nearest line
 * above it, so a note under the block is measured from its last line.
 */
async function wordsBeside(page: Page, sel: string, y: number): Promise<string | null> {
  return page.evaluate(
    ([s, cy]) => {
      const el = document.querySelector(s as string);
      const node = el && [...el.childNodes].find((n) => n.nodeType === 3 && (n.textContent ?? '').trim());
      if (!node) return null;
      const all = document.createRange();
      all.selectNodeContents(node);
      const lines = [...all.getClientRects()].filter((q) => q.width > 0);
      const level = lines.filter((q) => q.top <= (cy as number)).at(-1) ?? lines[0];
      if (!level) return null;
      const at = document.caretRangeFromPoint(level.left + 1, level.top + level.height / 2);
      if (!at || at.startContainer !== node) return null;
      const text = node.textContent ?? '';
      let i = at.startOffset;
      while (i > 0 && /\S/.test(text[i - 1]!)) i--;
      return text.slice(i).trim().split(/\s+/).slice(0, 3).join(' ');
    },
    [sel, y] as const,
  );
}

/** Set the word landmarks on a page, for its next samples and loads. */
export const setRanges = (page: Page, ranges: Written['ranges']): Promise<void> =>
  page.evaluate((r) => sessionStorage.setItem('adprobe-lmrange', JSON.stringify(r ?? {})), ranges ?? {});

/** The word landmarks a page has now. */
export const rangesOf = (page: Page): Promise<Written['ranges']> =>
  page.evaluate(() => JSON.parse(sessionStorage.getItem('adprobe-lmrange') || '{}'));

/**
 * Write each probe with real input and return the notes' ids by name. Each probe waits until its
 * note is stored, and 1.6 s pass between probes, so no two probes join into one note.
 */
export async function writeProbes(
  page: Page,
  ext: Page,
  url: string,
  probes: ProbeSpec[],
  o: { kind?: 'pen' | 'mouse' } = {},
): Promise<Record<string, string>> {
  const ids: Record<string, string> = {};
  // Pen probes first, Draw off, so the very first stroke on the page is a cold pen. Then the
  // finger probes, with one finger writing and Draw on.
  const ordered = [
    ...probes.filter((p) => p.input !== 'touch'),
    ...probes.filter((p) => p.input === 'touch'),
  ];
  let fingers = false;
  let drawWas = false;
  for (const p of ordered) {
    if (process.env.ADNOTES_DEBUG) console.log(`writing ${p.name}`);
    if (p.input === 'touch' && !fingers) {
      fingers = true;
      const { cfg } = await readStorage(ext, ['cfg']);
      await seedStorage(ext, { cfg: { ...(cfg as object), touchDraw: 'finger' } });
      drawWas = !!(await layerInfo(page))?.bar?.draw;
      if (!drawWas) await setDrawUrl(ext, page, url, true);
      await page.waitForTimeout(400);
    }
    await page.evaluate(() => scrollTo(0, 0));
    if (p.near) await scrollNear(page, p.near);
    await page.waitForTimeout(150);
    const before = new Set((await notesOf(ext, url)).map((n) => n.id));
    if (p.tool === 'hi') await barClick(page, 'Highlighter');
    const strokes = await p.strokes(page);
    for (const [i, s] of strokes.entries()) {
      if (p.input === 'touch') await touch(page, [s]);
      else await stroke(page, s, { kind: o.kind, after: i ? 150 : undefined });
    }
    await expect
      .poll(async () => (await notesOf(ext, url)).filter((n) => !before.has(n.id)).length, {
        message: `note ${p.name} stored`,
      })
      .toBe(1);
    const n = (await notesOf(ext, url)).find((x) => !before.has(x.id))!;
    ids[p.name] = n.id;
    if (p.tool === 'hi') await barClick(page, 'Pen, first colour');
    await page.waitForTimeout(1600);
  }
  if (fingers && !drawWas) await setDrawUrl(ext, page, url, false);
  await page.evaluate(() => scrollTo(0, 0));
  return ids;
}

/** Draw on or off in the tab that shows this address. */
async function setDrawUrl(ext: Page, page: Page, url: string, on: boolean): Promise<void> {
  const u = new URL(url);
  const tab = await tabId(ext, `${u.origin}${u.pathname}*`);
  await ext.evaluate(
    ([t, v]) => chrome.tabs.sendMessage(t as number, { ink: 'draw', on: v }, { frameId: 0 }),
    [tab, on] as const,
  );
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(on);
}

/** Take the places of written notes, once the page has settled. */
export async function placesNow(
  page: Page,
  probes: ProbeSpec[],
  ids: Record<string, string>,
): Promise<NoteRef[]> {
  await page.evaluate(() => scrollTo(0, 0));
  // Word landmarks for notes beside words, from where each note is drawn now.
  const withWords = probes.filter((p) => p.words);
  if (withWords.length) {
    const now = await dump(page);
    const last = now.samples.at(-1)!;
    const ranges = (await rangesOf(page)) ?? {};
    for (const p of withWords) {
      const v = last.n[ids[p.name]!];
      if (!v?.[4]) continue;
      const text = await wordsBeside(page, p.words!, v[1] + v[3] / 2);
      if (text) ranges[`${p.name}-words`] = { sel: p.words!, text };
    }
    await setRanges(page, ranges);
  }
  await page.waitForTimeout(800);
  const d = await dump(page);
  return placesFrom(
    d,
    probes.flatMap((p) => [
      { name: p.name, id: ids[p.name]!, lm: p.lm, corner: p.corner ?? 'tl', screen: !p.near },
      ...(p.also ?? []).map((a) => ({
        name: `${p.name}@${a.name}`,
        id: ids[p.name]!,
        lm: a.lm,
        corner: a.corner ?? 'tl',
        screen: !p.near,
      })),
    ]),
  );
}

/** The refs a test judges by default: each note once, from the landmark its rule names. */
export const mainRefs = (refs: NoteRef[]): NoteRef[] => refs.filter((r) => !r.name.includes('@'));

// The standard set. Boxes are read when each probe is written.
const A = (p: Page) => boxOf(p, '#sa > *');
const B = (p: Page) => boxOf(p, '#sb > *');

export const STANDARD: ProbeSpec[] = [
  {
    name: 'inside',
    lm: 'pair',
    strokes: async (p) => {
      const a = await A(p);
      return [scribble({ x: a.x + a.w / 2, y: a.y + a.h / 2 })];
    },
  },
  {
    name: 'plain',
    lm: 'plainw',
    strokes: async (p) => {
      const t = (await textBox(p, 'plain words'))!;
      return [ring({ x: t.x + t.w / 2, y: t.y + t.h / 2 }, t.w / 2 + 8, t.h / 2 + 6)];
    },
  },
  {
    name: 'edgeTop',
    input: 'touch',
    lm: 'pair',
    strokes: async (p) => {
      const a = await A(p);
      return [scribble({ x: a.x + 60, y: a.y }, 60, 40)];
    },
  },
  {
    name: 'edgeRight',
    input: 'touch',
    lm: 'pair',
    strokes: async (p) => {
      const a = await A(p);
      return [scribble({ x: a.x + a.w, y: a.y + a.h / 2 + 50 }, 36, 50)];
    },
  },
  {
    name: 'edgeBottom',
    input: 'touch',
    lm: 'pair',
    strokes: async (p) => {
      const a = await A(p);
      return [scribble({ x: a.x + 90, y: a.y + a.h }, 60, 40)];
    },
  },
  {
    name: 'edgeLeft',
    input: 'touch',
    lm: 'pair',
    strokes: async (p) => {
      const a = await A(p);
      return [scribble({ x: a.x, y: a.y + a.h / 2 + 40 }, 30, 50)];
    },
  },
  {
    name: 'inOut',
    input: 'touch',
    lm: 'pair',
    strokes: async (p) => {
      const b = await B(p);
      return [
        wave({ x: b.x + b.w / 2, y: b.y + b.h / 2 + 50 }, { x: b.x + b.w + 70, y: b.y + b.h / 2 + 70 }, 6),
      ];
    },
  },
  {
    name: 'outIn',
    input: 'touch',
    lm: 'pair',
    strokes: async (p) => {
      const b = await B(p);
      return [wave({ x: b.x + 60, y: b.y + b.h + 40 }, { x: b.x + 70, y: b.y + b.h - 70 }, 6)];
    },
  },
  {
    name: 'across',
    input: 'touch',
    lm: 'pair',
    strokes: async (p) => {
      const a = await A(p);
      const b = await B(p);
      return [wave({ x: a.x + a.w / 2 + 40, y: a.y + 90 }, { x: b.x + b.w / 2, y: b.y + 100 }, 8)];
    },
  },
  {
    name: 'beside',
    // It belongs to the side column's words, and moves with them when a slot changes size or the
    // column's width makes them wrap: it is measured from the start of the words it sits under.
    lm: 'beside-words',
    words: '#side3',
    strokes: async (p) => {
      const b = await B(p);
      return [scribble({ x: b.x + b.w + 32, y: b.y + 200 }, 30, 30)];
    },
  },
  {
    name: 'dot',
    lm: 'pair',
    strokes: async (p) => {
      const b = await B(p);
      const c = { x: b.x + 60, y: b.y + 60 };
      return [[c, { x: c.x + 1, y: c.y + 1 }, { x: c.x + 2, y: c.y }]];
    },
  },
  {
    name: 'large',
    input: 'touch',
    lm: 'pair',
    strokes: async (p) => {
      const a = await A(p);
      const b = await B(p);
      return [
        ring({ x: (a.x + b.x + b.w) / 2, y: a.y + a.h / 2 }, (b.x + b.w - a.x) / 2 + 30, a.h / 2 + 40, 48),
      ];
    },
  },
  {
    name: 'hi',
    lm: 'pair',
    tool: 'hi',
    strokes: async (p) => {
      const a = await A(p);
      return [wave({ x: a.x + 30, y: a.y + a.h - 30 }, { x: a.x + a.w - 30, y: a.y + a.h - 34 }, 4)];
    },
  },
  {
    name: 'joined',
    input: 'touch',
    lm: 'pair',
    strokes: async (p) => {
      const a = await A(p);
      return [
        scribble({ x: a.x + 160, y: a.y - 22 }, 60, 16),
        scribble({ x: a.x + 160, y: a.y + 14 }, 60, 16),
        wave({ x: a.x + 190, y: a.y + 24 }, { x: a.x + a.w + 22, y: a.y + 30 }, 4),
      ];
    },
  },
  {
    name: 'textslot',
    lm: 'p3',
    corner: 'bl',
    strokes: async (p) => {
      const c = await boxOf(p, '#sc iframe');
      return [scribble({ x: c.x + c.w / 2, y: c.y + c.h / 2 }, 90, 40)];
    },
  },
  {
    name: 'scroller',
    lm: 'sp1',
    corner: 'bl',
    near: '#scroller',
    strokes: async (p) => {
      const d = await boxOf(p, '#sd iframe');
      return [scribble({ x: d.x + d.w / 2, y: d.y + d.h / 2 }, 60, 30)];
    },
  },
  {
    name: 'sticky',
    lm: 'se',
    strokes: async (p) => {
      const e = await boxOf(p, '#se iframe');
      return [scribble({ x: e.x + 120, y: e.y + e.h / 2 }, 60, 30)];
    },
  },
  {
    name: 'clock',
    lm: 'tk-time',
    strokes: async (p) => {
      const t = (await textBox(p, '03:31am'))!;
      return [ring({ x: t.x + t.w / 2, y: t.y + t.h / 2 }, t.w / 2 + 6, t.h / 2 + 5)];
    },
  },
  {
    name: 'player',
    lm: 'plhead',
    near: '#plhead',
    strokes: async (p) => {
      const v = await boxOf(p, '#sp > *');
      return [scribble({ x: v.x + v.w / 2, y: v.y + v.h / 2 }, 80, 40)];
    },
  },
  {
    name: 'playerEdge',
    lm: 'plhead',
    near: '#plhead',
    strokes: async (p) => {
      const v = await boxOf(p, '#sp > *');
      return [wave({ x: v.x - 14, y: v.y + 50 }, { x: v.x + 90, y: v.y + 70 }, 6)];
    },
  },
  {
    name: 'video',
    lm: 'vidhead',
    near: '#vidhead',
    strokes: async (p) => {
      const v = await boxOf(p, '#video');
      return [scribble({ x: v.x + v.w / 2, y: v.y + v.h / 2 }, 80, 40)];
    },
  },
  {
    name: 'videoEdge',
    input: 'touch',
    lm: 'vidhead',
    near: '#vidhead',
    strokes: async (p) => {
      const v = await boxOf(p, '#video');
      return [wave({ x: v.x - 14, y: v.y + 60 }, { x: v.x + 90, y: v.y + 80 }, 6)];
    },
  },
  {
    name: 'doc',
    // A note on the stable words of a same-site document frame follows those words (F08).
    lm: 'docwords',
    also: [{ name: 'frame', lm: 'docfig' }],
    near: '#dochead',
    strokes: async (p) => {
      const f = await boxOf(p, '#doc');
      const t = (await textBox(await frameOf(p, '#doc'), 'clockwork lamp'))!;
      const c = { x: f.x + 1 + t.x + t.w / 2, y: f.y + 1 + t.y + t.h / 2 };
      return [ring(c, t.w / 2 + 8, t.h / 2 + 6)];
    },
  },
  {
    name: 'doc2',
    // A document frame of another origin: the note follows the page round the frame (F10).
    lm: 'doc2fig',
    near: '#doc2head',
    strokes: async (p) => {
      const f = await boxOf(p, '#doc2');
      const t = (await textBox(await frameOf(p, '#doc2'), 'clockwork lamp'))!;
      const c = { x: f.x + 1 + t.x + t.w / 2, y: f.y + 1 + t.y + t.h / 2 };
      return [ring(c, t.w / 2 + 8, t.h / 2 + 6)];
    },
  },
];

/** Every frame of the lab is in: the slots that fill at load, the clip and the document. */
export async function labReady(page: Page): Promise<void> {
  await page.locator('#sa > *').waitFor();
  await page.locator('#sb > *').waitFor();
  await page.locator('#sc > *').waitFor();
  await page.locator('#sp > *').waitFor();
  await page.waitForFunction(() => {
    const d = document.querySelector<HTMLIFrameElement>('#doc')?.contentDocument;
    return d?.readyState === 'complete' && !!d.getElementById('d1');
  });
  await page.waitForTimeout(600);
}

/**
 * Write the standard set once per run with a pen and Draw off (the first stroke is cold, over an
 * ad), and keep the record and the places in the run's folder for every other worker.
 */
async function standardSet(origin: Origin): Promise<Written> {
  const dir = process.env.INK_E2E_PROFILES;
  const file = dir ? join(dir, 'adlab-written.json') : '';
  if (file && existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')) as Written;
  // Written at full speed, as a person writes: under a CPU throttle each synthetic input event
  // waits for the slowed page, which stretches the time between strokes and splits a joined note.
  // The throttle applies to the loads that are measured.
  const cpu = process.env.INK_CPU_THROTTLE;
  delete process.env.INK_CPU_THROTTLE;
  let b: Awaited<ReturnType<typeof labBrowser>>;
  try {
    b = await labBrowser();
  } finally {
    if (cpu !== undefined) process.env.INK_CPU_THROTTLE = cpu;
  }
  try {
    const ext = await extPage(b.ctx);
    const page = await openLab(b.ctx, origin, {}, { fast: true });
    if (process.env.ADNOTES_DEBUG) console.log('lab open');
    await labReady(page);
    if (process.env.ADNOTES_DEBUG) console.log('lab ready');
    const url = labUrl(origin);
    const ids = await writeProbes(page, ext, url, STANDARD);
    const refs = await placesNow(page, STANDARD, ids);
    const key = pageKeyOf(url);
    const rec = (await readStorage(ext, [key]))[key];
    const w: Written = { origin, items: seed(rec as never), refs, ranges: await rangesOf(page) };
    if (file) {
      writeFileSync(`${file}.${process.pid}`, JSON.stringify(w));
      renameSync(`${file}.${process.pid}`, file);
    }
    return w;
  } finally {
    await b.close();
  }
}

/** Refs of the standard set by name. */
export const pick = (w: Written, names?: string[]): NoteRef[] =>
  names ? w.refs.filter((r) => names.includes(r.name)) : w.refs;

/** Names of the notes over, across or beside the side by side slots. */
export const PAIR = [
  'inside',
  'edgeTop',
  'edgeRight',
  'edgeBottom',
  'edgeLeft',
  'inOut',
  'outIn',
  'across',
  'beside',
  'dot',
  'large',
  'hi',
  'joined',
];

/** Open the lab with the standard set seeded, and wait until the frames are in. */
export async function seededLab(
  ctx: BrowserContext,
  w: Written,
  origin: Origin,
  cfg: LabCfg = {},
): Promise<{ page: Page; ext: Page; refs: NoteRef[] }> {
  const ext = await extPage(ctx);
  await seedWritten(ext, w, origin);
  const page = await openLab(ctx, origin, cfg);
  // The ids are the same in every copy of the record.
  await setRanges(page, w.ranges);
  return { page, ext, refs: mainRefs(w.refs) };
}

/** The layer's moved notes count as the bar shows it. */
export const trayCount = async (page: Page): Promise<string> =>
  (await inLayer(page, (r) => r.querySelector('.iu [aria-controls="iu-tray"] .cnt')?.textContent ?? '')) ??
  '';
