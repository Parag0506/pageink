/**
 * Approximate quote search (DESIGN 7.4 step 3). A chunk of its own: most pages find every quote
 * as it was written, so the view loads this only when a note is not found, with the live text,
 * box and references chunks. The resolver takes it through useFuzzy (anchor/resolve.ts).
 */
import approxSearch from 'approx-string-match';
import type { Quote } from '../types';
import { BAR, bestSide, contextScore, type Match, posScore } from './search';

/**
 * Places where the pattern is found with at most k changes, in text order. Of the matches that
 * start close together, one look per place: the one with the fewest changes. Live text uses it.
 */
export function nearPlaces(
  text: string,
  pattern: string,
  k: number,
): { start: number; end: number; errors: number }[] {
  const places: { start: number; end: number; errors: number; from: number }[] = [];
  for (const f of approxSearch(text, pattern, k).sort((x, y) => x.start - y.start)) {
    const p = places[places.length - 1];
    if (!p || f.start - p.from >= pattern.length / 2) places.push({ ...f, from: f.start });
    else if (f.errors < p.errors) Object.assign(p, { start: f.start, end: f.end, errors: f.errors });
  }
  return places;
}

/** True when a fuzzy match clears the bar. */
export function acceptFuzzy(m: Match, q: Quote): boolean {
  if (m.quote < BAR.quote) return false;
  if (m.score < BAR.combined) return false;
  // The words changed, so one side of their context must have stayed nearly as it was.
  if (m.context < BAR.intact && (m.side ?? 1) < BAR.kept) return false;
  const hasContext = !!(q.prefix || q.suffix);
  if (q.exact.length < BAR.shortLen && (!hasContext || m.context < BAR.shortContext)) return false;
  return true;
}

/** Allowed edits for a quote of this length. Short quotes get few, long ones are capped for speed. */
export function maxErrors(len: number): number {
  return Math.min(48, Math.floor(len * (1 - BAR.quote)));
}

/**
 * Approximate search. Tolerates edits inside and around the quote. Returns the
 * best match that clears the bar, or null. Searches near the hint first.
 */
export function findFuzzy(text: string, q: Quote, hint?: number): Match | null {
  const pattern = q.exact;
  if (pattern.length < 4) return null;
  const k = maxErrors(pattern.length);
  if (k < 1) return null;
  const score = (from: number, to: number): Match | null => {
    const hay = text.slice(from, to);
    const found = approxSearch(hay, pattern, k);
    let best: Match | null = null;
    const cands: Match[] = [];
    const seen = new Set<number>();
    for (const f of found) {
      const start = from + f.start;
      if (seen.has(start)) continue;
      seen.add(start);
      const end = from + f.end;
      const qs = 1 - f.errors / pattern.length;
      const context = contextScore(text, start, end, q);
      const s = 0.6 * qs + 0.4 * context;
      const m: Match = { start, end, quote: qs, context, score: s };
      cands.push(m);
      if (
        !best ||
        m.score > best.score + 1e-9 ||
        (Math.abs(m.score - best.score) <= 1e-9 &&
          posScore(m.start, hint, text.length) > posScore(best.start, hint, text.length))
      ) {
        best = m;
      }
    }
    if (!best) return null;
    // A near repeat at another place that scores about as well makes the match a guess.
    const b = best;
    const away = Math.max(4, pattern.length / 2);
    for (const o of cands) {
      if (Math.abs(o.start - b.start) >= away && o.score > b.score - BAR.fuzzyMargin) return null;
    }
    best.side = bestSide(text, best.start, best.end, q);
    return best;
  };
  if (hint !== undefined && text.length > 8000) {
    const w = 4000 + pattern.length;
    const near = score(Math.max(0, hint - w), Math.min(text.length, hint + w));
    if (near && acceptFuzzy(near, q) && near.score >= 0.9) return near;
  }
  const all = score(0, text.length);
  return all && acceptFuzzy(all, q) ? all : null;
}
