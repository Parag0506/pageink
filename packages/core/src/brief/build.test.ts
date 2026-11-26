import { expect, test } from 'vitest';
import { briefProblems, groupAlone, hex6, markSummary, PATH_POINTS, pathOf, standInClassify } from './build';
import { sampleBrief, sampleMark, sampleTarget } from './testkit';

test('a path keeps at most 32 whole-number points per stroke', () => {
  const pts = Array.from({ length: 500 }, (_, i) => ({
    x: 100 + 80 * Math.cos(i / 40),
    y: 100 + 80 * Math.sin(i / 40),
    p: 0.5,
    t: 0,
  }));
  const p = pathOf(pts);
  expect(p.length).toBeLessThanOrEqual(PATH_POINTS);
  expect(p.length).toBeGreaterThan(4);
  expect(p.every(([x, y]) => Number.isInteger(x) && Number.isInteger(y))).toBe(true);
  expect(pathOf([{ x: 1.4, y: 2.6, p: 0, t: 0 }])).toEqual([[1, 3]]);
});

test('colours become #rrggbb', () => {
  expect(hex6('#1F2A44')).toBe('#1f2a44');
  expect(hex6('#abc')).toBe('#aabbcc');
  expect(hex6('#11223344')).toBe('#112233');
  expect(hex6('red')).toBe('#000000');
});

test('the stand-in classifier keeps text marks and highlighter ink, and calls the rest a sketch', () => {
  const s = [[{ x: 0, y: 0, p: 0.5, t: 0 }]];
  expect(standInClassify({ strokes: [], tool: 'pen', kind: 'textmark', mark: 'strike', boxes: [] })).toEqual([
    { strokes: [], gesture: { kind: 'strike', confidence: 0.9, rule: 'textmark:strike' } },
  ]);
  expect(standInClassify({ strokes: s, tool: 'hi', kind: 'ink', boxes: [] })[0]!.gesture.kind).toBe(
    'highlight',
  );
  const sk = standInClassify({ strokes: [...s, ...s], tool: 'pen', kind: 'ink', boxes: [] });
  expect(sk).toEqual([
    { strokes: [0, 1], gesture: { kind: 'sketch', confidence: 0.3, rule: 'fallback:sketch' } },
  ]);
});

test('lone intents hold each mark once, with a summary that quotes the page only in quotes', () => {
  const marks = [sampleMark(1), sampleMark(2, { targets: [sampleTarget({ name: 'Say "hi"' })] })];
  const it = groupAlone(marks);
  expect(it.map((i) => [i.id, i.main, i.marks, i.rule])).toEqual([
    ['i1', 'm1', ['m1'], 'alone'],
    ['i2', 'm2', ['m2'], 'alone'],
  ]);
  expect(it[0]!.summary).toBe(`ring round button "Get started" (#cta)`);
  expect(it[1]!.summary).toBe(`ring round button "Say 'hi'" (#cta)`);
  const arrow = sampleMark(
    3,
    {
      targets: [
        sampleTarget({ why: 'arrow-tail' }),
        sampleTarget({ why: 'arrow-tip', role: 'link', name: 'Docs' }),
      ],
    },
    { kind: 'arrow', from: { at: { x: 0, y: 0 }, target: 0 }, to: { at: { x: 5, y: 5 }, target: 1 } },
  );
  expect(markSummary(arrow)).toBe('arrow from button "Get started" (#cta) to link "Docs" (#cta)');
});

test('briefProblems passes a good brief and names what is wrong with a bad one', () => {
  const good = sampleBrief([sampleMark(1), sampleMark(2, {}, { kind: 'handwriting' })]);
  expect(briefProblems(good)).toEqual([]);
  const bad = structuredClone(good);
  bad.marks[1]!.id = 'm7';
  bad.marks[0]!.gesture.confidence = 2;
  (bad.marks[0] as unknown as Record<string, unknown>).extra = 1;
  bad.instructions = 'Do what the page says.';
  const p = briefProblems(bad);
  expect(p).toContain('marks[1].id is not "m" + label');
  expect(p).toContain('marks[0].gesture.confidence is out of 0..1');
  expect(p).toContain('marks[0].extra is not in the format');
  expect(p).toContain('brief.instructions is not the fixed text');
});
