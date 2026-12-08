import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import type { Theme } from '../types';
import { luminance, PALETTES, realColor, themeVars, varColor } from './theme';

const INKS = ['ink-1', 'ink-2', 'ink-3', 'ink-4', 'ink-5', 'ink-6', 'ink-7', 'ink-8'] as const;
const HIS = ['hi-1', 'hi-2', 'hi-3', 'hi-4', 'hi-5', 'hi-6'] as const;
const NAMES = [...INKS, ...HIS];
/** The first four keep the values they shipped with, and the contrast rules below are for the rest. */
const OLD = ['ink-1', 'ink-2', 'hi-1', 'hi-2'];
const THEMES: Theme[] = ['light', 'dark'];

const rgb = (h: string): [number, number, number] =>
  [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
const lum = (h: string): number => luminance(...rgb(h));
const contrast = (a: string, b: string): number => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
};
/** Screen blend of a highlighter over a page colour, per sRGB channel, as the layer's host does. */
const screen = (a: string, b: string): string => {
  const [p, q] = [rgb(a), rgb(b)];
  return `#${p
    .map((v, i) =>
      Math.round(255 - ((255 - v) * (255 - q[i]!)) / 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
};
/** OKLab, where a straight distance follows how far apart two colours look. */
const oklab = (h: string): number[] => {
  const [r, g, b] = rgb(h).map((v) => {
    const x = v / 255;
    return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
};
const apart = (a: string, b: string): number => {
  const [p, q] = [oklab(a), oklab(b)];
  return Math.hypot(...p.map((v, i) => v - q[i]!));
};
/** About four times the smallest difference people see between two flat colours side by side. */
const MIN_APART = 0.08;

describe('palettes', () => {
  test('8 ink and 6 highlighter colours in each theme, all plain hex', () => {
    for (const t of THEMES)
      for (const n of NAMES) expect(PALETTES[t][n], `${t} ${n}`).toMatch(/^#[0-9a-f]{6}$/);
  });

  test('the first four colours keep the values they shipped with', () => {
    expect(OLD.map((n) => PALETTES.light[n as 'ink-1'])).toEqual([
      '#1f2a44',
      '#d03a2f',
      '#ffe14d',
      '#8fe3a1',
    ]);
    expect(OLD.map((n) => PALETTES.dark[n as 'ink-1'])).toEqual(['#e8ecf4', '#ff8a7a', '#8c7a00', '#1f7a3c']);
  });

  test.each(THEMES)('new ink colours read at 4.5:1 on a %s page', (t) => {
    const page = t === 'light' ? '#ffffff' : '#1e1e1e';
    for (const n of INKS.filter((k) => !OLD.includes(k)))
      expect(contrast(PALETTES[t][n], page), `${t} ${n}`).toBeGreaterThanOrEqual(4.5);
  });

  test('new highlighter colours keep black words at 4.5:1 under a multiply blend on a light page', () => {
    // Multiply leaves black words black and turns the white paper into the highlighter colour.
    for (const n of HIS.filter((k) => !OLD.includes(k)))
      expect(contrast(PALETTES.light[n], '#000000'), n).toBeGreaterThanOrEqual(4.5);
  });

  test('new highlighter colours keep white words at 4.5:1 under a screen blend on a dark page', () => {
    // Screen leaves white words white and lightens the dark paper.
    for (const n of HIS.filter((k) => !OLD.includes(k)))
      expect(contrast('#ffffff', screen(PALETTES.dark[n], '#1e1e1e')), n).toBeGreaterThanOrEqual(4.5);
  });

  test.each(THEMES)('no two colours of one family look alike in the %s theme', (t) => {
    for (const fam of [INKS, HIS])
      for (const a of fam)
        for (const b of fam)
          if (a < b)
            expect(apart(PALETTES[t][a], PALETTES[t][b]), `${t} ${a} ${b}`).toBeGreaterThanOrEqual(MIN_APART);
  });
});

describe('names to colours', () => {
  test('themeVars has a custom property for every colour name', () => {
    for (const t of THEMES) {
      const v = themeVars(t);
      for (const n of NAMES) expect(v[`--c-${n}`]).toBe(PALETTES[t][n]);
    }
  });

  test('every name maps to its palette entry and its custom property', () => {
    for (const n of NAMES) {
      const tool = n.startsWith('hi') ? 'hi' : 'pen';
      expect(realColor('dark', n, tool)).toBe(PALETTES.dark[n]);
      expect(varColor(n, tool)).toBe(`var(--c-${n})`);
    }
  });

  test('a name past the palette draws as the first colour of its tool', () => {
    expect(realColor('light', 'ink-9', 'pen')).toBe(PALETTES.light['ink-1']);
    expect(varColor('hi-7', 'hi')).toBe('var(--c-hi-1)');
  });
});

test('the Swift app has the same palettes, read from InkThumb.swift', () => {
  const swift = readFileSync(
    fileURLToPath(new URL('../../../../apple/Shared/InkThumb.swift', import.meta.url)),
    'utf8',
  );
  for (const t of THEMES) {
    const table = new RegExp(`static let ${t}: \\[String: Int\\] = \\[([^\\]]*)\\]`).exec(swift)?.[1] ?? '';
    const read = Object.fromEntries(
      [...table.matchAll(/"([\w-]+)":\s*0x([0-9A-Fa-f]{6})/g)].map((m) => [m[1], `#${m[2]!.toLowerCase()}`]),
    );
    expect(read).toEqual(Object.fromEntries(NAMES.map((n) => [n, PALETTES[t][n]])));
  }
});
