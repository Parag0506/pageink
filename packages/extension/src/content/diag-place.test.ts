import type { Note, PageRecord, Placed } from 'pageink-core/types';
import { expect, test } from 'vitest';
import type { Api } from '../api';
import { PLACE_KEY, type PlaceEntry, placeLog, whyOf } from './diag-place';

const placed = (id: string, method: Placed['method'], box: Placed['anchorBox'], scale = 1): Placed => ({
  id,
  origin: { x: box.x, y: box.y },
  scale,
  bbox: box,
  anchorBox: box,
  docked: false,
  method,
});

const onBox = (id: string, w: number, h: number): Note =>
  ({ id, anchor: { box: { up: [{ w, h, x: 0, y: 0, tag: 'iframe' }] } } }) as unknown as Note;

function fakeApi() {
  const store: Record<string, unknown> = {};
  const api = {
    storage: {
      local: {
        get: async (k: string) => ({ [k]: store[k] }),
        set: async (o: Record<string, unknown>) => Object.assign(store, o),
      },
    },
  } as unknown as Api;
  return { api, store };
}

test('why a note on a box has its size', () => {
  const b = { x: 10, y: 20, w: 300, h: 250 };
  expect(whyOf(placed('a', 'box', b), onBox('a', 300, 250))).toBe('box of the same size');
  expect(whyOf(placed('a', 'box', { ...b, w: 600, h: 500 }, 2), onBox('a', 300, 250))).toBe(
    'box of the same shape, scale 2.00',
  );
  expect(whyOf(placed('a', 'box', { ...b, w: 728, h: 90 }), onBox('a', 300, 250))).toBe(
    'box now 728x90, written 300x250: the ink keeps its size',
  );
  expect(whyOf(placed('a', 'exact', b), undefined)).toBe('by its words, scale 1.00');
});

test('each note is logged when what placed it changes: the rung, the box, hidden, the tray, gone', async () => {
  const { api, store } = fakeApi();
  let rec = { notes: [onBox('n1', 300, 250), onBox('n2', 300, 250)] } as unknown as PageRecord;
  const log = placeLog(api, () => rec);
  const b = { x: 10, y: 20, w: 300, h: 250 };
  log([placed('n1', 'box', b), placed('n2', 'exact', b)], [], []);
  // The same again, and a box a pixel off: nothing new.
  log([placed('n1', 'box', { ...b, x: 11 }), placed('n2', 'exact', b)], [], []);
  log([placed('n1', 'box', b)], [onBox('n2', 0, 0)], []);
  log([], [], [onBox('n1', 0, 0)]);
  rec = { notes: [onBox('n2', 300, 250)] } as unknown as PageRecord;
  log([], [onBox('n2', 0, 0)], []);
  await new Promise((r) => setTimeout(r, 10));
  const list = store[PLACE_KEY] as PlaceEntry[];
  expect(list.map((e) => [e.id, e.step])).toEqual([
    ['n1', 'box'],
    ['n2', 'words'],
    ['n2', 'hidden'],
    ['n1', 'tray'],
    // In no list while it is still a note of the page: being decided.
    ['n2', 'waiting'],
    ['n2', 'hidden'],
    ['n1', 'gone'],
  ]);
  expect(new Set(list.map((e) => e.load)).size).toBe(1);
  expect(list[0]!.box).toEqual([10, 20, 300, 250]);
});
