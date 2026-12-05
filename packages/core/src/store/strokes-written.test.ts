/**
 * Strokes as the writer makes them pass the store's check: many random inputs through makeStroke
 * and rebaseStroke (a note moved, split or joined), with single points, repeated points, no
 * pressure, long strokes, far coordinates and scales that grow and shrink.
 */
import { describe, expect, it } from 'vitest';
import { makeStroke, rebaseStroke } from '../strokes/stroke';
import type { Sample, Stroke } from '../types';
import { emptyRecord } from './patch';
import { identity, note, rng } from './testkit';
import { cleanRecord } from './validate';

const id = identity();

function samples(r: ReturnType<typeof rng>): Sample[] {
  const n = r.pick([1, 2, 3, 40, 600, 3000]);
  const far = r.pick([10, 1000, 100_000]);
  const x0 = (r.next() - 0.5) * far;
  const y0 = (r.next() - 0.5) * far;
  const out: Sample[] = [];
  let x = x0;
  let y = y0;
  for (let i = 0; i < n; i++) {
    if (!r.chance(0.2)) {
      x += (r.next() - 0.5) * r.pick([0, 0.01, 3, 80]);
      y += (r.next() - 0.5) * r.pick([0, 0.01, 3, 80]);
    }
    out.push({ x, y, p: r.pick([0, 0.5, 1, r.next()]), t: i * 8 });
  }
  return out;
}

describe('strokes as written', () => {
  it('500 random strokes, and the same strokes moved and scaled, are kept whole', () => {
    const r = rng(7);
    const strokes: Stroke[] = [];
    for (let i = 0; i < 500; i++) {
      const s = samples(r);
      const tool = r.pick(['pen', 'hi'] as const);
      const k = r.pick([undefined, 0.25, 1, 3]);
      let st = makeStroke(
        s,
        s[0]!,
        { tool, color: tool === 'hi' ? 'hi-1' : 'ink-1', w: r.pick([0.1, 2, 14, 100, 200]) },
        { scale: k },
      );
      strokes.push(st);
      // A note moved between text of other sizes, again and again.
      for (let j = r.int(4); j > 0; j--) {
        st = rebaseStroke(st, (r.next() - 0.5) * 400, (r.next() - 0.5) * 400, r.pick([0.2, 0.5, 2, 4]));
        strokes.push(st);
      }
    }
    const notes = Array.from({ length: Math.ceil(strokes.length / 50) }, (_, i) =>
      note({ id: `n${i}`, strokes: strokes.slice(i * 50, i * 50 + 50) }),
    );
    const c = cleanRecord(JSON.parse(JSON.stringify({ ...emptyRecord(id, 't'), notes })));
    expect(c.dropped).toEqual([]);
    expect(c.fixed).toEqual([]);
    expect(c.rec?.notes.flatMap((n) => n.strokes)).toHaveLength(strokes.length);
  });
});
