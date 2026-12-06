/**
 * The line of a block at a height, which only writing a note reads. A module of its own, so the
 * view does not carry it.
 */
import { charRect } from './geom';
import type { Span, TextModel } from './text';

/** Nearest character at or after k (then before) that has a box, within the span. */
function probe(m: TextModel, k: number, span: Span): { k: number; r: DOMRect } | null {
  for (let j = k; j < Math.min(span.end, k + 12); j++) {
    const r = charRect(m, j);
    if (r) return { k: j, r };
  }
  for (let j = k - 1; j >= Math.max(span.start, k - 12); j--) {
    const r = charRect(m, j);
    if (r) return { k: j, r };
  }
  return null;
}

/** First offset in [a, b) whose character box passes test, assuming test is monotone in text order. */
function firstWhere(m: TextModel, a: number, b: number, test: (r: DOMRect) => boolean): number {
  let lo = a;
  let hi = b;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    const p = probe(m, mid, { start: a, end: b });
    if (!p) return b;
    if (test(p.r)) hi = Math.min(mid, p.k);
    else lo = Math.max(mid, p.k) + 1;
  }
  return lo;
}

/** Most characters looked at one by one when text does not run top to bottom. */
const SCAN_LIMIT = 4000;

/**
 * The line at a client y found without assuming text order matches vertical order: the text
 * node whose box crosses y, then its characters on that line, widened while neighbours stay on it.
 */
function scanLine(m: TextModel, span: Span, y: number): Span | null {
  const range = m.doc.createRange();
  let k = -1;
  let box: DOMRect | null = null;
  for (let i = Math.max(0, m.segAt(span.start)); i < m.segs.length; i++) {
    const s = m.segs[i]!;
    if (s.start >= span.end) break;
    range.selectNodeContents(s.node);
    let crosses = false;
    for (const r of range.getClientRects()) if (r.height > 0 && y >= r.top && y < r.bottom) crosses = true;
    if (!crosses) continue;
    const from = Math.max(s.start, span.start);
    const to = Math.min(s.start + s.len, span.end, from + SCAN_LIMIT);
    for (let j = from; j < to; j++) {
      const r = charRect(m, j);
      if (r && r.width > 0 && y >= r.top && y < r.bottom) {
        k = j;
        box = r;
        break;
      }
    }
    if (k >= 0) break;
  }
  if (k < 0 || !box) return null;
  const mid = (r: DOMRect) => (r.top + r.bottom) / 2;
  const on = (j: number) => {
    const r = charRect(m, j);
    return !r || (mid(r) >= box!.top && mid(r) <= box!.bottom);
  };
  let s = k;
  let e = k + 1;
  while (s > span.start && k - s < SCAN_LIMIT && on(s - 1)) s--;
  while (e < span.end && e - k < SCAN_LIMIT && on(e)) e++;
  return { start: s, end: e };
}

/**
 * The line of a block at a client y, as a model span. which = 'first' or 'last'
 * takes the block's first or last line. In a gap between lines, the next line counts.
 */
export function lineAt(m: TextModel, span: Span, y: number | 'first' | 'last'): Span | null {
  if (span.end <= span.start) return null;
  let k: number;
  if (y === 'first') k = span.start;
  else if (y === 'last') k = span.end - 1;
  else {
    k = firstWhere(m, span.start, span.end, (r) => r.bottom > y);
    if (k >= span.end) k = span.end - 1;
  }
  const p = probe(m, k, span);
  if (!p) return null;
  const top = p.r.top;
  const bottom = p.r.bottom;
  // Floats and inline blocks break text order from top to bottom. When the search lands more
  // than half a line away from y, look for the line that really crosses y. In a gap between
  // lines none does, and the line the search found, the next one, still counts.
  const lh = bottom - top;
  const far = typeof y === 'number' && (y < top - lh / 2 || y > bottom + lh / 2);
  const hit = far ? scanLine(m, span, y) : null;
  let s = hit ? hit.start : firstWhere(m, span.start, p.k + 1, (r) => (r.top + r.bottom) / 2 > top);
  let e = hit ? hit.end : firstWhere(m, p.k, span.end, (r) => (r.top + r.bottom) / 2 > bottom);
  const t = m.text;
  while (s < e && t.charCodeAt(s) === 32) s++;
  while (e > s && t.charCodeAt(e - 1) === 32) e--;
  return e > s ? { start: s, end: e } : null;
}
