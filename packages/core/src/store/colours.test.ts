/**
 * Colours and sizes from the tool options, both ways. A record written with them loads whole in
 * this version, through storage, an archive and Markdown. A record of the colours every earlier
 * version wrote draws as it always did. Earlier versions draw a colour they do not know in the
 * first colour of its tool (render/theme.ts has done so since 0.1.0), and every width as written,
 * since the outline is stored.
 */
import { describe, expect, it } from 'vitest';
import { PALETTES, realColor, varColor } from '../render/theme';
import type { Note } from '../types';
import { NEW_COLOURS } from './colours.fixture';
import { toMarkdown } from './markdown';
import { memoryKV } from './memory';
import { createStore } from './store';
import { exportArchive, importArchive, unpack } from './sync';
import { identity } from './testkit';
import { cleanRecord } from './validate';

const json = <T>(v: T): T => JSON.parse(JSON.stringify(v));
/** Notes in a fixed order: the store keeps its own. */
const byId = <T extends { id: string }>(xs: T[] | undefined): T[] =>
  [...(xs ?? [])].sort((a, b) => a.id.localeCompare(b.id));
/** Each stroke and mark as written, whatever the order a merge puts them in. */
const inks = (notes: Note[] | undefined) =>
  byId(notes).map((n) => ({ id: n.id, mark: n.mark, strokes: byId(n.strokes) }));

describe('a record with the new colours and sizes', () => {
  it('passes the check whole, every field as it was written', () => {
    const { rec, dropped } = cleanRecord(json(NEW_COLOURS));
    expect(dropped).toEqual([]);
    expect(rec).toEqual(NEW_COLOURS);
  });

  it('is drawn in the colour of its name in each theme, and a theme switch needs no repaint', () => {
    const want: [string, 'pen' | 'hi', string, string][] = [
      ['ink-5', 'pen', '#6b3fb5', '#c3a3ff'],
      ['ink-8', 'pen', '#b0207a', '#ff8fd0'],
      ['ink-4', 'pen', '#1d7a3a', '#6fd38c'],
      ['hi-3', 'hi', '#ff9ecf', '#8a2c5c'],
      ['hi-6', 'hi', '#d4b8ff', '#5a3a8a'],
    ];
    for (const [c, tool, light, dark] of want) {
      expect(realColor('light', c, tool), c).toBe(light);
      expect(realColor('dark', c, tool), c).toBe(dark);
      expect(varColor(c, tool), c).toBe(`var(--c-${c})`);
    }
  });

  it('keeps through storage and an archive, and Markdown lists its notes', async () => {
    const id = identity();
    const kv = memoryKV();
    await createStore(kv).save(json(NEW_COLOURS), id);
    const back = await createStore(kv).load(id);
    // The store keeps strokes in time order and a note's time as its last stroke's: each comes back as written.
    expect(inks(back?.notes)).toEqual(inks(NEW_COLOURS.notes));
    const zip = await exportArchive(createStore(kv));
    expect(unpack(zip).size).toBeGreaterThan(0);
    const other = createStore(memoryKV());
    const rep = await importArchive(other, zip);
    expect(rep.errors).toEqual([]);
    expect(inks((await other.load(id))?.notes)).toEqual(inks(NEW_COLOURS.notes));
    const md = toMarkdown([json(NEW_COLOURS)]);
    expect(md.match(/^- (Handwriting|Highlight|Underline),/gm)).toEqual([
      '- Handwriting,',
      '- Highlight,',
      '- Highlight,',
      '- Underline,',
    ]);
  });
});

describe('the colours earlier versions wrote', () => {
  it('keep the values they shipped with, in both themes', () => {
    expect(PALETTES.light).toMatchObject({
      'ink-1': '#1f2a44',
      'ink-2': '#d03a2f',
      'hi-1': '#ffe14d',
      'hi-2': '#8fe3a1',
    });
    expect(PALETTES.dark).toMatchObject({
      'ink-1': '#e8ecf4',
      'ink-2': '#ff8a7a',
      'hi-1': '#8c7a00',
      'hi-2': '#1f7a3c',
    });
  });

  it('a name no version knows is still drawn in the first colour of its tool, as before', () => {
    expect(realColor('light', 'ink-9', 'pen')).toBe('#1f2a44');
    expect(realColor('dark', 'hi-7', 'hi')).toBe('#8c7a00');
    expect(varColor('ink-9', 'pen')).toBe('var(--c-ink-1)');
    // A stored value that is not a name or a hex colour never reaches the page's style.
    expect(varColor('url(x)', 'hi')).toBe('var(--c-hi-1)');
  });
});
