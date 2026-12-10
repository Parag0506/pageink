/**
 * Notes over app frames, both ways between this build and the release in the stores (0.2.3). The
 * fixture holds a note this build writes on a frame's content (`box.s`, `box.th`) and one 0.2.3
 * writes over a frame. This build reads both whole and writes them back whole. The release reads
 * the first as a note on the frame's box, without `s` and `th` (checked against 0.2.3's own code,
 * FORMAT "Boxes").
 */
import { describe, expect, it } from 'vitest';
import type { Note } from '../types';
import fixture from './frame-notes.fixture.json';
import onView from './frame-ref-note.fixture.json';
import inList from './frame-scroller-note.fixture.json';
import { memoryKV } from './memory';
import { emptyRecord } from './patch';
import { createStore, slotKeys } from './store';
import { identity, note } from './testkit';
import { cleanRecord } from './validate';

const id = identity();
const main = slotKeys(id.key)[0]!;
const notes = Object.values(fixture) as unknown as Note[];

describe('notes over app frames', () => {
  it('this build reads a note it wrote on a frame content and one 0.2.3 wrote over a frame, and writes both back whole', async () => {
    const kv = memoryKV();
    await kv.set({
      [main]: JSON.parse(JSON.stringify({ ...emptyRecord(id, 'Shell'), updatedAt: 5, notes })),
    });
    const store = createStore(kv);
    const rec = await store.load(id);
    expect(rec?.notes.map((n) => n.id)).toEqual(['frame1', 'frame2']);
    expect(rec!.notes[0]!.anchor.box).toMatchObject({ s: { q: [], x: 0, y: 240 }, th: 'light' });
    expect(rec!.notes[1]!.anchor.box?.s).toBeUndefined();
    await store.save({ ...rec!, notes: [...rec!.notes, note({ id: 'new1' })] }, id);
    const back = cleanRecord((await kv.get([main]))[main]);
    expect(back).toMatchObject({ problem: undefined, dropped: [], fixed: [] });
    expect(back.rec?.notes.find((n) => n.id === 'frame1')?.anchor.box).toEqual(notes[0]!.anchor.box);
  });

  it('this build reads a note in a scroller of an app frame with its scroller, and writes it back whole', async () => {
    const kv = memoryKV();
    const one = Object.values(inList) as unknown as Note[];
    await kv.set({
      [main]: JSON.parse(JSON.stringify({ ...emptyRecord(id, 'Shell'), updatedAt: 5, notes: one })),
    });
    const store = createStore(kv);
    const rec = await store.load(id);
    expect(rec!.notes[0]!.anchor.box?.s).toEqual({ q: [], x: 0, y: 0, e: '0,50,0,80,#list' });
    await store.save({ ...rec!, notes: [...rec!.notes, note({ id: 'new2' })] }, id);
    const back = cleanRecord((await kv.get([main]))[main]);
    expect(back).toMatchObject({ problem: undefined, dropped: [], fixed: [] });
    expect(back.rec?.notes.find((n) => n.id === 'frame3')?.anchor.box).toEqual(one[0]!.anchor.box);
  });

  it('this build reads a note on one view of an app frame with what it is on there, and writes it back whole', async () => {
    const kv = memoryKV();
    const one = Object.values(onView) as unknown as Note[];
    await kv.set({
      [main]: JSON.parse(JSON.stringify({ ...emptyRecord(id, 'Shell'), updatedAt: 5, notes: one })),
    });
    const store = createStore(kv);
    const rec = await store.load(id);
    expect(rec!.notes[0]!.anchor.box?.s).toEqual(one[0]!.anchor.box?.s);
    expect(rec!.notes[0]!.anchor.box?.s?.r?.a.quote.exact).toBe('plum trees');
    await store.save({ ...rec!, notes: [...rec!.notes, note({ id: 'new3' })] }, id);
    const back = cleanRecord((await kv.get([main]))[main]);
    expect(back).toMatchObject({ problem: undefined, dropped: [], fixed: [] });
    expect(back.rec?.notes.find((n) => n.id === 'frame4')?.anchor.box).toEqual(one[0]!.anchor.box);
  });

  it('a reference that is not an anchor is left out alone: the note stays on the frame content', () => {
    const one = JSON.parse(JSON.stringify(Object.values(onView))) as Note[];
    (one[0]!.anchor.box!.s!.r!.a as { type: string }).type = 'nothing';
    const r = cleanRecord({ ...emptyRecord(id, 'Shell'), updatedAt: 5, notes: one });
    expect(r.rec?.notes).toHaveLength(1);
    expect(r.rec!.notes[0]!.anchor.box?.s).toEqual({ q: [], x: 0, y: 240 });
  });
  it('this build reads a note taken back from the view it was laid on (`s.h`), and writes it back whole', async () => {
    const one = JSON.parse(JSON.stringify(Object.values(onView))) as Note[];
    const s = one[0]!.anchor.box!.s!;
    delete s.r;
    s.h = 1;
    const kv = memoryKV();
    await kv.set({ [main]: { ...emptyRecord(id, 'Shell'), updatedAt: 5, notes: one } });
    const store = createStore(kv);
    const rec = await store.load(id);
    expect(rec!.notes[0]!.anchor.box?.s).toEqual({ q: [], x: 0, y: 240, h: 1 });
    await store.save({ ...rec!, notes: [...rec!.notes, note({ id: 'new4' })] }, id);
    const back = cleanRecord((await kv.get([main]))[main]);
    expect(back).toMatchObject({ problem: undefined, dropped: [], fixed: [] });
    expect(back.rec?.notes.find((n) => n.id === 'frame4')?.anchor.box).toEqual(one[0]!.anchor.box);
  });
});
