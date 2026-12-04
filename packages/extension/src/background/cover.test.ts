import { expect, test, vi } from 'vitest';
import type { Api } from '../api';
import { coverTab, silentFrames } from './cover';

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

test('coverTab takes old covers away, then runs the cover chunk only in pages with silent frames', async () => {
  const calls: unknown[] = [];
  const executeScript = vi.fn(
    async (o: { target: unknown; files?: string[]; func?: unknown; args?: unknown[] }) => {
      calls.push({ target: o.target, files: o.files, args: o.args });
      if (o.files) return [];
      if (o.args) return [{ frameId: 0, result: 1 }];
      if (calls.length === 2)
        return [
          { frameId: 0, result: { p: [], n: 2 } },
          { frameId: 3, result: { p: [0], n: 0 } },
        ];
      return [];
    },
  );
  const api = { scripting: { executeScript } } as unknown as Api;
  expect(await coverTab(api, 5, true)).toBe(1);
  expect(calls).toEqual([
    { target: { tabId: 5, allFrames: true }, files: undefined, args: undefined },
    { target: { tabId: 5, allFrames: true }, files: undefined, args: undefined },
    { target: { tabId: 5, frameIds: [0] }, files: ['content/cover.js'], args: undefined },
    { target: { tabId: 5, frameIds: [0] }, files: undefined, args: [[1]] },
  ]);
  calls.length = 0;
  expect(await coverTab(api, 5, false)).toBe(0);
  expect(calls).toHaveLength(1);
});
