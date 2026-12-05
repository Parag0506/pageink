/**
 * What the writer stores, the reader takes whole. Many generated layouts (inline wrappers round a
 * box, tiny and huge boxes, negative offsets, zoom, transforms, right-to-left, deep nesting with
 * long tag names, ancestors of no size, scrolled areas, pinned bars) get notes written through the
 * real write path: describe, the box part, makeStroke and the store. The stored record must pass
 * the store's check with nothing left out or cut, and each note must be placed back where it was
 * written. It runs in Chromium, WebKit and Firefox.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { boxed } from '../anchor/box';
import { describe as describeInk } from '../anchor/describe';
import { pageIdentity } from '../anchor/identity';
import { dropModel } from '../anchor/text';
import { closeAll, openViewer, settle } from '../app/testkit';
import { newId } from '../hash';
import { makeStroke } from '../strokes/stroke';
import type { Note, Rect } from '../types';
import { memoryKV } from './memory';
import { emptyRecord } from './patch';
import { createStore } from './store';
import { cleanRecord } from './validate';

beforeAll(async () => {
  await page.viewport(1000, 900);
});
afterAll(async () => {
  await page.viewport(414, 896);
});
afterEach(() => {
  closeAll();
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('dir');
  dropModel(document);
  scrollTo(0, 0);
});

/** A small seeded generator, so a failure names the layout that made it. */
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  const next = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 2 ** 32;
  };
  return {
    next,
    int: (a: number, b: number) => a + Math.floor(next() * (b - a + 1)),
    pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!,
  };
}

const WORDS =
  'Roses need sun for six hours a day and water at the roots in the morning before the heat of the afternoon comes';
const sentence = (r: ReturnType<typeof rng>, n: number) =>
  Array.from({ length: n }, () => r.pick(WORDS.split(' '))).join(' ');

const BOXES = [
  (w: number, h: number) => `<video data-t style="width:${w}px;height:${h}px;background:#222"></video>`,
  (w: number, h: number) =>
    `<iframe data-t style="width:${w}px;height:${h}px;border:0" srcdoc="<p>Offer of the day</p>"></iframe>`,
  (w: number, h: number) => `<canvas data-t width="${w}" height="${h}" style="background:#333"></canvas>`,
  (w: number, h: number) =>
    `<img data-t width="${w}" height="${h}" alt="" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">`,
];

/** Wrappers round the box, from the box out. Each takes the inner markup. */
const WRAPS = [
  (x: string) => `<span>${x}</span>`,
  (x: string) => `<a href="#v">${x}</a>`,
  (x: string) => `<div>${x}</div>`,
  (x: string) => `<div style="width:0;height:0;overflow:visible">${x}</div>`,
  (x: string) => `<div style="margin-top:-40px;margin-left:-30px">${x}</div>`,
  (x: string) => `<div style="transform:scale(0.8) rotate(2deg);transform-origin:0 0">${x}</div>`,
  (x: string) => `<div style="zoom:1.5">${x}</div>`,
  (x: string) => `<section id="player-area">${x}</section>`,
  (x: string) => `<div style="display:inline-block;height:12px;vertical-align:baseline">${x}</div>`,
  (x: string) => `<span style="display:inline-flex;height:4px">${x}</span>`,
];

const LONG_TAG = 'x-a-rather-long-custom-element-name-for-deep-trees';

interface Layout {
  seed: number;
  html: string;
  rtl: boolean;
  scroll: boolean;
}

function layout(seed: number): Layout {
  const r = rng(seed);
  const w = r.pick([2, 8, 40, 320, 640, 1600]);
  const h = r.pick([2, 6, 30, 180, 360, 1400]);
  let box = r.pick(BOXES)(w, h);
  // Every fourth layout is the one from an encyclopedia page: a video inside a link on a line of text.
  if (seed % 4 === 0)
    box = `<a href="#v"><span>${BOXES[0]!(r.pick([320, 640]), r.pick([180, 360]))}</span></a>`;
  for (let i = r.int(0, 4); i > 0; i--) box = r.pick(WRAPS)(box);
  // A deep tree: paths longer than a stored address may be.
  const deep = r.next() < 0.25 ? r.int(60, 220) : 0;
  let words = `<p data-w>${sentence(r, r.int(8, 30))}</p>`;
  for (let i = 0; i < deep; i++) words = `<${LONG_TAG}>${words}</${LONG_TAG}>`;
  const scroll = r.next() < 0.3;
  const inner = `<p>${sentence(r, 20)}</p><p>${sentence(r, 6)} ${box} ${sentence(r, 6)}</p>${words}<p>${sentence(r, 25)}</p>`;
  const body = scroll
    ? `<div id="sc" style="height:300px;overflow:auto;border:1px solid #999">${inner}<div style="height:900px"></div></div>`
    : inner;
  const pinned =
    r.next() < 0.3
      ? '<div data-pin style="position:fixed;top:0;right:0;width:160px;height:40px;background:#ddd">Menu</div>'
      : '';
  return {
    seed,
    html: `<style>body{margin:0;font:16px/1.5 Arial,sans-serif}main{width:${r.pick([320, 700, 980])}px;margin:20px ${r.pick([0, 20, 120])}px}</style><main>${body}</main>${pinned}<div style="height:1200px"></div>`,
    rtl: r.next() < 0.25,
    scroll,
  };
}

/** A note over r through the real write path, with the origin it was written at. */
function write(r: Rect): { note: Note; origin: { x: number; y: number } } {
  dropModel(document);
  const c = { doc: document, isOurs: (e: Element) => e.localName === 'ink-layer' };
  const d = boxed(c)(describeInk(c, r), r);
  const s = makeStroke(
    [
      { x: r.x, y: r.y + r.h, p: 0.5, t: 0 },
      { x: r.x + r.w / 2, y: r.y, p: 0.7, t: 10 },
      { x: r.x + r.w, y: r.y + r.h, p: 0.4, t: 20 },
    ],
    d.origin,
    { tool: 'pen', color: 'ink-1', w: 2 },
  );
  const note: Note = {
    id: newId(),
    createdAt: 1,
    updatedAt: 1,
    device: 't',
    kind: 'ink',
    anchor: d.anchor,
    frame: d.frame,
    strokes: [s],
  };
  return { note, origin: d.origin };
}

const docRect = (el: Element, inset: number): Rect | null => {
  const b = el.getBoundingClientRect();
  if (b.width < 1 || b.height < 1) return null;
  const i = Math.min(inset, b.width / 4, b.height / 4);
  return {
    x: b.left + scrollX + i,
    y: b.top + scrollY + i,
    w: Math.max(2, b.width - 2 * i),
    h: Math.max(2, b.height - 2 * i),
  };
};

/** Where a reader writes on this layout: over the box, its middle, the words, a pinned bar and an empty margin. */
function spots(): Rect[] {
  const out: Rect[] = [];
  const t = document.querySelector('[data-t]');
  const b = t?.getBoundingClientRect();
  // Over a box and in its middle, when it is one: at least 24 px each way, as the writer's own rule.
  if (t && b && b.width >= 24 && b.height >= 24) {
    out.push(docRect(t, 2)!);
    out.push({ x: b.left + scrollX + b.width / 2 - 8, y: b.top + scrollY + b.height / 2 - 8, w: 16, h: 16 });
  }
  const w = document.querySelector('[data-w]');
  const wr = w && docRect(w, 1);
  if (wr) out.push({ ...wr, w: Math.min(wr.w, 120), h: Math.min(wr.h, 18) });
  const p = document.querySelector('[data-pin]');
  const pr = p && docRect(p, 4);
  if (pr) out.push(pr);
  out.push({ x: 4, y: 700, w: 30, h: 30 });
  return out;
}

const COUNT = 200;

describe('stored as written', () => {
  test(`notes on ${COUNT} generated layouts are stored whole and placed back where they were written`, async () => {
    const counts = { notes: 0, boxes: 0, placed: 0 };
    const cut: string[] = [];
    const off: string[] = [];
    for (let seed = 1; seed <= COUNT; seed++) {
      const L = layout(seed);
      if (L.rtl) document.documentElement.setAttribute('dir', 'rtl');
      else document.documentElement.removeAttribute('dir');
      document.body.innerHTML = L.html;
      dropModel(document);
      const sc = document.getElementById('sc');
      if (sc) sc.scrollTop = 120;
      scrollTo(0, 0);
      await new Promise((r) => requestAnimationFrame(() => r(null)));
      const written = spots().map(write);
      const id = pageIdentity(location.href, document);
      const kv = memoryKV();
      const notes = written.map((w) => w.note);
      // What the writer made, before the store saw it.
      const raw = cleanRecord(JSON.parse(JSON.stringify({ ...emptyRecord(id, 't'), notes })));
      expect(raw.dropped, `layout ${seed}`).toEqual([]);
      if (raw.fixed.length) cut.push(`layout ${seed}: ${raw.fixed.join(', ')}`);
      await createStore(kv).save({ ...emptyRecord(id, 't'), notes, updatedAt: 1 }, id);
      const key = (await kv.keys('p:'))[0]!;
      const stored = (await kv.get([key]))[key];
      const c = cleanRecord(JSON.parse(JSON.stringify(stored)));
      expect(c.problem, `layout ${seed}`).toBeUndefined();
      expect(c.dropped, `layout ${seed}`).toEqual([]);
      expect(c.fixed, `layout ${seed}`).toEqual([]);
      expect(c.rec?.notes.map((n) => n.id).sort()).toEqual(notes.map((n) => n.id).sort());
      const rig = await openViewer(kv);
      await rig.viewer.ready;
      await rig.cmd();
      await settle();
      for (const w of written) {
        counts.notes++;
        if (w.note.anchor.box) counts.boxes++;
        const p = rig.placed(w.note.id);
        const dx = p ? Math.abs(p.origin.x - w.origin.x) : Number.POSITIVE_INFINITY;
        const dy = p ? Math.abs(p.origin.y - w.origin.y) : Number.POSITIVE_INFINITY;
        const miss = `layout ${seed} ${w.note.anchor.type}${w.note.anchor.box ? '+box' : ''}: ${p ? `${dx.toFixed(1)},${dy.toFixed(1)} px off` : 'not placed'}`;
        if (dx < 3 && dy < 3) counts.placed++;
        else off.push(miss);
      }
      closeAll();
    }
    expect(off).toEqual([]);
    // The writer keeps every box level in range by itself. Only a structural address of a very deep
    // tree is longer than a record keeps; the store writes it as no address, and the note is found
    // by its words.
    expect(
      cut.filter((c) => !/^layout \d+: (bad note \d+\.anchor\.path\.(css|xpath)(, )?)+$/.test(c)),
    ).toEqual([]);
    expect(counts.boxes).toBeGreaterThan(50);
    expect(counts.placed).toBe(counts.notes);
  }, 240_000);
});
