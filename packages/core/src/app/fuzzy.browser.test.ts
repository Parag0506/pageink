// The approximate search is a chunk of its own (anchor/fuzzy.ts). The view loads it only when a
// note is not found, and the first paint waits for it, so the page's notes still show together.
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { describe as describeBox } from '../anchor/describe';
import * as fuzzy from '../anchor/fuzzy';
import { pageIdentity } from '../anchor/identity';
import { hasFuzzy, useFuzzy } from '../anchor/resolve';
import { newId } from '../hash';
import { memoryKV } from '../store/memory';
import { emptyRecord } from '../store/patch';
import { createStore } from '../store/store';
import { makeStroke } from '../strokes/stroke';
import type { Note, PageRecord } from '../types';
import {
  articleHtml,
  closeAll,
  frame,
  openViewer,
  setPage,
  settle,
  textRect,
  toDocRect,
  until,
} from './testkit';

beforeAll(async () => {
  await page.viewport(900, 800);
});
afterAll(async () => {
  useFuzzy(fuzzy);
  await page.viewport(414, 896);
});
beforeEach(() => useFuzzy(undefined));
afterEach(() => {
  closeAll();
  document.body.innerHTML = '';
});

const ctx = () => ({ doc: document, isOurs: (e: Element) => e.localName === 'ink-layer' });

function noteOn(r: DOMRect): Note {
  const box = toDocRect(r);
  const d = describeBox(ctx(), box);
  const s = makeStroke(
    [
      { x: box.x, y: box.y + box.h, p: 0.5, t: 0 },
      { x: box.x + box.w, y: box.y + box.h, p: 0.5, t: 10 },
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

async function seed(notes: Note[]) {
  const kv = memoryKV();
  const id = pageIdentity(location.href, document);
  const rec: PageRecord = { ...emptyRecord(id, 'seed'), notes, updatedAt: 1 };
  await createStore(kv).save(rec, id);
  return kv;
}

// The layer's shadow root is closed. The test keeps the roots made while it runs, to look inside.
const roots: ShadowRoot[] = [];
const attach = Element.prototype.attachShadow;
beforeAll(() => {
  Element.prototype.attachShadow = function (init: ShadowRootInit) {
    const r = attach.call(this, init);
    roots.push(r);
    return r;
  };
});
afterAll(() => {
  Element.prototype.attachShadow = attach;
});

/** True when a note's ink is on the screen: drawn, laid out and not hidden. */
function visible(id: string): boolean {
  for (const root of roots) {
    const p = root.querySelector(`g[data-note="${id}"] path`);
    if (p?.isConnected && getComputedStyle(p).visibility === 'visible' && p.getBoundingClientRect().width > 0)
      return true;
  }
  return false;
}

test('a page whose quotes are all found never loads the approximate search', async () => {
  setPage(articleHtml());
  const a = noteOn(textRect(document.getElementById('p1')!, 'opens here'));
  const kv = await seed([a]);
  await openViewer(kv);
  await settle();
  await frame();
  expect(visible(a.id)).toBe(true);
  expect(hasFuzzy()).toBe(false);
});

test('a note whose words changed is found once the search loads, in the same first paint as the others', async () => {
  setPage(articleHtml());
  const p1 = document.getElementById('p1')!;
  const p3 = document.getElementById('p3')!;
  const a = noteOn(textRect(p1, 'Paragraph 1 opens here'));
  const b = noteOn(textRect(p3, 'Paragraph 3 opens here'));
  const kv = await seed([a, b]);
  // One word under the second note changes, so only the approximate search finds it.
  p3.firstChild!.textContent = p3.firstChild!.textContent!.replace('Paragraph 3 opens', 'Paragraph 3 open');
  // Every frame from the start: is either note's ink on the screen, and are both?
  const seen: { a: boolean; b: boolean }[] = [];
  let on = true;
  const sample = (): void => {
    if (!on) return;
    seen.push({ a: visible(a.id), b: visible(b.id) });
    requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
  await openViewer(kv);
  await until(() => visible(b.id), 'the changed note shown');
  await frame();
  await frame();
  on = false;
  await settle();
  expect(hasFuzzy()).toBe(true);
  expect(visible(b.id)).toBe(true);
  const first = seen.findIndex((s) => s.a || s.b);
  expect(first).toBeGreaterThanOrEqual(0);
  expect(seen[first]).toEqual({ a: true, b: true });
  expect(seen.slice(first).every((s) => s.a && s.b)).toBe(true);
});

test('many notes on the screen show in one first paint, though one pass cannot place them all', async () => {
  useFuzzy(fuzzy);
  const rows = Array.from(
    { length: 60 },
    (_, i) =>
      `<p id="r${i}" style="margin:0;font:11px/13px sans-serif">Row ${i} one two three four five six seven eight nine ten</p>`,
  );
  setPage(`<main>${rows.join('')}</main>`);
  const notes: Note[] = [];
  for (let i = 0; i < 60; i++) {
    const p = document.getElementById(`r${i}`)!;
    for (const w of ['one two', 'four five', 'seven eight', 'nine ten']) notes.push(noteOn(textRect(p, w)));
  }
  const kv = await seed(notes);
  const seen: number[] = [];
  let on = true;
  const sample = (): void => {
    if (!on) return;
    seen.push(notes.filter((n) => visible(n.id)).length);
    requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
  await openViewer(kv);
  await until(() => notes.every((n) => visible(n.id)), 'every note shown');
  await frame();
  on = false;
  await settle();
  // Each frame shows none of them or all of them.
  expect(seen.filter((k) => k > 0 && k < notes.length)).toEqual([]);
});
