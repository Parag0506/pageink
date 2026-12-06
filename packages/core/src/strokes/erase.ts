import { newId } from '../hash';
import type { Point, Sample, Stroke } from '../types';
import { decodePts, encodePts } from './codec';
import { outlineSegs } from './outline';
import { writePath } from './path';
import { reach } from './stroke';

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

/**
 * The parts of a line farther than tol from every centre, as spans of positions along it: i + f is
 * f of the way from sample i to sample i + 1. Null when no centre comes within tol of the line.
 */
function keptSpans(pts: Sample[], centres: Point[], tol: number): [number, number][] | null {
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
  const near = centres.filter(
    (c) => c.x >= x0 - tol && c.x <= x1 + tol && c.y >= y0 - tol && c.y <= y1 + tol,
  );
  const t2 = tol * tol;
  const reached = (a: Sample, c: Point) => (a.x - c.x) ** 2 + (a.y - c.y) ** 2 <= t2;
  if (n === 1) return near.some((c) => reached(pts[0]!, c)) ? [] : null;

  const cuts: [number, number][] = [];
  for (let i = 0; i < n - 1; i++) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const L2 = dx * dx + dy * dy;
    for (const c of near) {
      if (c.x < Math.min(a.x, b.x) - tol || c.x > Math.max(a.x, b.x) + tol) continue;
      if (c.y < Math.min(a.y, b.y) - tol || c.y > Math.max(a.y, b.y) + tol) continue;
      if (!L2) {
        if (reached(a, c)) cuts.push([i, i + 1]);
        continue;
      }
      // |a + f(b - a) - c| <= tol, a quadratic in f.
      const ex = a.x - c.x;
      const ey = a.y - c.y;
      const h = (ex * dx + ey * dy) / L2;
      const disc = h * h - (ex * ex + ey * ey - t2) / L2;
      if (disc < 0) continue;
      const r = Math.sqrt(disc);
      const lo = Math.max(0, -h - r);
      const hi = Math.min(1, -h + r);
      if (lo <= hi) cuts.push([i + lo, i + hi]);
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
function keptRuns(pts: Sample[], centres: Point[], tol: number): Sample[][] | null {
  return keptSpans(pts, centres, tol)?.map((sp) => slice(pts, sp)) ?? null;
}

const read = new WeakMap<Stroke, Sample[]>();

/**
 * What is left of a stroke after the eraser passed over the centres, with radius, all in the
 * stroke's units. A centre cuts the line where the ink is within its reach, so each cut end sits
 * at the eraser's edge, and the pieces' outlines are drawn again. Pieces are new strokes with the
 * stroke's look and time; a piece shorter than the radius is dropped. A stroke the eraser did not
 * reach comes back as itself, one it covered as nothing.
 */
export function splitStroke(s: Stroke, centres: Point[], radius: number): Stroke[] {
  // A drag cuts the same stroke again on every frame. Strokes never change, so its points are
  // decoded once.
  let pts = read.get(s);
  if (!pts) {
    pts = decodePts(s.pts);
    read.set(s, pts);
  }
  const runs = keptRuns(pts, centres, radius + reach(s));
  if (!runs) return [s];
  const kept = runs.filter((r) => runLength(r) >= radius);
  return kept.map((r) => ({ ...s, id: newId(), pts: encodePts(r), d: writePath(outlineSegs(r, s)) }));
}
