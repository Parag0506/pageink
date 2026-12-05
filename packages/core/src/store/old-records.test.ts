/**
 * Records saved by released versions (0.2.0 to 0.2.2) and by the development builds after them,
 * with values this version's check holds out of range or too long. Each must load with its ink,
 * the page must keep saving, and what is written back must pass the check whole
 * (FORMAT "Reading stored data").
 */
import { describe, expect, it } from 'vitest';
import type { Note, PageRecord } from '../types';
import { memoryKV } from './memory';
import { emptyRecord } from './patch';
import { createStore, slotKeys } from './store';
import { exportArchive, importArchive, unpack } from './sync';
import { anchor, identity, note, stroke } from './testkit';
import { cleanRecord } from './validate';

const id = identity();
const main = slotKeys(id.key)[0]!;
const json = <T>(v: T): T => JSON.parse(JSON.stringify(v));

/** The box part a development build wrote for a note on a video inside an inline link (lab row L01). */
const inlineBox = {
  up: [
    { tag: 'video', x: 0, y: 0, w: 356, h: 200 },
    { tag: 'span', x: 0, y: -10.3333, w: 356, h: 18 },
    { tag: 'a', x: 0, y: -10.3333, w: 356, h: 18 },
    { tag: 'main', x: 0.01, y: -12.5, w: 700, h: 16 },
  ],
  n: 3,
  pre: 'the river runs past the old mill and',
  post: 'and the line goes on after it here',
  path: {
    css: 'body > main:nth-of-type(1) > p:nth-of-type(2) > a:nth-of-type(1) > span:nth-of-type(1) > video:nth-of-type(1)',
    xpath: '/html[1]/body[1]/main[1]/p[2]/a[1]/span[1]/video[1]',
  },
};

const onBox = (over: Partial<Note['anchor']> & Record<string, unknown>, nid = 'old1'): Note =>
  note({
    id: nid,
    anchor: {
      ...anchor(),
      type: 'media',
      quote: { exact: '', prefix: inlineBox.pre, suffix: inlineBox.post },
      ...over,
    },
  });

const cases: [string, () => unknown, (n: Note) => void][] = [
  [
    'development build: a box level of an inline link round a video, far more than ten heights away',
    () => onBox({ box: inlineBox }),
    (n) => {
      expect(n.anchor.box?.n).toBe(3);
      expect(n.anchor.box?.up.map((l) => l.y)).toEqual([0, -10, -10, -10]);
    },
  ],
  [
    'development build: a frame note whose frame box has such a level',
    () =>
      note({
        id: 'old1',
        anchor: {
          ...anchor(),
          frame: {
            url: 'https://ads.example/slot',
            path: { css: 'iframe', xpath: '/html[1]/body[1]/iframe[1]' },
            box: {
              ...inlineBox,
              up: [{ tag: 'iframe', x: 0.2, y: 0.3, w: 300, h: 250 }, inlineBox.up[1]!],
              n: 2,
            },
          },
        },
      }),
    (n) => expect(n.anchor.frame?.box?.up[1]?.y).toBe(-10),
  ],
  [
    'development build: a live part whose tag is longer than 40 characters',
    () =>
      note({
        id: 'old1',
        anchor: { ...anchor(), live: { tag: `x-${'a'.repeat(45)}`, x: 0, y: 0, pre: 'a', post: 'b' } },
      }),
    (n) => expect(n.anchor.live).toBeUndefined(),
  ],
  [
    '0.2.x: a page fraction out of range, and one stored as null for a page of no size',
    () => [
      note({ id: 'old1', anchor: { ...anchor(), frac: { x: 12.5, y: 0.2 } } }),
      json(note({ id: 'old2', anchor: { ...anchor(), frac: { x: Number.POSITIVE_INFINITY, y: 0 } } })),
    ],
    (n) => expect(n.anchor.frac).toBeUndefined(),
  ],
  [
    '0.2.x: the address of an element in a very deep tree, longer than 8192 characters',
    () =>
      note({
        id: 'old1',
        anchor: {
          ...anchor(),
          path: { css: `body > ${'x-y > '.repeat(2000)}p`, xpath: '/x-y[1]'.repeat(1400) },
        },
      }),
    (n) => expect(n.anchor.path).toEqual({ css: '', xpath: '' }),
  ],
  [
    '0.2.x: a stroke of a note moved between text of other sizes, wider than 1000',
    () => note({ id: 'old1', strokes: [{ ...note().strokes[0]!, w: 1500 }] }),
    (n) => expect(n.strokes[0]!.w).toBe(1000),
  ],
  [
    'a newer build: references written without their gap',
    () => note({ id: 'old1', anchor: { ...anchor(), refs: [{ css: 'p', h: 'h', x: 1, y: 2 }] as never } }),
    (n) => expect(n.anchor.refs).toEqual([{ css: 'p', h: 'h', x: 1, y: 2 }]),
  ],
  [
    'a newer minor version: fields this version does not know, on the note, its anchor and its strokes',
    () => {
      const n = note({ id: 'old1' }) as unknown as Record<string, unknown> & {
        anchor: object;
        strokes: object[];
      };
      return {
        ...n,
        tilt: 3,
        anchor: { ...n.anchor, shape: 'circle' },
        strokes: n.strokes.map((s) => ({ ...s, speed: 2 })),
      };
    },
    (n) => {
      expect(n).not.toHaveProperty('tilt');
      expect(n.anchor).not.toHaveProperty('shape');
      expect(n.strokes[0]).not.toHaveProperty('speed');
    },
  ],
];

describe('records saved by earlier versions', () => {
  it.each(cases)(
    '%s: shown, the page saves, and what is written back is whole',
    async (_name, make, check) => {
      const kv = memoryKV();
      const made = make();
      const olds = (Array.isArray(made) ? made : [made]) as Note[];
      const stored = json({ ...emptyRecord(id, 'Old'), updatedAt: 5, notes: olds });
      await kv.set({ [main]: stored });
      const store = createStore(kv);
      const rec = await store.load(id);
      expect(rec?.notes.map((n) => n.id)).toEqual(olds.map((n) => n.id));
      for (const n of rec!.notes) {
        const ink = (xs: Note['strokes']) => xs.map(({ id, pts, d }) => ({ id, pts, d }));
        expect(ink(n.strokes)).toEqual(ink(olds.find((o) => o.id === n.id)!.strokes));
        check(n);
      }
      // The page takes a new note.
      const added = note({ id: 'new1' });
      const out = await store.save({ ...rec!, notes: [...rec!.notes, added] }, id);
      expect(out.notes.map((n) => n.id).sort()).toEqual([...olds.map((n) => n.id), 'new1'].sort());
      const back = cleanRecord((await kv.get([main]))[main]);
      expect(back).toMatchObject({ problem: undefined, dropped: [], fixed: [] });
      expect(back.rec?.notes).toHaveLength(olds.length + 1);
    },
  );

  it('a record with more addresses than are kept, one of them too long, and a key longer than any address cap', async () => {
    const key = `https://example.org/${'k'.repeat(5000)}`;
    const urls = [
      key,
      `https://example.org/${'u'.repeat(5000)}`,
      ...Array.from({ length: 300 }, (_, i) => `https://example.org/p?i=${i}`),
    ];
    const kv = memoryKV();
    const at = slotKeys(key)[0]!;
    await kv.set({
      [at]: json({
        ...emptyRecord({ ...id, key }, 'Long'),
        urls,
        updatedAt: 5,
        notes: [note({ id: 'old1' })],
      }),
    });
    const store = createStore(kv);
    const rec = await store.get(key);
    expect(rec?.notes.map((n) => n.id)).toEqual(['old1']);
    expect(rec?.key).toBe(key);
    expect(rec?.urls.length).toBeLessThanOrEqual(256);
    expect(rec?.urls.every((u) => u.length <= 4096)).toBe(true);
    await store.save({ ...rec!, notes: [...rec!.notes, note({ id: 'new1' })] }, { ...id, key, aliases: [] });
    const back = cleanRecord((await kv.get([at]))[at]);
    expect(back).toMatchObject({ problem: undefined, dropped: [], fixed: [] });
    expect(back.rec?.notes.map((n) => n.id).sort()).toEqual(['new1', 'old1']);
  });

  it('a note that cannot be read is left out of what is shown, kept as it was, and the page saves', async () => {
    const bad = json(note({ id: 'bad1', strokes: [{ ...stroke(), d: 'M0 0 A1 1 0 0 1 2 2' }] }));
    const kv = memoryKV();
    await kv.set({
      [main]: json({ ...emptyRecord(id, 'Old'), updatedAt: 5, notes: [bad, note({ id: 'ok1' })] }),
    });
    const told: string[] = [];
    const { storeOver } = await import('./store');
    const store = storeOver(kv, { onBadRecord: (_k, p) => told.push(p) });
    const rec = await store.load(id);
    expect(rec?.notes.map((n) => n.id)).toEqual(['ok1']);
    expect(told).toEqual(['bad note 0.strokes.0.d']);
    await store.save({ ...rec!, notes: [...rec!.notes, note({ id: 'new1' })] }, id);
    const raw = (await kv.get([main]))[main] as PageRecord;
    expect(raw.notes.map((n) => n.id).sort()).toEqual(['bad1', 'new1', 'ok1']);
    expect(raw.notes.find((n) => n.id === 'bad1')).toEqual(bad);
  });

  it('an archive keeps a note that cannot be read as it was, and an import says it left it out', async () => {
    const bad = json(note({ id: 'bad1', strokes: [{ ...stroke(), d: 'M0 0 A1 1 0 0 1 2 2' }] }));
    const kv = memoryKV();
    await kv.set({
      [main]: json({
        ...emptyRecord(id, 'Old'),
        updatedAt: 5,
        notes: [bad, onBox({ box: inlineBox }, 'old2')],
      }),
    });
    const zip = await exportArchive(createStore(kv));
    const other = createStore(memoryKV());
    const rep = await importArchive(other, zip);
    // The box note is read with its levels at the nearest end of their range; the bad note is
    // reported, and stays in the archive as it was stored.
    expect(rep.errors).toHaveLength(1);
    expect(rep.errors[0]).toMatch(/left out bad note \d\.strokes\.0\.d/);
    expect((await other.load(id))?.notes.map((n) => n.id)).toEqual(['old2']);
    const files = unpack(zip);
    const text = new TextDecoder().decode([...files.values()][0]);
    expect(JSON.parse(text).notes).toContainEqual(bad);
  });
});
