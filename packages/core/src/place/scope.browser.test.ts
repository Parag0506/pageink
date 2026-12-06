/**
 * What a change to the page costs the placer, and that notes still follow their content. A change
 * to content alone resolves only the notes it can concern; the rest are checked by the box of
 * their element. A change that may move or hide anything (a block that changed its size, a class
 * or a style sheet, a window resize, fonts) resolves every note again. Real resolver, real layer,
 * live text step, and the document text brought up to date block by block, as in the viewer.
 */
import { afterEach, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { describeRange } from '../anchor/describe';
import { liveStep, patch } from '../anchor/live';
import { createResolver } from '../anchor/resolve';
import { dropModel } from '../anchor/text';
import { createLayer, type InkLayer } from '../render/layer';
import type { AnchorContext, Note, Placer, Point, Resolver } from '../types';
import { createPlacer } from './placer';
import { frame, quiet, squiggle } from './testkit';

const cleanups: (() => void)[] = [];

beforeEach(async () => {
  await page.viewport(1000, 800);
});
afterEach(async () => {
  while (cleanups.length) cleanups.pop()!();
  document.body.innerHTML = '';
  dropModel(document);
  scrollTo(0, 0);
  await frame();
});

const $ = (sel: string) => document.querySelector(sel)!;
const WORDS =
  'amber basil cedar dune ember fern grove heron iris jade kelp lark moss nook opal pine quay reed sage tern';

function setClock(s: number): void {
  const t = `08:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}pm`;
  $('#clock').innerHTML = [...t].map((c) => (/\d/.test(c) ? `<span>${c}</span>` : c)).join('');
}

function build(): void {
  const ps: string[] = [];
  for (let i = 0; i < 12; i++)
    ps.push(`<p id="p${i}">Row ${i} says ${WORDS.split(' ').slice(i).join(' ')} and more.</p>`);
  document.body.innerHTML = `<style>body{margin:0;font:16px/1.5 Arial,sans-serif}main{width:80%;max-width:640px;margin:20px}
    #clock{font:32px/1.2 Arial,sans-serif}.big p{font-size:22px}p{margin:0 0 10px}</style>
    <main><h1>The clock</h1><div id="msg">Time here now:</div><div id="clock"></div>
    <div id="fl" style="float:left;height:120px;background:#eee">AB</div>
    <p id="pf" style="height:160px">Beside the box ${WORDS} ${WORDS}.</p>
    <div id="slot" style="height:60px;clear:both"></div><div id="rows"><p id="ra">First row holds amber words.</p><p id="rb">Second row holds basil words here.</p></div>
    ${ps.join('')}</main>`;
  setClock(0);
}

/** The words `w` inside el, as a range. */
function words(el: Element, w: string): Range {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    const i = (n as Text).data.indexOf(w);
    if (i < 0) continue;
    const r = document.createRange();
    r.setStart(n, i);
    r.setEnd(n, i + w.length);
    return r;
  }
  throw new Error(`no "${w}" in #${el.id}`);
}

/** Where a note on the words now starts, in document space. */
function at(el: Element, w: string): Point {
  const q = [...words(el, w).getClientRects()].find((r) => r.width > 0)!;
  return { x: q.left + scrollX, y: q.top + scrollY };
}

let seq = 0;
function noteOn(el: Element, w: string | Range, kind: 'ink' | 'textmark' = 'ink'): Note {
  dropModel(document);
  const d = describeRange(ctx, typeof w === 'string' ? words(el, w) : w);
  return {
    id: `t${++seq}`,
    createdAt: 1,
    updatedAt: 1,
    device: 'test',
    kind,
    anchor: { ...d.anchor, place: 'on' },
    frame: d.frame,
    strokes: kind === 'ink' ? [squiggle(40, 16)] : [],
    ...(kind === 'textmark' ? { mark: { style: 'highlight' as const, color: 'hi-1' } } : {}),
  };
}

const ctx: AnchorContext = { doc: document, isOurs: (el) => el.localName === 'ink-layer' };

interface Rig {
  placer: Placer;
  layer: InkLayer;
  /** Work done since the last reset: resolves, quick rung calls and passes. */
  work: { resolve: number; quick: number; passes: number };
  reset(): void;
}

function rig(notes: Note[]): Rig {
  dropModel(document);
  const base = createResolver(ctx);
  base.use!((p) => liveStep(ctx, p as never));
  ctx.patch = (n) => patch(ctx, n);
  const work = { resolve: 0, quick: 0, passes: 0 };
  const resolver: Resolver = {
    ...base,
    resolve(a, f) {
      work.resolve++;
      return base.resolve(a, f);
    },
    quick(a, f) {
      work.quick++;
      return base.quick!(a, f);
    },
  };
  const layer = createLayer(document, { theme: 'light' }) as InkLayer;
  const placer = createPlacer({
    doc: document,
    resolver,
    layer,
    onTiming: (name) => {
      if (name === 'place.pass') work.passes++;
    },
  });
  cleanups.push(() => {
    placer.destroy();
    layer.destroy();
    delete ctx.patch;
  });
  placer.setNotes(notes);
  return {
    placer,
    layer,
    work,
    reset() {
      work.resolve = work.quick = work.passes = 0;
    },
  };
}

/** Make a change and wait until the placer has nothing left to do. */
async function change(r: Rig, f: () => void): Promise<void> {
  r.reset();
  f();
  await quiet('placed after the change');
}

function near(p: Point | undefined, q: Point, tol = 1): void {
  expect(p, 'placed').toBeTruthy();
  expect(Math.abs(p!.x - q.x), `x ${p!.x} vs ${q.x}`).toBeLessThanOrEqual(tol);
  expect(Math.abs(p!.y - q.y), `y ${p!.y} vs ${q.y}`).toBeLessThanOrEqual(tol);
}

/** Notes on words of the rows, `n` of them. */
function rowNotes(n: number): { note: Note; el: Element; w: string }[] {
  const out: { note: Note; el: Element; w: string }[] = [];
  for (let i = 0; i < n; i++) {
    const el = $(`#p${i % 12}`);
    const w = WORDS.split(' ')[(i % 12) + Math.floor(i / 12)]!;
    out.push({ note: noteOn(el, w), el, w });
  }
  return out;
}

test('a clock tick resolves no note at rest and costs two passes at most', async () => {
  build();
  const rows = rowNotes(20);
  const r = rig(rows.map((x) => x.note));
  await quiet('first pass');
  expect(r.placer.all()).toHaveLength(20);
  // The first tick tells the size of the clock's block, which is not known before.
  await change(r, () => setClock(1));
  for (let s = 2; s < 6; s++) {
    await change(r, () => setClock(s));
    expect(r.work.resolve, `resolves in tick ${s}`).toBe(0);
    expect(r.work.quick, `quick resolves in tick ${s}`).toBe(0);
    expect(r.work.passes, `passes in tick ${s}`).toBeLessThanOrEqual(2);
  }
  for (const x of rows) near(r.placer.get(x.note.id)?.origin, at(x.el, x.w));
  expect(r.layer.drawn()).toHaveLength(20);
});

test('a note on the ticking clock follows its words, in two passes a tick, from text brought up to date', async () => {
  build();
  const all = document.createRange();
  all.selectNodeContents($('#clock'));
  const live = noteOn($('#clock'), all);
  const rows = rowNotes(6);
  const r = rig([live, ...rows.map((x) => x.note)]);
  await quiet('first pass');
  await change(r, () => setClock(1));
  for (let s = 2; s < 6; s++) {
    await change(r, () => setClock(s));
    // The note on the clock is resolved; the notes at rest are not.
    expect(r.work.resolve, `resolves in tick ${s}`).toBe(1);
    // The text is up to date, so the full ladder decides at once: no quick rung, no idle pass after.
    expect(r.work.quick, `quick resolves in tick ${s}`).toBe(0);
    expect(r.work.passes, `passes in tick ${s}`).toBeLessThanOrEqual(2);
    const c = $('#clock').getBoundingClientRect();
    const now = document.createRange();
    now.selectNodeContents($('#clock'));
    const first = [...now.getClientRects()].find((q) => q.width > 0)!;
    near(r.placer.get(live.id)?.origin, { x: c.left + scrollX, y: first.top + scrollY }, 1.5);
  }
  for (const x of rows) near(r.placer.get(x.note.id)?.origin, at(x.el, x.w));
});

test('a note follows its words when the text of its element changes', async () => {
  build();
  const p3 = $('#p3') as HTMLElement;
  // A block that keeps its size, so only the notes in it are resolved.
  p3.style.height = '80px';
  const kelp = noteOn(p3, 'kelp');
  const rows = rowNotes(12);
  const r = rig([kelp, ...rows.map((x) => x.note)]);
  await quiet('first pass');
  await change(r, () => setClock(1));
  // The first change in a block tells its size, which is not known before: every note is resolved.
  await change(r, () => (p3.firstChild as Text).insertData(0, 'So '));
  await change(r, () => (p3.firstChild as Text).insertData(0, 'Now new words come first, '));
  // The two notes in the row: one on "kelp", one on its first words, whose context changed.
  expect(r.work.resolve).toBe(2);
  near(r.placer.get(kelp.id)?.origin, at(p3, 'kelp'));
  for (const x of rows) if (x.el !== p3) near(r.placer.get(x.note.id)?.origin, at(x.el, x.w));
});

test('notes follow rows that trade places, a text mark too', async () => {
  build();
  const a = noteOn($('#ra'), 'amber');
  const b = noteOn($('#rb'), 'basil');
  const m = noteOn($('#rb'), 'holds basil', 'textmark');
  const rows = rowNotes(6);
  const r = rig([a, b, m, ...rows.map((x) => x.note)]);
  await quiet('first pass');
  await change(r, () => setClock(1));
  // Tells the size of the rows' block, so the swap is sorted out note by note.
  await change(r, () => $('#rows').append(document.createComment('')));
  await change(r, () => $('#rows').insertBefore($('#rb'), $('#ra')));
  // The notes on the row put back in; the other row moved and kept its size.
  expect(r.work.resolve).toBe(2);
  near(r.placer.get(a.id)?.origin, at($('#ra'), 'amber'));
  near(r.placer.get(b.id)?.origin, at($('#rb'), 'basil'));
  const mark = r.placer.get(m.id)!;
  const w = words($('#rb'), 'holds basil').getBoundingClientRect();
  near({ x: mark.bbox.x, y: mark.bbox.y }, { x: w.left + scrollX, y: w.top + scrollY });
  for (const x of rows) near(r.placer.get(x.note.id)?.origin, at(x.el, x.w));
});

test('notes below follow when a block above grows', async () => {
  build();
  const rows = rowNotes(12);
  const r = rig(rows.map((x) => x.note));
  await quiet('first pass');
  await change(r, () => setClock(1));
  const before = r.placer.get(rows[8]!.note.id)!.origin.y;
  await change(r, () => $('#clock').append(document.createElement('br'), 'and a second line'));
  expect(r.placer.get(rows[8]!.note.id)!.origin.y).toBeGreaterThan(before + 20);
  for (const x of rows) near(r.placer.get(x.note.id)?.origin, at(x.el, x.w));
});

test('a note follows its words when a box beside its block grows and its block keeps its size', async () => {
  build();
  const n = noteOn($('#pf'), 'basil');
  const r = rig([n]);
  await quiet('first pass');
  await change(r, () => setClock(1));
  // The same size first, then wider.
  await change(r, () => ($('#fl').textContent = 'BA'));
  r.reset();
  await change(r, () => ($('#fl').textContent = 'A wider box now'));
  expect(r.work.resolve).toBe(1);
  const p = at($('#pf'), 'basil');
  near(r.placer.get(n.id)?.origin, p);
});

test('a note waiting for its words is placed when a late element brings them, in a block that keeps its size', async () => {
  build();
  const late = '<p id="late">A late line brings quartz words.</p>';
  $('#slot').innerHTML = late;
  const n = noteOn($('#late'), 'quartz');
  $('#slot').innerHTML = '';
  const rows = rowNotes(6);
  const r = rig([n, ...rows.map((x) => x.note)]);
  await quiet('first pass');
  expect(r.placer.unplaced().map((x) => x.id)).toEqual([n.id]);
  await change(r, () => setClock(1));
  await change(r, () => $('#slot').append(document.createComment('')));
  await change(r, () => ($('#slot').innerHTML = late));
  // Only the note that waited is resolved, from the text brought up to date.
  expect(r.work.resolve).toBe(1);
  expect(r.work.quick).toBe(0);
  near(r.placer.get(n.id)?.origin, at($('#late'), 'quartz'));
  expect(r.placer.unplaced()).toEqual([]);
});

test('notes follow their words when a class on an ancestor changes their size', async () => {
  build();
  const rows = rowNotes(12);
  const r = rig(rows.map((x) => x.note));
  await quiet('first pass');
  await change(r, () => setClock(1));
  await change(r, () => $('main').classList.add('big'));
  for (const x of rows) near(r.placer.get(x.note.id)?.origin, at(x.el, x.w));
  expect(r.placer.get(rows[2]!.note.id)!.scale).toBeGreaterThan(1.2);
});

test('a note follows its words when a style sheet taken out moves them inside a block that keeps its box', async () => {
  build();
  ($('#p6') as HTMLElement).style.height = '80px';
  const sheet = document.createElement('style');
  sheet.textContent = '#p6{text-indent:80px}';
  $('main').append(sheet);
  const rows = rowNotes(12);
  const r = rig(rows.map((x) => x.note));
  await quiet('first pass');
  // Tells the size of the block the sheet is in. A sheet put in or changed fires a load event,
  // which resolves every note; one taken out fires none, and its block keeps its size.
  await change(r, () => $('main').append(document.createElement('i')));
  await change(r, () => sheet.remove());
  for (const x of rows) near(r.placer.get(x.note.id)?.origin, at(x.el, x.w));
});

test('notes follow their words when the window is resized', async () => {
  build();
  const rows = rowNotes(12);
  const r = rig(rows.map((x) => x.note));
  await quiet('first pass');
  await change(r, () => setClock(1));
  r.reset();
  await page.viewport(600, 800);
  await quiet('placed after the resize');
  for (const x of rows) near(r.placer.get(x.note.id)?.origin, at(x.el, x.w));
});

test('fonts that finish loading resolve every note again', async () => {
  build();
  const rows = rowNotes(12);
  const r = rig(rows.map((x) => x.note));
  await quiet('first pass');
  await change(r, () => document.fonts.dispatchEvent(new Event('loadingdone')));
  expect(r.work.resolve + r.work.quick).toBeGreaterThanOrEqual(12);
});
