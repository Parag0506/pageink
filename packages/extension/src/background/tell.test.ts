import { describe, expect, test, vi } from 'vitest';
import type { Api } from '../api';
import { route } from './router';
import type { Syncer } from './syncer';
import { frameClosed, noteIn, pageClosed } from './tell';

const syncer = {} as Syncer;
const sender = { tab: { id: 5, url: 'https://shell.test/c/1' }, frameId: 4 } as chrome.runtime.MessageSender;
const ink = {
  ink: 'up',
  m: {
    k: 'ink',
    p: [0],
    o: 0,
    g: {
      tool: 'pen',
      pointerType: 'pen',
      t0: 0,
      t1: 1,
      samples: [
        { x: 10, y: 20, p: 0.5, t: 0 },
        { x: 120, y: 80, p: 0.5, t: 1 },
      ],
    },
  },
} as const;

/** A tab whose top page answers its state with `state`, or has no PageInk to answer ('none'). */
function tab(state: unknown) {
  const executeScript = vi.fn(async () => [{ frameId: 4, result: true }]);
  const api = {
    tabs: {
      sendMessage: vi.fn(async (_t: number, m: { ink: string }) => {
        if (m.ink === 'up') return undefined;
        if (m.ink === 'state') {
          if (state === 'none') throw new Error('no receiver');
          return state;
        }
        return undefined;
      }),
    },
    scripting: { executeScript },
    runtime: { getURL: (p: string) => `chrome-extension://abc${p}` },
  };
  return { api: api as unknown as Api, executeScript };
}

describe('a person is told what to turn on', () => {
  test('a pen in an app frame of a page PageInk is kept out of: the frame says so where the pen was', async () => {
    const t = tab('none');
    expect(await route({ api: t.api, syncer }, ink as never, sender)).toBe(false);
    expect(t.executeScript).toHaveBeenCalledWith({
      target: { tabId: 5, frameIds: [4] },
      func: noteIn,
      args: [pageClosed(__INK_TARGET__), 120, 80],
    });
  });

  test('ink off for the site, the person chose it: nothing is said', async () => {
    const t = tab({ loaded: true, off: true, draw: false, notes: 0 });
    expect(await route({ api: t.api, syncer }, ink as never, sender)).toBe(false);
    expect(t.executeScript).not.toHaveBeenCalled();
  });

  test('plain words, which say what to turn on and where', () => {
    expect(pageClosed('safari')).toBe(
      'PageInk is not allowed on this website, so it cannot write here. To write here, open Settings, then Apps, Safari, Extensions, PageInk, and allow this website.',
    );
    expect(frameClosed('chrome', 'app.example')).toContain(
      'To write on the app itself, click the puzzle piece by the address bar, then PageInk, and allow app.example.',
    );
    for (const s of [pageClosed('chrome'), frameClosed('safari', 'x.test'), frameClosed('firefox', '')])
      expect(s).not.toMatch(/—/);
  });
});
