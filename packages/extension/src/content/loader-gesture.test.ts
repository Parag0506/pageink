/**
 * A gesture made in a frame goes on to the one bar at the pen's lift, in the same task, as it did
 * before frames said what their ink is on (./frefs.ts). That script may be on its way, or never
 * come: the gesture never waits for it. Waiting for it put the note of a loop that started on a
 * floating player where the page had scrolled to by then, not where it was written.
 */
import type { Gesture, HostHooks, ViewerOptions } from 'pageink-core/types';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Api } from '../api';
import { start } from './loader';
import { world } from './modules';

const created: ViewerOptions[] = [];
vi.mock('pageink-core/view', () => ({
  createInkViewer: vi.fn(async (o: ViewerOptions) => {
    created.push(o);
    return { reload: async () => {}, destroy: () => {}, state: () => ({}), record: () => null };
  }),
}));
const relayed: Gesture[] = [];
vi.mock('./bar', () => ({
  guestBar: () => ({
    hooks: {
      onGesture: (g: Gesture) => {
        relayed.push(g);
        return Promise.resolve();
      },
    } satisfies HostHooks,
    start() {},
    stop() {},
  }),
}));
vi.mock('./here', () => ({
  hereNow: () => ({ q: [0], x: 0, y: 0, t: 'light' }),
  paintedTheme: () => 'light',
}));

const api = {
  storage: {
    local: { get: vi.fn(async () => ({})), set: vi.fn(), remove: vi.fn() },
    onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
  },
  runtime: {
    sendMessage: vi.fn(async () => undefined),
    onMessage: { addListener: vi.fn(), removeListener: vi.fn() },
  },
} as unknown as Api;

beforeEach(() => {
  created.length = 0;
  relayed.length = 0;
  vi.stubGlobal('document', new EventTarget());
  vi.stubGlobal('location', { href: 'https://frame.test/x' });
});
afterEach(() => {
  vi.unstubAllGlobals();
  const w = world() as Record<string, unknown>;
  delete w.need;
  delete w.frefs;
});

const g: Gesture = { tool: 'pen', pointerType: 'pen', samples: [{ x: 1, y: 2, p: 0.5, t: 0 }], t0: 0, t1: 1 };

test('a frame relays its gesture in the same task while the frame refs script is still on its way', async () => {
  // The script is asked for and never comes.
  world().need = vi.fn(() => new Promise<unknown>(() => {}));
  await start({ api, top: false });
  const hooks = created[0]!.hooks!;
  void hooks.onGesture!(g);
  expect(relayed).toHaveLength(1);
  expect(relayed[0]!.c).toEqual({ q: [0], x: 0, y: 0, t: 'light' });
});

test('with the script in, the gesture says what its ink is on, still in the same task', async () => {
  const r = { a: {}, f: {}, x: 1, y: 2 };
  world().need = vi.fn(async () => undefined);
  world().frefs = { watch: vi.fn(), at: vi.fn(() => r), follow: vi.fn() } as never;
  await start({ api, top: false });
  void created[0]!.hooks!.onGesture!(g);
  expect(relayed).toHaveLength(1);
  expect(relayed[0]!.c?.r).toBe(r);
});
