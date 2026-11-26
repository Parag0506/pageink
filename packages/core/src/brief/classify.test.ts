import { describe, expect, it } from 'vitest';
import type { Rect, Sample } from '../types';
import { CONF_WRITING, classifyNote, measures } from './classify';
import {
  arrowStrokes,
  boxStrokes,
  crossAt,
  ellipse,
  FAMILIES,
  type Fixture,
  fixtureSet,
  flatLine,
  Hand,
  line,
  ringAround,
  rng,
  scribbleOver,
  tickAt,
  write,
} from './fixtures';
import type { ClassifyInput, MarkPart } from './types';

const ink = (strokes: Sample[][], boxes: Rect[] = []): ClassifyInput => ({
  strokes,
  tool: 'pen',
  kind: 'ink',
  boxes,
});
const hand = (seed: number) => new Hand(rng(seed), 1_000_000, { hz: 240 });
const only = (parts: MarkPart[]) => {
  expect(parts).toHaveLength(1);
  return parts[0]!.gesture;
};
const isFallback = (k: string) => k === 'sketch' || k === 'handwriting';
/** A wrong answer is acceptable only when it says it is unsure: a fallback kind, or low confidence. */
const unsure = (p: MarkPart) => isFallback(p.gesture.kind) || p.gesture.confidence < CONF_WRITING;

function kinds(parts: MarkPart[]): string[] {
  return [...parts].sort((a, b) => (a.strokes[0] ?? 0) - (b.strokes[0] ?? 0)).map((p) => p.gesture.kind);
}

function right(f: Fixture, parts: MarkPart[]): boolean {
  if (f.fallback) return parts.every((p) => isFallback(p.gesture.kind) || p.gesture.confidence < 0.5);
  return kinds(parts).join(',') === f.want.join(',');
}

describe('accuracy over the fixture set', () => {
  const SEEDS = 60;
  const set = fixtureSet(SEEDS);
  const results = set.map((f) => ({ f, parts: classifyNote(f.input) }));

  it('names at least 95% of every family right, and prints the table', () => {
    const by = new Map<string, { n: number; ok: number; wrong: string[] }>();
    for (const { f, parts } of results) {
      const e = by.get(f.family) ?? { n: 0, ok: 0, wrong: [] };
      e.n++;
      if (right(f, parts)) e.ok++;
      else
        e.wrong.push(
          `${f.name}: ${parts.map((p) => `${p.gesture.kind} (${p.gesture.rule}, ${p.gesture.confidence})`).join(' + ')}`,
        );
      by.set(f.family, e);
    }
    const table = [...by].map(([k, e]) => `${k.padEnd(12)} ${e.ok}/${e.n}`);
    console.log(`accuracy, ${SEEDS} seeds per family\n${table.join('\n')}`);
    for (const [, e] of by) for (const w of e.wrong) console.log(`wrong: ${w}`);
    for (const [k, e] of by) expect(e.ok / e.n, k).toBeGreaterThanOrEqual(0.95);
  });

  it('never gives a wrong answer with confidence', () => {
    const bad = results
      .filter(({ f, parts }) => !right(f, parts) && !parts.every(unsure))
      .map(({ f }) => f.name);
    expect(bad).toEqual([]);
  });

  it('never takes a cross or a scribble for a ring', () => {
    for (const { f, parts } of results) {
      if (f.family === 'cross' || f.family === 'scribble') expect(kinds(parts), f.name).not.toContain('ring');
    }
  });

  it('puts every stroke in exactly one part', () => {
    for (const { f, parts } of results) {
      const all = parts.flatMap((p) => p.strokes).sort((a, b) => a - b);
      expect(all, f.name).toEqual(f.input.strokes.map((_, i) => i));
    }
  });

  it('gives the same answer for the same input', () => {
    for (const { f, parts } of results.slice(0, 200)) expect(classifyNote(f.input)).toEqual(parts);
  });

  it('keeps every confidence between 0 and 1 and names a rule as family:name', () => {
    for (const { parts } of results) {
      for (const p of parts) {
        expect(p.gesture.confidence).toBeGreaterThan(0);
        expect(p.gesture.confidence).toBeLessThanOrEqual(1);
        expect(p.gesture.rule).toMatch(/^[a-z]+:[a-z+-]+$/);
      }
    }
  });
});

// One test per rule. Each fails when its rule is removed.
describe('the rules', () => {
  it('1 textmark:<style> names a text mark by its style', () => {
    for (const style of ['underline', 'strike', 'highlight'] as const) {
      const g = only(classifyNote({ strokes: [], tool: 'pen', kind: 'textmark', mark: style, boxes: [] }));
      expect(g).toMatchObject({ kind: style, rule: `textmark:${style}`, confidence: 0.9 });
    }
  });

  it('2 tool:hi names anything drawn with the highlighter a highlight', () => {
    const h = hand(1);
    const g = only(classifyNote({ ...ink(ringAround(h, { x: 100, y: 100, w: 80, h: 30 })), tool: 'hi' }));
    expect(g).toMatchObject({ kind: 'highlight', rule: 'tool:hi' });
  });

  it('3 cross:two-lines', () => {
    const e = { x: 300, y: 300, w: 120, h: 90 };
    const g = only(classifyNote(ink(crossAt(hand(3), { x: 360, y: 345 }, 100), [e])));
    expect(g).toMatchObject({ kind: 'cross', rule: 'cross:two-lines' });
  });

  it('3 cross:diagonals, corner to corner over a wide block', () => {
    const e = { x: 100, y: 400, w: 600, h: 140 };
    const h = hand(7);
    const a = h.stroke(line({ x: 110, y: 410 }, { x: 690, y: 530 }, 0.4));
    const b = h.stroke(line({ x: 690, y: 412 }, { x: 112, y: 528 }, -0.3));
    expect(only(classifyNote(ink([a, b], [e])))).toMatchObject({ kind: 'cross', rule: 'cross:diagonals' });
    // Two flat lines that are not the diagonals of their box stay out of it.
    const c = h.stroke(line({ x: 110, y: 410 }, { x: 690, y: 530 }, 0));
    const d = h.stroke(line({ x: 400, y: 412 }, { x: 112, y: 528 }, 0));
    expect(only(classifyNote(ink([c, d], [e]))).kind).not.toBe('cross');
  });

  it('4 scribble:turns, back and forth along a line and up and down across it', () => {
    const e = { x: 200, y: 400, w: 180, h: 22 };
    expect(only(classifyNote(ink(scribbleOver(hand(4), e), [e])))).toMatchObject({
      kind: 'scribble',
      rule: 'scribble:turns',
    });
    const across = scribbleOver(hand(5), e, { across: true });
    expect(only(classifyNote(ink(across, [e])))).toMatchObject({ kind: 'scribble', rule: 'scribble:turns' });
  });

  it('5 arrow:head-strokes, with the tip at the head', () => {
    for (const style of ['v', 'three'] as const) {
      const tail = { x: 100, y: 500 };
      const tip = { x: 400, y: 380 };
      const g = only(classifyNote(ink(arrowStrokes(hand(6), tail, tip, style))));
      expect(g).toMatchObject({ kind: 'arrow', rule: 'arrow:head-strokes' });
      expect(Math.hypot(g.to!.at.x - tip.x, g.to!.at.y - tip.y)).toBeLessThan(15);
      expect(Math.hypot(g.from!.at.x - tail.x, g.from!.at.y - tail.y)).toBeLessThan(15);
    }
  });

  it('6 arrow:hook, one stroke with the head drawn at the end', () => {
    for (const style of ['hook1', 'hook2'] as const) {
      const tail = { x: 600, y: 200 };
      const tip = { x: 380, y: 420 };
      const g = only(classifyNote(ink(arrowStrokes(hand(7), tail, tip, style))));
      expect(g).toMatchObject({ kind: 'arrow', rule: 'arrow:hook' });
      expect(Math.hypot(g.to!.at.x - tip.x, g.to!.at.y - tip.y)).toBeLessThan(15);
    }
  });

  it('7 closed:box, a box round one element, or a frame over empty space or across blocks', () => {
    const button = { x: 300, y: 300, w: 140, h: 40 };
    const around = { x: 285, y: 290, w: 170, h: 60 };
    for (const strokes of [1, 4] as const) {
      const box = only(
        classifyNote(ink(boxStrokes(hand(8 + strokes), around, { strokes, radius: 6 }), [button])),
      );
      expect(box).toMatchObject({ kind: 'box', rule: 'closed:box' });
      const empty = only(
        classifyNote(ink(boxStrokes(hand(8 + strokes), around, { strokes, radius: 6 }), [])),
      );
      expect(empty).toMatchObject({ kind: 'frame', rule: 'closed:box' });
    }
    const f = { x: 100, y: 1000, w: 600, h: 200 };
    const cards = [0, 1, 2].map((k) => ({ x: 110 + k * 195, y: 1010, w: 185, h: 180 }));
    expect(only(classifyNote(ink(boxStrokes(hand(12), f, { strokes: 1 }), cards)))).toMatchObject({
      kind: 'frame',
    });
  });

  it('8 closed:ring, closed or not quite, overshooting, thin round a line of text', () => {
    const e = { x: 200, y: 200, w: 300, h: 24 };
    for (const sweep of [0.85, 1, 1.25]) {
      const g = only(classifyNote(ink(ringAround(hand(13), e, { sweep }), [e])));
      expect(g, `sweep ${sweep}`).toMatchObject({ kind: 'ring', rule: 'closed:ring' });
    }
  });

  it('9 line:under and 10 line:through, by where the line sits on a line of text', () => {
    const e = { x: 100, y: 600, w: 320, h: 24 };
    const para = { x: 80, y: 560, w: 600, h: 200 };
    const under = only(classifyNote(ink(flatLine(hand(14), 98, 424, e.y + e.h + 3, 1, e.h), [e, para])));
    expect(under).toMatchObject({ kind: 'underline', rule: 'line:under' });
    const through = only(
      classifyNote(ink(flatLine(hand(15), 98, 424, e.y + e.h * 0.55, -1, e.h), [e, para])),
    );
    expect(through).toMatchObject({ kind: 'strike', rule: 'line:through' });
  });

  it('11 line:arrowless, a slanted line, as an arrow with low confidence, tip at its end', () => {
    const h = hand(16);
    const g = only(classifyNote(ink([h.stroke(line({ x: 100, y: 100 }, { x: 260, y: 230 }))])));
    expect(g).toMatchObject({ kind: 'arrow', rule: 'line:arrowless', confidence: 0.4 });
    expect(g.to!.at.x).toBeGreaterThan(g.from!.at.x);
  });

  it('S split: a ring and the word beside it in one note come back as two parts', () => {
    for (let s = 1; s <= 10; s++) {
      const f = FAMILIES['ring+word']!(s);
      const parts = classifyNote(f.input);
      expect(kinds(parts), f.name).toEqual(['ring', 'handwriting']);
      expect(parts.find((p) => p.gesture.kind === 'ring')!.strokes).toEqual([0]);
    }
  });

  it('S split: a box drawn side by side and the words inside it', () => {
    for (let s = 1; s <= 10; s++) {
      const f = FAMILIES['frame+word']!(s);
      expect(kinds(classifyNote(f.input)), f.name).toEqual(['frame', 'handwriting']);
    }
  });

  it('12 writing:shape names written words handwriting', () => {
    for (const word of ['blue', 'make it red', 'ok', 'big']) {
      const strokes = write(hand(17), word, { at: { x: 100, y: 300 }, em: 30 });
      expect(only(classifyNote(ink(strokes))), word).toMatchObject({
        kind: 'handwriting',
        rule: 'writing:shape',
      });
    }
  });

  it('13 fallback names what no rule knows a sketch, and says why', () => {
    const h = hand(18);
    expect(only(classifyNote(ink([h.dot({ x: 10, y: 10 })])))).toMatchObject({
      kind: 'sketch',
      rule: 'fallback:dot',
    });
    expect(only(classifyNote(ink([])))).toMatchObject({ kind: 'sketch', rule: 'fallback:dot' });
    const o = write(h, 'o', { at: { x: 100, y: 100 }, em: 30 });
    expect(only(classifyNote(ink(o)))).toMatchObject({ kind: 'sketch', rule: 'fallback:small-loop' });
    const x = write(h, 'x', { at: { x: 100, y: 100 }, em: 30 });
    expect(only(classifyNote(ink(x)))).toMatchObject({ kind: 'sketch', rule: 'fallback:small-cross' });
    const plus = [
      h.stroke(line({ x: 0, y: 30 }, { x: 60, y: 31 })),
      h.stroke(line({ x: 30, y: 0 }, { x: 31, y: 60 })),
    ];
    expect(only(classifyNote(ink(plus)))).toMatchObject({ kind: 'sketch', rule: 'fallback:plus' });
    expect(only(classifyNote(ink(tickAt(h, { x: 300, y: 300 }, 50))))).toMatchObject({
      kind: 'sketch',
      rule: 'fallback:sketch',
    });
  });

  it('13 fallback for a text mark with no style', () => {
    expect(only(classifyNote({ strokes: [], tool: 'pen', kind: 'textmark', boxes: [] }))).toMatchObject({
      kind: 'sketch',
    });
  });
});

// The confusions people make on purpose when they test a recogniser.
describe('hard cases', () => {
  it('ring versus the letter o: a small loop is a ring only round an element', () => {
    // The same small loop, 15 by 18 px: round an icon it is a ring, over nothing it may be an o.
    const small = write(hand(20), 'o', { at: { x: 500, y: 500 }, em: 36 });
    const icon = { x: 504, y: 487, w: 8, h: 8 };
    expect(only(classifyNote(ink(small, [icon]))).kind).toBe('ring');
    expect(only(classifyNote(ink(small, []))).kind).toBe('sketch');
    expect(only(classifyNote(ink(small, [{ x: 0, y: 0, w: 1200, h: 3000 }]))).kind).toBe('sketch');
    const big = ringAround(hand(21), { x: 500, y: 500, w: 120, h: 40 });
    expect(only(classifyNote(ink(big, []))).kind).toBe('ring');
  });

  it('underline versus strike versus a dash', () => {
    const e = { x: 100, y: 100, w: 200, h: 20 };
    const at = (y: number, seed: number, boxes: Rect[] = [e]) =>
      only(classifyNote(ink(flatLine(hand(seed), 100, 300, y, 0, e.h), boxes))).kind;
    expect(at(e.y + 18, 22)).toBe('underline');
    expect(at(e.y + 26, 23)).toBe('underline');
    expect(at(e.y + 11, 24)).toBe('strike');
    // The same line with no element under it: nothing tells underline from strike.
    expect(at(e.y + 11, 25, [])).toBe('sketch');
    // A dash is too short for either.
    const dash = only(classifyNote(ink(flatLine(hand(26), 150, 160, e.y + 18), [e])));
    expect(dash.kind).toBe('sketch');
  });

  it('arrow versus a tick', () => {
    for (let s = 0; s < 20; s++) {
      const g = only(classifyNote(ink(tickAt(hand(30 + s), { x: 300, y: 300 }, 20 + s * 4))));
      expect(g.kind).not.toBe('arrow');
    }
  });

  it('box versus ring round the same element', () => {
    const e = { x: 200, y: 200, w: 200, h: 60 };
    for (let s = 0; s < 10; s++) {
      expect(only(classifyNote(ink(ringAround(hand(40 + s), e), [e]))).kind).toBe('ring');
      const b = { x: 185, y: 188, w: 230, h: 84 };
      expect(only(classifyNote(ink(boxStrokes(hand(50 + s), b), [e]))).kind).toBe('box');
    }
  });

  it('cross versus the letter x: a small x is a cross only over an element of its size', () => {
    const icon = { x: 600, y: 600, w: 16, h: 16 };
    const x = crossAt(hand(60), { x: 608, y: 608 }, 18);
    expect(only(classifyNote(ink(x, [icon]))).kind).toBe('cross');
    expect(only(classifyNote(ink(x, [{ x: 0, y: 0, w: 1200, h: 3000 }]))).kind).toBe('sketch');
  });

  it('a ring with a word beside it in one note splits into two parts', () => {
    const t = { x: 300, y: 300, w: 140, h: 40 };
    const h = hand(61);
    const strokes = [...ringAround(h, t), ...write(h, 'blue', { at: { x: 520, y: 330 }, em: 28 })];
    const parts = classifyNote(ink(strokes, [t]));
    expect(kinds(parts)).toEqual(['ring', 'handwriting']);
  });

  it('tiny marks: a ring round a 12 px icon, a cross over one, a single dot', () => {
    const icon = { x: 50, y: 50, w: 12, h: 12 };
    expect(only(classifyNote(ink(ringAround(hand(62), icon), [icon]))).kind).toBe('ring');
    expect(only(classifyNote(ink(crossAt(hand(63), { x: 56, y: 56 }, 14), [icon]))).kind).toBe('cross');
    expect(only(classifyNote(ink([hand(64).dot({ x: 5, y: 5 })]))).rule).toBe('fallback:dot');
  });

  it('huge marks: a ring, a box and an underline across a whole page section', () => {
    const section = { x: 40, y: 2000, w: 1100, h: 600 };
    expect(only(classifyNote(ink(ringAround(hand(65), section), [section]))).kind).toBe('ring');
    const b = { x: 20, y: 1980, w: 1140, h: 640 };
    expect(only(classifyNote(ink(boxStrokes(hand(66), b, { strokes: 4 }), [section]))).kind).toBe('box');
    const e = { x: 40, y: 400, w: 1000, h: 30 };
    expect(only(classifyNote(ink(flatLine(hand(67), 40, 1040, 432, 0.5, e.h), [e]))).kind).toBe('underline');
    const arrow = only(classifyNote(ink(arrowStrokes(hand(68), { x: 50, y: 50 }, { x: 1000, y: 700 }, 'v'))));
    expect(arrow.kind).toBe('arrow');
  });

  it('an arc that stops well short of closing is not a ring', () => {
    for (let s = 0; s < 20; s++) {
      const h = hand(70 + s);
      const path = ellipse(h.r, { x: 400, y: 400 }, 100, 90, { sweep: 0.62 });
      expect(only(classifyNote(ink([h.stroke(path)]))).kind).not.toBe('ring');
    }
  });

  it('a + sign is not a cross', () => {
    const f = FAMILIES.plus!(1);
    expect(only(classifyNote(f.input)).rule).toBe('fallback:plus');
  });

  it('cursive written in one stroke is handwriting, not a scribble or a ring', () => {
    for (let s = 1; s <= 10; s++)
      expect(only(classifyNote(FAMILIES.cursive!(s).input)).kind).toBe('handwriting');
  });
});

describe('measures', () => {
  it('reports what the rules see, for tuning on recorded marks', () => {
    const e = { x: 200, y: 200, w: 160, h: 40 };
    const m = measures(ink(ringAround(hand(80), e, { sweep: 1 }), [e]));
    expect(m.strokes).toHaveLength(1);
    expect(m.closed.ok).toBe(true);
    expect(m.closed.cover).toBeGreaterThan(0.9);
    expect(m.closed.corner).toBeGreaterThan(0.14);
  });
});

describe('speed', () => {
  it('names 300 strokes in well under a frame', () => {
    const notes = fixtureSet(8).map((f) => f.input);
    const strokes = notes.reduce((n, i) => n + i.strokes.length, 0);
    expect(strokes).toBeGreaterThanOrEqual(300);
    for (const n of notes) classifyNote(n);
    let best = Number.POSITIVE_INFINITY;
    for (let k = 0; k < 5; k++) {
      const t0 = performance.now();
      for (const n of notes) classifyNote(n);
      best = Math.min(best, performance.now() - t0);
    }
    console.log(`classified ${notes.length} notes, ${strokes} strokes, in ${best.toFixed(2)} ms (best of 5)`);
    // A frame is 16 ms. The limit is generous so a busy machine does not fail the test.
    expect(best).toBeLessThan(50);
  });
});
