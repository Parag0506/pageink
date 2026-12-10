/**
 * Names the gesture of one note: a ring, an underline, an arrow, handwriting and so on.
 * Pure: it takes strokes in page px and element boxes the caller found, and touches no
 * DOM. Deterministic: the same input gives the same answer.
 *
 * The rules run in a fixed order and the first one that fires wins. Its name goes into
 * `gesture.rule`, so every answer can be traced to one function here.
 *
 *  1 textmark:<style>     a text mark note: underline, strike or highlight
 *  2 tool:hi              the highlighter: highlight
 *  3 cross:two-lines      two straight lines crossing near their middles: cross
 *    cross:diagonals      the same, corner to corner over a wide block, so the angle is flat
 *  4 scribble:turns       one or two strokes going back and forth over something: scribble
 *  5 arrow:head-strokes   a long stroke plus one or two short head strokes at one end: arrow
 *  6 arrow:hook           one stroke whose end turns back into a head: arrow
 *  7 closed:box           a closed shape with square corners: box (round one element) or frame
 *  8 closed:ring          a closed shape otherwise: ring
 *  9 line:under           a flat straight line low on a line sized element or just below it
 * 10 line:through         a flat straight line through the middle of a line sized element
 * 11 line:arrowless       a straight line that is not flat: arrow, low confidence
 *  S split                a shape and writing in one note come back as two parts
 * 12 writing:shape        strokes laid out like words: handwriting
 * 13 fallback:<why>       anything else: sketch. The picture carries the meaning.
 *
 * Rule 13 says why it was reached: fallback:dot (a tap), fallback:small-loop (a closed
 * loop too small to be a ring round nothing, like the letter o), fallback:small-cross
 * (two crossing lines too small to be a cross over nothing, like the letter x),
 * fallback:plus (a + sign, which may mean "add" as much as "remove") and
 * fallback:sketch. A wrong confident label is worse than "sketch", so when two readings
 * are both likely the rules fall through to here.
 */
import { simplify } from '../strokes/simplify';
import type { MarkStyle, Point, Rect, Sample } from '../types';
import type { ClassifyInput, ClassifyNote, GestureKind, MarkGesture, MarkPart } from './types';

// ---------------------------------------------------------------------------
// Thresholds. Page px are CSS pixels. Ratios have no unit.
// ---------------------------------------------------------------------------

/** Points per stroke after even resampling. Keeps box corners and arrow barbs, and stays fast. */
export const RESAMPLE_POINTS = 128;
/** A whole note whose longest side is below this many px is a tap, not a shape. */
export const DOT_PX = 4;

/** Path simplification tolerance as a share of the stroke's box diagonal (design value). */
export const SIMPLIFY_EPS = 0.03;
/** Lower bound of that tolerance in px, so pen sensor noise never counts as a turn. */
export const SIMPLIFY_MIN_PX = 1.5;
/** A first or last simplified leg shorter than this share of the diagonal is a pen flick and is ignored. */
export const FLICK_SHARE = 0.05;
/** Two inner vertices closer than this share of the diagonal are one corner cut in two... */
export const JOIN_SHARE = 0.04;
/** ...or closer than this many sample gaps, for a mouse that samples sparsely. */
export const JOIN_SAMPLES = 1.5;
/** A turn sharper than this many degrees is a reversal (zig-zag, arrow barb). */
export const TURN_DEG = 120;

/** chord / length above this is a straight stroke. A hand line with wobble keeps about 0.97. */
export const STRAIGHT = 0.92;
/** A short stroke counts as straight when its path is at most this many px longer than its chord. */
export const STRAIGHT_SLACK_PX = 3;
/** A straight line within this many degrees of level is flat. */
export const FLAT_DEG = 15;
/** Shortest line in px that can be an underline or strike. Shorter is a dash or a hyphen. */
export const LINE_MIN_PX = 16;

/**
 * Closed shapes. Points are measured in the shape's box scaled to a unit square, so a
 * long thin ring round a line of text counts the same as a round one.
 * CLOSED_COVER: share of the 36 directions round the centre that the ink reaches. 0.75 is
 * 270 degrees, so a ring that stops short still closes. A "C" is caught by CLOSE_GAP.
 */
export const CLOSED_COVER = 0.75;
/** The same for a shape of several strokes, which has no CLOSE_GAP check: three sides of a box reach 0.8. */
export const CLOSED_COVER_STROKES = 0.85;
/** Share of the ink that lies on the outer part of the box. Writing fills the middle, a ring does not. */
export const CLOSED_HOLLOW = 0.85;
/** "Outer part" for CLOSED_HOLLOW: at least this far from the centre, in unit box terms (max of |u|, |v|). */
export const HOLLOW_R = 0.6;
/** One stroke must also go at least this many degrees round the shape's centre. A line goes 180 at most. */
export const CLOSED_WIND = 270;
/**
 * One stroke closes when its end comes back to its first third, or its start to its last
 * third, within this share of the stroke's length. A round ring stopping 20% short is at
 * 0.23, a "C" of 250 degrees at 0.37. Measuring to a third of the path, not to the start,
 * lets a ring that overshoots close too.
 */
export const CLOSE_GAP = 0.25;
/** Short side over long side of a closed shape is at least this. Thinner is a line with wobble. */
export const CLOSED_MIN_ASPECT = 0.06;
/** Short side of a closed shape is at least this many px. */
export const CLOSED_MIN_PX = 6;
/** A shape whose spread along its long axis is at least this many times the other is measured along that axis. */
export const LEVEL_RATIO = 2;
/** At most this many strokes make one closed shape (a box drawn side by side). */
export const CLOSED_MAX_STROKES = 4;

/**
 * Box corners. The design counted corners on the simplified path, but a box with round
 * corners has none and a ring drawn with a wobble has several. So rule 7 measures the mean
 * distance from each corner of the shape's box to the ink, as a share of the short side.
 * An ellipse is 0.21 or more. A box with corners rounded to 30% of its short side is 0.12.
 * So under 0.14 is a box.
 */
export const BOX_CORNER = 0.14;
/** A corner value within this of BOX_CORNER is a near call between box and ring. */
export const BOX_CORNER_NEAR = 0.03;
/** Under this many px on its long side, box or ring is a near call: a small hand box has round corners. */
export const BOX_RING_SMALL = 40;
/** An element counts as inside a shape when at least this share of it is inside. */
export const INSIDE_SHARE = 0.8;
/**
 * A box is round one element when that element is the only top level element inside and
 * covers at least this share of the shape. A hand box leaves a margin round a button, so
 * 0.25 and not more. Anything else is a frame: a new region, or one across several blocks.
 */
export const BOX_FIT_SHAPE = 0.25;
/** A second element inside covering at least this share of the shape makes it a frame across blocks. */
export const FRAME_SECOND = 0.1;
/** A closed loop with nothing inside needs a long side of at least this many px to be a ring. The letter o is smaller. */
export const RING_BARE_MIN = 28;
/** An element inside a small loop must cover at least this share of it to count as its target. */
export const RING_TARGET_MIN = 0.04;

/** Cross lines meet inside the middle of each: from this share to 1 minus it (design: middle 60%). */
export const CROSS_MID = 0.2;
/** Angle between the two lines of a cross: 50 to 130 degrees (design value), so the acute angle is at least 50. */
export const CROSS_ANGLE_MIN = 50;
/** The longer line is at most this many times the shorter one. */
export const CROSS_LEN_RATIO = 2;
/**
 * A cross over a wide block is drawn corner to corner, so its lines meet at a smaller angle.
 * Two lines that are the diagonals of their shared box (each spans DIAG_SPAN of its width and
 * height, with opposite slopes) are a cross down to this acute angle.
 */
export const CROSS_DIAG_MIN = 15;
/** Share of the shared box's width and height each diagonal of a flat cross spans. */
export const DIAG_SPAN = 0.75;
/** A cross with a long side under this many px over no element is ambiguous with the letter x. */
export const CROSS_MIN_PX = 28;
/** An element under a small cross may be at most this many times the cross's area, or it is the page around it. */
export const CROSS_BOX_MAX = 25;
/** One line within this many degrees of level and the other of upright is a + sign. */
export const PLUS_DEG = 20;

/** A scribble turns back at least this many times (design value). */
export const SCRIBBLE_TURNS = 4;
/** Box height under this share of its width: a flat scribble along a line of text (design value). */
export const SCRIBBLE_FLAT = 0.6;
/** A scribble's legs run across at least this share of the shape before turning back. */
export const SCRIBBLE_LEG = 0.5;
/** An up and down scribble moves along by at most this share of its height per turn. Cursive loops move about 1.4. */
export const SCRIBBLE_STEP = 0.6;
/** An element covering this share of the scribble's box is the thing scribbled over. */
export const SCRIBBLE_OVER = 0.6;

/** Shortest arrow shaft in px. */
export const ARROW_MIN_PX = 24;
/** A shaft keeps chord / length above this. A gentle curve passes, a loop does not. */
export const SHAFT_STRAIGHT = 0.7;
/**
 * A head stroke spans at most this share of the shaft. The design said 30% of the length,
 * but a V head drawn in one stroke is two barbs long, so the rule measures its span.
 */
export const HEAD_SHARE = 0.4;
/** And its path is at most this share of the shaft: two barbs of 40% each. */
export const HEAD_PATH_SHARE = 0.8;
/** A head stroke reaches the shaft's end within this many px (design value)... */
export const HEAD_REACH_PX = 20;
/** ...or within this share of the shaft, for big arrows drawn with big gaps. */
export const HEAD_REACH_SHARE = 0.08;
/** Smallest head in px. */
export const HEAD_MIN_PX = 4;
/** A head points back along the shaft: the head's middle is within this many degrees of the way back. */
export const HEAD_ANGLE_MAX = 75;
/** A head spreads off the shaft line by at least this share of its own size. A stroke along the shaft is not a head. */
export const HEAD_SPREAD = 0.25;
/** The way back along the shaft is measured to the point this share of the shaft before the tip. */
export const HEAD_BACK_AT = 0.15;
/** In a one stroke arrow, the shaft before the first reversal is at least this share of the whole path. */
export const HOOK_SHAFT_SHARE = 0.45;
/** In a one stroke arrow, the head stays within this share of the shaft from the tip. */
export const HOOK_REACH = 0.45;
/** A slanted straight line shorter than this many px is a slash, not an arrow. */
export const ARROWLESS_MIN_PX = 30;

/**
 * An underline lies in this bottom share of an element's height, or just below it. In a
 * line box the baseline sits about 80% down and the middle of small letters about 60%
 * down, so the design's first guess of 35% took strikes through small letters for
 * underlines.
 */
export const UNDER_BAND = 0.28;
/** "Just below": up to this many px under the element (design value). */
export const UNDER_BELOW_PX = 12;
/** A strike lies between these shares of an element's height (design: 30 to 70%, now up to the underline band). */
export const THROUGH_LO = 0.3;
export const THROUGH_HI = 1 - UNDER_BAND;
/** An element taller than this many px is not a line of text, so a line's place on it says nothing. */
export const LINE_BOX_MAX_H = 64;
/** The line and the element overlap along x by at least this share of the shorter of the two. */
export const LINE_OVERLAP = 0.5;
/**
 * A long hand line bows and drifts across a band edge, so a band wins when at least this
 * share of the line lies in it...
 */
export const LINE_SHARE = 0.5;
/** ...and it is a near call when less than this share does. */
export const LINE_SURE = 0.7;

/** Writing: at least this many strokes, or one stroke with WRITING_TURNS reversals or WRITING_CURL turning. */
export const WRITING_STROKES = 3;
export const WRITING_TURNS = 3;
/** Total turning in degrees of one cursive stroke: a loop and a half. A ring turns about 360, cursive loops much more. */
export const WRITING_CURL = 540;
/**
 * One line of writing is at most this many px tall. The design said 90, but a word written
 * large with a mouse (letters 36 px high, with tall and hanging letters) is near 95.
 */
export const LINE_H_MAX = 120;
/**
 * Width at least this many times the height of one line. The design said 1.2, but short
 * words with a tall and a hanging letter ("big") are near 1.0, so 0.8.
 */
export const WRITING_ASPECT = 0.8;
/** Two strokes side by side overlap along x by at most this share of the narrower one. */
export const SIDE_BY_SIDE = 0.5;
/** Writing encloses no element covering at least this share of its box. */
export const WRITING_ENCLOSE = 0.1;

/** Each shape stroke of a split is at least this many times the middle size of the other strokes. */
export const SPLIT_SIZE = 2.5;
/** The shape strokes of a split must pass a shape rule with at least this confidence. A slanted line (0.4) does not. */
export const SPLIT_MIN_CONF = 0.5;

/** Confidence by rule family (design values), and what a near call takes off. */
export const CONF_HIGH = 0.9;
export const CONF_SHAPE = 0.75;
export const CONF_WRITING = 0.6;
export const CONF_ARROWLESS = 0.4;
export const CONF_FALLBACK = 0.3;
export const NEAR_PENALTY = 0.2;
/** A measure within this share of its threshold is a near call. */
export const NEAR_BAND = 0.1;

// ---------------------------------------------------------------------------
// Measures of one stroke
// ---------------------------------------------------------------------------

/** A vertex of the simplified path and its arc position along the stroke. */
interface Vtx {
  x: number;
  y: number;
  s: number;
}

interface Feat {
  /** Index in ClassifyInput.strokes. */
  i: number;
  raw: Sample[];
  /** Cumulative path length at each raw sample. */
  cum: number[];
  /** Evenly spaced points along the path. */
  pts: Point[];
  /** Simplified path, pen flicks at the ends taken off. */
  simp: Vtx[];
  box: Rect;
  long: number;
  diag: number;
  len: number;
  chord: number;
  /** chord / len. 1 for a dot. */
  straight: number;
  /** Chord angle in degrees, 0 to 180. 0 and 180 are level. */
  angle: number;
  turns: number;
  /** Signed total turning, degrees. */
  wind: number;
  /** Total absolute turning, degrees. */
  curl: number;
}

// Math.hypot is several times slower than this in current engines, and dist is the hot path.
const dist = (a: Point, b: Point): number => {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
};

function boxOf(pts: readonly Point[]): Rect {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const p of pts) {
    if (p.x < x0) x0 = p.x;
    if (p.y < y0) y0 = p.y;
    if (p.x > x1) x1 = p.x;
    if (p.y > y1) y1 = p.y;
  }
  if (x0 > x1) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function unionBox(rs: readonly Rect[]): Rect {
  let x0 = Number.POSITIVE_INFINITY;
  let y0 = Number.POSITIVE_INFINITY;
  let x1 = Number.NEGATIVE_INFINITY;
  let y1 = Number.NEGATIVE_INFINITY;
  for (const r of rs) {
    x0 = Math.min(x0, r.x);
    y0 = Math.min(y0, r.y);
    x1 = Math.max(x1, r.x + r.w);
    y1 = Math.max(y1, r.y + r.h);
  }
  if (x0 > x1) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

const area = (r: Rect): number => Math.max(0, r.w) * Math.max(0, r.h);

/** The area two boxes share. place/geom overlapArea is the same, but importing it here grew the split view's shared chunk. */
export function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** Turn at b between a->b and b->c, degrees. 0 is straight on, 180 a full reversal. */
function turnDeg(a: Point, b: Point, c: Point): number {
  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const vx = c.x - b.x;
  const vy = c.y - b.y;
  return Math.abs((Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy) * 180) / Math.PI);
}

function signedTurn(a: Point, b: Point, c: Point): number {
  const ux = b.x - a.x;
  const uy = b.y - a.y;
  const vx = c.x - b.x;
  const vy = c.y - b.y;
  return (Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy) * 180) / Math.PI;
}

/** Angle between two direction vectors, degrees, 0 to 180. */
function between(ax: number, ay: number, bx: number, by: number): number {
  const la = Math.hypot(ax, ay);
  const lb = Math.hypot(bx, by);
  if (!la || !lb) return 0;
  const c = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb)));
  return (Math.acos(c) * 180) / Math.PI;
}

/** Point at arc length s along the raw samples. */
function at(f: Feat, s: number): Point {
  const { raw, cum } = f;
  if (s <= 0) return raw[0]!;
  if (s >= f.len) return raw[raw.length - 1]!;
  let lo = 0;
  let hi = cum.length - 1;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (cum[m]! < s) lo = m;
    else hi = m;
  }
  const a = raw[lo]!;
  const b = raw[hi]!;
  const d = cum[hi]! - cum[lo]!;
  const t = d ? (s - cum[lo]!) / d : 0;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function feat(raw: Sample[], i: number): Feat {
  const cum: number[] = new Array(raw.length);
  let len = 0;
  for (let k = 0; k < raw.length; k++) {
    if (k) len += dist(raw[k - 1]!, raw[k]!);
    cum[k] = len;
  }
  const box = boxOf(raw);
  const diag = Math.hypot(box.w, box.h);
  const f: Feat = {
    i,
    raw,
    cum,
    pts: [],
    simp: [],
    box,
    long: Math.max(box.w, box.h),
    diag,
    len,
    chord: 0,
    straight: 1,
    angle: 0,
    turns: 0,
    wind: 0,
    curl: 0,
  };
  if (!raw.length) return f;
  const a = raw[0]!;
  const b = raw[raw.length - 1]!;
  f.chord = dist(a, b);
  f.straight = len > 0 ? f.chord / len : 1;
  const ang = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  f.angle = ((ang % 180) + 180) % 180;

  const n = len > 0 ? Math.min(RESAMPLE_POINTS, Math.max(2, Math.ceil(len))) : 1;
  for (let k = 0; k < n; k++) f.pts.push(at(f, n > 1 ? (len * k) / (n - 1) : 0));

  // The simplified path, with each vertex's arc position. simplify keeps samples in order,
  // so one pass finds them.
  let at0 = 0;
  let simp: Vtx[] = simplify(raw, Math.max(SIMPLIFY_MIN_PX, SIMPLIFY_EPS * diag), 0).map((p) => {
    while (at0 < raw.length - 1 && raw[at0] !== p) at0++;
    return { x: p.x, y: p.y, s: cum[at0]! };
  });
  const flick = Math.max(SIMPLIFY_MIN_PX, FLICK_SHARE * diag);
  while (simp.length > 2 && dist(simp[0]!, simp[1]!) < flick) simp = simp.slice(1);
  while (simp.length > 2 && dist(simp[simp.length - 1]!, simp[simp.length - 2]!) < flick)
    simp = simp.slice(0, -1);
  // Sparse samples cut a sharp corner into two vertices that each turn half as much. Join
  // two inner vertices that are closer than a couple of samples.
  const spacing = raw.length > 1 ? len / (raw.length - 1) : 0;
  const join = Math.max(SIMPLIFY_MIN_PX, JOIN_SHARE * diag, JOIN_SAMPLES * spacing);
  for (let k = 1; k + 2 < simp.length; ) {
    const a = simp[k]!;
    const b = simp[k + 1]!;
    if (dist(a, b) < join) {
      simp = [
        ...simp.slice(0, k),
        { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, s: (a.s + b.s) / 2 },
        ...simp.slice(k + 2),
      ];
    } else k++;
  }
  f.simp = simp;
  for (let k = 1; k + 1 < simp.length; k++) {
    const d = turnDeg(simp[k - 1]!, simp[k]!, simp[k + 1]!);
    if (d > TURN_DEG) f.turns++;
    f.curl += d;
    f.wind += signedTurn(simp[k - 1]!, simp[k]!, simp[k + 1]!);
  }
  return f;
}

/** True for a straight stroke. A short stroke may bend by STRAIGHT_SLACK_PX of sensor noise. */
const isStraight = (f: Feat): boolean => f.straight >= STRAIGHT || f.len - f.chord <= STRAIGHT_SLACK_PX;

/** Value at share q of a sorted list. */
function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const k = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))));
  return sorted[k]!;
}

/** Box of the points without the outer 2% on each side, so a stray tail does not stretch it. */
function trimmedBox(pts: Point[]): Rect {
  // Typed arrays sort numbers without a compare callback, which is much faster.
  const xs = new Float64Array(pts.length);
  const ys = new Float64Array(pts.length);
  for (let k = 0; k < pts.length; k++) {
    xs[k] = pts[k]!.x;
    ys[k] = pts[k]!.y;
  }
  xs.sort();
  ys.sort();
  const q = (a: Float64Array, f: number) =>
    a[Math.min(a.length - 1, Math.max(0, Math.round(f * (a.length - 1))))] ?? 0;
  const x0 = q(xs, 0.02);
  const y0 = q(ys, 0.02);
  return { x: x0, y: y0, w: q(xs, 0.98) - x0, h: q(ys, 0.98) - y0 };
}

const near = (v: number, threshold: number): boolean =>
  Math.abs(v - threshold) <= Math.abs(threshold) * NEAR_BAND;

function gesture(kind: GestureKind, confidence: number, rule: string, nearCall = false): MarkGesture {
  const c = Math.max(0.05, confidence - (nearCall ? NEAR_PENALTY : 0));
  return { kind, confidence: Math.round(c * 100) / 100, rule };
}

// ---------------------------------------------------------------------------
// Closed shapes (rules 7 and 8)
// ---------------------------------------------------------------------------

interface Closed {
  ok: boolean;
  box: Rect;
  cover: number;
  hollow: number;
  corner: number;
}

/**
 * The points turned so the shape's long axis is level, when it has one. A thin ring drawn
 * a little tilted round a line of text fills the middle of its upright box, but not of its
 * own. A shape about as wide as tall keeps the page axes, so a square box keeps its corners.
 */
function levelled(pts: Point[]): Point[] {
  const n = pts.length;
  if (n < 3) return pts;
  let mx = 0;
  let my = 0;
  for (const p of pts) {
    mx += p.x;
    my += p.y;
  }
  mx /= n;
  my /= n;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of pts) {
    const dx = p.x - mx;
    const dy = p.y - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const tr = sxx + syy;
  const det = sxx * syy - sxy * sxy;
  const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  const l1 = tr / 2 + disc;
  const l2 = tr / 2 - disc;
  if (l2 <= 0 || l1 / l2 < LEVEL_RATIO) return pts;
  const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const c = Math.cos(-th);
  const sn = Math.sin(-th);
  return pts.map((p) => ({
    x: mx + (p.x - mx) * c - (p.y - my) * sn,
    y: my + (p.x - mx) * sn + (p.y - my) * c,
  }));
}

/**
 * closedShape results by stroke set, for one call of classifyNote: the split tries the same
 * sets more than once. classifyNote empties it first, so no answer depends on an earlier call.
 */
let closedCache = new Map<string, Closed>();

function closedShape(fs: Feat[]): Closed {
  const key = fs
    .map((f) => f.i)
    .sort((a, b) => a - b)
    .join(',');
  let c = closedCache.get(key);
  if (!c) {
    c = measureClosed(fs);
    closedCache.set(key, c);
  }
  return c;
}

function measureClosed(fs: Feat[]): Closed {
  if (!fs.length || fs.length > CLOSED_MAX_STROKES) {
    return { ok: false, box: { x: 0, y: 0, w: 0, h: 0 }, cover: 0, hollow: 0, corner: 1 };
  }
  const page = fs.flatMap((f) => f.pts);
  const pts = levelled(page);
  const box = trimmedBox(pts);
  const out: Closed = { ok: false, box: trimmedBox(page), cover: 0, hollow: 0, corner: 1 };
  const long = Math.max(box.w, box.h);
  const short = Math.min(box.w, box.h);
  if (short < CLOSED_MIN_PX) return out;
  if (short < CLOSED_MIN_ASPECT * long) return out;
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const hw = box.w / 2;
  const hh = box.h / 2;
  const sectors = new Uint8Array(36);
  let outer = 0;
  for (const p of pts) {
    const u = (p.x - cx) / hw;
    const v = (p.y - cy) / hh;
    const r = Math.max(Math.abs(u), Math.abs(v));
    if (r >= HOLLOW_R) outer++;
    if (r >= 0.5) sectors[Math.min(35, Math.floor(((Math.atan2(v, u) + Math.PI) / (2 * Math.PI)) * 36))] = 1;
  }
  let covered = 0;
  for (const s of sectors) covered += s;
  out.cover = covered / 36;
  out.hollow = pts.length ? outer / pts.length : 0;
  // Mean distance from each corner of the box to the nearest ink, over the short side.
  const corners = [
    { x: box.x, y: box.y },
    { x: box.x + box.w, y: box.y },
    { x: box.x, y: box.y + box.h },
    { x: box.x + box.w, y: box.y + box.h },
  ];
  let sum = 0;
  for (const c of corners) {
    let best = Number.POSITIVE_INFINITY;
    for (const p of pts) best = Math.min(best, dist(c, p));
    sum += best;
  }
  out.corner = sum / 4 / short;
  // One stroke must go round the centre. Lines and zig-zags sweep back and forth.
  let sweep = 0;
  if (fs.length === 1) {
    let prev: number | null = null;
    for (const p of pts) {
      const a = Math.atan2((p.y - cy) / hh, (p.x - cx) / hw);
      if (prev !== null) {
        let d = a - prev;
        if (d > Math.PI) d -= 2 * Math.PI;
        if (d < -Math.PI) d += 2 * Math.PI;
        sweep += d;
      }
      prev = a;
    }
  }
  const wound =
    fs.length > 1 ||
    ((Math.abs(sweep) * 180) / Math.PI >= CLOSED_WIND && endGap(pts, fs[0]!.len) <= CLOSE_GAP);
  out.ok =
    wound &&
    out.cover >= (fs.length > 1 ? CLOSED_COVER_STROKES : CLOSED_COVER) &&
    out.hollow >= CLOSED_HOLLOW;
  return out;
}

/** How far a stroke's ends are from coming back to its other end, as a share of `len`. */
function endGap(p: Point[], len: number): number {
  const n = p.length;
  if (n < 3 || !len) return 1;
  const third = Math.max(1, Math.floor(n / 3));
  let d = Number.POSITIVE_INFINITY;
  for (let k = 0; k < third; k++) d = Math.min(d, dist(p[n - 1]!, p[k]!));
  for (let k = n - third; k < n; k++) d = Math.min(d, dist(p[0]!, p[k]!));
  return d / len;
}

/** Elements that are inside a shape (INSIDE_SHARE of them), with the share of the shape each covers. */
function insideOf(shape: Rect, boxes: readonly Rect[]): { box: Rect; cover: number }[] {
  const sa = area(shape);
  const out: { box: Rect; cover: number }[] = [];
  if (!sa) return out;
  for (const b of boxes) {
    const ba = area(b);
    if (!ba) continue;
    const o = overlap(shape, b);
    if (o / ba >= INSIDE_SHARE) out.push({ box: b, cover: o / sa });
  }
  return out;
}

/** Box (round one element) or frame (a new region, or across several blocks). */
function boxOrFrame(shape: Rect, boxes: readonly Rect[]): 'box' | 'frame' {
  const inner = insideOf(shape, boxes);
  // Top level: not inside another element that is itself inside the shape.
  const top = inner.filter(
    (e) =>
      !inner.some((o) => o !== e && area(o.box) > area(e.box) && overlap(o.box, e.box) / area(e.box) >= 0.9),
  );
  const big = top.filter((e) => e.cover >= FRAME_SECOND);
  if (big.length === 1 && big[0]!.cover >= BOX_FIT_SHAPE) return 'box';
  return 'frame';
}

function closedRules(fs: Feat[], boxes: readonly Rect[]): MarkGesture | null {
  const c = closedShape(fs);
  if (!c.ok) return null;
  const nearClosed = near(c.cover, CLOSED_COVER) || near(c.hollow, CLOSED_HOLLOW);
  const nearCorner = Math.abs(c.corner - BOX_CORNER) <= BOX_CORNER_NEAR;
  // Rule 7
  if (c.corner < BOX_CORNER) {
    const small = Math.max(c.box.w, c.box.h) < BOX_RING_SMALL;
    return gesture(boxOrFrame(c.box, boxes), CONF_SHAPE, 'closed:box', nearClosed || nearCorner || small);
  }
  // Rule 8
  const long = Math.max(c.box.w, c.box.h);
  const target = insideOf(c.box, boxes).some((e) => e.cover >= RING_TARGET_MIN);
  // A small hand box has corners as round as a ring's.
  const smallShape = long < BOX_RING_SMALL;
  if (long < RING_BARE_MIN && !target) return gesture('sketch', CONF_FALLBACK, 'fallback:small-loop');
  const smallBare = !target && long < RING_BARE_MIN * 1.5;
  return gesture('ring', CONF_SHAPE, 'closed:ring', nearClosed || nearCorner || smallBare || smallShape);
}

// ---------------------------------------------------------------------------
// Rule 3: cross
// ---------------------------------------------------------------------------

/** Where segments a-b and c-d cross, as shares along each. Null when parallel. */
function crossing(a: Point, b: Point, c: Point, d: Point): { t: number; u: number } | null {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return null;
  const qx = c.x - a.x;
  const qy = c.y - a.y;
  return { t: (qx * sy - qy * sx) / den, u: (qx * ry - qy * rx) / den };
}

function cross(fs: Feat[], boxes: readonly Rect[]): MarkGesture | null {
  if (fs.length !== 2) return null;
  const [f, g] = fs as [Feat, Feat];
  if (!isStraight(f) || !isStraight(g) || f.len < LINE_MIN_PX / 2 || g.len < LINE_MIN_PX / 2) {
    return null;
  }
  const x = crossing(f.raw[0]!, f.raw[f.raw.length - 1]!, g.raw[0]!, g.raw[g.raw.length - 1]!);
  if (!x) return null;
  const inMid = (v: number) => v >= CROSS_MID && v <= 1 - CROSS_MID;
  if (!inMid(x.t) || !inMid(x.u)) return null;
  // Lines have no direction here, so 50 to 130 degrees is an acute angle of at least 50.
  const ang = Math.abs(f.angle - g.angle);
  const acute = Math.min(ang, 180 - ang);
  const all = unionBox([f.box, g.box]);
  // Opposite slopes, and each line runs most of the way across and down the shared box.
  const diagonals =
    f.angle < 90 !== g.angle < 90 &&
    [f, g].every((h) => h.box.w >= DIAG_SPAN * all.w && h.box.h >= DIAG_SPAN * all.h);
  const flat = acute < CROSS_ANGLE_MIN;
  if (flat && !(diagonals && acute >= CROSS_DIAG_MIN)) return null;
  const ratio = Math.max(f.len, g.len) / Math.min(f.len, g.len);
  if (ratio > CROSS_LEN_RATIO) return null;
  const level = (a: number) => Math.min(a, 180 - a);
  const upright = (a: number) => Math.abs(a - 90);
  if (
    (level(f.angle) <= PLUS_DEG && upright(g.angle) <= PLUS_DEG) ||
    (level(g.angle) <= PLUS_DEG && upright(f.angle) <= PLUS_DEG)
  ) {
    return gesture('sketch', CONF_FALLBACK, 'fallback:plus');
  }
  const long = Math.max(all.w, all.h);
  if (long < CROSS_MIN_PX) {
    const c = { x: all.x + all.w / 2, y: all.y + all.h / 2 };
    const a = Math.max(1, area(all));
    const under = boxes.some(
      (b) => c.x >= b.x && c.x <= b.x + b.w && c.y >= b.y && c.y <= b.y + b.h && area(b) <= CROSS_BOX_MAX * a,
    );
    if (!under) return gesture('sketch', CONF_FALLBACK, 'fallback:small-cross');
  }
  if (flat) return gesture('cross', CONF_SHAPE, 'cross:diagonals', near(acute, CROSS_DIAG_MIN));
  const nearCall =
    near(acute, CROSS_ANGLE_MIN) ||
    near(ratio, CROSS_LEN_RATIO) ||
    Math.min(x.t, 1 - x.t, x.u, 1 - x.u) < CROSS_MID * (1 + NEAR_BAND);
  return gesture('cross', CONF_HIGH, 'cross:two-lines', nearCall);
}

// ---------------------------------------------------------------------------
// Rule 4: scribble
// ---------------------------------------------------------------------------

/**
 * Reversals of one coordinate along the path: the pen must travel at least `hyst` px one
 * way before a turn back counts. Path simplification cannot see these: a stroke that goes
 * back and forth along one line keeps every point close to its chord.
 */
function reversals(pts: Point[], axis: 'x' | 'y', hyst: number): number {
  if (pts.length < 2 || hyst <= 0) return 0;
  let n = 0;
  let dir = 0;
  let lo = pts[0]![axis];
  let hi = lo;
  for (const p of pts) {
    const v = p[axis];
    if (dir >= 0) {
      if (v > hi) hi = v;
      if (hi - v >= hyst) {
        if (dir > 0) n++;
        dir = -1;
        lo = v;
      }
    }
    if (dir <= 0) {
      if (v < lo) lo = v;
      if (v - lo >= hyst) {
        if (dir < 0) n++;
        dir = 1;
        hi = v;
      }
    }
  }
  return n;
}

function scribble(fs: Feat[], boxes: readonly Rect[]): MarkGesture | null {
  if (fs.length < 1 || fs.length > 2) return null;
  const all = unionBox(fs.map((f) => f.box));
  const wide = all.w >= all.h;
  // Along: back and forth along the long side, the usual way to scribble out a line of text.
  // Across: up and down across it while moving along. That is also how "mmm" is written, so
  // it counts only over an element.
  let along = 0;
  let across = 0;
  for (const f of fs) {
    along += reversals(f.pts, wide ? 'x' : 'y', SCRIBBLE_LEG * (wide ? all.w : all.h));
    across += reversals(f.pts, wide ? 'y' : 'x', SCRIBBLE_LEG * (wide ? all.h : all.w));
  }
  const a = Math.max(1, area(all));
  const over = boxes.some((b) => overlap(all, b) / a >= SCRIBBLE_OVER);
  const flat = Math.min(all.w, all.h) < SCRIBBLE_FLAT * Math.max(all.w, all.h);
  if (along >= SCRIBBLE_TURNS && (over || flat)) {
    return gesture('scribble', CONF_SHAPE, 'scribble:turns', along === SCRIBBLE_TURNS);
  }
  if (across >= SCRIBBLE_TURNS && over) {
    // Tight: the pen moves along by little per turn compared with how far it goes across.
    const step = (wide ? all.w : all.h) / across;
    const leg = wide ? all.h : all.w;
    if (step <= SCRIBBLE_STEP * leg) {
      return gesture(
        'scribble',
        CONF_SHAPE,
        'scribble:turns',
        across === SCRIBBLE_TURNS || near(step, SCRIBBLE_STEP * leg),
      );
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Rules 5 and 6: arrows
// ---------------------------------------------------------------------------

/** Distance from p to the line through a and b. */
function offLine(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l = Math.hypot(dx, dy);
  if (!l) return dist(p, a);
  return Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / l;
}

/**
 * Does this ink look like an arrow head at `tip`? `back` is a point on the shaft before
 * the tip. True when the head points back along the shaft and spreads off its line.
 */
function isHead(head: Point[], tip: Point, back: Point): { ok: boolean; angle: number } {
  if (!head.length) return { ok: false, angle: 180 };
  let sx = 0;
  let sy = 0;
  let size = 0;
  for (const p of head) {
    sx += p.x;
    sy += p.y;
    size = Math.max(size, dist(p, tip));
  }
  if (size < HEAD_MIN_PX) return { ok: false, angle: 180 };
  const cx = sx / head.length;
  const cy = sy / head.length;
  const angle = between(cx - tip.x, cy - tip.y, back.x - tip.x, back.y - tip.y);
  let spread = 0;
  for (const p of head) spread = Math.max(spread, offLine(p, tip, back));
  return { ok: angle <= HEAD_ANGLE_MAX && spread >= HEAD_SPREAD * size, angle };
}

function arrowGesture(rule: string, from: Point, to: Point, conf: number, nearCall: boolean): MarkGesture {
  const g = gesture('arrow', conf, rule, nearCall);
  g.from = { at: { x: from.x, y: from.y } };
  g.to = { at: { x: to.x, y: to.y } };
  return g;
}

function arrowHeadStrokes(fs: Feat[]): MarkGesture | null {
  if (fs.length < 2 || fs.length > 3) return null;
  const sorted = [...fs].sort((p, q) => q.len - p.len || p.i - q.i);
  const shaft = sorted[0]!;
  const heads = sorted.slice(1);
  if (shaft.len < ARROW_MIN_PX || shaft.straight < SHAFT_STRAIGHT) return null;
  if (heads.some((h) => h.long > HEAD_SHARE * shaft.len || h.len > HEAD_PATH_SHARE * shaft.len)) return null;
  const reach = Math.max(HEAD_REACH_PX, HEAD_REACH_SHARE * shaft.len);
  const ends = [shaft.raw[0]!, shaft.raw[shaft.raw.length - 1]!];
  let best: { end: number; d: number } | null = null;
  for (let e = 0; e < 2; e++) {
    let worst = 0;
    for (const h of heads) {
      let d = Number.POSITIVE_INFINITY;
      for (const p of h.pts) d = Math.min(d, dist(p, ends[e]!));
      worst = Math.max(worst, d);
    }
    if (worst <= reach && (!best || worst < best.d)) best = { end: e, d: worst };
  }
  if (!best) return null;
  const tip = ends[best.end]!;
  const tail = ends[1 - best.end]!;
  const back = at(shaft, best.end === 1 ? shaft.len * (1 - HEAD_BACK_AT) : shaft.len * HEAD_BACK_AT);
  let nearCall = near(best.d, reach);
  for (const h of heads) {
    const r = isHead(h.pts, tip, back);
    if (!r.ok) return null;
    if (near(r.angle, HEAD_ANGLE_MAX)) nearCall = true;
  }
  return arrowGesture('arrow:head-strokes', tail, tip, CONF_SHAPE, nearCall);
}

function arrowHook(fs: Feat[]): MarkGesture | null {
  if (fs.length !== 1) return null;
  const f = fs[0]!;
  const s = f.simp;
  if (s.length < 3 || f.len < ARROW_MIN_PX) return null;
  let k = -1;
  for (let j = 1; j + 1 < s.length; j++) {
    if (turnDeg(s[j - 1]!, s[j]!, s[j + 1]!) > TURN_DEG) {
      k = j;
      break;
    }
  }
  if (k < 0) return null;
  const tip = { x: s[k]!.x, y: s[k]!.y };
  const shaftLen = s[k]!.s;
  if (shaftLen < HOOK_SHAFT_SHARE * f.len || shaftLen < ARROW_MIN_PX) return null;
  const start = f.raw[0]!;
  const chord = dist(start, tip);
  if (chord / shaftLen < SHAFT_STRAIGHT) return null;
  const head = f.raw.filter((_, j) => f.cum[j]! > shaftLen);
  let far = 0;
  for (const p of head) far = Math.max(far, dist(p, tip));
  if (far > HOOK_REACH * chord) return null;
  const back = at(f, shaftLen * (1 - HEAD_BACK_AT));
  const r = isHead(head, tip, back);
  if (!r.ok) return null;
  return arrowGesture(
    'arrow:hook',
    start,
    tip,
    CONF_SHAPE,
    near(r.angle, HEAD_ANGLE_MAX) || near(far, HOOK_REACH * chord),
  );
}

// ---------------------------------------------------------------------------
// Rules 9 to 11: straight lines
// ---------------------------------------------------------------------------

function lines(fs: Feat[], boxes: readonly Rect[]): MarkGesture | null {
  if (fs.length !== 1) return null;
  const f = fs[0]!;
  if (!isStraight(f) || f.len < LINE_MIN_PX) return null;
  const nearStraight = near(f.straight, STRAIGHT) && f.straight < STRAIGHT * (1 + NEAR_BAND / 2);
  const tilt = Math.min(f.angle, 180 - f.angle);
  if (tilt > FLAT_DEG) {
    // Rule 11
    if (f.len < ARROWLESS_MIN_PX) return null;
    const a = f.raw[0]!;
    const b = f.raw[f.raw.length - 1]!;
    return arrowGesture('line:arrowless', a, b, CONF_ARROWLESS, false);
  }
  const ys = f.pts.map((p) => p.y).sort((p, q) => p - q);
  const y = quantile(ys, 0.5);
  const ny = f.pts.length;
  const x0 = f.box.x;
  const x1 = f.box.x + f.box.w;
  const cands = boxes
    .filter((b) => {
      if (b.h <= 0 || b.h > LINE_BOX_MAX_H) return false;
      const ox = Math.min(x1, b.x + b.w) - Math.max(x0, b.x);
      if (ox < LINE_OVERLAP * Math.min(f.box.w || 1, b.w)) return false;
      return y >= b.y && y <= b.y + b.h + UNDER_BELOW_PX;
    })
    .sort((p, q) => p.h - q.h || area(p) - area(q));
  const nearFlat = near(tilt, FLAT_DEG);
  // A long hand line bows and drifts, so each band counts the share of the line inside it.
  for (const b of cands) {
    let under = 0;
    let through = 0;
    for (const p of f.pts) {
      const rel = (p.y - b.y) / b.h;
      if (rel >= 1 - UNDER_BAND && p.y <= b.y + b.h + UNDER_BELOW_PX) under++;
      else if (rel >= THROUGH_LO && rel <= THROUGH_HI) through++;
    }
    under /= ny;
    through /= ny;
    // Rule 9
    if (under >= LINE_SHARE && under >= through) {
      return gesture('underline', CONF_SHAPE, 'line:under', under < LINE_SURE || nearFlat || nearStraight);
    }
    // Rule 10
    if (through >= LINE_SHARE) {
      return gesture('strike', CONF_SHAPE, 'line:through', through < LINE_SURE || nearFlat || nearStraight);
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Rule 12: writing
// ---------------------------------------------------------------------------

/** Rough count of lines of writing, from the strokes' vertical middles. */
function lineCount(fs: Feat[]): number {
  const real = fs.filter((f) => f.long >= DOT_PX);
  if (!real.length) return 1;
  const hs = real.map((f) => f.box.h).sort((a, b) => a - b);
  const gap = Math.max(8, quantile(hs, 0.5) * 1.2);
  const mids = real.map((f) => f.box.y + f.box.h / 2).sort((a, b) => a - b);
  let n = 1;
  for (let k = 1; k < mids.length; k++) if (mids[k]! - mids[k - 1]! > gap) n++;
  return n;
}

function writing(fs: Feat[], boxes: readonly Rect[]): MarkGesture | null {
  const n = fs.length;
  if (!n) return null;
  const all = unionBox(fs.map((f) => f.box));
  if (n === 1) {
    const f = fs[0]!;
    if (f.turns < WRITING_TURNS && f.curl < WRITING_CURL) return null;
    if (closedShape(fs).ok) return null;
  } else if (n === 2) {
    const [a, b] = fs as [Feat, Feat];
    const ox = Math.min(a.box.x + a.box.w, b.box.x + b.box.w) - Math.max(a.box.x, b.box.x);
    if (ox > SIDE_BY_SIDE * Math.max(1, Math.min(a.box.w, b.box.w))) return null;
  } else if (n < WRITING_STROKES) {
    return null;
  }
  const lineH = all.h / lineCount(fs);
  if (lineH > LINE_H_MAX) return null;
  if (all.w < WRITING_ASPECT * lineH) return null;
  if (insideOf(all, boxes).some((e) => e.cover >= WRITING_ENCLOSE)) return null;
  return gesture(
    'handwriting',
    CONF_WRITING,
    'writing:shape',
    near(all.w / Math.max(1, lineH), WRITING_ASPECT),
  );
}

// ---------------------------------------------------------------------------
// The classifier
// ---------------------------------------------------------------------------

/** Rules 3 to 11 on a set of strokes. Null when none fires. */
function shapeRules(fs: Feat[], boxes: readonly Rect[]): MarkGesture | null {
  return (
    cross(fs, boxes) ??
    scribble(fs, boxes) ??
    arrowHeadStrokes(fs) ??
    arrowHook(fs) ??
    closedRules(fs, boxes) ??
    lines(fs, boxes)
  );
}

/** Rules 12 and 13. */
function writingOrSketch(fs: Feat[], boxes: readonly Rect[]): MarkGesture {
  const all = unionBox(fs.map((f) => f.box));
  if (Math.max(all.w, all.h) < DOT_PX) return gesture('sketch', CONF_FALLBACK, 'fallback:dot');
  return writing(fs, boxes) ?? gesture('sketch', CONF_FALLBACK, 'fallback:sketch');
}

const isFallback = (g: MarkGesture): boolean => g.kind === 'sketch' || g.kind === 'handwriting';

/**
 * Split: a note that holds a shape and writing, such as a ring and the word beside it
 * drawn quickly enough to join one note. The shape strokes are the few (at most four)
 * longest ones, much bigger than the rest. They must make a shape on their own with
 * confidence, and the rest is named again on its own.
 */
function split(fs: Feat[], boxes: readonly Rect[]): MarkPart[] | null {
  if (fs.length < 2) return null;
  const sorted = [...fs].sort((p, q) => q.len - p.len || p.i - q.i);
  // Most strokes first, so a box drawn side by side is tried whole before any part of it.
  for (let k = Math.min(CLOSED_MAX_STROKES, sorted.length - 1); k >= 1; k--) {
    const shape = sorted.slice(0, k);
    const rest = sorted.slice(k);
    // A loop inside a word is about as big as the letters round it. A ring round a button is not.
    const sizes = rest.map((f) => f.long).sort((a, b) => a - b);
    if (Math.min(...shape.map((f) => f.long)) < SPLIT_SIZE * quantile(sizes, 0.5)) continue;
    const g = shapeRules(shape, boxes);
    if (!g || isFallback(g) || g.confidence < SPLIT_MIN_CONF) continue;
    const r = shapeRules(rest, boxes);
    const rg = r && !isFallback(r) ? r : writingOrSketch(rest, boxes);
    const idx = (xs: Feat[]) => xs.map((f) => f.i).sort((a, b) => a - b);
    return [
      { strokes: idx(shape), gesture: g },
      { strokes: idx(rest), gesture: rg },
    ];
  }
  return null;
}

const TEXT_KIND: Record<MarkStyle, GestureKind> = {
  underline: 'underline',
  strike: 'strike',
  highlight: 'highlight',
};

/**
 * Name the gesture of one note. Usually one part with every stroke. A note that holds a
 * shape and writing comes back as two parts. Every stroke index is in exactly one part.
 */
export const classifyNote: ClassifyNote = (input: ClassifyInput): MarkPart[] => {
  const all = input.strokes.map((_, i) => i);
  // Rule 1
  if (input.kind === 'textmark') {
    if (!input.mark) return [{ strokes: all, gesture: gesture('sketch', CONF_FALLBACK, 'fallback:sketch') }];
    return [{ strokes: all, gesture: gesture(TEXT_KIND[input.mark], CONF_HIGH, `textmark:${input.mark}`) }];
  }
  // Rule 2
  if (input.tool === 'hi') return [{ strokes: all, gesture: gesture('highlight', CONF_HIGH, 'tool:hi') }];

  closedCache = new Map();
  const fs = input.strokes.map((s, i) => feat(s, i)).filter((f) => f.raw.length > 0);
  const box = unionBox(fs.map((f) => f.box));
  if (!fs.length || Math.max(box.w, box.h) < DOT_PX) {
    return [{ strokes: all, gesture: gesture('sketch', CONF_FALLBACK, 'fallback:dot') }];
  }
  const g = shapeRules(fs, input.boxes);
  if (g) return withEmpty([{ strokes: fs.map((f) => f.i), gesture: g }], all);
  const parts = split(fs, input.boxes);
  if (parts) return withEmpty(parts, all);
  return withEmpty([{ strokes: fs.map((f) => f.i), gesture: writingOrSketch(fs, input.boxes) }], all);
};

/**
 * The measures the rules look at, for tuning thresholds on recorded marks. Not used by
 * the classifier itself.
 */
export function measures(input: ClassifyInput): {
  strokes: {
    len: number;
    straight: number;
    angle: number;
    turns: number;
    wind: number;
    curl: number;
    box: Rect;
  }[];
  closed: { ok: boolean; cover: number; hollow: number; corner: number; box: Rect };
} {
  closedCache = new Map();
  const fs = input.strokes.map((s, i) => feat(s, i)).filter((f) => f.raw.length > 0);
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const c = closedShape(fs);
  return {
    strokes: fs.map((f) => ({
      len: r2(f.len),
      straight: r2(f.straight),
      angle: r2(f.angle),
      turns: f.turns,
      wind: r2(f.wind),
      curl: r2(f.curl),
      box: f.box,
    })),
    closed: { ok: c.ok, cover: r2(c.cover), hollow: r2(c.hollow), corner: r2(c.corner), box: c.box },
  };
}

/** Strokes with no samples go into the first part, so every index is still in one part. */
function withEmpty(parts: MarkPart[], all: number[]): MarkPart[] {
  const seen = new Set(parts.flatMap((p) => p.strokes));
  const missing = all.filter((i) => !seen.has(i));
  if (missing.length) parts[0]!.strokes = [...parts[0]!.strokes, ...missing].sort((a, b) => a - b);
  return parts;
}
