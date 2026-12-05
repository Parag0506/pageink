/**
 * The box part of an anchor (FORMAT "Boxes"), and a frame note's place on its frame, travel whole:
 * through storage, a synced folder and an archive, and through a merge. A record without them, as
 * every record before them was, reads as before. A box part that is not one is left out with its
 * note's other parts kept.
 */
import { describe, expect, it } from 'vitest';
import type { BoxAnchor, Note, PageRecord } from '../types';
import { memoryFolder, memoryKV } from './memory';
import { merge } from './merge';
import { applyPatch, emptyRecord } from './patch';
import { createStore } from './store';
import { exportArchive, importArchive, syncFolder } from './sync';
import { anchor, identity, note } from './testkit';
import { cleanRecord } from './validate';

const id = identity();
const box: BoxAnchor = {
  up: [
    { tag: 'iframe', x: 0.25, y: 0.3, w: 300, h: 250 },
    { tag: 'div', id: 'ad-right', x: 0.25, y: 0.3, w: 300, h: 250 },
    { tag: 'main', id: 'content', x: 0.1, y: 0.62, w: 700, h: 1200 },
  ],
  n: 2,
  pre: 'water at the roots in the morning.',
  post: 'Tomatoes grow best against a wall',
  path: {
    id: 'x',
    css: '#ad-right > iframe:nth-of-type(1)',
    xpath: '/html[1]/body[1]/main[1]/div[1]/iframe[1]',
  },
};

function withBoxes(): PageRecord {
  const onBox = note({
    id: 'b1',
    anchor: { ...anchor(), type: 'media', quote: { exact: '', prefix: box.pre, suffix: box.post }, box },
  });
  const inFrame = note({
    id: 'f1',
    anchor: {
      ...anchor(),
      frame: { url: 'https://ads.example/a?n=1', path: { css: '', xpath: '(//iframe|//frame)[1]' }, box },
    },
  });
  return applyPatch(emptyRecord(id, 'Boxes'), { add: [onBox, inFrame] }, 2000);
}

const boxes = (r: PageRecord | null | undefined) =>
  r?.notes.map((n) => ({ id: n.id, box: n.anchor.box, frameBox: n.anchor.frame?.box }));

describe('box parts', () => {
  it('pass the deep check whole, and records without them read as before', () => {
    const rec = withBoxes();
    const c = cleanRecord(structuredClone(rec));
    expect(c.dropped).toEqual([]);
    expect(boxes(c.rec)).toEqual([
      { id: 'b1', box, frameBox: undefined },
      { id: 'f1', box: undefined, frameBox: box },
    ]);
    const old = applyPatch(emptyRecord(id, 'Old'), { add: [note({ id: 'o1' })] }, 2000);
    expect(cleanRecord(structuredClone(old)).rec?.notes[0]?.anchor).toEqual(old.notes[0]!.anchor);
  });

  it('a bad box part is left out alone, its note stays, and fields it does not know are left behind', () => {
    const rec = structuredClone(withBoxes()) as unknown as { notes: { anchor: { box?: unknown } }[] };
    rec.notes[0]!.anchor.box = { ...box, up: [{ tag: 'iframe', x: 'far', y: 0, w: 1, h: 1 }] };
    (rec.notes[1]!.anchor as { frame: { box: object } }).frame.box = { ...box, extra: 'x' };
    const c = cleanRecord(rec);
    expect(c.rec?.notes.map((n) => n.id)).toEqual(['b1', 'f1']);
    expect(c.dropped).toEqual([]);
    expect(c.fixed).toEqual(['bad note 0.anchor.box.up.0.x']);
    expect(c.rec?.notes[0]?.anchor.box).toBeUndefined();
    expect(c.rec?.notes[0]?.strokes).toEqual((rec.notes[0] as unknown as Note).strokes);
    expect(c.rec?.notes[1]?.anchor.frame?.box).toEqual(box);
  });

  it('travel through storage, a folder, an archive and a merge', async () => {
    const store = createStore(memoryKV());
    await store.save(withBoxes(), id);
    expect(boxes(await store.load(id))).toEqual(boxes(withBoxes()));
    const io = memoryFolder({});
    await syncFolder(store, io);
    const other = createStore(memoryKV());
    await syncFolder(other, io);
    expect(boxes(await other.load(id))).toEqual(boxes(withBoxes()));
    const zip = await exportArchive(store);
    const third = createStore(memoryKV());
    expect(await importArchive(third, zip)).toMatchObject({ errors: [] });
    expect(boxes(await third.load(id))).toEqual(boxes(withBoxes()));
    const merged = merge(emptyRecord(id, 'Boxes'), withBoxes());
    expect(boxes(merged)).toEqual(boxes(withBoxes()));
  });
});
