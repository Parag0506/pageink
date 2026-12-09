/**
 * Moving a lasso selection. The pen or a finger that goes down inside the selection's outline and
 * moves carries the selected ink with it in every frame, at the offset where it grabbed it, as an
 * object in a drawing app: no line is drawn while it moves, the selection outline goes with it, and
 * on the lift the ink stays where it was shown, saved once, one undo step. On a real iPad the owner
 * saw a line drawn from the grab to the pen and the ink jump there only after the lift.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { dropModel } from '../anchor/text';
import { ipadPenLive, sendPointer } from '../capture/testkit';
import { memoryKV } from '../store/memory';
import { BUDGET_TEST, withinBudget } from '../testkit';
import type { Note } from '../types';
import {
  articleHtml,
  closeAll,
  dragAndRecord,
  frame,
  inkOf,
  judgeMove,
  lassoBox,
  line,
  loop,
  moveOff,
  openViewer,
  type Rig,
  type SelBox,
  setPage,
  settle,
  stroke,
  textRect,
  until,
  wait,
} from './testkit';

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
  scrollTo(0, 0);
});

const el = (id: string) => document.getElementById(id)!;

async function oneNote(rig: Rig): Promise<{ id: string; strokes: Set<string>; box: SelBox }> {
  await rig.cmd();
  const r = textRect(el('p1'), 'Paragraph 1');
  await stroke(loop(r));
  await until(() => rig.notes().length === 1, 'a note');
  await settle();
  const n = rig.notes()[0]!;
  const strokes = new Set(n.strokes.map((s) => s.id));
  return { id: n.id, strokes, box: inkOf(rig, strokes)! };
}

/** The ink of the selected notes: after a drop the moved notes are new ones, with new strokes. */
const selectedInk = (rig: Rig): Set<string> => {
  const sel = new Set(rig.viewer.state().selected);
  return new Set(rig.notes().flatMap((n) => (sel.has(n.id) ? n.strokes.map((s) => s.id) : [])));
};
/** All the ink of the page, in document space. */
const docInk = (rig: Rig): SelBox | null => {
  const b = inkOf(rig, new Set(rig.notes().flatMap((n) => n.strokes.map((s) => s.id))));
  return b && { l: b.l + scrollX, t: b.t + scrollY, r: b.r + scrollX, b: b.b + scrollY };
};
const centre = (b: SelBox): [number, number] => [(b.l + b.r) / 2, (b.t + b.b) / 2];

/** Writes a note, selects it with the lasso and returns what a drag needs. */
async function selected(rig: Rig) {
  const one = await oneNote(rig);
  (await rig.cmd()).setTool('lasso');
  await lassoBox(rig, one.box);
  return one;
}

/** The judge of one move: every frame, the drop, the record and one undo. */
async function moved(
  rig: Rig,
  r: Awaited<ReturnType<typeof dragAndRecord>>,
  from: [number, number],
  before: Note[],
  all0: SelBox,
): Promise<void> {
  const lines = judgeMove(r, from);
  expect(lines.slice(0, 6), `${lines.length} bad frames of ${r.frames.length}`).toEqual([]);
  expect(r.frames.length).toBeGreaterThan(8);
  await settle();
  const end = r.pts[r.pts.length - 1]!;
  // Where it was let go, within 1 px: no jump at the hand-over.
  const drop = moveOff(inkOf(rig, selectedInk(rig)), r.ink0, from, end);
  expect(drop, 'the drop').toBeLessThanOrEqual(1);
  // One undo step brings it back where it was.
  (await rig.cmd()).undo();
  await settle();
  expect(rig.notes()).toHaveLength(before.length);
  const back = docInk(rig)!;
  expect(Math.max(Math.abs(back.l - all0.l), Math.abs(back.t - all0.t)), 'after undo').toBeLessThanOrEqual(1);
}

describe('moving a lasso selection', () => {
  test('with the Pencil: the ink follows it in every frame, no line is drawn, the outline goes with it, it stays where dropped, one undo', async () => {
    setPage(articleHtml());
    const rig = await openViewer();
    const { strokes, box } = await selected(rig);
    const before = rig.notes();
    const all0 = docInk(rig)!;
    const from = centre(box);
    const r = await dragAndRecord(rig, strokes, from, 200, 120);
    await moved(rig, r, from, before, all0);
  });

  test('with a finger, grabbed in the margin round the ink, not on it', async () => {
    setPage(articleHtml());
    const rig = await openViewer();
    const { strokes, box } = await selected(rig);
    const before = rig.notes();
    const all0 = docInk(rig)!;
    // 10 px left of the ink and level with its top: inside the outline's margin for a fingertip.
    const from: [number, number] = [box.l - 10, box.t + 2];
    const r = await dragAndRecord(rig, strokes, from, -30, 260, { touch: true });
    await moved(rig, r, from, before, all0);
  });

  test('saved once, on the words under it now, and back on them after a reload and a scroll', async () => {
    setPage(articleHtml());
    const kv = memoryKV();
    const rig = await openViewer(kv);
    const { strokes, box } = await selected(rig);
    const p5 = textRect(el('p5'), 'Paragraph 5');
    const from = centre(box);
    let writes = 0;
    const set = kv.set.bind(kv);
    kv.set = async (items) => {
      writes++;
      return set(items);
    };
    await dragAndRecord(
      rig,
      strokes,
      from,
      p5.left + p5.width / 2 - from[0],
      p5.top + p5.height / 2 - from[1],
    );
    await settle();
    await wait(1200);
    const n = rig.notes().find((x) => rig.viewer.state().selected.includes(x.id))!;
    expect(n.anchor.quote.exact).toContain('Paragraph 5');
    expect(writes, 'saved once').toBeLessThanOrEqual(2);
    const at = inkOf(rig, selectedInk(rig))!;
    closeAll();
    const again = await openViewer(kv);
    await again.cmd();
    await settle();
    const ids = () => new Set(again.notes().flatMap((x) => x.strokes.map((s) => s.id)));
    await until(() => !!inkOf(again, ids()), 'the note after the reload');
    const back = inkOf(again, ids())!;
    expect(Math.abs(back.t - at.t) + Math.abs(back.l - at.l)).toBeLessThanOrEqual(1);
    scrollBy(0, 150);
    await settle();
    const scrolled = inkOf(again, ids())!;
    expect(Math.abs(scrolled.t - (at.t - 150))).toBeLessThanOrEqual(1);
  });

  test('part of a note: only the selected stroke moves, its outline with it', async () => {
    setPage(articleHtml());
    const rig = await openViewer();
    const cmd = await rig.cmd();
    const r1 = textRect(el('p1'), 'Paragraph 1');
    await stroke(loop(r1));
    await until(() => rig.notes().length === 1, 'first');
    await stroke(line([r1.right + 12, r1.top], [r1.right + 34, r1.bottom + 6]), 'pen', 0, { after: 200 });
    await until(() => rig.notes()[0]?.strokes.length === 2, 'joined');
    await settle();
    const note = rig.notes()[0]!;
    const tick = new Set([note.strokes[1]!.id]);
    const ring = new Set([note.strokes[0]!.id]);
    const ring0 = inkOf(rig, ring)!;
    cmd.setTool('lasso');
    const tb = inkOf(rig, tick)!;
    await lassoBox(rig, tb, 8);
    const before = rig.notes();
    const all0 = docInk(rig)!;
    const from = centre(tb);
    const r = await dragAndRecord(rig, tick, from, 150, 180);
    // The ring stayed where it was in every frame.
    expect(inkOf(rig, ring)!.t).toBeCloseTo(ring0.t, 0);
    await moved(rig, r, from, before, all0);
  });

  test('while the page scrolls under it, the ink stays under the pointer', async () => {
    setPage(articleHtml(30));
    const rig = await openViewer();
    const { strokes, box } = await selected(rig);
    const before = rig.notes();
    const all0 = docInk(rig)!;
    const from = centre(box);
    const r = await dragAndRecord(rig, strokes, from, 120, 200, {
      each: (i) => i % 6 === 1 && scrollBy(0, 20),
    });
    await moved(rig, r, from, before, all0);
  });

  test('a move cancelled by the browser, or by Escape, puts the ink back and saves nothing', async () => {
    setPage(articleHtml());
    const rig = await openViewer();
    const { strokes, box } = await selected(rig);
    const before = JSON.stringify(rig.notes());
    const from = centre(box);
    await dragAndRecord(rig, strokes, from, 150, 150, { end: 'cancel' });
    await settle();
    expect(JSON.stringify(rig.notes())).toBe(before);
    expect(moveOff(inkOf(rig, strokes), box, from, { x: from[0], y: from[1], p: 0 })).toBeLessThanOrEqual(1);
    // Escape while it is held.
    await dragAndRecord(rig, strokes, from, 150, 150, {
      each: (i) =>
        i === 13 && window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
    });
    await settle();
    expect(JSON.stringify(rig.notes())).toBe(before);
    expect(moveOff(inkOf(rig, strokes), box, from, { x: from[0], y: from[1], p: 0 })).toBeLessThanOrEqual(1);
  });

  test('a tap on the selection changes nothing; a drag that starts outside it draws a new lasso', async () => {
    setPage(articleHtml());
    const rig = await openViewer();
    const { strokes, box } = await selected(rig);
    const before = JSON.stringify(rig.notes());
    const from = centre(box);
    await ipadPenLive([
      { x: from[0], y: from[1], p: 0.5 },
      { x: from[0] + 1, y: from[1], p: 0.5 },
    ]);
    await settle();
    expect(JSON.stringify(rig.notes())).toBe(before);
    expect(rig.viewer.state().selected).toHaveLength(1);
    // Far from the selection: a lasso, which selects nothing here.
    await ipadPenLive([
      { x: box.r + 200, y: box.b + 200, p: 0.5 },
      { x: box.r + 300, y: box.b + 200, p: 0.5 },
      { x: box.r + 300, y: box.b + 300, p: 0.5 },
      { x: box.r + 200, y: box.b + 300, p: 0.5 },
      { x: box.r + 200, y: box.b + 202, p: 0.5 },
    ]);
    await settle();
    expect(JSON.stringify(rig.notes())).toBe(before);
    expect(rig.viewer.state().selected).toEqual([]);
    expect(inkOf(rig, strokes)!.t).toBeCloseTo(box.t, 0);
  });

  test('a lasso that crossed a frame edge comes in parts from each document, in any order: the whole loop selects', async () => {
    setPage(articleHtml());
    const rig = await openViewer();
    const one = await oneNote(rig);
    const cmd = await rig.cmd();
    cmd.setTool('lasso');
    // Round the note in three parts, as a frame, the page and the frame again send them. No part
    // goes round the note alone.
    const t0 = performance.now();
    const pts = loop(
      { left: one.box.l, top: one.box.t, width: one.box.r - one.box.l, height: one.box.b - one.box.t },
      20,
    ).map(([x, y], i) => ({ x: x + scrollX, y: y + scrollY, p: 0.5, t: t0 + i * 8 }));
    const part = (a: number, b: number) => ({
      tool: 'lasso' as const,
      pointerType: 'pen' as const,
      samples: pts.slice(a, b),
      t0: pts[a]!.t,
      t1: pts[b - 1]!.t,
      part: true as const,
    });
    cmd.gesture!(part(8, 16));
    cmd.gesture!(part(0, 8));
    cmd.gesture!(part(16, pts.length));
    await settle();
    expect(rig.viewer.state().selected).toEqual([one.id]);
    // A loop drawn later starts again: one part of it alone selects nothing.
    const later = pts.map((p) => ({ ...p, t: p.t + 5000 }));
    cmd.gesture!({ ...part(0, 8), samples: later.slice(0, 8), t0: later[0]!.t, t1: later[7]!.t });
    await settle();
    expect(rig.viewer.state().selected).toEqual([]);
  });

  test('a second finger during the move puts the selection back, for the fingers to scroll or zoom', async () => {
    setPage(articleHtml());
    const rig = await openViewer();
    const { strokes, box } = await selected(rig);
    const before = JSON.stringify(rig.notes());
    const from = centre(box);
    await dragAndRecord(rig, strokes, from, 150, 150, {
      touch: true,
      each: (i) => i === 9 && sendPointer('pointerdown', 300, 600, { id: 31, touch: true }),
    });
    await settle();
    expect(JSON.stringify(rig.notes())).toBe(before);
    expect(moveOff(inkOf(rig, strokes), box, from, { x: from[0], y: from[1], p: 0 })).toBeLessThanOrEqual(1);
  });

  test(`${BUDGET_TEST}a selection of 500 strokes moves within a frame`, async () => {
    setPage(articleHtml(20));
    const rig = await openViewer();
    const cmd = await rig.cmd();
    // 500 short strokes in 50 notes, written through the commands as the reader would have.
    const base = el('p1').getBoundingClientRect();
    for (let n = 0; n < 50; n++) {
      for (let k = 0; k < 10; k++) {
        const x = base.left + (n % 10) * 60 + k * 4;
        const y = base.top + Math.floor(n / 10) * 50 + k * 3;
        cmd.gesture!({
          tool: 'pen',
          pointerType: 'pen',
          samples: [
            { x: x + scrollX, y: y + scrollY, p: 0.5, t: n * 10000 + k * 50 },
            { x: x + 12 + scrollX, y: y + 8 + scrollY, p: 0.5, t: n * 10000 + k * 50 + 10 },
          ],
          t0: n * 10000 + k * 50,
          t1: n * 10000 + k * 50 + 10,
        });
      }
    }
    await settle();
    const all = new Set(rig.notes().flatMap((x) => x.strokes.map((s) => s.id)));
    expect(all.size).toBe(500);
    const box = inkOf(rig, all)!;
    cmd.setTool('lasso');
    await lassoBox(rig, box, 20);
    expect(selectedInk(rig).size).toBe(500);
    const from = centre(box);
    // The move's own work in a frame: from a frame callback asked for before the move to one asked
    // for after it, which runs once the move has drawn the ink in its new place.
    await withinBudget({ move: 6 }, async () => {
      const ts: number[] = [];
      sendPointer('pointerdown', from[0], from[1]);
      await frame();
      for (let i = 1; i <= 20; i++) {
        let a = 0;
        let b = 0;
        requestAnimationFrame(() => {
          a = performance.now();
        });
        sendPointer('pointermove', from[0] + i * 4, from[1] + i * 3);
        requestAnimationFrame(() => {
          document.body.getBoundingClientRect();
          b = performance.now();
        });
        await frame();
        await frame();
        if (a && b) ts.push(b - a);
      }
      sendPointer('pointercancel', from[0], from[1]);
      await frame();
      ts.sort((x, y) => x - y);
      return { move: ts[Math.floor(ts.length / 2)]! };
    });
  });
});

describe('a moved note is anchored again where it is dropped', () => {
  const BAR =
    '<div id="bar" style="position:fixed;left:0;right:0;bottom:0;height:90px;z-index:900;background:#fff"><iframe title="Advertisement" style="border:0;display:block;width:728px;height:90px;margin:0 auto;background:#e0783a"></iframe></div>';
  /** A stroke written where the selection is dropped, and the place it must keep. */
  async function writeSelect(rig: Rig, at: [number, number]) {
    await rig.cmd();
    // By hand in every engine: real input over a frame goes into the frame.
    await ipadPenLive(
      loop({ left: at[0] - 30, top: at[1] - 12, width: 60, height: 24 }).map(([x, y]) => ({ x, y, p: 0.5 })),
    );
    await until(() => rig.notes().length === 1, 'a note');
    await settle();
    const n = rig.notes()[0]!;
    const strokes = new Set(n.strokes.map((s) => s.id));
    const box = inkOf(rig, strokes)!;
    (await rig.cmd()).setTool('lasso');
    await lassoBox(rig, box);
    return { strokes, box };
  }
  const inkNow = (rig: Rig) => inkOf(rig, new Set(rig.notes().flatMap((n) => n.strokes.map((s) => s.id))))!;

  test('from a bar fixed to the bottom of the screen onto the page: it scrolls with the page, also after a reload', async () => {
    setPage(articleHtml(30));
    document.body.insertAdjacentHTML('beforeend', BAR);
    const kv = memoryKV();
    const rig = await openViewer(kv);
    const bar = el('bar').getBoundingClientRect();
    const { strokes, box } = await writeSelect(rig, [400, bar.top + 45]);
    const p3 = textRect(el('p3'), 'Paragraph 3');
    const from = centre(box);
    const r = await dragAndRecord(
      rig,
      strokes,
      from,
      p3.left + 40 - from[0],
      p3.top + p3.height / 2 - from[1],
    );
    const lines = judgeMove(r, from);
    expect(lines.slice(0, 6), `${lines.length} bad frames`).toEqual([]);
    await settle();
    const at = inkNow(rig);
    scrollBy(0, 200);
    await settle();
    expect(Math.abs(inkNow(rig).t - (at.t - 200)), 'scrolls with the page').toBeLessThanOrEqual(1);
    closeAll();
    const again = await openViewer(kv);
    await again.cmd();
    await settle();
    expect(Math.abs(inkNow(again).t - (at.t - 200)), 'after a reload').toBeLessThanOrEqual(1);
  });

  test('from the page onto the bar: it stays on the screen with the bar, also after a reload', async () => {
    setPage(articleHtml(30));
    document.body.insertAdjacentHTML('beforeend', BAR);
    const kv = memoryKV();
    const rig = await openViewer(kv);
    const p3 = textRect(el('p3'), 'Paragraph 3');
    const { strokes, box } = await writeSelect(rig, [p3.left + 60, p3.top + p3.height / 2]);
    const bar = el('bar').getBoundingClientRect();
    const from = centre(box);
    const r = await dragAndRecord(rig, strokes, from, 400 - from[0], bar.top + 45 - from[1]);
    const lines = judgeMove(r, from);
    expect(lines.slice(0, 6), `${lines.length} bad frames`).toEqual([]);
    await settle();
    const at = inkNow(rig);
    scrollBy(0, 200);
    await settle();
    expect(Math.abs(inkNow(rig).t - at.t), 'stays on the bar').toBeLessThanOrEqual(1);
    closeAll();
    scrollTo(0, 0);
    const again = await openViewer(kv);
    await again.cmd();
    await settle();
    expect(Math.abs(inkNow(again).t - at.t), 'after a reload').toBeLessThanOrEqual(1);
  });

  test('across the edge of an app frame: it follows in every frame and stays where dropped after a reload and a scroll', async () => {
    setPage(articleHtml(30));
    el('p2').insertAdjacentHTML(
      'afterend',
      '<iframe id="app" title="App" style="display:block;border:0;width:420px;height:260px;margin-left:300px" srcdoc="<body style=&quot;margin:0;background:#dfe8f0&quot;><p>An app</p></body>"></iframe>',
    );
    await wait(100);
    const kv = memoryKV();
    const rig = await openViewer(kv);
    const app = el('app').getBoundingClientRect();
    const { strokes, box } = await writeSelect(rig, [app.left - 120, app.top + 80]);
    const from = centre(box);
    const r = await dragAndRecord(rig, strokes, from, 260, 40);
    const lines = judgeMove(r, from);
    expect(lines.slice(0, 6), `${lines.length} bad frames`).toEqual([]);
    await settle();
    const at = inkNow(rig);
    closeAll();
    const again = await openViewer(kv);
    await again.cmd();
    await settle();
    expect(
      Math.abs(inkNow(again).t - at.t) + Math.abs(inkNow(again).l - at.l),
      'after a reload',
    ).toBeLessThanOrEqual(1);
    scrollBy(0, 120);
    await settle();
    expect(Math.abs(inkNow(again).t - (at.t - 120)), 'after a scroll').toBeLessThanOrEqual(1);
  });
});
