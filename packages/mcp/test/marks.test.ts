import { expect, test } from 'vitest';
import { MarkMap } from '../src/marks';

const brief1 = [
  { id: 'm1', note: 'n-ring' },
  { id: 'm2', note: 'n-word' },
  { id: 'm3', note: 'n-cross' },
];

test('maps mark ids of the last brief to note ids', () => {
  const map = new MarkMap();
  expect(map.empty).toBe(true);
  map.set(brief1);
  expect(map.empty).toBe(false);
  expect(map.ids()).toEqual(['m1', 'm2', 'm3']);
  expect(map.note('m2')).toBe('n-word');
  expect(map.notesFor(['m3', 'm1'])).toEqual({ notes: ['n-cross', 'n-ring'], unknown: [] });
});

test('a note split into two marks is resolved once', () => {
  const map = new MarkMap();
  map.set([
    { id: 'm1', note: 'n-both' },
    { id: 'm2', note: 'n-both' },
    { id: 'm3', note: 'n-other' },
  ]);
  expect(map.notesFor(['m1', 'm2'])).toEqual({ notes: ['n-both'], unknown: [] });
  expect(map.marksOf(['n-both'])).toEqual(['m1', 'm2']);
});

test('ids the last brief did not have are reported, each once', () => {
  const map = new MarkMap();
  map.set(brief1);
  expect(map.notesFor(['m9', 'm1', 'm9'])).toEqual({ notes: ['n-ring'], unknown: ['m9'] });
});

test('mark ids are renumbered in every brief: the old meaning is forgotten', () => {
  const map = new MarkMap();
  map.set(brief1);
  // The ring was resolved, so the next brief numbers from the word.
  map.set([
    { id: 'm1', note: 'n-word' },
    { id: 'm2', note: 'n-cross' },
  ]);
  expect(map.note('m1')).toBe('n-word');
  expect(map.has('m3')).toBe(false);
  expect(map.notesFor(['m3']).unknown).toEqual(['m3']);
  // Notes shown in any brief of the session are remembered.
  expect(map.wasShown('n-ring')).toBe(true);
  expect(map.wasShown('n-never')).toBe(false);
});

test('an empty brief leaves no ids', () => {
  const map = new MarkMap();
  map.set(brief1);
  map.set([]);
  expect(map.empty).toBe(true);
  expect(map.notesFor(['m1'])).toEqual({ notes: [], unknown: ['m1'] });
});
