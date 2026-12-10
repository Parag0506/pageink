/**
 * What the eraser costs per move, on pages with many strokes, and what one cut of a long stroke
 * costs. An Apple Pencil gives up to 240 moves a second, 4.2 ms apart, so the work of one move
 * must stay well inside that. The eraser that cuts ends each piece exactly on the circle. Measured
 * on a laptop in Chromium, the eraser before that cut (6df47d2) and now, ms:
 *
 * | | before | now |
 * | one cut of a 500-sample stroke by a long drag | 0.10 | 0.09 |
 * | one cut of a 5,000-sample stroke by a long drag | 3.1 | 1.0 |
 * | a move of the eraser that cuts, 5,000 strokes in notes it must look at | 0.50 | 0.22 |
 * | a move of the eraser that takes whole strokes, the same page | 0.50 | 0.36 |
 * | a move of a 22 px eraser that cuts, across 3 strokes of a page of 5,000 | 0.022 | 0.026 |
 *
 * The limits are about half again the times before, and more for the last, which is short. They bite when
 * the cut tests every segment of a long line against every step of the drag again (the first
 * exact cut took 10.8 ms for the long line), when a move looks at notes or strokes the eraser is
 * nowhere near, or when it reads a stroke's points for a point far from its box.
 */
import { describe, expect, test } from 'vitest';
import { newId } from '../hash';
import { splitStroke } from '../strokes/erase';
import { cursive } from '../strokes/fixtures';
import { hitStroke, makeStroke, strokeBBox } from '../strokes/stroke';
import { withinBudget } from '../testkit';
import type { InkConfig, Note, Point, Sample, Stroke } from '../types';
import { makeEraser } from './eraser';

const PEN = { tool: 'pen', color: 'ink-3', w: 2 } as const;

/** Points every 4 units from a to b, and the passes between them, as a drag gives the eraser. */
const drag = (a: Point, b: Point): [Point, Point][] => {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 4));
  const pts = Array.from({ length: n + 1 }, (_, i) => ({
    x: a.x + ((b.x - a.x) * i) / n,
    y: a.y + ((b.y - a.y) * i) / n,
  }));
  return pts.slice(1).map((p, i) => [pts[i]!, p]);
};

/** ms per call of f: its time over enough calls for the clock, which may be coarse, to count. */
function perCall(f: () => unknown, ms = 60): number {
  let n = 0;
  const t0 = performance.now();
  let t = t0;
  while (t - t0 < ms) {
    f();
    n++;
    t = performance.now();
  }
  return (t - t0) / n;
}

/** A cursive stroke of n samples and a drag straight across the middle of it. */
function longCut(n: number): () => Stroke[] {
  const s = makeStroke(cursive(n, { size: 40 }), { x: 0, y: 0 }, PEN, { id: 'long', t: 1 });
  const b = strokeBBox(s);
  const passes = drag({ x: b.x, y: b.y + b.h / 2 }, { x: b.x + b.w, y: b.y + b.h / 2 });
  return () => splitStroke(s, passes, 8, newId);
}

/**
 * A page of `count` short strokes, one per note, 40 units apart in a square. With `near`, every
 * note's box is the whole page, so each move must look at every stroke.
 */
function page(count: number, near: boolean) {
  const notes = new Map<string, Note>();
  const all: { id: string; bbox: { x: number; y: number; w: number; h: number }; scale: number }[] = [];
  const cols = Math.ceil(Math.sqrt(count));
  for (let i = 0; i < count; i++) {
    const ox = (i % cols) * 40;
    const oy = Math.floor(i / cols) * 40;
    const sm: Sample[] = Array.from({ length: 10 }, (_, k) => ({
      x: ox + k * 3,
      y: oy + 10 + (k % 2),
      p: 0.5,
      t: 0,
    }));
    const s = makeStroke(sm, { x: 0, y: 0 }, PEN, { id: `s${i}`, t: 1 });
    const id = `n${i}`;
    notes.set(id, { id, kind: 'ink', strokes: [s] } as unknown as Note);
    all.push({ id, bbox: near ? { x: -10, y: -10, w: 1e5, h: 1e5 } : strokeBBox(s), scale: 1 });
  }
  const v = {
    placer: {
      all: () => all,
      toLocal: (_id: string, p: Point) => p,
      get: () => ({ origin: { x: 0, y: 0 }, scale: 1 }),
    },
    layer: { root: { querySelector: () => null }, setHidden() {} },
    resolver: { resolve: () => null },
  };
  return { notes, v, mid: Math.floor(cols / 2) * 40 };
}

/** ms per move of a 22 px eraser that crosses the middle row of the page, 6 units a move. */
function perMove(count: number, mode: 'whole' | 'partial', near: boolean): () => number {
  const { notes, v, mid } = page(count, near);
  const e = makeEraser({
    v: v as never,
    win: window,
    config: { eraserR: 22, eraserMode: mode } as InkConfig,
    notes: () => notes,
    commit() {},
    clear() {},
    hit: hitStroke,
    box: strokeBBox,
    id: newId,
  });
  return () => {
    let moves = 0;
    let ms = 0;
    while (ms < 60) {
      const samples: Sample[] = [];
      e.begin();
      const t0 = performance.now();
      // Across three strokes of the row: 120 units.
      for (let x = mid - 30; x <= mid + 90; x += 6) {
        samples.push({ x, y: mid + 10, p: 0.5, t: 0 });
        e.move(samples);
        moves++;
      }
      ms += performance.now() - t0;
      e.cancel();
    }
    return ms / moves;
  };
}

describe('the eraser costs no more than it did before the exact cut', () => {
  test('budget: a cut of a long stroke, and a move of either eraser on a page of 5,000 strokes', async () => {
    const cut500 = longCut(500);
    const cut5000 = longCut(5000);
    // Warm the code before it is timed, as a page does in its first moves.
    for (let i = 0; i < 5; i++) {
      cut500();
      cut5000();
    }
    expect(cut5000().length).toBeGreaterThan(1);
    const cutNear = perMove(5000, 'partial', true);
    const wholeNear = perMove(5000, 'whole', true);
    const cutPage = perMove(5000, 'partial', false);
    cutNear();
    wholeNear();
    cutPage();
    await withinBudget(
      {
        'cut of a 500-sample stroke': 0.15,
        'cut of a 5,000-sample stroke': 3,
        'cutting move, 5,000 strokes near': 0.75,
        'whole move, 5,000 strokes near': 0.75,
        'cutting move across 3 of 5,000': 0.08,
      },
      () => ({
        'cut of a 500-sample stroke': perCall(cut500),
        'cut of a 5,000-sample stroke': perCall(cut5000, 150),
        'cutting move, 5,000 strokes near': cutNear(),
        'whole move, 5,000 strokes near': wholeNear(),
        'cutting move across 3 of 5,000': cutPage(),
      }),
    );
  }, 120_000);
});
