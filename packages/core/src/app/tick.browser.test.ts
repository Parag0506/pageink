/**
 * What one change to the page costs: a clock rebuilt once a second above notes at rest. Counts the
 * callbacks PageInk registered that ran (observers, frames, timers, idle callbacks), the time spent
 * in them, including layout they force, and the placing passes.
 */
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { describe as describeBox } from '../anchor/describe';
import { pageIdentity } from '../anchor/identity';
import { dropModel } from '../anchor/text';
import { newId } from '../hash';
import { memoryKV } from '../store/memory';
import { emptyRecord } from '../store/patch';
import { createStore } from '../store/store';
import { makeStroke } from '../strokes/stroke';
import type { Note, PageRecord } from '../types';
import { closeAll, filler, openViewer, quiet, wait } from './testkit';

beforeAll(async () => {
  await page.viewport(900, 800);
});
afterAll(async () => {
  await page.viewport(414, 896);
});
afterEach(() => {
  closeAll();
  document.body.innerHTML = '';
  dropModel(document);
});

type Win = Window & typeof globalThis;
interface Run {
  kind: string;
  ms: number;
}
/** Callbacks that ran, while recording. */
let log: Run[] | null = null;

/**
 * Where PageInk's own code registers a callback, as file:line, or null when a test does. The first
 * frame of the stack outside this file is the caller of the wrapped call. Engines write stacks
 * their own way; each frame holds the file's address.
 */
const site = (): string | null => {
  const at =
    (new Error().stack ?? '').split('\n').find((l) => /:\d+:\d+/.test(l) && !/tick\.browser\.test/.test(l)) ??
    '';
  if (!/\/src\/(place|app|anchor|render|store)\//.test(at) || /\.test\.ts|testkit/.test(at)) return null;
  return at
    .replace(/.*\/src\//, '')
    .replace(/\?[^:]*/, '')
    .replace(/:\d+\)?$/, '');
};
function timed<A extends unknown[]>(kind: string, at: string | null, cb: (...a: A) => unknown) {
  if (at === null) return cb;
  const name = `${kind} ${at}`;
  return (...a: A): unknown => {
    if (!log) return cb(...a);
    const t0 = performance.now();
    try {
      return cb(...a);
    } finally {
      log?.push({ kind: name, ms: performance.now() - t0 });
    }
  };
}

/** Wraps what schedules callbacks, once per file. */
function instrument(win: Win): void {
  const w = win as unknown as Record<string, unknown>;
  if (w.__tickWrapped) return;
  w.__tickWrapped = true;
  const raf = win.requestAnimationFrame;
  win.requestAnimationFrame = (cb) => raf.call(win, timed('frame', site(), cb) as FrameRequestCallback);
  const st = win.setTimeout as (cb: unknown, ms?: number, ...args: unknown[]) => number;
  win.setTimeout = ((cb: unknown, ms?: number, ...args: unknown[]) => {
    const f = typeof cb === 'function' ? timed('timer', site(), cb as () => void) : cb;
    return st.call(win, f, ms, ...args);
  }) as unknown as Win['setTimeout'];
  const ric = win.requestIdleCallback;
  if (ric)
    win.requestIdleCallback = (cb, o) => ric.call(win, timed('idle', site(), cb) as IdleRequestCallback, o);
  const MO = win.MutationObserver;
  win.MutationObserver = class extends MO {
    constructor(cb: MutationCallback) {
      super(timed('mutation', site(), cb) as MutationCallback);
    }
  };
  const RO = win.ResizeObserver;
  win.ResizeObserver = class extends RO {
    constructor(cb: ResizeObserverCallback) {
      super(timed('resize', site(), cb) as ResizeObserverCallback);
    }
  };
}

const STYLE =
  '<style>body{margin:0;font:18px/1.6 Georgia,serif}main{width:640px;margin:30px}' +
  '#clock{font:40px/1.2 Arial,sans-serif}</style>';

function setClock(el: Element, s: number): void {
  const t = `08:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}pm`;
  el.innerHTML = [...t].map((c) => (/\d/.test(c) ? `<span>${c}</span>` : c)).join('');
}

function clockPage(paras: number): void {
  const ps: string[] = [];
  for (let i = 0; i < paras; i++)
    ps.push(`<p id="p${i}">Paragraph ${i} opens here. ${filler(i + 1, 40)}.</p>`);
  document.body.innerHTML = `${STYLE}<main><h1>The clock</h1><div id="msg">Time here now:</div>
    <div id="clock"></div>${ps.join('')}</main>`;
  setClock(document.querySelector('#clock')!, 0);
}

const ctx = () => ({ doc: document, isOurs: (e: Element) => e.localName === 'ink-layer' });

/** An ink note written over the words from word a to word b of p. */
function noteOn(p: Element, a: number, b: number): Note {
  const t = p.firstChild as Text;
  const words = [...t.data.matchAll(/\S+/g)];
  const r = document.createRange();
  r.setStart(t, words[a]!.index);
  r.setEnd(t, words[b]!.index + words[b]![0].length);
  const c = r.getBoundingClientRect();
  const box = { x: c.left + scrollX - 2, y: c.top + scrollY - 1, w: c.width + 4, h: c.height + 2 };
  const d = describeBox(ctx(), box);
  const s = makeStroke(
    [
      { x: box.x, y: box.y + box.h, p: 0.5, t: 0 },
      { x: box.x + box.w, y: box.y, p: 0.5, t: 10 },
    ],
    d.origin,
    { tool: 'pen', color: 'ink-1', w: 2 },
  );
  return {
    id: newId(),
    createdAt: 1,
    updatedAt: 1,
    device: 't',
    kind: 'ink',
    anchor: d.anchor,
    frame: d.frame,
    strokes: [s],
  };
}

async function seed(notes: Note[]): Promise<ReturnType<typeof memoryKV>> {
  const kv = memoryKV();
  const id = pageIdentity(location.href, document);
  const rec: PageRecord = { ...emptyRecord(id, 'seed'), notes, updatedAt: 1 };
  await createStore(kv).save(rec, id);
  return kv;
}

export interface TickCost {
  ms: number;
  callbacks: number;
  passes: number;
  kinds: Record<string, number>;
}

/** The cost of each of `ticks` clock ticks, `gap` ms apart, with `n` notes at rest below the clock. */
async function measure(n: number, ticks: number, gap: number): Promise<TickCost[]> {
  instrument(window as Win);
  clockPage(24);
  const ps = [...document.querySelectorAll('main p')];
  const notes: Note[] = [];
  for (let i = 0; i < n; i++) {
    const p = ps[i % ps.length]!;
    const k = Math.floor(i / ps.length);
    notes.push(noteOn(p, 3 + k * 6, 4 + k * 6));
  }
  dropModel(document);
  scrollTo(0, 0);
  let passes = 0;
  const rig = await openViewer(await seed(notes), {
    hooks: {
      onTiming: (name) => {
        if (name === 'place.pass' && log) passes++;
      },
    },
  });
  await rig.viewer.ready;
  await quiet('placed');
  await wait(400);
  const clock = document.querySelector('#clock')!;
  const out: TickCost[] = [];
  let s = 1;
  // Two ticks to warm up, then the ones measured.
  for (let i = 0; i < ticks + 2; i++) {
    log = [];
    passes = 0;
    setClock(clock, s++);
    await wait(gap);
    const runs = log;
    log = null;
    if (i < 2) continue;
    const kinds: Record<string, number> = {};
    for (const r of runs) kinds[r.kind] = (kinds[r.kind] ?? 0) + 1;
    out.push({ ms: runs.reduce((a, r) => a + r.ms, 0), callbacks: runs.length, passes, kinds });
  }
  expect(rig.viewer.state().notes).toBe(n);
  return out;
}

const median = (xs: number[]): number => [...xs].sort((a, b) => a - b)[xs.length >> 1]!;

test('a clock tick above notes at rest costs two passes and no idle callback', {
  timeout: 30_000,
}, async () => {
  const ticks = await measure(20, 4, 400);
  for (const t of ticks) {
    expect(t.passes, JSON.stringify(t.kinds)).toBeLessThanOrEqual(2);
    // The placer's own: its mutation observer, then for each pass a frame and a resize observation,
    // and the timer that ends the burst. Another chunk's observer may run as well.
    const placer = Object.entries(t.kinds).filter(([k]) => k.includes('place/'));
    expect(
      placer.some(([k]) => k.startsWith('mutation')),
      JSON.stringify(t.kinds),
    ).toBe(true);
    expect(
      placer.filter(([k]) => k.startsWith('idle')),
      JSON.stringify(t.kinds),
    ).toEqual([]);
    expect(
      placer.reduce((n, [, v]) => n + v, 0),
      JSON.stringify(t.kinds),
    ).toBeLessThanOrEqual(6);
  }
});

// The time each tick costs, for the record: VITE_INK_TICK=1 vitest run ... -t "above 20 notes". A
// fresh test page per count, one at a time, since the refs chunk keeps a page observer per viewer.
for (const n of [5, 20, 60])
  test.runIf(!!(import.meta as unknown as { env: Record<string, string | undefined> }).env.VITE_INK_TICK)(
    `measure: a clock tick above ${n} notes at rest`,
    { timeout: 60_000 },
    async () => {
      const ticks = await measure(n, 8, 1000);
      const kinds: Record<string, number> = {};
      for (const t of ticks)
        for (const [k, v] of Object.entries(t.kinds)) kinds[k] = (kinds[k] ?? 0) + v / ticks.length;
      console.info(
        `${n} notes: ${median(ticks.map((t) => t.ms)).toFixed(2)} ms per tick (${ticks.map((t) => t.ms.toFixed(1)).join(' ')}), ` +
          `${median(ticks.map((t) => t.callbacks))} callbacks, ${median(ticks.map((t) => t.passes))} passes, ${JSON.stringify(kinds)}`,
      );
    },
  );
