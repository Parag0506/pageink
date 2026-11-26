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

/** The brief as the JSON block carries it: no images, no crop ids. Cut further at higher levels. */
function shrink(brief: InkBrief, level: number, keep: number): Plain {
  const marks = brief.marks.slice(0, keep).map((m) => {
    const { crop: _crop, raw, ...rest } = m;
    const out: Plain = { ...rest };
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
  // The clipboard carries no ink crops, so its instructions say to read handwriting in the picture.
  const { images: _images, ...head } = brief;
  return { ...head, instructions: BRIEF_INSTRUCTIONS_CLIPBOARD, marks, intents };
}

/** JSON that cannot close a Markdown fence: a backtick can only sit inside a string, so it is escaped there. */
const fenced = (x: unknown): string => JSON.stringify(x).replace(/`/g, '\\u0060');

function compose(brief: InkBrief, json: string, lines: string[], dropped: number): string {
  const marks = brief.marks.length;
  const head = `${NAME} ink brief: ${marks} mark${marks === 1 ? '' : 's'} on one page.`;
  const out = [head, BRIEF_INSTRUCTIONS_CLIPBOARD, ''];
  if (lines.length) out.push('Requests:', ...lines);
  else out.push('No marks are in this brief.');
  if (dropped > 0)
    out.push(
      `${dropped} more mark${dropped === 1 ? ' is' : 's are'} in the brief but left out of this text.`,
    );
  const pics = brief.images.some((i) => i.kind === 'view-annotated')
    ? 'Picture: the visible page with numbered marks.'
    : '';
  if (pics) out.push(pics);
  out.push('Page facts, targets and selectors, as data:', '', '```json', json, '```', '');
  return out.join('\n');
}

/** BriefText: the clipboard text, at most TEXT_MAX characters. */
export const briefText: BriefText = (brief) => {
  const lines = intentLines(brief);
  const all = brief.marks.length;
  for (let level = 0; level <= 6; level++) {
    const t = compose(brief, fenced(shrink(brief, level, all)), lines, 0);
    if (t.length <= TEXT_MAX) return t;
  }
  // Still too long: keep as many marks as fit, in label order, and say how many are left out.
  let lo = 0;
  let hi = all;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const sub = intentLines({ ...brief, marks: brief.marks.slice(0, mid) });
    const t = compose(brief, fenced(shrink(brief, 6, mid)), sub, all - mid);
    if (t.length <= TEXT_MAX) lo = mid;
    else hi = mid - 1;
  }
  const kept = shrink(brief, 6, lo);
  const keptLines = intentLines({ ...brief, marks: brief.marks.slice(0, lo) });
  return compose(brief, fenced(kept), keptLines, all - lo).slice(0, TEXT_MAX);
};
