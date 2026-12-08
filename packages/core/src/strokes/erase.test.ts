import { describe, expect, test } from 'vitest';
import { newId } from '../hash';
import { note, record } from '../store/testkit';
import { cleanRecord } from '../store/validate';
import type { Point, Sample, Stroke } from '../types';
import { decodePts } from './codec';
import { type Pass, splitStroke as split } from './erase';
import { cursive } from './fixtures';
import { penRadius } from './outline';
import { readPath } from './path';
import { makeStroke, strokeBBox } from './stroke';

/** The tools give the cut the ids of the pieces. */
const splitStroke = (s: Stroke, centres: (Point | Pass)[], r: number): Stroke[] =>
  split(s, centres, r, newId);
const S = (x: number, y: number, p = 0.5): Sample => ({ x, y, p, t: 0 });
const origin = { x: 0, y: 0 };
const PEN = { tool: 'pen', color: 'ink-3', w: 2 } as const;
/** Eraser radius, note-local units. */
const R = 8;
/**
 * How far from the eraser's centre the line of a pen of width 2 is cut at pressure 0.5: its radius
 * and the ink's reach there, so the piece's round end touches the eraser's edge.
 */
const TOL = R + penRadius(2, 0.5);
/** A cut point to a tenth of a unit: points are stored to a tenth. */
const near = (got: number | undefined, want: number) =>
  expect(Math.abs((got ?? Number.NaN) - want)).toBeLessThanOrEqual(0.06);
/** A straight line along y = 0 from 0 to len, at pressure 0.5. */
const flat = (len: number): Sample[] => Array.from({ length: len + 1 }, (_, i) => S(i, 0, 0.5));

/** A line along y = 0 from 0 to len whose pressure waves, so simplify keeps points inside it. */
const wave = (len: number): Sample[] =>
  Array.from({ length: len + 1 }, (_, i) => S(i, 0, 0.5 + 0.4 * Math.sin(i / 3)));

const pen = (samples = wave(100), style: Partial<Parameters<typeof makeStroke>[2]> = {}): Stroke =>
  makeStroke(samples, origin, { ...PEN, ...style }, { id: 'orig', t: 1000 });

const subpaths = (d: string): number => readPath(d).filter((s) => s.c === 'M').length;
const xs = (s: Stroke): number[] => decodePts(s.pts).map((q) => q.x);
/** Eraser centres every 4 units along a straight path, as the eraser fills a drag. */
const along = (a: Point, b: Point): Point[] => {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 4));
  return Array.from({ length: n + 1 }, (_, i) => ({
    x: a.x + ((b.x - a.x) * i) / n,
    y: a.y + ((b.y - a.y) * i) / n,
  }));
};
const key = (q: Sample): string => `${q.x},${q.y},${q.p}`;

describe('splitStroke', () => {
  test('a cut in the middle leaves two pieces: points of the stroke, and ends at the eraser edge', () => {
    const s = pen(flat(100));
    const pieces = splitStroke(s, [{ x: 50, y: 0 }], R);
    expect(pieces).toHaveLength(2);
    const [a, b] = pieces as [Stroke, Stroke];
    const have = new Set(decodePts(s.pts).map(key));
    // Every point but the cut end is a point of the stroke.
    const pa = decodePts(a.pts);
    const pb = decodePts(b.pts);
    for (const q of pa.slice(0, -1)) expect(have.has(key(q)), key(q)).toBe(true);
    for (const q of pb.slice(1)) expect(have.has(key(q)), key(q)).toBe(true);
    // The cut ends are where the line leaves the eraser's reach, to a tenth.
    near(pa[pa.length - 1]!.x, 50 - TOL);
    near(pb[0]!.x, 50 + TOL);
    expect(pa[0]!.x).toBe(0);
    expect(pb[pb.length - 1]!.x).toBe(100);
    // Nothing of either piece is inside the cut.
    for (const p of pieces)
      for (const x of xs(p)) expect(Math.abs(x - 50)).toBeGreaterThanOrEqual(TOL - 0.06);
    // The ink of each piece ends on the eraser's circle, within a tenth and a half.
    expect(Math.abs(strokeBBox(a).x + strokeBBox(a).w - (50 - R))).toBeLessThanOrEqual(0.15);
    expect(Math.abs(strokeBBox(b).x - (50 + R))).toBeLessThanOrEqual(0.15);
  });

  test('pieces are new strokes with the look and the time of the one they come from', () => {
    const s = pen(wave(100), { color: 'ink-5', w: 2 });
    const pieces = splitStroke(s, [{ x: 50, y: 0 }], R);
    for (const p of pieces) {
      expect(p.id).not.toBe(s.id);
      expect(p).toMatchObject({ tool: 'pen', color: 'ink-5', w: 2, t: s.t });
      expect(p.d).not.toBe('');
    }
    expect(new Set(pieces.map((p) => p.id)).size).toBe(2);
    // In order along the line.
    expect(xs(pieces[0]!)[0]).toBeLessThan(xs(pieces[1]!)[0]!);
  });

  test('a cut at an end leaves one piece', () => {
    const pieces = splitStroke(pen(flat(100)), [{ x: 100, y: 0 }], R);
    expect(pieces).toHaveLength(1);
    const pts = xs(pieces[0]!);
    expect(pts[0]).toBe(0);
    near(pts[pts.length - 1], 100 - TOL);
  });

  test('a stroke the eraser covers is gone', () => {
    expect(splitStroke(pen(), along({ x: -5, y: 0 }, { x: 105, y: 0 }), R)).toEqual([]);
  });

  test('a stroke the eraser does not reach comes back as the same object', () => {
    const s = pen();
    const out = splitStroke(
      s,
      [
        { x: 50, y: TOL + 0.5 },
        { x: -20, y: 0 },
      ],
      R,
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toBe(s);
    expect(splitStroke(s, [], R)[0]).toBe(s);
  });

  test('a pass across the line, as a drag makes it, cuts it once', () => {
    const pieces = splitStroke(
      pen(flat(100)),
      [
        [
          { x: 40, y: -30 },
          { x: 40, y: 30 },
        ],
      ],
      R,
    );
    expect(pieces).toHaveLength(2);
    near(xs(pieces[0]!).at(-1), 40 - TOL);
    near(xs(pieces[1]!)[0], 40 + TOL);
  });

  test('a fast pass, two samples far apart, takes the same ink as a slow one sampled every unit', () => {
    const s = pen(flat(100));
    const fast = splitStroke(
      s,
      [
        [
          { x: 20, y: -30 },
          { x: 60, y: 30 },
        ],
      ],
      R,
    );
    const slow = splitStroke(
      s,
      Array.from({ length: 60 }, (_, i): [Point, Point] => [
        { x: 20 + (40 * i) / 60, y: -30 + i },
        { x: 20 + (40 * (i + 1)) / 60, y: -29 + i },
      ]),
      R,
    );
    expect(fast.map((p) => decodePts(p.pts))).toEqual(slow.map((p) => decodePts(p.pts)));
    // A slanted pass cuts a longer part of the line: the band's width along it.
    const half = TOL / Math.sin(Math.atan2(60, 40));
    near(xs(fast[0]!).at(-1), 40 - half);
    near(xs(fast[1]!)[0], 40 + half);
  });

  test('two cuts leave three pieces', () => {
    expect(
      splitStroke(
        pen(),
        [
          { x: 30, y: 0 },
          { x: 70, y: 0 },
        ],
        R,
      ),
    ).toHaveLength(3);
  });

  test('pressure is kept on the points that stay, and taken between neighbours at a cut', () => {
    const s = pen();
    const src = decodePts(s.pts);
    const [a] = splitStroke(s, [{ x: 50, y: 0 }], R) as [Stroke];
    const pa = decodePts(a.pts);
    const end = pa[pa.length - 1]!;
    const before = [...src].reverse().find((q) => q.x <= end.x)!;
    const after = src.find((q) => q.x >= end.x)!;
    expect(end.p).toBeGreaterThanOrEqual(Math.min(before.p, after.p) - 0.01);
    expect(end.p).toBeLessThanOrEqual(Math.max(before.p, after.p) + 0.01);
    // Pressure varies along the piece as it did on the stroke.
    expect(new Set(pa.map((q) => q.p)).size).toBeGreaterThan(3);
  });

  test('a leftover shorter than the eraser stays: it is ink outside the circle', () => {
    // The cut starts 3.2 units from the start: the piece before it is short, and kept.
    const pieces = splitStroke(pen(flat(100)), [{ x: 12, y: 0 }], R);
    expect(pieces).toHaveLength(2);
    near(xs(pieces[0]!).at(-1), 12 - TOL);
    near(xs(pieces[1]!)[0], 12 + TOL);
  });

  test('a short stroke the eraser only reaches the end of keeps the rest', () => {
    const pieces = splitStroke(pen(flat(6)), [{ x: 6 + TOL - 1, y: 0 }], R);
    expect(pieces).toHaveLength(1);
    near(xs(pieces[0]!).at(-1), 5);
  });

  test('off the line, the cut is where the circle of reach crosses it, between samples', () => {
    // Samples 10 units apart: the cut falls between them, where the geometry puts it.
    const s = pen(Array.from({ length: 11 }, (_, i) => S(i * 10, 0, 0.5)));
    const half = Math.sqrt(TOL ** 2 - 5 ** 2);
    const [a, b] = splitStroke(s, [{ x: 47, y: 5 }], R) as [Stroke, Stroke];
    near(xs(a).at(-1), 47 - half);
    near(xs(b)[0], 47 + half);
    // The pressure at a cut is taken between the samples, and the pieces keep the width.
    for (const p of [a, b]) {
      expect(p.w).toBe(2);
      for (const q of decodePts(p.pts)) expect(q.p).toBeCloseTo(0.5, 2);
    }
  });

  test('at a heavier pressure the ink reaches farther, and the cut is wider by just that', () => {
    const heavy = pen(Array.from({ length: 101 }, (_, i) => S(i, 0, 1)));
    const [a] = splitStroke(heavy, [{ x: 50, y: 0 }], R) as [Stroke];
    near(xs(a).at(-1), 50 - R - penRadius(2, 1));
  });

  test('a single point dot goes whole when touched', () => {
    const dot = pen([S(10, 10)]);
    expect(splitStroke(dot, [{ x: 14, y: 10 }], R)).toEqual([]);
    expect(splitStroke(dot, [{ x: 40, y: 10 }], R)[0]).toBe(dot);
  });

  test('a curved stroke leaves pieces of one outline each', () => {
    const s = pen(cursive(300));
    const box = strokeBBox(s);
    const pieces = splitStroke(
      s,
      along({ x: box.x + box.w / 2, y: box.y - 10 }, { x: box.x + box.w / 2, y: box.y + box.h + 10 }),
      R,
    );
    expect(pieces.length).toBeGreaterThanOrEqual(2);
    for (const p of pieces) {
      expect(subpaths(p.d)).toBe(1);
    }
  });

  test('a highlighter keeps its tool, colour, width and time', () => {
    const hi = makeStroke(wave(200), origin, { tool: 'hi', color: 'hi-2', w: 16 }, { id: 'h', t: 5 });
    const pieces = splitStroke(hi, [{ x: 100, y: 0 }], R);
    expect(pieces).toHaveLength(2);
    for (const p of pieces) expect(p).toMatchObject({ tool: 'hi', color: 'hi-2', w: 16, t: 5 });
    // The band's half width counts as reach: its round end touches the eraser's edge.
    near(xs(pieces[0]!).at(-1), 100 - R - 8);
  });

  test('the pieces pass the record check unchanged', () => {
    const strokes = [
      ...splitStroke(pen(), [{ x: 50, y: 0 }], R),
      ...splitStroke(
        makeStroke(wave(200), origin, { tool: 'hi', color: 'hi-4', w: 14 }),
        [{ x: 100, y: 0 }],
        R,
      ),
    ];
    expect(strokes).toHaveLength(4);
    const rec = record({ notes: [note({ strokes })] });
    const { rec: clean, dropped } = cleanRecord(rec);
    expect(dropped).toEqual([]);
    expect(clean?.notes[0]?.strokes).toEqual(strokes);
  });

  test('strokes of both tools and every width are cut in the middle and drawn again', () => {
    for (const w of [1, 2, 3, 4, 6, 8, 12])
      for (const style of [{}, { tool: 'hi' as const, w: w * 4 }])
        for (const seed of [1, 2, 3]) {
          const s = pen(cursive(200, { seed }), { w, ...style });
          const pts = decodePts(s.pts);
          const pieces = splitStroke(s, [pts[Math.floor(pts.length / 2)]!], R);
          expect(pieces.length, `w ${w} ${JSON.stringify(style)} seed ${seed}`).toBeGreaterThan(0);
          for (const p of pieces) expect(subpaths(p.d)).toBe(1);
        }
  });

  test('a stroke whose outline has several shapes is cut from its points like any other', () => {
    const s = { ...pen(flat(100)), d: 'M0 -1L40 -1L40 1L0 1ZM60 -1L100 -1L100 1L60 1Z' };
    const pieces = splitStroke(s, [{ x: 50, y: 0 }], R);
    expect(pieces).toHaveLength(2);
    for (const p of pieces) expect(subpaths(p.d)).toBe(1);
    near(xs(pieces[0]!).at(-1), 50 - TOL);
    near(xs(pieces[1]!)[0], 50 + TOL);
  });

  test('a long stroke and a long drag are split quickly', () => {
    const s = pen(cursive(5000, { size: 40 }));
    const box = strokeBBox(s);
    const drag = along({ x: box.x, y: box.y + box.h / 2 }, { x: box.x + box.w, y: box.y + box.h / 2 });
    const t0 = performance.now();
    const pieces = splitStroke(s, drag, R);
    const ms = performance.now() - t0;
    expect(pieces.length).toBeGreaterThan(1);
    // Generous: a frame is 16 ms, and this is far more ink than one stroke holds in practice.
    expect(ms).toBeLessThan(200);
  });
});

/** Samples every step units along a polyline through the corners, as a fast hand leaves them. */
const polyline = (corners: [number, number][], step: number): Sample[] => {
  const out: Sample[] = [S(...corners[0]!)];
  for (let i = 1; i < corners.length; i++) {
    const [ax, ay] = corners[i - 1]!;
    const [bx, by] = corners[i]!;
    const n = Math.max(1, Math.round(Math.hypot(bx - ax, by - ay) / step));
    for (let k = 1; k <= n; k++) out.push(S(ax + ((bx - ax) * k) / n, ay + ((by - ay) * k) / n));
  }
  return out;
};

/** Fast strokes with sharp corners and samples 6 to 12 units apart. */
const SPARSE: [string, Sample[]][] = [
  [
    'a W',
    polyline(
      [
        [0, 0],
        [15, 45],
        [30, 10],
        [45, 45],
        [60, 0],
      ],
      10,
    ),
  ],
  [
    'a V',
    polyline(
      [
        [0, 0],
        [25, 50],
        [50, 0],
      ],
      12,
    ),
  ],
  [
    'a check mark',
    polyline(
      [
        [0, 20],
        [12, 34],
        [45, -10],
      ],
      8,
    ),
  ],
  ['a zigzag in steps of 10', Array.from({ length: 13 }, (_, i) => S(i * 10, i % 2 ? 10 : 0))],
  [
    'a W with samples 6 apart',
    polyline(
      [
        [0, 0],
        [15, 45],
        [30, 10],
        [45, 45],
        [60, 0],
      ],
      6,
    ),
  ],
];

describe('splitStroke on sparse strokes with sharp corners', () => {
  for (const [name, samples] of SPARSE) {
    test(`${name}: the eraser on its start tip leaves one piece`, () => {
      const s = pen(samples);
      const pts = decodePts(s.pts);
      const pieces = splitStroke(s, [pts[0]!], R);
      expect(pieces).toHaveLength(1);
      expect(pieces[0]!.id).not.toBe(s.id);
      expect(subpaths(pieces[0]!.d)).toBe(1);
      // It ends where the stroke ends.
      expect(decodePts(pieces[0]!.pts).at(-1)).toEqual(pts.at(-1));
    });

    test(`${name}: the eraser on its middle leaves two pieces`, () => {
      const s = pen(samples);
      const pts = decodePts(s.pts);
      const pieces = splitStroke(s, [pts[Math.floor(pts.length / 2)]!], R);
      expect(pieces).toHaveLength(2);
      expect(decodePts(pieces[0]!.pts)[0]).toEqual(pts[0]);
      expect(decodePts(pieces[1]!.pts).at(-1)).toEqual(pts.at(-1));
    });
  }
});
