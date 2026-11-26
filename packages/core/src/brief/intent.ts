/**
 * Groups finished marks into intents: one request each, such as a ring and the word
 * written beside it. Pure: it reads only the marks.
 *
 * Handwriting says what, other marks say where. Each handwriting mark joins at most one
 * other mark, by the first of these rules that applies:
 *
 *  label:inside     handwriting inside a frame or a box labels it ("pricing table" in a box)
 *  label:arrow      handwriting at an arrow's tail labels the mark or place at its tip
 *  label:near+time  handwriting near a mark and made soon before or after it labels it
 *
 * An arrow with no handwriting at its tail links marks instead ("move this there"):
 *
 *  link:arrow       an arrow whose tail is on a mark that is not handwriting joins that mark,
 *                   and so does the mark at its tip, when there is one. The tail's mark is main.
 *
 * Marks of the same gesture on the same element, made close in time, are one request:
 *
 *  same:target+time two strike lines across two lines of one paragraph, or two rings round
 *                   one button. The first is main.
 *
 * Handwriting that joins nothing, and every other mark with no handwriting, is its own intent
 * with rule 'alone'.
 */
import { rectGap } from '../notes/group';
import type { Point, Rect } from '../types';
import { kindWord, unsafe } from './hints';
import type { GroupIntents, InkIntent, InkMark, IntentRule, Target, TargetRef } from './types';

/** Handwriting at most this many px from a mark's box can label it (design value). */
export const NEAR_PX = 120;
/** ...and made at most this many ms before or after it (design value). */
export const NEAR_MS = 30_000;
/** Handwriting with at least this share of its box inside a frame or box is inside it. */
export const INSIDE_SHARE = 0.8;
/** An arrow end within this many px of a mark's box is on that mark. About a finger's slip. */
export const ARROW_END_PX = 24;
/** Page text quoted in a summary is cut to this many characters. */
export const QUOTE_MAX = 40;
/** A selector in a summary is cut to this many characters. */
export const SELECTOR_MAX = 60;
/** A gesture below this confidence is called unsure in the summary. */
export const UNSURE = 0.5;
/** Marks of the same gesture on the same element made at most this many ms apart are one request. */
export const SAME_MS = NEAR_MS;
/**
 * Gestures that join by same:target+time. Frames and sketches are left out: two frames in one
 * section are two new regions, and two sketches are two drawings.
 */
const SAME_KINDS = new Set(['ring', 'box', 'underline', 'strike', 'scribble', 'cross', 'highlight']);

type LabelRule = Exclude<IntentRule, 'alone' | 'link:arrow' | 'same:target+time'>;

const RANK: Record<LabelRule, number> = {
  'label:inside': 0,
  'label:arrow': 1,
  'label:near+time': 2,
};

const area = (r: Rect): number => Math.max(0, r.w) * Math.max(0, r.h);

function overlap(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** Distance from a point to a box. Zero inside. */
function pointGap(p: Point, r: Rect): number {
  const dx = Math.max(0, r.x - p.x, p.x - (r.x + r.w));
  const dy = Math.max(0, r.y - p.y, p.y - (r.y + r.h));
  return Math.hypot(dx, dy);
}

const time = (m: InkMark): number => Date.parse(m.made);
const isWriting = (m: InkMark): boolean => m.gesture.kind === 'handwriting';

/**
 * The mark an arrow end lies on: the one the build named in `ref.mark`, or else the
 * closest mark whose box is within ARROW_END_PX of the end point. Never the arrow itself.
 */
function markAt(ref: TargetRef | undefined, arrow: InkMark, marks: InkMark[], want: (m: InkMark) => boolean) {
  if (!ref) return undefined;
  if (ref.mark) {
    const m = marks.find((x) => x.id === ref.mark);
    return m && m !== arrow && want(m) ? m : undefined;
  }
  let best: { m: InkMark; d: number } | undefined;
  for (const m of marks) {
    if (m === arrow || !want(m)) continue;
    const d = pointGap(ref.at, m.box.page);
    if (
      d <= ARROW_END_PX &&
      (!best || d < best.d || (d === best.d && area(m.box.page) < area(best.m.box.page)))
    ) {
      best = { m, d };
    }
  }
  return best?.m;
}

interface Join {
  /** The mark this handwriting labels. */
  main: InkMark;
  rule: LabelRule;
  /** The arrow that carried the label, for label:arrow. */
  via?: InkMark;
}

export const groupIntents: GroupIntents = (marks: InkMark[]): InkIntent[] => {
  const writing = marks.filter(isWriting);
  const others = marks.filter((m) => !isWriting(m));
  const joins = new Map<InkMark, Join>();

  // label:inside
  for (const h of writing) {
    const hb = h.box.page;
    const ha = area(hb);
    let best: InkMark | undefined;
    for (const o of others) {
      if (o.gesture.kind !== 'frame' && o.gesture.kind !== 'box') continue;
      const inside = ha ? overlap(hb, o.box.page) / ha : 0;
      if (inside < INSIDE_SHARE) continue;
      if (!best || area(o.box.page) < area(best.box.page)) best = o;
    }
    if (best) joins.set(h, { main: best, rule: 'label:inside' });
  }

  // label:arrow
  for (const a of others) {
    if (a.gesture.kind !== 'arrow') continue;
    const h = markAt(a.gesture.from, a, marks, isWriting);
    if (!h || joins.has(h)) continue;
    const tip = markAt(a.gesture.to, a, marks, (m) => !isWriting(m) && m.gesture.kind !== 'arrow');
    joins.set(h, { main: tip ?? a, rule: 'label:arrow', via: a });
  }

  // label:near+time
  for (const h of writing) {
    if (joins.has(h)) continue;
    const th = time(h);
    let best: { m: InkMark; gap: number; dt: number } | undefined;
    for (const o of others) {
      const gap = rectGap(h.box.page, o.box.page);
      const dt = Math.abs(time(o) - th);
      if (!(gap < NEAR_PX) || !(dt <= NEAR_MS)) continue;
      if (
        !best ||
        gap < best.gap ||
        (gap === best.gap && (dt < best.dt || (dt === best.dt && o.label < best.m.label)))
      ) {
        best = { m: o, gap, dt };
      }
    }
    if (best) joins.set(h, { main: best.m, rule: 'label:near+time' });
  }

  // Groups. An arrow that carried a label to a mark at its tip goes into that mark's group,
  // with any labels of its own.
  const groupOf = new Map<InkMark, InkMark>();
  for (const m of others) groupOf.set(m, m);
  const root = (m: InkMark): InkMark => {
    let r = m;
    while (groupOf.get(r) !== r) r = groupOf.get(r)!;
    return r;
  };
  for (const j of joins.values()) {
    if (j.via && j.via !== j.main) groupOf.set(root(j.via), root(j.main));
  }
  // same:target+time. Marks of one gesture on one element, close in time, in label order.
  const same = new Set<InkMark>();
  const key = (m: InkMark): string => {
    const t = m.targets[0];
    return t ? `${m.gesture.kind}|${t.selector}|${t.xpath}` : '';
  };
  const sameable = others
    .filter((m) => SAME_KINDS.has(m.gesture.kind) && key(m))
    .sort((a, b) => a.label - b.label);
  for (const [i, a] of sameable.entries()) {
    for (const b of sameable.slice(i + 1)) {
      if (key(a) !== key(b) || !(Math.abs(time(a) - time(b)) <= SAME_MS)) continue;
      const ra = root(a);
      const rb = root(b);
      if (ra !== rb) groupOf.set(rb, ra);
      same.add(a).add(b);
    }
  }

  // link:arrow. An arrow that carried no label, with its tail on a mark that is not
  // handwriting, joins that mark's group, and brings the mark at its tip.
  const carried = new Set([...joins.values()].map((j) => j.via).filter(Boolean));
  const linked = new Set<InkMark>();
  const linkable = (m: InkMark) => !isWriting(m) && m.gesture.kind !== 'arrow';
  for (const a of others) {
    if (a.gesture.kind !== 'arrow' || carried.has(a) || root(a) !== a) continue;
    const tail = markAt(a.gesture.from, a, marks, linkable);
    if (!tail) continue;
    const main = root(tail);
    if (main === a) continue;
    groupOf.set(a, main);
    const tip = markAt(a.gesture.to, a, marks, linkable);
    if (tip && root(tip) !== main) groupOf.set(root(tip), main);
    linked.add(a);
  }
  const members = new Map<InkMark, { marks: InkMark[]; labels: InkMark[]; rule: IntentRule }>();
  const entry = (main: InkMark) => {
    let e = members.get(main);
    if (!e) {
      e = { marks: [], labels: [], rule: 'alone' };
      members.set(main, e);
    }
    return e;
  };
  // A label rule names the group first, then link:arrow, then same:target+time.
  for (const m of others) {
    const e = entry(root(m));
    e.marks.push(m);
    if (linked.has(m) && (e.rule === 'alone' || e.rule === 'same:target+time')) e.rule = 'link:arrow';
    else if (same.has(m) && e.rule === 'alone') e.rule = 'same:target+time';
  }
  for (const h of writing) {
    const j = joins.get(h);
    if (!j) {
      entry(h).marks.push(h);
      continue;
    }
    const e = entry(root(j.main));
    e.marks.push(h);
    e.labels.push(h);
    if (!(e.rule in RANK) || RANK[j.rule] < RANK[e.rule as LabelRule]) e.rule = j.rule;
  }

  const byLabel = (a: InkMark, b: InkMark) => a.label - b.label;
  const out = [...members].map(([main, e]) => {
    const rest = e.marks.filter((m) => m !== main).sort(byLabel);
    const labels = e.labels.sort(byLabel);
    return { main, marks: [main, ...rest], labels, rule: e.rule };
  });
  out.sort((a, b) => byLabel(a.main, b.main));
  return out.map((g, k) => ({
    id: `i${k + 1}`,
    marks: g.marks.map((m) => m.id),
    main: g.main.id,
    labels: g.labels.map((m) => m.id),
    rule: g.rule,
    summary: summary(g.main, g.marks, g.labels, g.rule, marks, linked, same),
  }));
};

// ---------------------------------------------------------------------------
// Summary line
// ---------------------------------------------------------------------------

/** Page text for a summary: unsafe and invisible characters and line breaks out, cut short, in quotes. */
export function quote(s: string, max = QUOTE_MAX): string {
  let t = '';
  for (const ch of s) t += unsafe(ch.codePointAt(0) ?? 0) ? ' ' : ch;
  t = t.replace(/\s+/g, ' ').trim().replace(/'/g, '’');
  const chars = [...t];
  if (chars.length > max)
    t = `${chars
      .slice(0, max - 3)
      .join('')
      .trimEnd()}...`;
  return `'${t}'`;
}

/** "button 'Get started' (#cta)". */
function describeTarget(t: Target): string {
  const what = kindWord(t);
  const words = t.name || t.text;
  return `${what}${words ? ` ${quote(words)}` : ''} (${quote(t.selector, SELECTOR_MAX).slice(1, -1)})`;
}

/** What a mark points at, for the summary: its first target, else the words under it, else its place. */
function where(m: InkMark, prefer?: Target['why']): string {
  const t = (prefer && m.targets.find((x) => x.why === prefer)) || m.targets[0];
  if (t) return describeTarget(t);
  if (m.words?.quote) return `the words ${quote(m.words.quote)}`;
  const b = m.box.page;
  return `the page at ${Math.round(b.x)}, ${Math.round(b.y)}`;
}

function arrowEnd(m: InkMark, ref: TargetRef | undefined, all: InkMark[]): string {
  if (!ref) return 'somewhere';
  const on = markAt(ref, m, all, () => true);
  if (on) return `mark ${on.id}`;
  const item = ref.item !== undefined ? m.targets[ref.item] : undefined;
  const t = ref.target !== undefined ? m.targets[ref.target] : undefined;
  // "this card" first, then "this text" inside it.
  if (item && t) return `${describeTarget(item)}, at ${describeTarget(t)}`;
  if (t) return describeTarget(t);
  if (item) return describeTarget(item);
  return `${Math.round(ref.at.x)}, ${Math.round(ref.at.y)}`;
}

const list = (ids: string[]): string =>
  ids.length <= 1 ? (ids[0] ?? '') : `${ids.slice(0, -1).join(', ')} and ${ids[ids.length - 1]}`;

function describeMark(m: InkMark, all: InkMark[]): string {
  const g = m.gesture;
  const b = m.box.page;
  let s: string;
  switch (g.kind) {
    case 'ring':
      s = `ring round ${where(m, 'inside')}`;
      break;
    case 'box':
      s = `box round ${where(m, 'inside')}`;
      break;
    case 'frame': {
      const after = m.targets.find((t) => t.why === 'after');
      const inside = m.targets.find((t) => t.why === 'container');
      const place = after ? ` below ${describeTarget(after)}` : inside ? ` in ${describeTarget(inside)}` : '';
      s = `frame${place}: a new region, ${Math.round(b.w)} x ${Math.round(b.h)}`;
      break;
    }
    case 'underline':
      s = `underline under ${where(m, 'on-line')}`;
      break;
    case 'strike':
      s = `strike through ${where(m, 'on-line')}`;
      break;
    case 'scribble':
      s = `scribble over ${where(m, 'under')}`;
      break;
    case 'cross':
      s = `cross over ${where(m, 'under')}`;
      break;
    case 'highlight':
      s = `highlight on ${where(m)}`;
      break;
    case 'arrow':
      s = `arrow from ${arrowEnd(m, g.from, all)} to ${arrowEnd(m, g.to, all)}`;
      break;
    case 'handwriting':
      s = `handwriting ${m.id} (read it in the picture)${m.targets.length ? ` near ${where(m)}` : ''}`;
      break;
    default:
      s = `sketch ${m.id} (read it in the picture)${m.targets.length ? ` near ${where(m)}` : ''}`;
  }
  return g.confidence < UNSURE ? `${s} (unsure)` : s;
}

function summary(
  main: InkMark,
  marks: InkMark[],
  labels: InkMark[],
  rule: IntentRule,
  all: InkMark[],
  linked: Set<InkMark>,
  same: Set<InkMark>,
): string {
  let s = describeMark(main, all);
  const alike = marks.filter((m) => m !== main && same.has(m) && m.gesture.kind === main.gesture.kind);
  if (alike.length) s += `, with ${main.gesture.kind} ${list(alike.map((m) => m.id))} on the same element`;
  // "move this there": each linking arrow and where its tip is.
  for (const a of marks.filter((m) => linked.has(m)))
    s += `, then arrow ${a.id} to ${arrowEnd(a, a.gesture.to, all)}`;
  if (labels.length) {
    const ids = labels.map((l) => l.id);
    const arrows = marks.filter(
      (m) => m !== main && !labels.includes(m) && !linked.has(m) && m.gesture.kind === 'arrow',
    );
    s +=
      rule === 'label:arrow' && arrows.length
        ? `, labelled by handwriting ${list(ids)} through arrow ${list(arrows.map((a) => a.id))}`
        : `, with handwriting ${list(ids)}`;
  }
  return s;
}
