/**
 * Notes on live text in the viewer: a clock that ticks, a headline that changes. The note stays
 * where it was written while the words change, comes back by itself on the next load, and never
 * shows as a moved note while its element is there.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { describe as describeBox } from '../anchor/describe';
import { pageIdentity } from '../anchor/identity';
import { dropModel } from '../anchor/text';
import { newId } from '../hash';
import { memoryKV } from '../store/memory';
import { emptyRecord } from '../store/patch';
import { createStore } from '../store/store';
import { makeStroke } from '../strokes/stroke';
import type { Note, PageRecord, Rect } from '../types';
import { closeAll, openViewer, settle, until, wait } from './testkit';
import { type InkViewer, SETTLE_MAX_MS } from './view';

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

const $ = (sel: string) => document.querySelector(sel)!;
const ctx = () => ({ doc: document, isOurs: (e: Element) => e.localName === 'ink-layer' });

const STYLE = '<style>body{margin:0;font:18px/1.5 Arial,sans-serif}main{width:640px;margin:30px}</style>';

function setClock(el: Element, text: string) {
  el.innerHTML = [...text].map((c) => (/\d/.test(c) ? `<span>${c}</span>` : c)).join('');
}

function clockPage(): void {
  document.body.innerHTML = `${STYLE}<main><h1>Time.is</h1><div id="msg">Time in Boston, Massachusetts, United States now:</div>
    <div id="bg" style="font-size:48px"><time id="clock"></time></div><div id="dd">Thursday, December 3, 2026</div>
    <p>The sun rises at 06:56 and sets at 16:12 here on most days of the winter.</p></main>`;
  setClock($('#clock'), '08:07:28pm');
}

function headlinePage(head: string): void {
  document.body.innerHTML = `${STYLE}<main><h2>Breaking</h2><div class="row"><span>Top story:</span>
    <div id="head">${head}</div></div><p>Other news follows below this line for the rest of the day.</p></main>`;
}

function boxOf(el: Element): Rect {
  const r = document.createRange();
  r.selectNodeContents(el);
  const b = r.getBoundingClientRect();
  return { x: b.left + scrollX - 2, y: b.top + scrollY - 1, w: b.width + 4, h: b.height + 2 };
}

/** A note written over el, as the tools would write it. */
function noteOn(el: Element): Note {
  dropModel(document);
  const box = boxOf(el);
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

const stored = async (kv: ReturnType<typeof memoryKV>): Promise<Note> =>
  (await createStore(kv).load(pageIdentity(location.href, document)))!.notes[0]!;

/** Wait until the stored note has its live part. */
async function liveSaved(kv: ReturnType<typeof memoryKV>): Promise<void> {
  const end = performance.now() + 10_000;
  while (!(await stored(kv)).anchor.live) {
    if (performance.now() > end) throw new Error('timed out waiting for the live part to be saved');
    await wait(50);
  }
}

describe('live text in the viewer', () => {
  test('a note on a ticking clock stays on it, never in the tray, and the clock is saved as live', async () => {
    clockPage();
    const note = noteOn($('#clock'));
    expect(note.anchor.quote.exact).toBe('08:07:28pm');
    const kv = await seed([note]);
    let n = 28;
    const tick = setInterval(() => {
      n = (n + 1) % 60;
      setClock($('#clock'), `08:07:${String(n).padStart(2, '0')}pm`);
    }, 250);
    try {
      const rig = await openViewer(kv);
      await rig.viewer.ready;
      // Longer than the page may take to count as settled: a moved note would show by now.
      await wait(SETTLE_MAX_MS + 500);
      expect(rig.viewer.state().tray).toBe(0);
      expect(rig.viewer.state().notes).toBe(1);
      await liveSaved(kv);
      const live = (await stored(kv)).anchor.live!;
      expect(live.pre).toContain('United States now:');
      await rig.cmd();
      const p = rig.placed(note.id)!;
      expect(p).toBeTruthy();
      expect(p.method).toBe('live');
      const c = $('#clock').getBoundingClientRect();
      expect(Math.abs(p.origin.x - (c.left + scrollX))).toBeLessThan(6);
      expect(Math.abs(p.origin.y - (c.top + scrollY))).toBeLessThan(12);
      expect(rig.v!.tray()).toHaveLength(0);
    } finally {
      clearInterval(tick);
    }
  });

  test('a note on a headline that changes while the tools are open keeps its place and comes back on the next load', async () => {
    headlinePage('Harbour lights switched on for the winter');
    const note = noteOn($('#head'));
    const kv = await seed([note]);
    const rig = await openViewer(kv);
    await rig.cmd();
    await settle();
    const before = rig.placed(note.id)!;
    expect(before.method).not.toBe('live');
    $('#head').textContent = 'Bridge closed for repairs until spring';
    await until(() => rig.placed(note.id)?.method === 'live', 'held on its element');
    const held = rig.placed(note.id)!;
    expect(Math.abs(held.origin.x - before.origin.x)).toBeLessThan(2);
    expect(Math.abs(held.origin.y - before.origin.y)).toBeLessThan(2);
    expect(rig.viewer.state().tray).toBe(0);
    await liveSaved(kv);
    closeAll();
    // The next load: a new node with new words.
    headlinePage('Snow expected on the hills tonight');
    const again = await openViewer(kv);
    await again.viewer.ready;
    await until(() => (again.viewer as InkViewer).state().notes === 1, 'counted');
    await wait(SETTLE_MAX_MS + 500);
    expect(again.viewer.state().tray).toBe(0);
    await again.cmd();
    await until(() => again.placed(note.id)?.method === 'live', 'placed by its element');
    const p = again.placed(note.id)!;
    expect(Math.abs(p.origin.x - before.origin.x)).toBeLessThan(2);
    expect(Math.abs(p.origin.y - before.origin.y)).toBeLessThan(2);
  });

  test('a note whose element is gone still becomes a moved note', async () => {
    clockPage();
    const note = noteOn($('#clock'));
    const kv = await seed([note]);
    $('#bg').remove();
    const rig = await openViewer(kv);
    await rig.viewer.ready;
    await until(() => rig.viewer.state().tray === 1, 'in the tray');
  });
});
