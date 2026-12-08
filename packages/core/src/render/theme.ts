import type { InkColor, StrokeTool, Theme } from '../types';

/** Semantic colour names: 8 for the pen, 6 for the highlighter. */
export type ColorName = `ink-${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}` | `hi-${1 | 2 | 3 | 4 | 5 | 6}`;

export interface Palette extends Record<ColorName, string> {
  lead: string;
  sel: string;
  badgeBg: string;
  badgeFg: string;
  /** How highlighter ink mixes with the page so text stays readable. */
  blend: 'multiply' | 'screen';
}

/**
 * The stroke colours of a theme, six hex digits each: ink-1 to ink-8, then hi-1 to hi-6. Packed
 * because this module is in the view chunk on every page with ink. brand/colours.md has the table.
 */
const packed = (s: string, rest: Omit<Palette, ColorName>): Palette => {
  const p = { ...rest } as Palette;
  s.match(/.{6}/g)?.forEach((h, i) => {
    p[(i < 8 ? `ink-${i + 1}` : `hi-${i - 7}`) as ColorName] = `#${h}`;
  });
  return p;
};

// Marked pure, so a script that reads the theme helpers but not the palettes (the frame watch)
// leaves them out.
export const PALETTES: Record<Theme, Palette> = {
  light: /* @__PURE__ */ packed(
    '1f2a44d03a2f1f5fd11d7a3a6b3fb5a854006e4a2eb0207affe14d8fe3a1ff9ecf9fd3ffffc078d4b8ff',
    {
      lead: '#8a8f98',
      sel: '#9a5530',
      badgeBg: '#2f241c',
      badgeFg: '#ffffff',
      blend: 'multiply',
    },
  ),
  dark: /* @__PURE__ */ packed(
    'e8ecf4ff8a7a7fb0ff6fd38cc3a3ffffb454c49a78ff8fd08c7a001f7a3c8a2c5c1f5a8a8a4a005a3a8a',
    {
      lead: '#9aa3b2',
      sel: '#e0a77b',
      badgeBg: '#f3ebdd',
      badgeFg: '#2f241c',
      blend: 'screen',
    },
  ),
};

/** A colour name the palettes hold. Any other name is drawn in the first colour of its tool. */
const SEMANTIC = /^(ink-[1-8]|hi-[1-6])$/;
const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/**
 * Real colour for a stored colour. Only semantic names and hex colours are
 * accepted, because the value comes from synced storage and must never carry
 * a url() or other CSS into the page.
 */
export function realColor(theme: Theme, c: InkColor, tool: StrokeTool): string {
  const p = PALETTES[theme];
  if (SEMANTIC.test(c)) return p[c as ColorName];
  if (HEX.test(c)) return c;
  return tool === 'hi' ? p['hi-1'] : p['ink-1'];
}

/** CSS value used inside the layer, so a theme switch needs no repaint by script. */
export function varColor(c: InkColor, tool: StrokeTool): string {
  if (SEMANTIC.test(c)) return `var(--c-${c})`;
  if (HEX.test(c)) return c;
  return tool === 'hi' ? 'var(--c-hi-1)' : 'var(--c-ink-1)';
}

/** The palette as the layer's custom properties: --c-ink-1, --c-badge-bg and so on, and --hi-blend. */
export function themeVars(t: Theme): Record<string, string> {
  const p = PALETTES[t];
  const v: Record<string, string> = {};
  for (const k in p)
    v[k === 'blend' ? '--hi-blend' : `--c-${k.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`] =
      p[k as keyof Palette];
  return v;
}

/** Parse a computed colour into sRGB and alpha. Null when it is not rgb(). */
export function parseRgb(s: string): [number, number, number, number] | null {
  const m = s.match(/^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i);
  if (!m) return null;
  let a = 1;
  if (m[4] !== undefined) a = m[4].endsWith('%') ? Number.parseFloat(m[4]) / 100 : Number(m[4]);
  return [Number(m[1]), Number(m[2]), Number(m[3]), a];
}

/** Any CSS colour to sRGB through a 1 px canvas, for oklch() and friends. */
function viaCanvas(doc: Document, s: string): [number, number, number, number] | null {
  const c = doc.createElement('canvas');
  c.width = 1;
  c.height = 1;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.fillStyle = s;
  ctx.fillRect(0, 0, 1, 1);
  const d = ctx.getImageData(0, 0, 1, 1).data;
  return [d[0]!, d[1]!, d[2]!, d[3]! / 255];
}

export function luminance(r: number, g: number, b: number): number {
  const ch = (v: number): number => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

/**
 * Theme of the page as the reader sees it: the first opaque background of
 * body or html, then the page's color-scheme, then the system preference.
 */
export function detectTheme(doc: Document): Theme {
  const win = doc.defaultView;
  if (!win) return 'light';
  for (const el of [doc.body, doc.documentElement]) {
    if (!el) continue;
    const bg = win.getComputedStyle(el).backgroundColor;
    const rgb = parseRgb(bg) ?? viaCanvas(doc, bg);
    if (rgb && rgb[3] > 0.5) return luminance(rgb[0], rgb[1], rgb[2]) < 0.2 ? 'dark' : 'light';
  }
  const scheme = win.getComputedStyle(doc.documentElement).colorScheme || '';
  if (!/dark/.test(scheme)) return 'light';
  if (!/light/.test(scheme)) return 'dark';
  return win.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}
