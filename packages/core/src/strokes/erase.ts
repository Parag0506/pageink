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

/** How far a stroke's ink reaches round its line at a pressure: at 1, the most it reaches. */
export const inkReach = (s: Stroke, p = 1): number => (s.tool === 'hi' ? s.w / 2 : penRadius(s.w, p));

/** Where the eraser went between two samples: its centre moved from the first point to the second. */
export type Pass = [Point, Point];

/** The interval `within` found: lo to hi, positions along the segment. Set by it, read at once. */
let lo = 0;
let hi = 0;

/** Widen the interval by l to h, cut to [0, 1]. */
function take(l: number, h: number): void {
  const l1 = Math.max(0, l);
  const h1 = Math.min(1, h);
  if (l1 > h1) return;
  lo = Math.min(lo, l1);
  hi = Math.max(hi, h1);
}

/** A pass with what each segment's test of it needs, made once: its unit direction, length and box. */
interface Swept {
  c: Point;
  d: Point;
  ux: number;
  uy: number;
  len: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Passes made into Swept: a drag gives the same passes to its strokes on every move. */
const made = new WeakMap<Pass, Swept>();

function sweptOf(p: Point | Pass): Swept {
  const [c, d] = Array.isArray(p) ? p : [p, p];
  let q = made.get(p as Pass);
  if (!q) {
    const len = Math.hypot(d.x - c.x, d.y - c.y);
    const k = len > 1e-9 ? 1 / len : 0;
    q = {
      c,
      d,
      ux: (d.x - c.x) * k,
      uy: (d.y - c.y) * k,
      len,
      x0: Math.min(c.x, d.x),
      y0: Math.min(c.y, d.y),
      x1: Math.max(c.x, d.x),
      y1: Math.max(c.y, d.y),
    };
    if (Array.isArray(p)) made.set(p, q);
  }
  return q;
}

/** The interval of positions f along a to b where v0 + f dv lies in [min, max]: in lo2 and hi2. */
let lo2 = 0;
let hi2 = 0;
function span(v0: number, dv: number, min: number, max: number): void {
  if (Math.abs(dv) < 1e-12) {
    lo2 = v0 >= min && v0 <= max ? 0 : 1;
    hi2 = v0 >= min && v0 <= max ? 1 : 0;
    return;
  }
  const f0 = (min - v0) / dv;
  const f1 = (max - v0) / dv;
  lo2 = Math.min(f0, f1);
  hi2 = Math.max(f0, f1);
}

/**
 * The positions f in [0, 1] along a to b that lie within t of the pass q: where the line crosses
 * the swept circle, a capsule. It is convex, so the parts (the two end circles and the band between
 * them) join into one interval, left in lo and hi. False when the line misses it.
 */
function within(a: Point, b: Point, q: Swept, t: number): boolean {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const L2 = dx * dx + dy * dy;
  lo = Number.POSITIVE_INFINITY;
  hi = Number.NEGATIVE_INFINITY;
  // The circles at either end: |a + f(b - a) - e| <= t, a quadratic in f. A pass that did not
  // move is one circle.
  for (const e of q.len > 1e-9 ? [q.c, q.d] : [q.c]) {
    const ex = a.x - e.x;
    const ey = a.y - e.y;
    const e2 = ex * ex + ey * ey - t * t;
    if (!L2) {
      if (e2 <= 0) take(0, 1);
      continue;
    }
    const h = (ex * dx + ey * dy) / L2;
    const disc = h * h - e2 / L2;
    if (disc >= 0) take(-h - Math.sqrt(disc), -h + Math.sqrt(disc));
  }
  // The band: within t of the line through c and d, and between c and d along it. Both are
  // linear in f, so each gives an interval.
  if (q.len > 1e-9) {
    const rx = a.x - q.c.x;
    const ry = a.y - q.c.y;
    span(rx * q.uy - ry * q.ux, dx * q.uy - dy * q.ux, -t, t);
    const f0 = lo2;
    const f1 = hi2;
    span(rx * q.ux + ry * q.uy, dx * q.ux + dy * q.uy, 0, q.len);
    take(Math.max(f0, lo2), Math.min(f1, hi2));
  }
  return lo <= hi;
}

/**
 * A line's segments in order of their left end, with those ends, and the widest segment: the
 * segments a pass may reach are then found by a search, not by testing them all. Made once per
 * line, as its points are read once.
 */
interface ByX {
  segs: Int32Array;
  xs: Float64Array;
  w: number;
}

const byX = new WeakMap<Sample[], ByX>();

function index(pts: Sample[]): ByX {
  let ix = byX.get(pts);
  if (!ix) {
    const left = (i: number) => Math.min(pts[i]!.x, pts[i + 1]!.x);
    const segs = Int32Array.from({ length: pts.length - 1 }, (_, i) => i).sort((i, j) => left(i) - left(j));
    let w = 0;
    for (let i = 1; i < pts.length; i++) w = Math.max(w, Math.abs(pts[i]!.x - pts[i - 1]!.x));
    ix = { segs, xs: Float64Array.from(segs, left), w };
    byX.set(pts, ix);
  }
  return ix;
}

/**
 * The parts of a line farther than the reach from every pass, as spans of positions along it:
 * i + f is f of the way from sample i to sample i + 1. Null when no pass comes within reach.
 * `tolAt(p)` is the reach at a pressure; `tol` the most it can be. Only the segments whose left
 * end is in reach of the pass along x are looked at, and of those only the ones whose box comes
 * within `tol` of the pass's box get the exact test.
 */
function keptSpans(
  pts: Sample[],
  passes: (Point | Pass)[],
  tol: number,
  tolAt: (p: number) => number,
): [number, number][] | null {
  const n = pts.length;
  if (!n) return null;
  if (n === 1) {
    const a = pts[0]!;
    return passes.some((p) => within(a, a, sweptOf(p), tolAt(a.p))) ? [] : null;
  }
  const { segs, xs, w } = index(pts);
  const tol2 = tol * tol;
  const cuts: [number, number][] = [];
  for (const p of passes) {
    const q = sweptOf(p);
    // The first segment whose left end may be in reach.
    let j = 0;
    let k = n - 1;
    while (j < k) {
      const m = (j + k) >> 1;
      if (xs[m]! < q.x0 - tol - w) j = m + 1;
      else k = m;
    }
    for (; j < n - 1 && xs[j]! <= q.x1 + tol; j++) {
      const i = segs[j]!;
      const a = pts[i]!;
      const b = pts[i + 1]!;
      // How far apart the segment's box and the pass's are, squared: no root, no division.
      const gx = Math.max(0, Math.min(a.x, b.x) - q.x1, q.x0 - Math.max(a.x, b.x));
      const gy = Math.max(0, Math.min(a.y, b.y) - q.y1, q.y0 - Math.max(a.y, b.y));
      // The reach at this segment's pressure.
      if (gx * gx + gy * gy <= tol2 && within(a, b, q, tolAt((a.p + b.p) / 2))) cuts.push([i + lo, i + hi]);
    }
  }
  if (!cuts.length) return null;
  cuts.sort((p, q) => p[0] - q[0]);
  const spans: [number, number][] = [];
  let from = 0;
  for (const [l, h] of cuts) {
    if (l > from) spans.push([from, l]);
    from = Math.max(from, h);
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
  const tolAt = (p: number) => radius + inkReach(s, p);
  const spans = keptSpans(pts, centres, tolAt(1), tolAt);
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
