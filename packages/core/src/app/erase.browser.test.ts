// The eraser cuts ink: only the part of a stroke it passes over goes. Driven through real pointer
// input (CDP in Chromium, built events elsewhere), capture and the tools, as a reader erases.
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { describe as describeBox } from '../anchor/describe';
import { pageIdentity } from '../anchor/identity';
import { STEP_MS, synthMouse } from '../capture/testkit';
import { CFG_KEY, newId } from '../hash';
import { createLayer } from '../render/layer';
import { memoryKV } from '../store/memory';
import { emptyRecord } from '../store/patch';
import { createStore } from '../store/store';
import { cleanRecord } from '../store/validate';
import { decodePts } from '../strokes/codec';
import { makeStroke } from '../strokes/stroke';
import { withinBudget } from '../testkit';
import type { Note, PageRecord, Rect, Sample, Stroke } from '../types';
import {
  articleHtml,
  closeAll,
  frame,
  line,
  mouseInput,
  openViewer,
  type Rig,
  setPage,
  settle,
  stroke,
  tap,
  until,
} from './testkit';
import { ERASER_R } from './tools';

beforeAll(async () => {
  await page.viewport(900, 800);
});
afterAll(async () => {
  await page.viewport(414, 896);
});
afterEach(() => {
  closeAll();
  document.body.innerHTML = '';
});

const el = (id: string) => document.getElementById(id)!;

/**
 * A wavy line from x0 along y, in client px. Half as long again as its chord, so it is not the
 * near straight line that becomes a text mark: it stays ink.
 */
const wave = (x0: number, y: number, len: number, amp = 12): [number, number][] =>
  Array.from({ length: Math.round(len / 4) + 1 }, (_, i) => [x0 + i * 4, y + amp * Math.sin((i * 4) / 6)]);

/** Client x of every point of a stroke of a placed note. */
function clientXs(rig: Rig, noteId: string, s: Stroke): number[] {
  const pl = rig.placed(noteId)!;
  return decodePts(s.pts).map((q) => pl.origin.x + q.x * pl.scale - scrollX);
}

const root = (rig: Rig): ShadowRoot => rig.v!.layer.root;
const pathOf = (rig: Rig, id: string) => root(rig).querySelector<SVGPathElement>(`path[data-stroke="${id}"]`);
const piecesOf = (rig: Rig, id: string) => [
  ...root(rig).querySelectorAll<SVGPathElement>(`path[data-piece="${id}"]`),
];
const crosses = (r: DOMRect, x0: number, x1: number, y0: number, y1: number): boolean =>
  r.width > 0 && r.right > x0 && r.left < x1 && r.bottom > y0 && r.top < y1;

/** A pen drag that is held down at the end, so the test can look at the live state before the lift. */
async function holdDrag(pts: [number, number][]): Promise<() => Promise<void>> {
  const [x0, y0] = pts[0]!;
  await mouseInput('mouseMoved', x0, y0, 'pen');
  await mouseInput('mousePressed', x0, y0, 'pen', { force: 0.5, gap: STEP_MS });
  for (const [x, y] of pts.slice(1))
    await mouseInput('mouseMoved', x, y, 'pen', { down: true, force: 0.6, gap: STEP_MS });
  const [x1, y1] = pts[pts.length - 1]!;
  return () => mouseInput('mouseReleased', x1, y1, 'pen', { gap: STEP_MS });
}

async function savedRecord(
  kv: ReturnType<typeof memoryKV>,
  has: (r: PageRecord) => boolean,
): Promise<PageRecord> {
  let out: PageRecord | undefined;
  await vi.waitFor(
    async () => {
      const keys = await kv.keys('p:');
      const recs = Object.values(await kv.get(keys)) as PageRecord[];
      out = recs.find(has);
      if (!out) throw new Error('not saved');
    },
    { timeout: 15_000 },
  );
  return out!;
}

describe('the eraser cuts strokes', () => {
  test('a pass across a stroke leaves ink on both sides and none under it, live and after the lift; one undo, one redo, a reload', async () => {
    setPage(articleHtml());
    const kv = memoryKV();
    const rig = await openViewer(kv);
    const cmd = await rig.cmd();
    const p = el('p1').getBoundingClientRect();
    const x0 = p.left + 20;
    const y = p.top + p.height / 2;
    await stroke(wave(x0, y, 300));
    await until(() => rig.notes().length === 1, 'first stroke');
    // A second stroke, written right after: the same note, away from the cut.
    await stroke(line([x0, y + 30], [x0 + 30, y + 55]), 'pen', 0, { after: 200 });
    await until(() => rig.notes()[0]?.strokes.length === 2, 'second stroke joins');
    const n0 = rig.notes()[0]!;
    const [s1, s2] = n0.strokes as [Stroke, Stroke];
    await until(() => !!rig.placed(n0.id) && !!pathOf(rig, s1.id), 'drawn');
    const before1 = clientXs(rig, n0.id, s1);

    cmd.setTool('eraser');
    const cutX = x0 + 150;
    const lift = await holdDrag(line([cutX, y - 40], [cutX, y + 40], 16));
    // Live: the stroke is hidden and its two pieces are drawn in its place, nothing is written yet.
    await until(() => piecesOf(rig, s1.id).length === 2, 'live pieces');
    expect(pathOf(rig, s1.id)!.style.display).toBe('none');
    expect(rig.notes()[0]!.strokes.map((s) => s.id)).toEqual([s1.id, s2.id]);
    for (const q of piecesOf(rig, s1.id))
      expect(crosses(q.getBoundingClientRect(), cutX - 4, cutX + 4, y - 20, y + 20)).toBe(false);
    await lift();

    await until(() => !rig.notes()[0]?.strokes.some((s) => s.id === s1.id), 'cut written');
    const n1 = rig.notes()[0]!;
    expect(n1.id).toBe(n0.id);
    // The other stroke is untouched: the same id and the same content.
    expect(n1.strokes.find((s) => s.id === s2.id)).toEqual(s2);
    const pieces = n1.strokes.filter((s) => s.id !== s2.id);
    expect(pieces).toHaveLength(2);
    for (const s of pieces) expect(s).toMatchObject({ tool: 'pen', color: s1.color, w: s1.w, t: s1.t });
    const [left, right] = pieces.map((s) => clientXs(rig, n1.id, s)).sort((a, b) => a[0]! - b[0]!) as [
      number[],
      number[],
    ];
    // Ink left and right of the cut, none within the eraser's reach of it, and the ends where they were.
    expect(Math.max(...left)).toBeLessThan(cutX - ERASER_R);
    expect(Math.min(...right)).toBeGreaterThan(cutX + ERASER_R);
    expect(Math.min(...left)).toBeCloseTo(Math.min(...before1), 0);
    expect(Math.max(...right)).toBeCloseTo(Math.max(...before1), 0);

    // On screen: the pieces replace the stroke and the live pieces are gone.
    await until(() => pieces.every((s) => !!pathOf(rig, s.id)) && !pathOf(rig, s1.id), 'pieces drawn');
    expect(root(rig).querySelectorAll('path[data-piece]')).toHaveLength(0);
    const shown = pieces
      .map((s) => pathOf(rig, s.id)!.getBoundingClientRect())
      .sort((a, b) => a.left - b.left);
    expect(shown[0]!.right).toBeLessThan(cutX - 4);
    expect(shown[1]!.left).toBeGreaterThan(cutX + 4);
    expect(shown[0]!.width).toBeGreaterThan(100);
    expect(shown[1]!.width).toBeGreaterThan(100);
    for (const q of root(rig).querySelectorAll('path'))
      expect(crosses(q.getBoundingClientRect(), cutX - 4, cutX + 4, y - 20, y + 20)).toBe(false);

    // One undo brings the stroke back as it was. Ids are never used twice, so it has a new one.
    cmd.undo();
    const n2 = rig.notes()[0]!;
    expect(n2.strokes).toHaveLength(2);
    expect(n2.strokes.find((s) => s.id === s2.id)).toEqual(s2);
    const back = n2.strokes.find((s) => s.id !== s2.id)!;
    expect({ ...back, id: s1.id }).toEqual(s1);
    await until(() => !!pathOf(rig, back.id), 'stroke drawn again');
    const whole = pathOf(rig, back.id)!.getBoundingClientRect();
    expect(whole.left).toBeLessThan(cutX - 100);
    expect(whole.right).toBeGreaterThan(cutX + 100);

    // One redo cuts it again, into the same two pieces.
    cmd.redo();
    const n3 = rig.notes()[0]!;
    expect(n3.strokes.find((s) => s.id === s2.id)).toEqual(s2);
    const along = (list: Stroke[]) =>
      list.map(({ id: _, ...rest }) => rest).sort((a, b) => (a.pts[0] ?? 0) - (b.pts[0] ?? 0));
    const again = n3.strokes.filter((s) => s.id !== s2.id);
    expect(again).toHaveLength(2);
    expect(along(again)).toEqual(along(pieces));

    // Stored, checked and read back by a new viewer as they are.
    const ids = n3.strokes.map((s) => s.id).sort();
    const saved = await savedRecord(kv, (r) =>
      r.notes.some(
        (n) =>
          n.strokes
            .map((s) => s.id)
            .sort()
            .join() === ids.join(),
      ),
    );
    const { rec, dropped } = cleanRecord(saved);
    expect(dropped).toEqual([]);
    expect(rec?.notes[0]?.strokes).toEqual(n3.strokes);
    rig.viewer.destroy();
    const reload = await openViewer(kv);
    await reload.viewer.ready;
    await reload.cmd();
    expect(reload.notes()[0]?.strokes).toEqual(n3.strokes);
  });

  test('a fast W, few samples and sharp corners, loses only its tip, then only its middle', async () => {
    setPage(articleHtml());
    const rig = await openViewer();
    const cmd = await rig.cmd();
    const p = el('p2').getBoundingClientRect();
    const x0 = p.left + 40;
    const y = p.top + 10;
    // Corners of a W, with samples 10 px apart: a quick hand.
    const corners: [number, number][] = [
      [x0, y],
      [x0 + 15, y + 45],
      [x0 + 30, y + 10],
      [x0 + 45, y + 45],
      [x0 + 60, y],
    ];
    await stroke(corners.flatMap((c, i) => (i ? line(corners[i - 1]!, c, 5).slice(1) : [c])));
    await until(() => rig.notes().length === 1, 'W');
    const n = rig.notes()[0]!;
    const w = n.strokes[0]!;
    await until(() => !!rig.placed(n.id) && !!pathOf(rig, w.id), 'drawn');
    const ends = (s: Stroke) => {
      const q = decodePts(s.pts);
      return [q[0]!, q.at(-1)!];
    };
    const [start, end] = ends(w);

    cmd.setTool('eraser');
    // A short pass over the start tip only.
    await stroke(line([x0 - 6, y - 8], [x0 - 2, y - 3], 4));
    await until(() => !rig.notes()[0]?.strokes.some((s) => s.id === w.id), 'tip cut');
    const [rest] = rig.notes()[0]!.strokes as [Stroke];
    expect(rig.notes()[0]!.strokes).toHaveLength(1);
    expect(rest).toMatchObject({ tool: 'pen', color: w.color, w: w.w, t: w.t });
    expect(ends(rest)[0]).not.toEqual(start);
    expect(ends(rest)[1]).toEqual(end);

    // A short pass over the middle corner: one piece on each side of it.
    await stroke(line([x0 + 30, y + 2], [x0 + 30, y + 14], 4), 'pen', 0, { after: 200 });
    await until(() => rig.notes()[0]?.strokes.length === 2, 'middle cut');
    const two = rig.notes()[0]!.strokes;
    // One piece from where the rest started, one to where the stroke ended.
    expect(two.map((s) => s.id)).not.toContain(rest.id);
    expect(two.map((s) => ends(s)[0])).toContainEqual(ends(rest)[0]);
    expect(two.map((s) => ends(s)[1])).toContainEqual(end);
    const { dropped } = cleanRecord(rig.v!.record());
    expect(dropped).toEqual([]);
  });

  test('a marker stroke is cut too, into marker pieces of its colour and width', async () => {
    setPage(articleHtml());
    const rig = await openViewer();
    const cmd = await rig.cmd();
    cmd.setTool('hi');
    cmd.setColor('hi-3');
    const p = el('p2').getBoundingClientRect();
    const x0 = p.left + 20;
    const y = p.top + 20;
    await stroke(wave(x0, y, 300));
    await until(() => rig.notes().length === 1, 'marker');
    const h = rig.notes()[0]!.strokes[0]!;
    expect(h).toMatchObject({ tool: 'hi', color: 'hi-3' });
    await until(() => !!rig.placed(rig.notes()[0]!.id), 'placed');

    cmd.setTool('eraser');
    const cutX = x0 + 150;
    await stroke(line([cutX, y - 40], [cutX, y + 40], 16));
    await until(() => !rig.notes()[0]?.strokes.some((s) => s.id === h.id), 'cut');
    const pieces = rig.notes()[0]!.strokes;
    expect(pieces).toHaveLength(2);
    for (const s of pieces) expect(s).toMatchObject({ tool: 'hi', color: 'hi-3', w: h.w, t: h.t });
  });
});

describe('the eraser preview in the layer', () => {
  const box: Stroke = { id: 's1', t: 1, tool: 'pen', color: 'ink-1', w: 2, pts: [], d: 'M10,10h80v20h-80Z' };
  const note = (strokes: Stroke[]): Note => ({
    id: 'n1',
    createdAt: 1,
    updatedAt: 1,
    device: 't',
    kind: 'ink',
    anchor: {
      type: 'viewport',
      quote: { exact: '', prefix: '', suffix: '' },
      path: { css: 'body', xpath: '/html/body' },
      pos: { start: 0, end: 0 },
      hash: '',
      place: 'on',
    },
    frame: { w: 100, h: 100, fontPx: 16, viewportW: 900 },
    strokes,
  });

  test('pieces stand in a stroke’s place with its fill, and go when it shows again or is drawn away', () => {
    const l = createLayer(document);
    try {
      const other = { ...box, id: 's2', color: 'ink-4', d: 'M10,40h80v20h-80Z' };
      l.drawNote(note([box, other]), { origin: { x: 0, y: 0 }, scale: 1 });
      const path = (id: string) => l.root.querySelector<SVGPathElement>(`path[data-stroke="${id}"]`)!;
      const pieces = (id: string) => [...l.root.querySelectorAll<SVGPathElement>(`path[data-piece="${id}"]`)];
      l.setPieces('s2', ['M10,40h20v20h-20Z', 'M70,40h20v20h-20Z']);
      expect(path('s2').style.display).toBe('none');
      expect(pieces('s2')).toHaveLength(2);
      // Right after the stroke, in its turn, with its fill.
      expect(path('s2').nextElementSibling).toBe(pieces('s2')[0]!);
      for (const q of pieces('s2')) {
        expect(q.style.fill).toBe(path('s2').style.fill);
        expect(q.style.display).toBe('');
      }
      // Drawn again with new pieces, then shown whole again.
      l.setPieces('s2', ['M10,40h20v20h-20Z']);
      expect(pieces('s2')).toHaveLength(1);
      l.setPieces('s2', null);
      expect(pieces('s2')).toHaveLength(0);
      expect(path('s2').style.display).toBe('');
      // Nothing left: the stroke stays hidden with no pieces.
      l.setPieces('s1', []);
      expect(path('s1').style.display).toBe('none');
      // The note drawn without the stroke takes its pieces with it.
      l.setPieces('s1', ['M10,10h20v20h-20Z']);
      l.drawNote(note([other]), { origin: { x: 0, y: 0 }, scale: 1 });
      expect(pieces('s1')).toHaveLength(0);
      // And a note taken away takes them too.
      l.setPieces('s2', ['M10,40h20v20h-20Z']);
      l.removeNote('n1');
      expect(l.root.querySelectorAll('path[data-piece]')).toHaveLength(0);
      // The export draws what the record holds, never the preview.
      l.drawNote(note([box]), { origin: { x: 0, y: 0 }, scale: 1 });
      l.setPieces('s1', ['M10,10h20v20h-20Z']);
      expect(l.toSVG({ x: 0, y: 0, w: 200, h: 200 })).not.toContain('h20v20');
    } finally {
      l.destroy();
    }
  });
});

describe('the eraser keeps to the frame', () => {
  /** A note of many long wavy strokes stacked over a paragraph, written by script. */
  async function seedStack(count: number): Promise<ReturnType<typeof memoryKV>> {
    const r = el('p1').getBoundingClientRect();
    const box: Rect = { x: r.left + scrollX, y: r.top + scrollY, w: 400, h: count * 5 };
    const d = describeBox({ doc: document, isOurs: (e) => e.localName === 'ink-layer' }, box);
    const strokes = Array.from({ length: count }, (_, k) => {
      const samples: Sample[] = Array.from({ length: 400 }, (_, i) => ({
        x: box.x + i,
        y: box.y + k * 5 + 3 * Math.sin(i / 9 + k),
        p: 0.5 + 0.3 * Math.sin(i / 13),
        t: i,
      }));
      return makeStroke(samples, d.origin, { tool: 'pen', color: 'ink-1', w: 2 }, { t: 1000 + k });
    });
    const n: Note = {
      id: newId(),
      createdAt: 1,
      updatedAt: 1,
      device: 't',
      kind: 'ink',
      anchor: d.anchor,
      frame: d.frame,
      strokes,
    };
    const kv = memoryKV();
    const id = pageIdentity(location.href, document);
    await createStore(kv).save({ ...emptyRecord(id, 'seed'), notes: [n], updatedAt: 1 }, id);
    return kv;
  }

  test('budget: a diagonal drag across 60 long strokes, each frame of eraser work under 4 ms', async () => {
    setPage(articleHtml());
    await withinBudget({ 'erase move': 4 }, async () => {
      closeAll();
      const kv = await seedStack(60);
      const moves: number[] = [];
      const rig = await openViewer(kv, {
        hooks: { onTiming: (name, ms) => name === 'erase.move' && moves.push(ms) },
      });
      const cmd = await rig.cmd();
      await until(() => rig.v!.placer.all().length === 1, 'placed');
      await settle();
      const b = rig.v!.placer.all()[0]!.bbox;
      cmd.setTool('eraser');
      const top = b.y - scrollY;
      await stroke(line([b.x + 20, top - 10], [b.x + 380, top + b.h + 10], 60));
      await until(() => rig.notes()[0]!.strokes.length > 60, 'cut');
      expect(moves.length).toBeGreaterThan(3);
      moves.sort((a, c) => a - c);
      // The worst frame but one: a single frame can meet a collection.
      return { 'erase move': moves[moves.length - 2]! };
    });
  });
});

describe('the eraser mode and size', () => {
  /** The wave from the start of the first paragraph, in a rig that has the eraser in use. */
  async function written(kv = memoryKV()) {
    setPage(articleHtml());
    const rig = await openViewer(kv);
    const cmd = await rig.cmd();
    const p = el('p1').getBoundingClientRect();
    const x0 = p.left + 20;
    const y = p.top + p.height / 2;
    await stroke(wave(x0, y, 300));
    await until(() => rig.notes().length === 1, 'stroke written');
    const n0 = rig.notes()[0]!;
    const s1 = n0.strokes[0]!;
    await until(() => !!rig.placed(n0.id) && !!pathOf(rig, s1.id), 'drawn');
    cmd.setTool('eraser');
    return { rig, cmd, kv, x0, y, n0, s1 };
  }

  /** The gap in a stroke's ink along x, in client px, once it is cut: the end of the left piece to the start of the right. */
  function gapOf(rig: Rig, noteId: string): number {
    const pieces = rig
      .notes()
      .find((n) => n.id === noteId)!
      .strokes.map((s) => clientXs(rig, noteId, s));
    expect(pieces).toHaveLength(2);
    const [left, right] = pieces.sort((a, b) => a[0]! - b[0]!) as [number[], number[]];
    return Math.min(...right) - Math.max(...left);
  }

  test('a small size and a large size cut different spans of the same stroke', async () => {
    const { rig, cmd, x0, y, n0 } = await written();
    const cutX = x0 + 150;
    const pass = () => stroke(line([cutX, y - 60], [cutX, y + 60], 20));
    const gaps: number[] = [];
    for (const size of [4, 32]) {
      cmd.setEraser({ size });
      expect(rig.v!.state().eraserSize).toBe(size);
      const before = rig.notes()[0]!.strokes.map((s) => s.id);
      await pass();
      await until(() => rig.notes()[0]!.strokes.every((s) => !before.includes(s.id)), `cut at ${size}`);
      gaps.push(gapOf(rig, n0.id));
      cmd.undo();
      await until(
        () => rig.notes()[0]!.strokes.length === 1 && !!pathOf(rig, rig.notes()[0]!.strokes[0]!.id),
        'back',
      );
    }
    const [small, large] = gaps as [number, number];
    // The ink is gone to the eraser's radius and the width of the line each side of the centre.
    expect(small).toBeGreaterThan(2 * 4);
    expect(small).toBeLessThan(2 * (4 + 4));
    expect(large).toBeGreaterThan(2 * 32);
    expect(large).toBeLessThan(2 * (32 + 4));
  });

  test('the size reaches a stroke the pointer does not touch: 32 px trims the tip of a stroke that 4 px leaves', async () => {
    const { rig, cmd, x0, y, s1 } = await written();
    const end = Math.max(...clientXs(rig, rig.notes()[0]!.id, s1));
    const pass = () => stroke(line([end + 24, y - 60], [end + 24, y + 60], 20));
    cmd.setEraser({ size: 4 });
    await pass();
    await settle();
    expect(rig.notes()[0]!.strokes).toEqual([s1]);
    cmd.setEraser({ size: 32 });
    await pass();
    await until(() => !rig.notes()[0]!.strokes.some((s) => s.id === s1.id), 'tip cut');
    const [rest] = rig.notes()[0]!.strokes as [Stroke];
    expect(Math.max(...clientXs(rig, rig.notes()[0]!.id, rest))).toBeLessThan(end - 4);
    expect(Math.min(...clientXs(rig, rig.notes()[0]!.id, rest))).toBeCloseTo(x0, 0);
  });

  test('the ring that follows the eraser is as large as its radius', async () => {
    const { rig, cmd, x0, y } = await written();
    for (const size of [4, 32]) {
      cmd.setEraser({ size });
      const lift = await holdDrag(line([x0 + 40, y + 60], [x0 + 60, y + 60], 4));
      const cv = rig.v!.layer.root.querySelector('canvas') as HTMLCanvasElement;
      // The ring is the only thing painted: its box is the radius and a line each side.
      const w = cv.width / cv.getBoundingClientRect().width;
      const ctx = cv.getContext('2d')!;
      const data = ctx.getImageData(0, 0, cv.width, cv.height).data;
      let x1 = cv.width;
      let x2 = 0;
      for (let i = 3; i < data.length; i += 4)
        if (data[i]! > 0) {
          const px = ((i - 3) / 4) % cv.width;
          x1 = Math.min(x1, px);
          x2 = Math.max(x2, px);
        }
      expect((x2 - x1) / w).toBeGreaterThan(2 * size - 1);
      expect((x2 - x1) / w).toBeLessThan(2 * size + 4);
      await lift();
      await settle();
    }
  });

  test('whole stroke: the pass takes every stroke it touches, all of it, and leaves the one it missed', async () => {
    const { rig, cmd, x0, y, n0, s1 } = await written();
    // A second stroke, written right after with the pen: the same note, away from the pass.
    cmd.setTool('pen');
    await stroke(line([x0, y + 40], [x0 + 30, y + 65]), 'pen', 0, { after: 200 });
    await until(() => rig.notes()[0]?.strokes.length === 2, 'second stroke joins');
    const s2 = rig.notes()[0]!.strokes[1]!;
    cmd.setTool('eraser');
    cmd.setEraser({ mode: 'whole' });
    const cutX = x0 + 150;
    const lift = await holdDrag(line([cutX, y - 40], [cutX, y + 40], 16));
    // Live: the stroke is hidden whole, and no pieces of it are drawn.
    await until(() => pathOf(rig, s1.id)?.style.display === 'none', 'stroke hidden');
    expect(piecesOf(rig, s1.id)).toHaveLength(0);
    expect(root(rig).querySelectorAll('path[data-piece]')).toHaveLength(0);
    expect(pathOf(rig, s2.id)!.style.display).not.toBe('none');
    await lift();
    await until(() => rig.notes()[0]?.strokes.length === 1, 'stroke taken');
    // Not a piece of it is left: the one stroke is the one that was not touched, as it was.
    expect(rig.notes()[0]!.strokes).toEqual([s2]);
    expect(rig.notes()[0]!.id).toBe(n0.id);
    await until(() => !pathOf(rig, s1.id) && !!pathOf(rig, s2.id), 'drawn without it');
    expect(root(rig).querySelectorAll('path[data-piece]')).toHaveLength(0);

    // One undo, from the bar's own button, brings the whole stroke back as it was.
    const u = rig.v!.layer.ui.querySelector('button[aria-label="Undo"]') as HTMLElement;
    const r = u.getBoundingClientRect();
    await tap(r.left + r.width / 2, r.top + r.height / 2);
    await until(() => rig.notes()[0]?.strokes.length === 2, 'undone');
    const back = rig.notes()[0]!.strokes.find((s) => s.id !== s2.id)!;
    expect({ ...back, id: s1.id }).toEqual(s1);
    expect(rig.notes()[0]!.strokes.find((s) => s.id === s2.id)).toEqual(s2);
  });

  test('whole stroke: a touch at one spot of a stroke takes all of it, where partial leaves most', async () => {
    const { rig, cmd, x0, y, s1 } = await written();
    const brush = () => stroke(line([x0 + 100, y - 30], [x0 + 100, y + 30], 12));
    await brush();
    await until(() => !rig.notes()[0]!.strokes.some((s) => s.id === s1.id), 'partial cut');
    // Partial: two pieces, most of the line still there.
    expect(rig.notes()[0]!.strokes).toHaveLength(2);
    cmd.undo();
    await until(
      () => rig.notes()[0]?.strokes.length === 1 && !!pathOf(rig, rig.notes()[0]!.strokes[0]!.id),
      'back',
    );
    cmd.setEraser({ mode: 'whole' });
    await brush();
    await until(() => rig.notes().length === 0, 'the note is gone with its only stroke');
  });

  test('a pen turned over erases with the same mode and size', async () => {
    const { rig, cmd, x0, y, s1 } = await written();
    cmd.setTool('pen');
    cmd.setEraser({ mode: 'whole', size: 32 });
    // The eraser end of a pen is button 5: it erases with the tool still the pen.
    const end = Math.max(...clientXs(rig, rig.notes()[0]!.id, s1));
    const x = end + 24;
    // CDP has no eraser button, so the events are built by the test kit, which the viewer accepts.
    const eraserEnd = { button: 5, buttons: 32 };
    synthMouse('mouseMoved', x, y - 60, 'pen', {});
    synthMouse('mousePressed', x, y - 60, 'pen', { force: 0.5, ...eraserEnd });
    for (const [mx, my] of line([x, y - 60], [x, y + 60], 16).slice(1)) {
      await frame();
      synthMouse('mouseMoved', mx, my, 'pen', { down: true, force: 0.6, buttons: 32 });
    }
    await frame();
    synthMouse('mouseReleased', x, y + 60, 'pen', {});
    await until(() => rig.notes().length === 0, 'taken whole by the 32 px reach of the eraser end');
    expect(x0).toBeLessThan(end);
  });
});

describe('the eraser options in the bar', () => {
  const barBtn = (rig: Rig, label: string) =>
    rig.v!.layer.ui.querySelector(`button[aria-label="${label}"]`) as HTMLElement;
  const press = async (rig: Rig, label: string) => {
    const r = barBtn(rig, label).getBoundingClientRect();
    await tap(r.left + r.width / 2, r.top + r.height / 2);
  };
  const dialog = (rig: Rig) => rig.v!.layer.ui.querySelector('.opt') as HTMLElement;
  const radio = (rig: Rig, label: string) =>
    dialog(rig).querySelector(`[role=radio][aria-label="${label}"]`) as HTMLElement;
  const checkedNames = (rig: Rig) =>
    [...dialog(rig).querySelectorAll('[role=radiogroup]')].map((g) =>
      [...g.querySelectorAll('[role=radio][aria-checked=true]')].map((r) => r.getAttribute('aria-label')),
    );
  const saved = async (kv: ReturnType<typeof memoryKV>, want: object) =>
    vi.waitFor(async () => expect((await kv.get([CFG_KEY]))[CFG_KEY]).toMatchObject(want), {
      timeout: 15_000,
    });

  test('opens on the second press, names its radios, keeps the choice across a reload, and Escape closes it', async () => {
    setPage(articleHtml());
    const kv = memoryKV();
    const rig = await openViewer(kv);
    const cmd = await rig.cmd();
    cmd.setDraw(true);
    cmd.setTool('pen');
    await settle();
    // The first press picks the eraser, the second opens its options.
    await press(rig, 'Eraser');
    await until(() => rig.v!.state().tool === 'eraser', 'eraser picked');
    expect(dialog(rig).hidden).toBe(true);
    await press(rig, 'Eraser');
    await until(() => !dialog(rig).hidden, 'dialog open');
    expect(dialog(rig).getAttribute('role')).toBe('dialog');
    expect(dialog(rig).getAttribute('aria-label')).toBe('Eraser options');
    const groups = [...dialog(rig).querySelectorAll('[role=radiogroup]')];
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['Mode', 'Size']);
    expect(
      [...dialog(rig).querySelectorAll('[role=radio]')].map((r) => r.getAttribute('aria-label')),
    ).toEqual([
      'Partial',
      'Whole stroke',
      'Size 1 of 5',
      'Size 2 of 5',
      'Size 3 of 5',
      'Size 4 of 5',
      'Size 5 of 5',
    ]);
    expect(checkedNames(rig)).toEqual([['Partial'], ['Size 2 of 5']]);

    await press(rig, 'Eraser');
    await until(() => dialog(rig).hidden === true, 'closed by the button');
    await press(rig, 'Eraser');
    await until(() => !dialog(rig).hidden, 'open again');
    const whole = radio(rig, 'Whole stroke').getBoundingClientRect();
    await tap(whole.left + whole.width / 2, whole.top + whole.height / 2);
    const big = radio(rig, 'Size 4 of 5').getBoundingClientRect();
    await tap(big.left + big.width / 2, big.top + big.height / 2);
    await until(() => rig.v!.state().eraserMode === 'whole' && rig.v!.state().eraserSize === 22, 'chosen');
    expect(checkedNames(rig)).toEqual([['Whole stroke'], ['Size 4 of 5']]);
    await saved(kv, { eraserMode: 'whole', eraserR: 22 });

    // A reload: a new viewer on the same storage has the choice.
    rig.viewer.destroy();
    const again = await openViewer(kv);
    await again.viewer.ready;
    const cmd2 = await again.cmd();
    cmd2.setDraw(true);
    cmd2.setTool('eraser');
    await settle();
    expect(again.v!.state()).toMatchObject({ eraserMode: 'whole', eraserSize: 22 });
    // From the keyboard: Enter on the button opens it with focus inside; Escape closes it and gives focus back.
    barBtn(again, 'Eraser').focus();
    await userEvent.keyboard('{Enter}');
    await until(() => !dialog(again).hidden, 'opened by key');
    expect(checkedNames(again)).toEqual([['Whole stroke'], ['Size 4 of 5']]);
    const inRoot = barBtn(again, 'Eraser').getRootNode() as ShadowRoot;
    expect(dialog(again).contains(inRoot.activeElement)).toBe(true);
    await userEvent.keyboard('{Escape}');
    await until(() => dialog(again).hidden === true, 'closed by Escape');
    expect(inRoot.activeElement).toBe(barBtn(again, 'Eraser'));
    expect(again.v!.state().draw).toBe(true);
  });

  test('a stroke that starts on the page closes it, and the stroke erases with the size just chosen', async () => {
    setPage(articleHtml());
    const rig = await openViewer();
    const cmd = await rig.cmd();
    const p = el('p1').getBoundingClientRect();
    const x0 = p.left + 20;
    const y = p.top + p.height / 2;
    await stroke(wave(x0, y, 300));
    await until(() => rig.notes().length === 1, 'stroke written');
    const n0 = rig.notes()[0]!;
    const s1 = n0.strokes[0]!;
    await until(() => !!rig.placed(n0.id) && !!pathOf(rig, s1.id), 'drawn');
    cmd.setTool('eraser');
    await press(rig, 'Eraser');
    await until(() => !dialog(rig).hidden, 'dialog open');
    const z = radio(rig, 'Size 5 of 5').getBoundingClientRect();
    await tap(z.left + z.width / 2, z.top + z.height / 2);
    await until(() => rig.v!.state().eraserSize === 32, 'size chosen');
    const cutX = x0 + 150;
    await stroke(line([cutX, y - 60], [cutX, y + 60], 16));
    await until(() => dialog(rig).hidden === true, 'dialog closed by the stroke');
    await until(() => !rig.notes()[0]?.strokes.some((s) => s.id === s1.id), 'cut');
    expect(gapBetween(rig, n0.id)).toBeGreaterThan(2 * 32);
  });
});

/** The gap between the two pieces of the only stroke of a note, in client px. */
function gapBetween(rig: Rig, noteId: string): number {
  const [l, r] = rig
    .notes()
    .find((n) => n.id === noteId)!
    .strokes.map((s) => clientXs(rig, noteId, s))
    .sort((a, b) => a[0]! - b[0]!) as [number[], number[]];
  return Math.min(...r) - Math.max(...l);
}
