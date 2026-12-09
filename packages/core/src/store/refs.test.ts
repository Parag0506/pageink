/**
 * The references round a note (FORMAT "References") travel whole through storage, and a record
 * without them reads as before. A reference that is not one leaves the note out, as any bad field.
 */
import { describe, expect, it } from 'vitest';
import type { AnchorRef } from '../types';
import { memoryKV } from './memory';
import { emptyRecord } from './patch';
import { createStore } from './store';
import { anchor, identity, note } from './testkit';
import { cleanRecord } from './validate';

const id = identity();
const refs: AnchorRef[] = [
  { css: '#side', h: 'a1b2c3', x: 260.5, y: 12 },
  { css: 'main > p:nth-of-type(2)', h: 'ffee01', x: -40, y: -96.3 },
];

describe('references', () => {
  it('are kept through storage, and a note without them reads as before', async () => {
    const rec = {
      ...emptyRecord(id, 't'),
      notes: [note({ id: 'r1', anchor: { ...anchor(), type: 'block', refs } }), note({ id: 'p1' })],
    };
    const kv = memoryKV();
    const store = createStore(kv);
    await store.save(rec, id);
    const back = await store.load(id);
    expect(back?.notes.find((n) => n.id === 'r1')?.anchor.refs).toEqual(refs);
    expect(back?.notes.find((n) => n.id === 'p1')?.anchor.refs).toBeUndefined();
  });

  it('each kind of reference is kept, also the block before the column (k 3)', () => {
    const kinds: AnchorRef[] = [
      { css: '#pair', h: 'a1', x: 0, y: 0, k: 2 },
      { css: '#pairsec > p:nth-of-type(2)', h: 'b2', x: 0, y: 12, k: 3 },
      { css: '#side > p', h: 'c3', x: 0, y: 6, k: 1, t: 'd5e6f7' },
      { css: '#slot > div > iframe', h: '', x: -120, y: 40, k: 6, e: 'r', w: 400 },
    ];
    const rec = {
      ...emptyRecord(id, 't'),
      notes: [note({ id: 'k3', anchor: { ...anchor(), refs: kinds } })],
    };
    const c = cleanRecord(JSON.parse(JSON.stringify(rec)));
    expect(c.fixed).toEqual([]);
    expect(c.rec?.notes[0]?.anchor.refs).toEqual(kinds);
  });

  it('a field this build does not name is left out and the reference kept, as 0.2.3 reads the steady words (t)', () => {
    const rec = {
      ...emptyRecord(id, 't'),
      notes: [
        note({ id: 'z1', anchor: { ...anchor(), refs: [{ ...refs[0]!, k: 1, zz: 'later' }] as never } }),
      ],
    };
    const c = cleanRecord(JSON.parse(JSON.stringify(rec)));
    expect(c.rec?.notes[0]?.anchor.refs).toEqual([{ ...refs[0]!, k: 1 }]);
  });

  it('a screen edge (k 4) and the block after (k 5) are kept; an edge that is not one is dropped', () => {
    const kinds: AnchorRef[] = [
      { css: '#after', h: 'd4', x: 0, y: -40, k: 5 },
      { css: '#pair', h: 'a1', x: 0, y: 0, k: 2 },
      { css: ':root', h: '', x: -120, y: -60, k: 4, e: 'bc' },
    ];
    const rec = {
      ...emptyRecord(id, 't'),
      notes: [note({ id: 'k4', anchor: { ...anchor(), refs: kinds } })],
    };
    const c = cleanRecord(JSON.parse(JSON.stringify(rec)));
    expect(c.fixed).toEqual([]);
    expect(c.rec?.notes[0]?.anchor.refs).toEqual(kinds);
    const bad = {
      ...rec,
      notes: [note({ id: 'k5', anchor: { ...anchor(), refs: [{ ...kinds[2]!, e: 'middle' }] } })],
    };
    const d = cleanRecord(JSON.parse(JSON.stringify(bad)));
    expect(d.fixed).toEqual(['bad note 0.anchor.refs.0.e']);
  });

  it('the mark of content that floats (f) is kept on a screen edge; any other value is dropped', () => {
    const edge: AnchorRef = { css: ':root', h: '', x: -300, y: -150, k: 4, e: 'br', f: 1 };
    const rec = (f: unknown) => ({
      ...emptyRecord(id, 't'),
      notes: [note({ id: 'f1', anchor: { ...anchor(), refs: [{ ...edge, f }] as never } })],
    });
    const c = cleanRecord(JSON.parse(JSON.stringify(rec(1))));
    expect(c.fixed).toEqual([]);
    expect(c.rec?.notes[0]?.anchor.refs).toEqual([edge]);
    const d = cleanRecord(JSON.parse(JSON.stringify(rec(2))));
    expect(d.fixed).toEqual(['bad note 0.anchor.refs.0.f']);
    const { f: _, ...rest } = edge;
    expect(d.rec?.notes[0]?.anchor.refs).toEqual([rest]);
  });

  it('a reference saved with the gap it was written at reads without it', () => {
    const old = refs.map((f, i) => ({ ...f, d: 18 + i }));
    const rec = { ...emptyRecord(id, 't'), notes: [note({ id: 'r3', anchor: { ...anchor(), refs: old } })] };
    const c = cleanRecord(JSON.parse(JSON.stringify(rec)));
    expect(c.rec?.notes[0]?.anchor.refs).toEqual(refs);
  });

  it('a reference with a field that is not one keeps its other axis, and its note stays', () => {
    const bad = { ...refs[0]!, x: 'far' };
    const rec = {
      ...emptyRecord(id, 't'),
      notes: [note({ id: 'r2', anchor: { ...anchor(), refs: [bad] as never } }), note({ id: 'p2' })],
    };
    const c = cleanRecord(JSON.parse(JSON.stringify(rec)));
    expect(c.rec?.notes.map((n) => n.id)).toEqual(['r2', 'p2']);
    const { x: _, ...rest } = refs[0]!;
    expect(c.rec?.notes[0]?.anchor.refs).toEqual([rest]);
    expect(c.fixed).toEqual(['bad note 0.anchor.refs.0.x']);
  });
});
