import { expect, test, vi } from 'vitest';
import type { Api } from '../api';
import { coverTab, keysIn, offsetOf, type Places, silentFrames } from './cover';

test('a frame that gives no answer is silent, and the page that holds it covers it', () => {
  // The top page holds three frames. The second gave no answer. The third holds two frames, and
  // its second gave none. The silent frame's own frames are under its cover.
  const got = silentFrames([
    { frameId: 0, here: { p: [], n: 3 } },
    { frameId: 4, here: { p: [0], n: 0 } },
    { frameId: 6, here: { p: [2], n: 2 } },
    { frameId: 7, here: { p: [2, 0], n: 0 } },
    { frameId: 9, here: null },
  ]);
  expect([...got]).toEqual([
    [0, [1]],
    [6, [1]],
  ]);
});

test('every frame answers: nothing is covered', () => {
  expect(
    silentFrames([
      { frameId: 0, here: { p: [], n: 1 } },
      { frameId: 1, here: { p: [0], n: 0 } },
    ]).size,
  ).toBe(0);
});

test('coverTab takes old covers away, puts the stub where it did not run, then runs the cover chunk only in pages with silent frames', async () => {
  const calls: { target: unknown; files?: string[]; args?: unknown[]; fn?: string }[] = [];
  const executeScript = vi.fn(
    async (o: { target: unknown; files?: string[]; func?: (...a: never[]) => unknown; args?: unknown[] }) => {
      const fn =
        o.func?.name === 'hereIn'
          ? 'here'
          : o.func
            ? String(o.func).includes('cover')
              ? 'stop-or-start'
              : 'has'
            : undefined;
      calls.push({ target: o.target, files: o.files, args: o.args, fn });
      if (o.files) return [];
      if (fn === 'has')
        return [
          { frameId: 0, result: true },
          { frameId: 3, result: true },
          { frameId: 8, result: false },
        ];
      if (fn === 'here')
        return [
          { frameId: 0, result: { p: [], n: 2 } },
          { frameId: 3, result: { p: [0], n: 0 } },
        ];
      if (o.args) return [{ frameId: 0, result: 1 }];
      return [];
    },
  );
  const api = { scripting: { executeScript } } as unknown as Api;
  expect(await coverTab(api, 5, true)).toBe(1);
  expect(calls.map((c) => [c.fn ?? 'files', c.target, c.files ?? c.args ?? null])).toEqual([
    ['stop-or-start', { tabId: 5, allFrames: true }, null],
    ['has', { tabId: 5, allFrames: true }, null],
    // Frame 8 can be scripted but has no stub: it gets one.
    ['files', { tabId: 5, frameIds: [8] }, ['stub.js']],
    ['here', { tabId: 5, allFrames: true }, null],
    ['files', { tabId: 5, frameIds: [0] }, ['content/cover.js']],
    ['stop-or-start', { tabId: 5, frameIds: [0] }, [[1], false]],
  ]);
  // Draw off: light covers, the same frames.
  calls.length = 0;
  expect(await coverTab(api, 5, 'light')).toBe(1);
  expect(calls.at(-1)?.args).toEqual([[1], true]);
  calls.length = 0;
  expect(await coverTab(api, 5, false)).toBe(0);
  expect(calls).toHaveLength(1);
});

test('keysIn gives keys to the frames that have the focus, asking again while a frame in another process takes it', async () => {
  let asked = 0;
  const calls: { target: unknown; files?: string[]; args?: unknown[] }[] = [];
  const executeScript = vi.fn(async (o: { target: unknown; files?: string[]; args?: unknown[] }) => {
    calls.push(o);
    if (o.files) return [];
    if (o.args) return [{ frameId: 7, result: true }];
    asked++;
    // The first look: the frame has not said yet that it has the focus.
    return [
      { frameId: 0, result: true },
      { frameId: 7, result: asked > 1 },
      { frameId: 9, result: false },
    ];
  });
  const api = { scripting: { executeScript } } as unknown as Api;
  expect(await keysIn(api, 5, true)).toBe(1);
  expect(asked).toBe(2);
  expect(calls.slice(-2).map((c) => [c.target, c.files ?? c.args])).toEqual([
    [{ tabId: 5, frameIds: [7] }, ['content/reach.js']],
    [{ tabId: 5, frameIds: [7] }, [true]],
  ]);
});

test('offsetOf finds a frame by its window, and an embed by the address it shows or as the only one', async () => {
  const answers: Places[] = [
    {
      p: [],
      r: [[10, 20], null, null],
      u: 'https://a.test/',
      e: [
        ['https://b.test/doc', 100, 200],
        ['https://b.test/song.wav', 300, 400],
      ],
    },
    { p: [0], r: [null], u: 'https://c.test/', e: [['https://d.test/x', 5, 6]] },
    { p: [0, 0], r: [], u: 'https://d.test/moved', e: [] },
    { p: [1], r: [], u: 'https://b.test/song.wav', e: [] },
    { p: [2], r: [], u: 'https://b.test/doc', e: [] },
  ];
  const executeScript = vi.fn(async () => answers.map((result, frameId) => ({ frameId, result })));
  const api = { scripting: { executeScript } } as unknown as Api;
  expect(await offsetOf(api, 1, [0])).toEqual({ x: 10, y: 20 });
  // Frames are in the order they were made in, not in the page's order: the address tells.
  expect(await offsetOf(api, 1, [1])).toEqual({ x: 300, y: 400 });
  expect(await offsetOf(api, 1, [2])).toEqual({ x: 100, y: 200 });
  // A page's only embed, whatever it shows now.
  expect(await offsetOf(api, 1, [0, 0])).toEqual({ x: 15, y: 26 });
  expect(await offsetOf(api, 1, [3])).toBeUndefined();
});

test('keysIn with one look asks once and gives keys to no frame when none has the focus', async () => {
  const executeScript = vi.fn(async () => [
    { frameId: 0, result: true },
    { frameId: 7, result: false },
  ]);
  const api = { scripting: { executeScript } } as unknown as Api;
  expect(await keysIn(api, 5, true, 1)).toBe(0);
  expect(executeScript).toHaveBeenCalledTimes(1);
});
