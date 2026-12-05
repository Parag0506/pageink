// When a note that only its references place is truly gone (ANCHORING 8, "Truly gone").
import { afterEach, expect, test } from 'vitest';
import type { Anchor } from '../types';
import { sectionGone } from './view';

afterEach(() => {
  document.body.innerHTML = '';
});

const words = (css: string, more: Partial<Anchor> = {}): Anchor =>
  ({
    type: 'text',
    quote: { exact: 'words', prefix: '', suffix: '' },
    path: { css, xpath: '' },
    hash: '',
    pos: { start: 0, end: 0 },
    ...more,
  }) as Anchor;

test('a note on words is gone with the element round them, and with its nearest reference', () => {
  document.body.innerHTML = '<section id="sec"><p>Words</p></section><p id="near">Near</p>';
  const refs = [{ css: '#near', h: 'x', x: 0, y: 0 }];
  expect(sectionGone(document, words('#sec > p:nth-of-type(1)', { refs }))).toBe(false);
  document.getElementById('near')!.remove();
  expect(sectionGone(document, words('#sec > p:nth-of-type(1)', { refs }))).toBe(true);
  document.body.innerHTML = '<p id="near">Near</p>';
  expect(sectionGone(document, words('#sec > p:nth-of-type(1)', { refs }))).toBe(true);
});

test('live text a script keeps changing is not gone with the element round it', () => {
  document.body.innerHTML = '<h2 id="head">Live</h2>';
  const refs = [{ css: '#head', h: 'x', x: 0, y: 0 }];
  const live = { pre: '', post: '', tag: 'div', x: 0, y: 0 };
  expect(sectionGone(document, words('#player > div:nth-of-type(1)', { refs, live }))).toBe(false);
});

test('a note on a box is gone with the page’s own part round the box, not with the slot', () => {
  document.body.innerHTML = '<div id="pair"><p>Side words</p></div>';
  const box = {
    n: 2,
    up: [
      { tag: 'iframe', x: 0, y: 0, w: 300, h: 250 },
      { tag: 'div', id: 'sa', x: 0, y: 0, w: 300, h: 250 },
      { tag: 'div', id: 'pair', x: 0, y: 0, w: 900, h: 250 },
    ],
    pre: '',
    post: '',
    path: { css: '#sa > iframe:nth-of-type(1)', xpath: '' },
  };
  const a = words('#sa > iframe:nth-of-type(1)', { type: 'media', box });
  expect(sectionGone(document, a)).toBe(false);
  document.getElementById('pair')!.remove();
  expect(sectionGone(document, a)).toBe(true);
});
