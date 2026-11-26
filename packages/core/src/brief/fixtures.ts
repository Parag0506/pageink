/**
 * Test strokes that look like real pen and mouse input, not perfect geometry: rings that
 * stop short or overshoot, wobbly lines that drift, arrows in one, two or three strokes,
 * boxes with round corners in one or four strokes, scribbles, and short handwritten words
 * with jitter, slant and changing speed. Everything comes from a seeded generator, so a
 * test sees the same strokes on every run.
 *
 * Coordinates are page px. Pen samples are spaced in time, not in distance: a hand starts
 * and stops slowly, so samples bunch up at the ends of a stroke as they do on a device.
 */
import { cursive, rng } from '../strokes/fixtures';
import type { Point, Rect, Sample, StrokeTool } from '../types';
import type { ClassifyInput, GestureKind } from './types';

export { rng };

export type Rand = () => number;

const TAU = Math.PI * 2;

/** A number between a and b. */
export const between = (r: Rand, a: number, b: number): number => a + (b - a) * r();
/** One of the items. */
export const pick = <T>(r: Rand, xs: readonly T[]): T => xs[Math.floor(r() * xs.length) % xs.length]!;

// ---------------------------------------------------------------------------
// The hand: turns a path into timed samples
// ---------------------------------------------------------------------------

export interface HandOptions {
  /** Samples per second. Pens give 240 with coalesced events, mice 60 to 125. */
  hz?: number;
  /** Mean speed along the path, px per second. */
  speed?: number;
  /** Size of the slow sideways wander, px. */
  wobble?: number;
  /** Size of the per sample sensor noise, px. */
  jitter?: number;
}

/** Points no further apart than `step` px along the path. */
function densify(path: Point[], step: number): Point[] {
  const out: Point[] = [];
  for (let k = 0; k < path.length; k++) {
    const b = path[k]!;
    if (k) {
      const a = path[k - 1]!;
      const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step);
      for (let j = 1; j < n; j++)
        out.push({ x: a.x + ((b.x - a.x) * j) / n, y: a.y + ((b.y - a.y) * j) / n });
    }
    out.push(b);
  }
  return out;
}

/** Minimum jerk position profile: slow start, fast middle, slow stop. */
const easing = (t: number): number => t * t * t * (10 - 15 * t + 6 * t * t);

/**
 * A hand with its own clock. Each stroke starts after a short pen-up pause from the last
 * one, so stroke times look like real writing.
 */
export class Hand {
  t: number;
  constructor(
    readonly r: Rand,
    t0 = 1_000_000,
    readonly base: HandOptions = {},
  ) {
    this.t = t0;
  }

  /** Wait between strokes, ms. */
  pause(ms: number): void {
    this.t += ms;
  }

  stroke(path: Point[], o: HandOptions = {}): Sample[] {
    const r = this.r;
    const hz = o.hz ?? this.base.hz ?? 240;
    const speed = o.speed ?? this.base.speed ?? between(r, 250, 700);
    const wobble = o.wobble ?? this.base.wobble ?? 0.8;
    const jitter = o.jitter ?? this.base.jitter ?? 0.3;
    const dense = densify(path, 1);
    const cum = [0];
    for (let k = 1; k < dense.length; k++) {
      cum.push(cum[k - 1]! + Math.hypot(dense[k]!.x - dense[k - 1]!.x, dense[k]!.y - dense[k - 1]!.y));
    }
    const L = cum[cum.length - 1]!;
    const T = Math.max(30, (L / speed) * 1000);
    const n = Math.max(2, Math.round((T * hz) / 1000));
    const f1 = between(r, 0.6, 2.2);
    const f2 = between(r, 3, 7);
    const p1 = between(r, 0, TAU);
    const p2 = between(r, 0, TAU);
    const out: Sample[] = [];
    let j = 0;
    for (let k = 0; k <= n; k++) {
      const tau = k / n;
      const s = easing(tau) * L;
      while (j + 1 < cum.length - 1 && cum[j + 1]! < s) j++;
      const a = dense[j]!;
      const b = dense[Math.min(j + 1, dense.length - 1)]!;
      const seg = cum[Math.min(j + 1, cum.length - 1)]! - cum[j]!;
      const u = seg > 0 ? (s - cum[j]!) / seg : 0;
      const tx = b.x - a.x;
      const ty = b.y - a.y;
      const tl = Math.hypot(tx, ty) || 1;
      const ph = L > 0 ? s / L : 0;
      // The wander fades in and out, so a stroke starts and ends where the hand aimed.
      const env = Math.sin(Math.PI * ph) ** 0.5;
      const off = wobble * env * (Math.sin(TAU * f1 * ph + p1) + 0.4 * Math.sin(TAU * f2 * ph + p2));
      out.push({
        x: a.x + tx * u + (-ty / tl) * off + (r() - 0.5) * jitter,
        y: a.y + ty * u + (tx / tl) * off + (r() - 0.5) * jitter,
        p: Math.min(1, Math.max(0.05, 0.25 + 0.5 * Math.sin(Math.PI * tau) ** 0.6 + (r() - 0.5) * 0.05)),
        t: Math.round(this.t + tau * T),
      });
    }
    this.t += T + between(r, 80, 320);
    return out;
  }

  /** A tap: a few samples at one place. */
  dot(p: Point): Sample[] {
    const out: Sample[] = [];
    for (let k = 0; k < 3; k++) {
      out.push({
        x: p.x + (this.r() - 0.5) * 0.8,
        y: p.y + (this.r() - 0.5) * 0.8,
        p: 0.4,
        t: this.t + k * 4,
      });
    }
    this.t += 12 + between(this.r, 80, 320);
    return out;
  }
}

// ---------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------

/**
 * Points on an ellipse. `sweep` is in turns: 1 closes, 0.88 stops 12% short, 1.2
 * overshoots. `lumpy` makes the radius wander by that share, as a hand ring does.
 */
export function ellipse(
  r: Rand,
  c: Point,
  rx: number,
  ry: number,
  o: { start?: number; sweep?: number; tilt?: number; ccw?: boolean; lumpy?: number } = {},
): Point[] {
  const start = o.start ?? between(r, 0, TAU);
  const sweep = (o.sweep ?? 1) * TAU * (o.ccw ? -1 : 1);
  const tilt = o.tilt ?? 0;
  const lumpy = o.lumpy ?? 0.04;
  const ph = between(r, 0, TAU);
  const n = Math.max(24, Math.ceil((Math.abs(sweep) * Math.max(rx, ry)) / 3));
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);
  const out: Point[] = [];
  for (let k = 0; k <= n; k++) {
    const a = start + (sweep * k) / n;
    // A ring drawn past one turn comes round a little wider or narrower the second time.
    const grow = 1 + lumpy * Math.sin(2 * a + ph) + 0.03 * Math.max(0, Math.abs((sweep * k) / n) / TAU - 1);
    const x = Math.cos(a) * rx * grow;
    const y = Math.sin(a) * ry * grow;
    out.push({ x: c.x + x * ct - y * st, y: c.y + x * st + y * ct });
  }
  return out;
}

/** A line from a to b that bows sideways by `bow` px at its middle. */
export function line(a: Point, b: Point, bow = 0): Point[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l = Math.hypot(dx, dy) || 1;
  const n = Math.max(2, Math.ceil(l / 4));
  const out: Point[] = [];
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    const off = bow * Math.sin(Math.PI * t);
    out.push({ x: a.x + dx * t + (-dy / l) * off, y: a.y + dy * t + (dx / l) * off });
  }
  return out;
}

/** A rectangle with round corners as one path, starting at a corner, going round once plus `over` turns. */
export function roundRect(
  rect: Rect,
  radius: number,
  o: { startCorner?: number; ccw?: boolean; over?: number } = {},
) {
  const { x, y, w, h } = rect;
  const rad = Math.max(0, Math.min(radius, w / 2, h / 2));
  // Corners clockwise from top left, each as a quarter arc.
  const cs = [
    { c: { x: x + rad, y: y + rad }, a: Math.PI },
    { c: { x: x + w - rad, y: y + rad }, a: -Math.PI / 2 },
    { c: { x: x + w - rad, y: y + h - rad }, a: 0 },
    { c: { x: x + rad, y: y + h - rad }, a: Math.PI / 2 },
  ];
  const ring: Point[] = [];
  for (const k of [0, 1, 2, 3]) {
    const { c, a } = cs[k]!;
    const steps = rad > 1 ? 6 : 1;
    for (let j = 0; j <= steps; j++) {
      const t = a + (Math.PI / 2) * (j / steps);
      ring.push({ x: c.x + Math.cos(t) * rad, y: c.y + Math.sin(t) * rad });
    }
  }
  const start = (o.startCorner ?? 0) * 7;
  const seq = [...ring.slice(start), ...ring.slice(0, start)];
  if (o.ccw) seq.reverse();
  const extra = Math.round(seq.length * (o.over ?? 0));
  return [...seq, ...seq.slice(0, Math.max(1, extra + 1))];
}

/** Catmull-Rom curve through the points. */
export function smooth(pts: Point[], steps = 6): Point[] {
  if (pts.length < 3) return pts.slice();
  const out: Point[] = [];
  for (let k = 0; k + 1 < pts.length; k++) {
    const p0 = pts[Math.max(0, k - 1)]!;
    const p1 = pts[k]!;
    const p2 = pts[k + 1]!;
    const p3 = pts[Math.min(pts.length - 1, k + 2)]!;
    for (let j = 0; j < steps; j++) {
      const t = j / steps;
      const t2 = t * t;
      const t3 = t2 * t;
      out.push({
        x:
          0.5 *
          (2 * p1.x +
            (-p0.x + p2.x) * t +
            (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
            (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
        y:
          0.5 *
          (2 * p1.y +
            (-p0.y + p2.y) * t +
            (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
            (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
      });
    }
  }
  out.push(pts[pts.length - 1]!);
  return out;
}

// ---------------------------------------------------------------------------
// Handwriting
// ---------------------------------------------------------------------------

type Glyph = { w: number; strokes: Point[][] };

const P = (x: number, y: number): Point => ({ x, y });

/** Arc in em units, angles in degrees, y down: 0 is right, 90 is down, -90 is up. */
function arc(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number): Point[] {
  const n = Math.max(6, Math.ceil(Math.abs(a1 - a0) / 15));
  const out: Point[] = [];
  for (let k = 0; k <= n; k++) {
    const a = ((a0 + ((a1 - a0) * k) / n) * Math.PI) / 180;
    out.push(P(cx + Math.cos(a) * rx, cy + Math.sin(a) * ry));
  }
  return out;
}

/**
 * Print letters in em units: baseline at y 0, x-height at -0.5, tall letters to -1,
 * hanging letters to 0.35. Each letter is drawn the way people usually draw it.
 */
const GLYPHS: Record<string, Glyph> = {
  a: { w: 0.55, strokes: [[...arc(0.22, -0.25, 0.2, 0.24, -20, -355), P(0.43, -0.5), P(0.44, 0)]] },
  b: { w: 0.5, strokes: [[P(0.05, -1), P(0.05, 0)], arc(0.25, -0.25, 0.2, 0.25, 180, 540)] },
  c: { w: 0.45, strokes: [arc(0.25, -0.25, 0.21, 0.25, -40, -320)] },
  d: { w: 0.55, strokes: [arc(0.22, -0.25, 0.2, 0.25, -10, -350), [P(0.43, -1), P(0.44, 0)]] },
  e: { w: 0.5, strokes: [[P(0.05, -0.25), ...arc(0.25, -0.25, 0.2, 0.25, 0, -315)]] },
  f: {
    w: 0.4,
    strokes: [
      [...arc(0.32, -0.85, 0.12, 0.12, -20, -180), P(0.2, 0)],
      [P(0.05, -0.5), P(0.38, -0.5)],
    ],
  },
  g: {
    w: 0.5,
    strokes: [
      [
        ...arc(0.22, -0.25, 0.2, 0.24, -10, -350),
        P(0.42, -0.5),
        P(0.42, 0.2),
        ...arc(0.26, 0.2, 0.16, 0.14, 0, 160),
      ],
    ],
  },
  h: {
    w: 0.5,
    strokes: [
      [P(0.05, -1), P(0.05, 0), P(0.05, -0.3), ...arc(0.225, -0.3, 0.175, 0.18, 180, 360), P(0.4, 0)],
    ],
  },
  i: {
    w: 0.25,
    strokes: [
      [P(0.1, -0.5), P(0.1, 0)],
      [P(0.1, -0.76), P(0.11, -0.74)],
    ],
  },
  k: {
    w: 0.45,
    strokes: [
      [P(0.05, -1), P(0.05, 0)],
      [P(0.4, -0.5), P(0.07, -0.22), P(0.42, 0)],
    ],
  },
  l: { w: 0.22, strokes: [[P(0.08, -1), P(0.1, 0)]] },
  m: {
    w: 0.68,
    strokes: [
      [
        P(0.05, -0.5),
        P(0.05, 0),
        P(0.05, -0.32),
        ...arc(0.175, -0.32, 0.125, 0.16, 180, 360),
        P(0.3, 0),
        P(0.3, -0.32),
        ...arc(0.425, -0.32, 0.125, 0.16, 180, 360),
        P(0.55, 0),
      ],
    ],
  },
  n: {
    w: 0.48,
    strokes: [
      [P(0.05, -0.5), P(0.05, 0), P(0.05, -0.32), ...arc(0.2, -0.32, 0.15, 0.16, 180, 360), P(0.35, 0)],
    ],
  },
  o: { w: 0.5, strokes: [arc(0.25, -0.25, 0.21, 0.25, -80, -455)] },
  p: { w: 0.5, strokes: [[P(0.05, -0.5), P(0.05, 0.35)], arc(0.25, -0.25, 0.2, 0.24, 180, 540)] },
  r: {
    w: 0.38,
    strokes: [[P(0.05, -0.5), P(0.05, 0), P(0.05, -0.3), ...arc(0.2, -0.3, 0.15, 0.17, 180, 300)]],
  },
  s: {
    w: 0.45,
    strokes: [
      smooth([
        P(0.4, -0.44),
        P(0.25, -0.5),
        P(0.08, -0.42),
        P(0.13, -0.29),
        P(0.36, -0.2),
        P(0.39, -0.07),
        P(0.22, 0),
        P(0.05, -0.05),
      ]),
    ],
  },
  t: {
    w: 0.36,
    strokes: [
      [P(0.15, -0.85), P(0.15, -0.06), P(0.3, 0)],
      [P(0.02, -0.5), P(0.32, -0.5)],
    ],
  },
  u: {
    w: 0.5,
    strokes: [
      [P(0.05, -0.5), P(0.05, -0.15), ...arc(0.22, -0.15, 0.17, 0.15, 180, 0), P(0.39, -0.5), P(0.41, 0)],
    ],
  },
  v: { w: 0.45, strokes: [[P(0.03, -0.5), P(0.22, 0), P(0.42, -0.5)]] },
  w: { w: 0.62, strokes: [[P(0.03, -0.5), P(0.15, 0), P(0.3, -0.35), P(0.45, 0), P(0.58, -0.5)]] },
  x: {
    w: 0.45,
    strokes: [
      [P(0.05, -0.5), P(0.4, 0)],
      [P(0.4, -0.5), P(0.05, 0)],
    ],
  },
  y: {
    w: 0.45,
    strokes: [
      [P(0.05, -0.5), P(0.22, -0.05)],
      [P(0.42, -0.5), P(0.12, 0.35)],
    ],
  },
  ' ': { w: 0.3, strokes: [] },
};

/** Words the fixtures write. Short requests people jot beside a mark. */
export const WORDS = [
  'blue',
  'red',
  'ok',
  'no',
  'fix',
  'move',
  'big',
  'add',
  'this',
  'bold',
  'logo',
  'here',
  'remove',
  'why',
  'make it red',
  'cards',
  'pricing',
  'smaller',
  'darker',
  'gap',
] as const;

export interface WordOptions {
  /** Left end of the baseline, page px. */
  at: Point;
  /** Px per em. The x-height is half of it. */
  em: number;
  /** Forward lean: x moves by slant times the height above the baseline. */
  slant?: number;
}

/** The strokes of a written word, in page px, before timing. */
export function wordPaths(r: Rand, text: string, o: WordOptions): Point[][] {
  const slant = o.slant ?? 0.15;
  const out: Point[][] = [];
  let x = o.at.x;
  let drift = 0;
  for (const ch of text) {
    const g = GLYPHS[ch];
    if (!g) throw new Error(`no glyph for ${JSON.stringify(ch)}`);
    const scale = o.em * between(r, 0.92, 1.08);
    drift += between(r, -0.03, 0.03) * o.em;
    const nudge = { x: between(r, -0.03, 0.03) * o.em, y: between(r, -0.03, 0.03) * o.em };
    for (const s of g.strokes) {
      out.push(
        s.map((p) => {
          const px = p.x * scale + nudge.x + (r() - 0.5) * 0.04 * o.em;
          const py = p.y * scale + nudge.y + drift + (r() - 0.5) * 0.04 * o.em;
          return { x: x + px - py * slant, y: o.at.y + py };
        }),
      );
    }
    x += (g.w + between(r, 0.04, 0.12)) * o.em;
  }
  return out;
}

/** Write a word with a hand: each stroke at its own speed, small strokes slower. */
export function write(hand: Hand, text: string, o: WordOptions): Sample[][] {
  return wordPaths(hand.r, text, o).map((p) => {
    let len = 0;
    for (let k = 1; k < p.length; k++) len += Math.hypot(p[k]!.x - p[k - 1]!.x, p[k]!.y - p[k - 1]!.y);
    const tiny = len < 2;
    return tiny
      ? hand.dot(p[0]!)
      : hand.stroke(smooth(p, 3), { speed: between(hand.r, 120, 400), wobble: 0.15 });
  });
}

// ---------------------------------------------------------------------------
// Marks
// ---------------------------------------------------------------------------

/** A ring round `target`, with a margin, which may stop short or overshoot. */
export function ringAround(
  hand: Hand,
  target: Rect,
  o: { sweep?: number; margin?: number } = {},
): Sample[][] {
  const r = hand.r;
  const m = o.margin ?? between(r, 1.15, 1.45);
  const rx = (target.w / 2) * m + between(r, 4, 10);
  const ry = (target.h / 2) * m + between(r, 4, 10);
  const c = { x: target.x + target.w / 2 + between(r, -0.05, 0.05) * target.w, y: target.y + target.h / 2 };
  const path = ellipse(r, c, rx, ry, {
    sweep: o.sweep ?? between(r, 0.88, 1.25),
    tilt: between(r, -0.12, 0.12),
    ccw: r() < 0.5,
    lumpy: between(r, 0.01, 0.06),
  });
  return [hand.stroke(path, { wobble: Math.min(3, 0.6 + 0.008 * Math.max(rx, ry)) })];
}

/** A box round `rect` in one stroke or four, with round corners and overshoot. */
export function boxStrokes(hand: Hand, rect: Rect, o: { strokes?: 1 | 4; radius?: number } = {}): Sample[][] {
  const r = hand.r;
  const n = o.strokes ?? (r() < 0.5 ? 1 : 4);
  const short = Math.min(rect.w, rect.h);
  const wob = Math.min(2.5, 0.5 + 0.006 * Math.max(rect.w, rect.h));
  if (n === 1) {
    const radius = o.radius ?? between(r, 0, 0.25) * short;
    const path = roundRect(rect, radius, {
      startCorner: Math.floor(r() * 4),
      ccw: r() < 0.3,
      over: between(r, 0, 0.08),
    });
    return [hand.stroke(path, { wobble: wob })];
  }
  const { x, y, w, h } = rect;
  const ov = () => between(r, -0.02, 0.06) * short;
  const sides: [Point, Point][] = [
    [P(x - ov(), y), P(x + w + ov(), y)],
    [P(x + w, y - ov()), P(x + w, y + h + ov())],
    [P(x + w + ov(), y + h), P(x - ov(), y + h)],
    [P(x, y + h + ov()), P(x, y - ov())],
  ];
  const order = r() < 0.5 ? [0, 1, 2, 3] : [0, 3, 1, 2];
  return order.map((k) => {
    const [a, b] = sides[k]!;
    const flip = r() < 0.25;
    return hand.stroke(line(flip ? b : a, flip ? a : b, between(r, -1.5, 1.5)), { wobble: wob });
  });
}

/**
 * A flat line from x0 to x1 at height y, drifting by `slope` degrees, with a little bow.
 * `aim` is the height of the text the hand aims at: a person looks at the text, so drift
 * and bow stay within part of it however long the line is.
 */
export function flatLine(hand: Hand, x0: number, x1: number, y: number, slope = 0, aim = 0): Sample[][] {
  const r = hand.r;
  let dy = Math.tan((slope * Math.PI) / 180) * (x1 - x0);
  if (aim) dy = Math.sign(dy) * Math.min(Math.abs(dy), 0.35 * aim);
  const ltr = r() < 0.85;
  const a = P(x0, y - dy / 2);
  const b = P(x1, y + dy / 2);
  let bow = between(r, -0.01, 0.01) * (x1 - x0);
  if (aim) bow = Math.sign(bow) * Math.min(Math.abs(bow), 0.1 * aim);
  return [hand.stroke(line(ltr ? a : b, ltr ? b : a, bow), { wobble: between(r, 0.3, 1) })];
}

/** A zig-zag over `rect`: back and forth along it, or up and down across it. */
export function scribbleOver(
  hand: Hand,
  rect: Rect,
  o: { across?: boolean; legs?: number } = {},
): Sample[][] {
  const r = hand.r;
  const pts: Point[] = [];
  if (o.across) {
    const step = between(r, 4, 9);
    const n = Math.max(5, Math.round(rect.w / step));
    for (let k = 0; k <= n; k++) {
      const x = rect.x + (rect.w * k) / n + between(r, -1, 1);
      const top = k % 2 === 0;
      pts.push(P(x, top ? rect.y - between(r, 0, 4) : rect.y + rect.h + between(r, 0, 4)));
    }
  } else {
    const n = o.legs ?? Math.round(between(r, 5, 10));
    for (let k = 0; k <= n; k++) {
      const left = k % 2 === 0;
      const x = left
        ? rect.x - between(r, 0, 0.08) * rect.w
        : rect.x + rect.w * (1 + between(r, -0.05, 0.08));
      pts.push(P(x, rect.y + (rect.h * k) / n + between(r, -2, 2)));
    }
  }
  return [hand.stroke(pts, { speed: between(r, 400, 1100), wobble: 0.6 })];
}

/** An X over a point, `size` px across, drawn in two strokes in any order and direction. */
export function crossAt(hand: Hand, c: Point, size: number): Sample[][] {
  const r = hand.r;
  const half = size / 2;
  const a1 = ((between(r, 35, 55) + between(r, -6, 6)) * Math.PI) / 180;
  const a2 = Math.PI - ((between(r, 35, 55) + between(r, -6, 6)) * Math.PI) / 180;
  const mk = (a: number) => {
    const l = half * between(r, 0.8, 1.2);
    const s = between(r, -0.12, 0.12) * size;
    const ux = Math.cos(a);
    const uy = Math.sin(a);
    const p = P(c.x + ux * (s - l), c.y + uy * (s - l));
    const q = P(c.x + ux * (s + l), c.y + uy * (s + l));
    return r() < 0.5 ? line(p, q, between(r, -1, 1)) : line(q, p, between(r, -1, 1));
  };
  const s1 = mk(a1);
  const s2 = mk(a2);
  const first = r() < 0.5;
  return [hand.stroke(first ? s1 : s2), hand.stroke(first ? s2 : s1)];
}

export type ArrowStyle = 'hook1' | 'hook2' | 'v' | 'three';

/** An arrow from tail to tip, drawn as one stroke (hook1, hook2), two (v) or three (three). */
export function arrowStrokes(hand: Hand, tail: Point, tip: Point, style: ArrowStyle): Sample[][] {
  const r = hand.r;
  const len = Math.hypot(tip.x - tail.x, tip.y - tail.y);
  const bow = between(r, -0.05, 0.05) * len;
  const shaft = line(tail, tip, bow);
  // Direction back along the shaft at the tip.
  const pre = shaft[Math.max(0, shaft.length - 3)]!;
  const back = Math.atan2(pre.y - tip.y, pre.x - tip.x);
  const barb = Math.min(60, Math.max(10, between(r, 0.12, 0.25) * len));
  const spread1 = (between(r, 22, 40) * Math.PI) / 180;
  const spread2 = (between(r, 22, 40) * Math.PI) / 180;
  const b1 = P(tip.x + Math.cos(back + spread1) * barb, tip.y + Math.sin(back + spread1) * barb);
  const b2 = P(
    tip.x + Math.cos(back - spread2) * barb * between(r, 0.8, 1.2),
    tip.y + Math.sin(back - spread2) * barb * between(r, 0.8, 1.2),
  );
  const wob = Math.min(2, 0.4 + 0.004 * len);
  if (style === 'hook1') return [hand.stroke([...shaft, ...line(tip, b1).slice(1)], { wobble: wob })];
  if (style === 'hook2') {
    return [
      hand.stroke(
        [...shaft, ...line(tip, b1).slice(1), ...line(b1, tip).slice(1), ...line(tip, b2).slice(1)],
        { wobble: wob },
      ),
    ];
  }
  const headFirst = r() < 0.2;
  const s = () => hand.stroke(shaft, { wobble: wob });
  if (style === 'v') {
    const v = () => hand.stroke([...line(b1, tip), ...line(tip, b2).slice(1)], { wobble: 0.3 });
    if (headFirst) {
      const h = v();
      return [h, s()];
    }
    const sh = s();
    return [sh, v()];
  }
  const sh = s();
  const inward = r() < 0.5;
  return [
    sh,
    hand.stroke(inward ? line(b1, tip) : line(tip, b1), { wobble: 0.3 }),
    hand.stroke(inward ? line(b2, tip) : line(tip, b2), { wobble: 0.3 }),
  ];
}

/** A tick: a short stroke down, then a long one up. */
export function tickAt(hand: Hand, c: Point, size: number): Sample[][] {
  const r = hand.r;
  const a = P(c.x - size * 0.35, c.y - size * 0.05);
  const b = P(c.x - size * between(r, 0.05, 0.15), c.y + size * 0.35);
  const d = P(c.x + size * 0.5, c.y - size * between(r, 0.45, 0.6));
  return [hand.stroke([...line(a, b), ...line(b, d).slice(1)], { wobble: 0.4 })];
}

// ---------------------------------------------------------------------------
// The fixture set
// ---------------------------------------------------------------------------

/**
 * One test mark. `want` lists the gesture of each part the classifier should return,
 * in order of the parts' first stroke. `fallback` marks a case that is truly ambiguous:
 * the answer must be sketch or handwriting, or a confidence under 0.5.
 */
export interface Fixture {
  name: string;
  family: string;
  want: GestureKind[];
  fallback?: boolean;
  input: ClassifyInput;
}

const input = (strokes: Sample[][], boxes: Rect[], tool: StrokeTool = 'pen'): ClassifyInput => ({
  strokes,
  tool,
  kind: 'ink',
  boxes,
});

/** Place a box somewhere on a long page. */
function spot(r: Rand, w: number, h: number): Rect {
  return { x: between(r, 40, 1200 - Math.min(1100, w)), y: between(r, 120, 3000), w, h };
}

/** A box that holds `b` with room round it, like the section an element sits in. */
const around = (b: Rect, pad: number): Rect => ({
  x: b.x - pad,
  y: b.y - pad,
  w: b.w + 2 * pad,
  h: b.h + 2 * pad,
});

/** Element sizes from a small icon to a whole section. */
function targetSize(r: Rand, k: number): { w: number; h: number } {
  switch (k % 4) {
    case 0:
      return { w: between(r, 12, 22), h: between(r, 12, 22) };
    case 1:
      return { w: between(r, 60, 160), h: between(r, 24, 44) };
    case 2:
      return { w: between(r, 180, 420), h: between(r, 90, 260) };
    default:
      return { w: between(r, 700, 1100), h: between(r, 260, 600) };
  }
}

const hzOf = (r: Rand): number => pick(r, [60, 120, 240, 240]);

function newHand(seed: number): Hand {
  const r = rng(seed);
  return new Hand(r, 1_000_000 + Math.floor(r() * 1e6), { hz: hzOf(r) });
}

type Gen = (seed: number) => Fixture;

/** Every family of fixtures, by name. Each makes one mark per seed. */
export const FAMILIES: Record<string, Gen> = {
  ring(seed) {
    const h = newHand(seed * 101 + 1);
    const size = targetSize(h.r, seed);
    const t = spot(h.r, size.w, size.h);
    return {
      name: `ring/${seed}`,
      family: 'ring',
      want: ['ring'],
      input: input(ringAround(h, t), [t, around(t, 300)]),
    };
  },
  box(seed) {
    const h = newHand(seed * 101 + 2);
    const size = targetSize(h.r, seed);
    const t = spot(h.r, size.w, size.h);
    const pad = Math.max(5, Math.min(t.w, t.h) * between(h.r, 0.08, 0.3));
    const strokes = boxStrokes(h, around(t, pad));
    return { name: `box/${seed}`, family: 'box', want: ['box'], input: input(strokes, [t, around(t, 400)]) };
  },
  frame(seed) {
    const h = newHand(seed * 101 + 3);
    const w = between(h.r, 120, 1000);
    const f = spot(h.r, w, between(h.r, 60, 400));
    const section = around(f, 200);
    const above = { x: f.x, y: f.y - 120, w: f.w, h: 90 };
    const boxes = [section, above];
    if (seed % 3 === 0) {
      // Across three cards: no one element is the target.
      const cw = f.w / 3 - 12;
      for (let k = 0; k < 3; k++) boxes.push({ x: f.x + 6 + k * (cw + 12), y: f.y + 8, w: cw, h: f.h - 16 });
    }
    return { name: `frame/${seed}`, family: 'frame', want: ['frame'], input: input(boxStrokes(h, f), boxes) };
  },
  underline(seed) {
    const h = newHand(seed * 101 + 4);
    const e = spot(h.r, between(h.r, 40, 700), between(h.r, 16, 40));
    const rel = between(h.r, 0.8, 1.2);
    const y = Math.min(e.y + rel * e.h, e.y + e.h + 9);
    const strokes = flatLine(
      h,
      e.x - between(h.r, 0, 8),
      e.x + e.w + between(h.r, -4, 10),
      y,
      between(h.r, -3, 3),
      e.h,
    );
    const para = { x: e.x - 30, y: e.y - 60, w: e.w + 300, h: 200 };
    return {
      name: `underline/${seed}`,
      family: 'underline',
      want: ['underline'],
      input: input(strokes, [e, para]),
    };
  },
  strike(seed) {
    const h = newHand(seed * 101 + 5);
    const e = spot(h.r, between(h.r, 40, 700), between(h.r, 16, 40));
    const y = e.y + between(h.r, 0.4, 0.6) * e.h;
    const strokes = flatLine(
      h,
      e.x - between(h.r, 0, 8),
      e.x + e.w + between(h.r, -4, 10),
      y,
      between(h.r, -2.5, 2.5),
      e.h,
    );
    const para = { x: e.x - 30, y: e.y - 60, w: e.w + 300, h: 200 };
    return { name: `strike/${seed}`, family: 'strike', want: ['strike'], input: input(strokes, [e, para]) };
  },
  scribble(seed) {
    const h = newHand(seed * 101 + 6);
    const e = spot(h.r, between(h.r, 50, 320), between(h.r, 16, 40));
    const strokes = scribbleOver(h, e, { across: seed % 3 === 0 });
    const para = { x: e.x - 30, y: e.y - 60, w: e.w + 300, h: 200 };
    return {
      name: `scribble/${seed}`,
      family: 'scribble',
      want: ['scribble'],
      input: input(strokes, [e, para]),
    };
  },
  cross(seed) {
    const h = newHand(seed * 101 + 7);
    const size = seed % 4 === 0 ? between(h.r, 14, 26) : between(h.r, 30, 420);
    const e = spot(h.r, size * between(h.r, 0.8, 1.3), size * between(h.r, 0.7, 1.1));
    const strokes = crossAt(h, { x: e.x + e.w / 2, y: e.y + e.h / 2 }, size);
    return {
      name: `cross/${seed}`,
      family: 'cross',
      want: ['cross'],
      input: input(strokes, [e, around(e, 300)]),
    };
  },
  arrow(seed) {
    const h = newHand(seed * 101 + 8);
    const len = seed % 5 === 0 ? between(h.r, 600, 900) : between(h.r, 60, 450);
    const a = between(h.r, 0, TAU);
    const tail = { x: between(h.r, 300, 900), y: between(h.r, 300, 2500) };
    const tip = { x: tail.x + Math.cos(a) * len, y: tail.y + Math.sin(a) * len };
    const style = (['hook1', 'hook2', 'v', 'three'] as const)[seed % 4]!;
    const boxes = [
      { x: tip.x - 40, y: tip.y - 15, w: 80, h: 30 },
      { x: tail.x - 30, y: tail.y - 12, w: 60, h: 24 },
    ];
    return {
      name: `arrow-${style}/${seed}`,
      family: 'arrow',
      want: ['arrow'],
      input: input(arrowStrokes(h, tail, tip, style), boxes),
    };
  },
  highlight(seed) {
    const h = newHand(seed * 101 + 9);
    const e = spot(h.r, between(h.r, 40, 500), between(h.r, 16, 30));
    const strokes = seed % 2 ? flatLine(h, e.x, e.x + e.w, e.y + e.h / 2) : ringAround(h, e);
    return {
      name: `highlight/${seed}`,
      family: 'highlight',
      want: ['highlight'],
      input: input(strokes, [e], 'hi'),
    };
  },
  handwriting(seed) {
    const h = newHand(seed * 101 + 10);
    const word = pick(h.r, WORDS);
    const em = between(h.r, 16, 72);
    const at = { x: between(h.r, 40, 900), y: between(h.r, 200, 3000) };
    const strokes = write(h, word, { at, em, slant: between(h.r, -0.1, 0.35) });
    const boxes = seed % 2 ? [{ x: at.x - 400, y: at.y - 300, w: 1400, h: 700 }] : [];
    return {
      name: `handwriting:${word}/${seed}`,
      family: 'handwriting',
      want: ['handwriting'],
      input: input(strokes, boxes),
    };
  },
  cursive(seed) {
    const h = newHand(seed * 101 + 11);
    const samples = cursive(Math.round(between(h.r, 300, 700)), {
      x: between(h.r, 40, 900),
      y: between(h.r, 200, 3000),
      size: between(h.r, 10, 40),
      seed,
    });
    return { name: `cursive/${seed}`, family: 'cursive', want: ['handwriting'], input: input([samples], []) };
  },
  'ring+word'(seed) {
    const h = newHand(seed * 101 + 12);
    const t = spot(h.r, between(h.r, 60, 240), between(h.r, 24, 60));
    const ring = ringAround(h, t);
    h.pause(between(h.r, 150, 900));
    const word = pick(
      h.r,
      ['blue', 'red', 'bold', 'bigger', 'fix'].filter((w) => [...w].every((c) => GLYPHS[c])),
    );
    const em = between(h.r, 18, 40);
    const at = { x: t.x + t.w * 1.3 + between(h.r, 15, 40), y: t.y + t.h / 2 + em * 0.25 };
    const strokes = [...ring, ...write(h, word, { at, em })];
    return {
      name: `ring+word:${word}/${seed}`,
      family: 'ring+word',
      want: ['ring', 'handwriting'],
      input: input(strokes, [t, around(t, 300)]),
    };
  },
  'frame+word'(seed) {
    const h = newHand(seed * 101 + 13);
    const f = spot(h.r, between(h.r, 300, 900), between(h.r, 150, 400));
    const box = boxStrokes(h, f);
    const word = pick(h.r, ['pricing', 'cards', 'add', 'logo here']);
    const em = between(h.r, 24, 48);
    const at = { x: f.x + between(h.r, 20, 60), y: f.y + f.h / 2 };
    const strokes = [...box, ...write(h, word, { at, em })];
    return {
      name: `frame+word:${word}/${seed}`,
      family: 'frame+word',
      want: ['frame', 'handwriting'],
      input: input(strokes, [around(f, 200)]),
    };
  },
  // Truly ambiguous marks: the answer must not be a confident shape.
  'letter-o'(seed) {
    const h = newHand(seed * 101 + 20);
    const em = between(h.r, 16, 48);
    const at = { x: between(h.r, 40, 900), y: between(h.r, 200, 3000) };
    const boxes = seed % 2 ? [{ x: at.x - 400, y: at.y - 300, w: 1400, h: 700 }] : [];
    return {
      name: `letter-o/${seed}`,
      family: 'letter-o',
      want: ['sketch'],
      fallback: true,
      input: input(write(h, 'o', { at, em }), boxes),
    };
  },
  'letter-x'(seed) {
    const h = newHand(seed * 101 + 21);
    const em = between(h.r, 16, 48);
    const at = { x: between(h.r, 40, 900), y: between(h.r, 200, 3000) };
    const boxes = seed % 2 ? [{ x: at.x - 400, y: at.y - 300, w: 1400, h: 700 }] : [];
    return {
      name: `letter-x/${seed}`,
      family: 'letter-x',
      want: ['sketch'],
      fallback: true,
      input: input(write(h, 'x', { at, em }), boxes),
    };
  },
  plus(seed) {
    const h = newHand(seed * 101 + 22);
    const s = between(h.r, 12, 80);
    const c = { x: between(h.r, 100, 900), y: between(h.r, 200, 3000) };
    const strokes = [
      h.stroke(
        line(
          { x: c.x - s / 2, y: c.y + between(h.r, -2, 2) },
          { x: c.x + s / 2, y: c.y + between(h.r, -2, 2) },
        ),
      ),
      h.stroke(
        line(
          { x: c.x + between(h.r, -2, 2), y: c.y - s / 2 },
          { x: c.x + between(h.r, -2, 2), y: c.y + s / 2 },
        ),
      ),
    ];
    return {
      name: `plus/${seed}`,
      family: 'plus',
      want: ['sketch'],
      fallback: true,
      input: input(strokes, []),
    };
  },
  tick(seed) {
    const h = newHand(seed * 101 + 23);
    const c = { x: between(h.r, 100, 900), y: between(h.r, 200, 3000) };
    const strokes = tickAt(h, c, between(h.r, 12, 90));
    return {
      name: `tick/${seed}`,
      family: 'tick',
      want: ['sketch'],
      fallback: true,
      input: input(strokes, []),
    };
  },
  dot(seed) {
    const h = newHand(seed * 101 + 24);
    const c = { x: between(h.r, 100, 900), y: between(h.r, 200, 3000) };
    return {
      name: `dot/${seed}`,
      family: 'dot',
      want: ['sketch'],
      fallback: true,
      input: input([h.dot(c)], []),
    };
  },
  dash(seed) {
    const h = newHand(seed * 101 + 25);
    const x = between(h.r, 100, 900);
    const y = between(h.r, 200, 3000);
    // A short dash anywhere, or a long flat line with no element to tell underline from strike.
    const w = seed % 2 ? between(h.r, 6, 14) : between(h.r, 40, 400);
    return {
      name: `dash/${seed}`,
      family: 'dash',
      want: ['sketch'],
      fallback: true,
      input: input(flatLine(h, x, x + w, y, between(h.r, -3, 3)), []),
    };
  },
  arc(seed) {
    const h = newHand(seed * 101 + 26);
    const c = { x: between(h.r, 200, 900), y: between(h.r, 200, 3000) };
    const rr = between(h.r, 20, 200);
    // Round arcs only: a long thin arc open at its narrow end reads as a ring as often as not.
    const path = ellipse(h.r, c, rr, rr * between(h.r, 0.75, 1), { sweep: between(h.r, 0.45, 0.65) });
    return {
      name: `arc/${seed}`,
      family: 'arc',
      want: ['sketch'],
      fallback: true,
      input: input([h.stroke(path)], []),
    };
  },
};

/** `n` seeded marks of every family. */
export function fixtureSet(n = 40): Fixture[] {
  const out: Fixture[] = [];
  for (const gen of Object.values(FAMILIES)) for (let s = 1; s <= n; s++) out.push(gen(s));
  return out;
}
