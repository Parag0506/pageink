import type { Point, Sample, Stroke } from '../types';
import { decodePts, encodePts } from './codec';
import { outlineSegs, penRadius } from './outline';
import { writePath } from './path';

const lerp = (a: Sample, b: Sample, f: number): Sample => ({
  x: a.x + (b.x - a.x) * f,
  y: a.y + (b.y - a.y) * f,
  p: a.p + (b.p - a.p) * f,
  t: 0,
});

const runLength = (r: Sample[]): number => {
  let n = 0;
  for (let i = 1; i < r.length; i++) n += Math.hypot(r[i]!.x - r[i - 1]!.x, r[i]!.y - r[i - 1]!.y);
  return n;
};

/** Where the eraser went between two samples: its centre moved from the first point to the second. */
export type Pass = [Point, Point];

/**
 * The positions f in [0, 1] along a to b that lie within t of the segment c to d: where the line
 * crosses the swept circle, a capsule. It is convex, so the parts (the two end circles and the band
 * between them) join into one interval. Null when the line misses it.
 */
function within(a: Point, b: Point, c: Point, d: Point, t: number): [number, number] | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const L2 = dx * dx + dy * dy;
  let lo = Number.POSITIVE_INFINITY;
  let hi = Number.NEGATIVE_INFINITY;
  const take = (l: number, h: number): void => {
    const l1 = Math.max(0, l);
    const h1 = Math.min(1, h);
    if (l1 > h1) return;
    lo = Math.min(lo, l1);
    hi = Math.max(hi, h1);
  };
  const ux = d.x - c.x;
  const uy = d.y - c.y;
  const len = Math.hypot(ux, uy);
  // The circles at either end: |a + f(b - a) - e| <= t, a quadratic in f. A pass that did not
  // move is one circle.
  for (const e of len > 1e-9 ? [c, d] : [c]) {
    const ex = a.x - e.x;
    const ey = a.y - e.y;
    if (!L2) {
      if (ex * ex + ey * ey <= t * t) take(0, 1);
      continue;
    }
    const h = (ex * dx + ey * dy) / L2;
    const disc = h * h - (ex * ex + ey * ey - t * t) / L2;
    if (disc >= 0) take(-h - Math.sqrt(disc), -h + Math.sqrt(disc));
  }
  // The band: within t of the line through c and d, and between c and d along it. Both are
  // linear in f, so each gives an interval.
  if (len > 1e-9) {
    const nx = -uy / len;
    const ny = ux / len;
    const iv = (v0: number, dv: number, min: number, max: number): [number, number] | null => {
      if (Math.abs(dv) < 1e-12) return v0 >= min && v0 <= max ? [0, 1] : null;
      const f0 = (min - v0) / dv;
      const f1 = (max - v0) / dv;
      return [Math.min(f0, f1), Math.max(f0, f1)];
    };
    const across = iv((a.x - c.x) * nx + (a.y - c.y) * ny, dx * nx + dy * ny, -t, t);
    const along = iv(((a.x - c.x) * ux + (a.y - c.y) * uy) / len, (dx * ux + dy * uy) / len, 0, len);
    if (across && along) take(Math.max(across[0], along[0]), Math.min(across[1], along[1]));
  }
  return lo <= hi ? [lo, hi] : null;
}

/**
 * The parts of a line farther than the reach from every pass, as spans of positions along it:
 * i + f is f of the way from sample i to sample i + 1. Null when no pass comes within reach.
 * `tolAt(p)` is the reach at a pressure; `tol` the most it can be.
 */
function keptSpans(
  pts: Sample[],
  passes: Pass[],
  tol: number,
  tolAt: (p: number) => number,
): [number, number][] | null {
  const n = pts.length;
  if (!n) return null;
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const q of pts) {
    x0 = Math.min(x0, q.x);
    y0 = Math.min(y0, q.y);
    x1 = Math.max(x1, q.x);
    y1 = Math.max(y1, q.y);
  }
  const box = ([c, d]: Pass, ax0: number, ay0: number, ax1: number, ay1: number) =>
    Math.max(c.x, d.x) >= ax0 - tol &&
    Math.min(c.x, d.x) <= ax1 + tol &&
    Math.max(c.y, d.y) >= ay0 - tol &&
    Math.min(c.y, d.y) <= ay1 + tol;
  const near = passes.filter((q) => box(q, x0, y0, x1, y1));
  if (n === 1) {
    const a = pts[0]!;
    return near.some(([c, d]) => within(a, a, c, d, tolAt(a.p))) ? [] : null;
  }

  const cuts: [number, number][] = [];
  for (let i = 0; i < n - 1; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    // The reach at this segment's pressure.
    const t = tolAt((a.p + b.p) / 2);
    for (const q of near) {
      if (!box(q, Math.min(a.x, b.x), Math.min(a.y, b.y), Math.max(a.x, b.x), Math.max(a.y, b.y))) continue;
      const f = within(a, b, q[0], q[1], t);
      if (f) cuts.push([i + f[0], i + f[1]]);
    }
  }
  if (!cuts.length) return null;
  cuts.sort((p, q) => p[0] - q[0]);
  const spans: [number, number][] = [];
  let from = 0;
  for (const [lo, hi] of cuts) {
    if (lo > from) spans.push([from, lo]);
    from = Math.max(from, hi);
  }
  if (from < n - 1) spans.push([from, n - 1]);
  return spans;
}

/** The samples of a line from position u0 to u1, its ends taken between two samples, pressure too. */
function slice(pts: Sample[], [u0, u1]: [number, number]): Sample[] {
  const at = (u: number): Sample => {
    const i = Math.floor(u);
    const f = u - i;
    return f && i + 1 < pts.length ? lerp(pts[i]!, pts[i + 1]!, f) : pts[i]!;
  };
  const out = [at(u0)];
  for (let k = Math.floor(u0) + 1; k < u1; k++) out.push(pts[k]!);
  out.push(at(u1));
  return out;
}

/** The parts of a line farther than tol from every centre, as runs of its samples. */

const read = new WeakMap<Stroke, Sample[]>();

/**
 * What is left of a stroke after the eraser passed over the centres, with radius, all in the
 * stroke's units. A centre may be a pass, the circle swept from one point to another, so a fast
 * move takes the same ink as a slow one. The ink at a point of the line reaches as far round it as the pen's width at
 * that point's pressure (half the width for the highlighter), and a piece ends in a round cap of
 * that size. So the line is cut where it comes within the radius and that reach of a centre: the
 * piece's ink then ends on the edge of the eraser's circle, along the line. The cut is taken
 * between two samples where the circle crosses, pressure too. Pieces are new strokes with the
 * stroke's look and time, their outlines drawn again by the same code, with no taper where they
 * were cut, so their width and pressure stay. Every piece is kept, however short. A stroke the
 * eraser did not reach comes back as itself, one it covered as nothing.
 */
export function splitStroke(
  s: Stroke,
  centres: (Point | Pass)[],
  radius: number,
  id: () => string,
): Stroke[] {
  // A drag cuts the same stroke again on every frame. Strokes never change, so its points are
  // decoded once.
  let pts = read.get(s);
  if (!pts) {
    pts = decodePts(s.pts);
    read.set(s, pts);
  }
  const tolAt = (p: number) => radius + (s.tool === 'hi' ? s.w / 2 : penRadius(s.w, p));
  const passes = centres.map((c): Pass => (Array.isArray(c) ? c : [c, c]));
  const spans = keptSpans(pts, passes, tolAt(1), tolAt);
  if (!spans) return [s];
  const out: Stroke[] = [];
  for (const sp of spans) {
    const r = slice(pts, sp);
    // Rounding of a cut that only grazes the line leaves no ink to keep.
    if (runLength(r) < 0.05) continue;
    out.push({ ...s, id: id(), pts: encodePts(r), d: writePath(outlineSegs(r, s, sp[0] > 0)) });
  }
  return out;
}
