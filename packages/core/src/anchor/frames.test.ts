import { describe, expect, test } from 'vitest';
import type { Note } from '../types';
import { type FramePlace, pickFrames } from './frames';

const at = (url: string, xpath = '/html[1]/body[1]/iframe[1]'): FramePlace => ({
  url,
  path: { css: '', xpath },
});

function noteIn(id: string, frame?: FramePlace): Note {
  return {
    id,
    createdAt: 1,
    updatedAt: 1,
    device: 't',
    kind: 'ink',
    anchor: {
      type: 'text',
      quote: { exact: 'words', prefix: '', suffix: '' },
      path: { css: 'p', xpath: '/html/body/p' },
      pos: { start: 0, end: 5 },
      hash: 'h',
      place: 'on',
      ...(frame ? { frame } : {}),
    },
    frame: { w: 10, h: 10, fontPx: 16, viewportW: 800 },
    strokes: [],
  };
}

const ONE = '/html[1]/body[1]/iframe[1]';
const TWO = '/html[1]/body[1]/iframe[2]';
const pick = (notes: Note[], frames: [number, FramePlace][]) =>
  Object.fromEntries(pickFrames(notes, new Map(frames)));

describe('pickFrames', () => {
  test('a note goes to the frame at its address and place, and notes of the top page to none', () => {
    const notes = [noteIn('top'), noteIn('a', at('https://a.example/child.html'))];
    expect(pick(notes, [[3, at('https://a.example/child.html')]])).toEqual({ 3: ['a'] });
  });

  test('a frame whose query or hash changed still gets the note, in the same place first', () => {
    const n = noteIn('a', at('https://a.example/child.html?session=old'));
    expect(pick([n], [[3, at('https://a.example/child.html')]])).toEqual({ 3: ['a'] });
    expect(pick([n], [[3, at('https://a.example/child.html?session=new#top')]])).toEqual({ 3: ['a'] });
    expect(
      pick(
        [n],
        [
          [3, at('https://a.example/child.html', TWO)],
          [4, at('https://a.example/child.html?session=new', ONE)],
        ],
      ),
    ).toEqual({ 4: ['a'] });
  });

  test('the exact address wins over a loose match, wherever that frame is', () => {
    const n = noteIn('a', at('https://a.example/child.html?session=old'));
    expect(
      pick(
        [n],
        [
          [3, at('https://a.example/child.html?session=new', ONE)],
          [4, at('https://a.example/child.html?session=old', TWO)],
        ],
      ),
    ).toEqual({ 4: ['a'] });
  });

  test('of two frames with the same address, the one in the note’s place gets it', () => {
    const n = noteIn('a', at('https://a.example/child.html', TWO));
    expect(
      pick(
        [n],
        [
          [3, at('https://a.example/child.html', ONE)],
          [4, at('https://a.example/child.html', TWO)],
        ],
      ),
    ).toEqual({ 4: ['a'] });
    // Neither in its place: always the same one of the two, the first by id.
    const m = noteIn('b', at('https://a.example/child.html', '/html[1]/body[1]/iframe[9]'));
    const twins: [number, FramePlace][] = [
      [8, at('https://a.example/child.html', TWO)],
      [5, at('https://a.example/child.html', ONE)],
    ];
    expect(pick([m], twins)).toEqual({ 5: ['b'] });
  });

  test('another page of the same origin gets the note only in the same place', () => {
    const n = noteIn('a', at('https://a.example/old.html'));
    expect(pick([n], [[3, at('https://a.example/new.html', TWO)]])).toEqual({});
    expect(pick([n], [[3, at('https://a.example/new.html', '')]])).toEqual({});
    expect(pick([n], [[3, at('https://a.example/new.html', ONE)]])).toEqual({ 3: ['a'] });
  });

  test('never a frame of another origin, even at the same path and place', () => {
    const n = noteIn('a', at('https://a.example/child.html'));
    expect(pick([n], [[3, at('https://b.example/child.html')]])).toEqual({});
    expect(pick([n], [[3, at('http://a.example/child.html')]])).toEqual({});
    expect(pick([n], [[3, at('https://a.example:8443/child.html')]])).toEqual({});
  });

  test('a frame with no origin of its own matches only exactly', () => {
    const n = noteIn('a', at('about:blank'));
    expect(pick([n], [[3, at('about:blank')]])).toEqual({ 3: ['a'] });
    expect(pick([n], [[3, at('about:srcdoc')]])).toEqual({});
    const d = noteIn('d', at('data:text/html,one'));
    expect(pick([d], [[3, at('data:text/html,two')]])).toEqual({});
  });

  test('a note whose frame is gone goes to no frame', () => {
    const n = noteIn('a', at('https://a.example/child.html'));
    expect(pick([n], [])).toEqual({});
    expect(pick([n], [[3, at('https://c.example/other.html')]])).toEqual({});
  });

  test('a note stored without a place still matches by its address', () => {
    const n = noteIn('a', { url: 'https://a.example/child.html?x=1' } as FramePlace);
    expect(pick([n], [[3, at('https://a.example/child.html')]])).toEqual({ 3: ['a'] });
  });

  test('150 notes split over frames as each one matches', () => {
    const notes = Array.from({ length: 150 }, (_, i) =>
      noteIn(
        `n${i}`,
        at(i % 3 === 0 ? 'https://a.example/child.html?s=old' : 'https://a.example/gone.html', TWO),
      ),
    );
    const out = pickFrames(
      notes,
      new Map([
        [3, at('https://a.example/child.html', ONE)],
        [4, at('https://b.example/gone.html', TWO)],
      ]),
    );
    expect(out.get(3)).toHaveLength(50);
    expect(out.has(4)).toBe(false);
  });
});
