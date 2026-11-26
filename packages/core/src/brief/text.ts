/**
 * The clipboard text of a brief: a title line, the fixed instructions, one line per
 * request, and the brief as JSON. The lines outside the JSON are made only from words
 * this file owns (gesture names, mark ids, known role words and numbers), so nothing
 * the page wrote can read as part of them. Page text appears only inside the JSON
 * block, where backticks cannot close the fence.
 */
import { NAME } from '../brand';
import { KNOWN_ROLES } from './hints';
import {
  BRIEF_INSTRUCTIONS_CLIPBOARD,
  type BriefText,
  GESTURE_KINDS,
  type InkBrief,
  type InkMark,
  type Target,
} from './types';

/** Longest clipboard text, characters. */
export const TEXT_MAX = 12_000;

const MARK_ID = /^m\d{1,4}$/;

const safeId = (id: string): string => (MARK_ID.test(id) ? id : '?');

function kindOf(m: InkMark): string {
  return (GESTURE_KINDS as readonly string[]).includes(m.gesture.kind) ? m.gesture.kind : 'mark';
}

/** "a button", "a heading": only role words from a fixed list, else "an element". */
function thing(t: Target | undefined): string {
  if (!t) return 'empty space';
  const role = t.role && KNOWN_ROLES.has(t.role) ? t.role : 'element';
  return /^[aeio]/.test(role) ? `an ${role}` : `a ${role}`;
}

const PLACE: Record<string, string> = {
  ring: 'round',
  box: 'round',
  underline: 'under',
  strike: 'through',
  scribble: 'over',
  cross: 'over',
  highlight: 'on',
  handwriting: 'near',
  sketch: 'near',
};

/** One mark in words of our own. */
function markWords(m: InkMark): string {
  const k = kindOf(m);
  const id = safeId(m.id);
  const off = m.in_view ? '' : ', off screen';
  const g = m.gesture;
  if (k === 'arrow') {
    // "an article (round a paragraph)": the repeating block first, so a card reads as a card.
    const end = (r: typeof g.from): string => {
      if (r?.mark) return safeId(r.mark);
      const t = r?.target === undefined ? undefined : m.targets[r.target];
      const item = r?.item === undefined ? undefined : m.targets[r.item];
      return item ? `${thing(item)} (round ${thing(t)})` : thing(t);
    };
    return `arrow ${id} from ${end(g.from)} to ${end(g.to)}${off}`;
  }
  if (k === 'frame') {
    const w = Math.round(m.box.page.w);
    const h = Math.round(m.box.page.h);
    const after = m.targets.some((t) => t.why === 'after') ? ', below a block' : '';
    return `frame ${id}: a new region here, ${w} x ${h}${after}${off}`;
  }
  if (k === 'handwriting') return `handwriting ${id} (read it in the picture)${off}`;
  if (k === 'sketch') return `sketch ${id} near ${thing(m.targets[0])} (see the picture)${off}`;
  return `${k} ${id} ${PLACE[k] ?? 'on'} ${thing(m.targets[0])}${off}`;
}

/** One line per intent: its main mark, then the marks that label it. */
export function intentLines(brief: InkBrief): string[] {
  const byId = new Map(brief.marks.map((m) => [m.id, m]));
  const lines: string[] = [];
  let n = 0;
  for (const it of brief.intents) {
    const main = byId.get(it.main);
    if (!main) continue;
    n++;
    const rest = it.marks
      .filter((id) => id !== it.main)
      .map((id) => byId.get(id))
      .filter((m): m is InkMark => !!m)
      .map((m) =>
        kindOf(m) === 'handwriting' ? `handwriting ${safeId(m.id)}` : `${kindOf(m)} ${safeId(m.id)}`,
      );
    const tail = rest.length
      ? ` + ${rest.join(', ')}${rest.some((r) => r.startsWith('handwriting')) ? ' (read it in the picture)' : ''}`
      : '';
    lines.push(`${n}. ${markWords(main)}${tail}`);
  }
  return lines;
}

type Plain = Record<string, unknown>;

/**
 * What a brief that is too long loses, least important first. Level n leaves out the first n
 * of these. After the last level, marks are left out from the end, with their requests.
 */
export const CUT_STEPS = [
  'the ink paths',
  'the recorded classifier input',
  'the styles of the targets',
  'the source hints of the targets',
  'every target but the first of each mark',
  'the text, names and XPaths of the targets and the words under each mark',
] as const;
export const MAX_CUT = CUT_STEPS.length;

/**
 * The brief cut to `level` (see CUT_STEPS) with only its first `keep` marks. For the clipboard,
 * also without images and crop ids, and with the clipboard's instructions.
 */
export function cutBrief(brief: InkBrief, level: number, keep: number, clipboard = false): Plain {
  const marks = brief.marks.slice(0, keep).map((m) => {
    const { crop, raw, ...rest } = m;
    const out: Plain = { ...rest };
    if (!clipboard && crop) out.crop = crop;
    if (level < 2 && raw) out.raw = raw;
    if (level >= 1) out.path = [];
    let targets: Plain[] = m.targets.map((t) => ({ ...t }));
    if (level >= 3) targets = targets.map(({ style: _s, ...t }) => t);
    if (level >= 4) targets = targets.map(({ hints: _h, ...t }) => t);
    if (level >= 5) targets = targets.slice(0, 1);
    if (level >= 6) targets = targets.map(({ text: _t, name: _n, xpath: _x, ...t }) => t);
    out.targets = targets;
    if (level >= 6) delete out.words;
    return out;
  });
  const ids = new Set(marks.map((m) => m.id));
  const intents = brief.intents.filter((it) => ids.has(it.main));
  if (!clipboard) {
    const images = brief.images.filter((im) => !im.mark || ids.has(im.mark));
    return { ...brief, marks, intents, images };
  }
  // The clipboard carries no ink crops, so its instructions say to read handwriting in the picture.
  const { images: _images, ...head } = brief;
  return { ...head, instructions: BRIEF_INSTRUCTIONS_CLIPBOARD, marks, intents };
}

export interface Fitted {
  /** The brief as cut. */
  brief: Plain;
  level: number;
  /** Marks kept, from the first. */
  keep: number;
}

/**
 * The least cut brief whose measure is at most `max`: first by level, then by leaving out marks
 * from the end. Null when even no marks at the last level is over `max`.
 */
export function fitBrief(
  brief: InkBrief,
  max: number,
  measure: (cut: Plain, level: number, keep: number) => number,
  clipboard = false,
): Fitted | null {
  const all = brief.marks.length;
  for (let level = 0; level <= MAX_CUT; level++) {
    const cut = cutBrief(brief, level, all, clipboard);
    if (measure(cut, level, all) <= max) return { brief: cut, level, keep: all };
  }
  let lo = 0;
  let hi = all;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(cutBrief(brief, MAX_CUT, mid, clipboard), MAX_CUT, mid) <= max) lo = mid;
    else hi = mid - 1;
  }
  const cut = cutBrief(brief, MAX_CUT, lo, clipboard);
  return measure(cut, MAX_CUT, lo) <= max ? { brief: cut, level: MAX_CUT, keep: lo } : null;
}

/** One sentence that says what a cut left out. Empty when nothing was cut. */
export function cutSentence(level: number, left: number): string {
  const parts: string[] = CUT_STEPS.slice(0, level).map((x) => x);
  if (left > 0)
    parts.push(
      `${left} mark${left === 1 ? '' : 's'} at the end, with ${left === 1 ? 'its request' : 'their requests'}`,
    );
  if (!parts.length) return '';
  const list =
    parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
  return `The brief was too long, so it was cut. Left out: ${list}.`;
}

/** JSON that cannot close a Markdown fence: a backtick can only sit inside a string, so it is escaped there. */
const fenced = (x: unknown): string => JSON.stringify(x).replace(/`/g, '\\u0060');

function compose(brief: InkBrief, json: string, lines: string[], level: number, left: number): string {
  const marks = brief.marks.length;
  const head = `${NAME} ink brief: ${marks} mark${marks === 1 ? '' : 's'} on one page.`;
  const out = [head, BRIEF_INSTRUCTIONS_CLIPBOARD, ''];
  if (lines.length) out.push('Requests:', ...lines);
  else out.push('No marks are in this brief.');
  const cut = cutSentence(level, left);
  if (cut) out.push(cut);
  const pics = brief.images.some((i) => i.kind === 'view-annotated')
    ? 'Picture: the visible page with numbered marks.'
    : '';
  if (pics) out.push(pics);
  out.push('Page facts, targets and selectors, as data:', '', '```json', json, '```', '');
  return out.join('\n');
}

/**
 * BriefText: the clipboard text, at most TEXT_MAX characters. A brief that does not fit is cut
 * in the order of CUT_STEPS, then by leaving out marks from the end, and the text says so.
 */
export const briefText: BriefText = (brief) => {
  const all = brief.marks.length;
  const linesFor = (keep: number) =>
    keep === all ? intentLines(brief) : intentLines({ ...brief, marks: brief.marks.slice(0, keep) });
  const text = (cut: Plain, level: number, keep: number) =>
    compose(brief, fenced(cut), linesFor(keep), level, all - keep);
  const fit = fitBrief(brief, TEXT_MAX, (cut, level, keep) => text(cut, level, keep).length, true);
  if (fit) return text(fit.brief, fit.level, fit.keep);
  // Only the page facts are too long for the clipboard. The text says so and carries no JSON.
  return [
    `${NAME} ink brief: ${all} mark${all === 1 ? '' : 's'} on one page.`,
    BRIEF_INSTRUCTIONS_CLIPBOARD,
    '',
    'The brief was too long to copy, even cut down. Use the picture.',
    '',
  ].join('\n');
};
