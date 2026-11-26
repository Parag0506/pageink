import { expect, test } from 'vitest';
import { cleanText, hasUnsafe, humanClasses, isGeneratedClass } from './hints';

/** Characters that turn text direction round, and a backtick. */
const RLO = String.fromCharCode(0x202e);
const LRI = String.fromCharCode(0x2066);
const TICK = String.fromCharCode(0x60);

test('page text loses control characters, backticks and direction marks, and is cut short', () => {
  expect(cleanText(`a\u0000b\u001fc${TICK}d${RLO}e${LRI}f`, 100)).toBe('a b c d e f');
  expect(cleanText('  many\n\n  lines\tand   spaces ', 100)).toBe('many lines and spaces');
  expect(cleanText('x'.repeat(300), 200)).toHaveLength(200);
  expect(cleanText('x'.repeat(300), 200).endsWith('…')).toBe(true);
  // A character outside the basic plane is never split in two.
  const cut = cleanText('😀'.repeat(10), 5);
  expect(Array.from(cut)).toHaveLength(5);
  expect(cleanText(null, 10)).toBe('');
});

test('hasUnsafe finds what cleanText takes out', () => {
  expect(hasUnsafe('plain-name_1')).toBe(false);
  expect(hasUnsafe('a`b')).toBe(true);
  expect(hasUnsafe('a\nb')).toBe(true);
  expect(hasUnsafe(`a${RLO}b`)).toBe(true);
});

test('generated class names are told from written ones', () => {
  for (const c of [
    'card',
    'pricing-table',
    'btn-primary',
    'nav__item',
    'card_title',
    'mt-4',
    'col-12',
    'is-active',
  ])
    expect(isGeneratedClass(c), c).toBe(false);
  for (const c of [
    'css-1x2y3z',
    'sc-bdVaJa',
    'jsx-2810744157',
    'svelte-1abc2de',
    '_btn_x7f3a_12',
    'Button_root__a1B2c',
    'a1b2c3d4',
    'emotion-0',
  ])
    expect(isGeneratedClass(c), c).toBe(true);
});

test('humanClasses keeps written classes in page order, once each', () => {
  const el = { classList: ['card', 'css-9xk2a1', 'featured', 'card'] } as unknown as Element;
  expect(humanClasses(el)).toEqual(['card', 'featured']);
});
