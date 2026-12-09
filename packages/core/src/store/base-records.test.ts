/**
 * Notes and settings 6df47d2 wrote, read by this build. The fixture holds a note on an app frame's
 * content placed by its offset alone (`box.s` without `r`) and a note on a floating player with
 * the references of that build (k 1 and k 4). The settings keep three colours in `inks`, slot 1 the
 * second pen button that build had. This build reads them whole and writes them back whole.
 */
import { describe, expect, it } from 'vitest';
import { CFG_KEY } from '../hash';
import type { InkConfig, Note } from '../types';
import fixture from './base-notes.fixture.json';
import { memoryKV } from './memory';
import { emptyRecord } from './patch';
import { createStore, slotKeys } from './store';
import { identity, note } from './testkit';
import { cleanConfig, cleanRecord } from './validate';

const id = identity();
const main = slotKeys(id.key)[0]!;
const notes = Object.values(fixture) as unknown as Note[];
const json = <T>(v: T): T => JSON.parse(JSON.stringify(v));

describe('notes and settings 6df47d2 wrote', () => {
  it('a frame note by its offset alone and a note on a floating player load whole and are written back whole', async () => {
    const kv = memoryKV();
    await kv.set({ [main]: json({ ...emptyRecord(id, 'Shell'), updatedAt: 5, notes }) });
    const store = createStore(kv);
    const rec = await store.load(id);
    expect(rec?.notes).toEqual(notes);
    expect(rec!.notes[0]!.anchor.box?.s).toEqual({ q: [0], x: 0, y: 120, e: '0,50,0,80,#list' });
    expect(rec!.notes[0]!.anchor.box?.s?.r).toBeUndefined();
    expect(rec!.notes[1]!.anchor.refs?.map((r) => r.k)).toEqual([1, 4]);
    await store.save({ ...rec!, notes: [...rec!.notes, note({ id: 'new1' })] }, id);
    const back = cleanRecord((await kv.get([main]))[main]);
    expect(back).toMatchObject({ problem: undefined, dropped: [], fixed: [] });
    expect(back.rec?.notes.slice(0, 2)).toEqual(notes);
  });

  it('the colours of three slots are read as stored, slot 1 the old second pen kept for an older device', async () => {
    const kv = memoryKV();
    const old = { device: 'dev1', inks: ['ink-3', 'ink-6', 'hi-4'], eraserMode: 'partial', eraserR: 12 };
    await kv.set({ [CFG_KEY]: json(old) });
    const store = createStore(kv);
    const cfg = await store.config();
    expect(cfg).toMatchObject(old);
    // The pen's colour chosen in this build, written as the tools write it: slot 1 stays.
    await store.setConfig({ inks: ['ink-5', 'ink-6', 'hi-4'] });
    expect(cleanConfig((await kv.get([CFG_KEY]))[CFG_KEY])).toMatchObject({
      inks: ['ink-5', 'ink-6', 'hi-4'],
    });
  });

  it('any inks setting an older build kept is read as stored, and one that is not a list of at most three colours is left out alone', () => {
    const kept: InkConfig['inks'][] = [[], ['ink-2'], ['ink-1', 'ink-2'], ['#336699', 'ink-8', 'hi-6']];
    for (const inks of kept) expect(cleanConfig({ inks, penW: 3 })).toEqual({ inks, penW: 3 });
    for (const inks of [['ink-1', 'ink-2', 'hi-1', 'hi-2'], 'ink-1', [7], ['ink-x']])
      expect(cleanConfig({ inks, penW: 3 })).toEqual({ penW: 3 });
  });
});
