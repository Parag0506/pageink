import { pageIdentity } from 'pageink-core/anchor';
import { hashKey, idxKey, pageKeyOf } from 'pageink-core/hash';
import { createStore, memoryKV } from 'pageink-core/store';
import type { HostHooks, InkState, PageRecord, ViewerOptions } from 'pageink-core/types';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Api } from '../api';
import { frameDesk, framePlace, joinTop, noteAddresses } from './frames';
import {
  boot,
  bootKeys,
  checkedPre,
  frameOptions,
  hasFrameNotes,
  hooksFor,
  primedKV,
  shadowAccessor,
  start,
  wakeFrames,
} from './loader';
import { world } from './modules';

const created: ViewerOptions[] = [];
const reload = vi.fn(async () => {});
const destroy = vi.fn();
const claim = vi.fn();
let rec: PageRecord | null = null;
let state: Partial<InkState> = {};
vi.mock('pageink-core/view', () => ({
  createInkViewer: vi.fn(async (o: ViewerOptions) => {
    created.push(o);
    return { reload, destroy, claim, state: () => state as InkState, record: () => rec };
  }),
}));

const note = (frame?: string, id = 'n', xpath = '') =>
  ({
    id,
    kind: 'ink',
    strokes: [{}],
    anchor: frame ? { frame: { url: frame, path: { css: '', xpath } } } : {},
  }) as PageRecord['notes'][number];
const recordWith = (...notes: PageRecord['notes']) => ({ notes }) as PageRecord;

type Listener = (m: unknown, s: unknown, reply: (r?: unknown) => void) => unknown;

function fakeApi(replies: Record<string, unknown> = {}) {
  const sent: unknown[] = [];
  const changed: ((c: Record<string, { newValue?: unknown }>, area: string) => void)[] = [];
  const heard = new Set<Listener>();
  const api = {
    storage: {
      local: { get: vi.fn(), set: vi.fn(), remove: vi.fn() },
      onChanged: { addListener: vi.fn((f) => changed.push(f)), removeListener: vi.fn() },
    },
    runtime: {
      sendMessage: vi.fn(async (m: { ink: string }) => {
        sent.push(m);
        return replies[m.ink];
      }),
      onMessage: {
        addListener: vi.fn((f: Listener) => heard.add(f)),
        removeListener: vi.fn((f: Listener) => heard.delete(f)),
      },
    },
  };
  /** A message as the background hands it to this frame. Resolves with the reply, if any. */
  const deliver = (m: unknown): unknown => {
    let got: unknown;
    for (const f of heard) f(m, {}, (r) => (got = r));
    return got;
  };
  return { api: api as unknown as Api, sent, changed, heard, deliver };
}

let win: EventTarget & { location: { href: string }; navigation?: EventTarget };
let frames = false;
beforeEach(() => {
  created.length = 0;
  frames = false;
  rec = recordWith();
  state = { notes: 0 };
  reload.mockClear();
  destroy.mockClear();
  claim.mockClear();
  win = Object.assign(new EventTarget(), {
    location: { href: 'https://a.test/x#h' },
    navigation: new EventTarget(),
  });
  vi.stubGlobal('window', win);
  vi.stubGlobal('location', win.location);
  vi.stubGlobal('document', Object.assign(new EventTarget(), { querySelector: () => (frames ? {} : null) }));
});
afterEach(() => vi.unstubAllGlobals());

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('start', () => {
  test('top frame: builds options and reloads on navigation', async () => {
    const f = fakeApi();
    await start({ api: f.api, top: true });
    const o = created[0]!;
    expect(o.identity).toBeUndefined();
    expect(o.frame).toBeUndefined();
    expect(typeof o.kv.get).toBe('function');
    expect(typeof o.kv.onChange).toBe('function');
    expect(typeof o.shadowRootOf).toBe('function');
    // The viewer imports the tools itself, from the same build as the loader.
    expect(o.loadTools).toBeUndefined();
    win.location.href = 'https://a.test/y';
    win.navigation!.dispatchEvent(new Event('navigatesuccess'));
    expect(reload).toHaveBeenCalledTimes(1);
    // No notes: nothing is sent, so the background stays asleep.
    expect(f.sent).toEqual([]);
  });

  test('frames are woken only when the record has notes inside frames', async () => {
    frames = true;
    const f = fakeApi();
    rec = recordWith(note());
    state = { notes: 1 };
    await start({ api: f.api, top: true });
    expect(f.sent).toEqual([{ ink: 'badge', n: 1 }]);

    const g = fakeApi();
    rec = recordWith(note(), note('https://f.test/'));
    await start({ api: g.api, top: true });
    // Once the frames chunk is in, so the top page listens before its frames ask.
    await flush();
    // Only frames at the address a note was written at load.
    expect(g.sent).toEqual([{ ink: 'badge', n: 2 }, { ink: 'wakeFrames', u: ['https://f.test/'] }]);
  });

  test('a frame note that arrives through storage wakes the frames', async () => {
    frames = true;
    const f = fakeApi();
    await start({ api: f.api, top: true });
    expect(f.sent).toEqual([]);
    rec = recordWith(note('https://f.test/'));
    for (const fn of f.changed) fn({ 'p:abc': { newValue: rec } }, 'local');
    await flush();
    expect(f.sent).toEqual([{ ink: 'wakeFrames', u: ['https://f.test/'] }]);
  });

  test('the badge leaves out an ink note the merge left with no strokes', async () => {
    const f = fakeApi();
    rec = recordWith(note(), { ...note(), strokes: [] });
    await start({ api: f.api, top: true });
    expect(f.sent).toEqual([{ ink: 'badge', n: 1 }]);
  });

  test('state changes set the badge, and site off calls the off hook and clears it', async () => {
    const f = fakeApi();
    const off = vi.fn();
    const v = await start({ api: f.api, top: true, off });
    const hooks = created[0]!.hooks as HostHooks;
    rec = recordWith(note(), note('https://f.test/'));
    hooks.onState!({ notes: 1 } as InkState);
    // The badge counts frame notes too, and so does the state the popup reads.
    expect(f.sent).toEqual([{ ink: 'badge', n: 2 }]);
    expect(v.state().notes).toBe(2);
    hooks.onState!({ notes: 1 } as InkState);
    expect(f.sent).toHaveLength(1);
    hooks.onState!({ notes: 1, off: true } as InkState);
    expect(off).toHaveBeenCalledTimes(1);
    expect(f.sent.at(-1)).toEqual({ ink: 'badge', n: 0 });
    v.destroy();
    expect(destroy).toHaveBeenCalled();
    await flush();
  });

  test('subframe: identity of the top page, the frame path and the notes the top page gives it, and no badge', async () => {
    const path = { css: 'body > iframe', xpath: '/html/body/iframe' };
    const f = fakeApi({
      top: { url: 'https://top.test/page?utm_source=x', frameId: 3 },
      framePath: path,
      frame: ['n'],
    });
    rec = recordWith(note('https://a.test/x'));
    const v = await start({ api: f.api, top: false });
    const o = created[0]!;
    expect(o.identity?.key).toContain('top.test/page');
    expect(o.identity?.host).toBe('top.test');
    expect(o.frame).toEqual({ url: 'https://a.test/x', path });
    expect(o.claims).toEqual(['n']);
    // A guest: no controls of its own. The top page's bar drives it.
    expect(o.guest).toBe(true);
    const here = { ink: 'frame', url: 'https://a.test/x', path };
    // Asked again once the frame listens, in case the notes were given out again meanwhile. It
    // asks the bar for its pen too.
    expect(f.sent).toEqual([
      { ink: 'top' },
      { ink: 'framePath', frameId: 3 },
      here,
      { ink: 'up', m: { k: 'pen' } },
      here,
    ]);
    v.destroy();
    expect(f.heard.size).toBe(0);
    expect(destroy).toHaveBeenCalled();
  });

  test('subframe whose top page has no viewer: no claims, so it shows every note of its address', async () => {
    const f = fakeApi({ top: { url: 'https://top.test/page', frameId: 3 } });
    await start({ api: f.api, top: false });
    expect(created[0]!.claims).toBeUndefined();
  });

  test('top frame: answers a frame with its notes, and its own viewer learns which notes frames show', async () => {
    frames = true;
    const f = fakeApi();
    rec = recordWith(note(), note('https://f.test/a?x=1', 'a'), note('https://gone.test/', 'g'));
    await start({ api: f.api, top: true });
    await flush();
    const path = { css: '', xpath: '(//iframe|//frame)[1]' };
    expect(f.deliver({ ink: 'frame', id: 7, url: 'https://f.test/a', path })).toEqual(['a']);
    expect(claim).toHaveBeenLastCalledWith(['a']);
  });
});

describe('frameDesk', () => {
  const at = (n: number) => ({ css: '', xpath: `(//iframe|//frame)[${n}]` });
  const viewer = () => ({ record: () => rec, claim }) as unknown as Parameters<typeof frameDesk>[1];

  test('gives each note to one frame, tells the others when that changes, and takes notes back from a frame that is gone', async () => {
    const f = fakeApi();
    rec = recordWith(note('https://f.test/a', 'a', at(2).xpath), note('https://f.test/a', 'b', at(1).xpath));
    const desk = frameDesk(f.api, viewer());
    // The first frame alone gets both, as nothing else has that address.
    expect(f.deliver({ ink: 'frame', id: 4, url: 'https://f.test/a', path: at(1) })).toEqual(['a', 'b']);
    expect(f.sent).toEqual([]);
    // Its twin in the place where a was written takes a, and the first frame is told.
    expect(f.deliver({ ink: 'frame', id: 5, url: 'https://f.test/a', path: at(2) })).toEqual(['a']);
    expect(f.sent).toEqual([{ ink: 'claims', frameId: 4, ids: ['b'] }]);
    expect((claim.mock.lastCall![0] as string[]).sort()).toEqual(['a', 'b']);
    // Gone: its note goes back to the first frame.
    expect(f.deliver({ ink: 'frame', id: 5 })).toEqual([]);
    expect(f.sent.at(-1)).toEqual({ ink: 'claims', frameId: 4, ids: ['a', 'b'] });
    // Nothing changed: nothing is sent and the viewer is not told again.
    const calls = claim.mock.calls.length;
    desk.share();
    expect(f.sent).toHaveLength(2);
    expect(claim.mock.calls.length).toBe(calls);
    // A new record: given out again.
    rec = recordWith(note('https://f.test/a', 'b', at(1).xpath));
    desk.share();
    expect(f.sent.at(-1)).toEqual({ ink: 'claims', frameId: 4, ids: ['b'] });
    expect(claim).toHaveBeenLastCalledWith(['b']);
    desk.stop();
    expect(f.heard.size).toBe(0);
  });

  test('answers nothing but frame messages', () => {
    const f = fakeApi();
    frameDesk(f.api, viewer());
    expect(f.deliver({ ink: 'wake' })).toBeUndefined();
  });
});

describe('joinTop', () => {
  test('takes the notes the top page sends, asks again on a wake, and says it is gone when the page goes', async () => {
    const path = { css: '', xpath: '(//iframe|//frame)[1]' };
    const f = fakeApi({ frame: ['x'] });
    const v = { claim } as unknown as Parameters<typeof joinTop>[1];
    const j = joinTop(f.api, v, { url: 'https://f.test/', path });
    await flush();
    expect(claim).toHaveBeenLastCalledWith(['x']);
    f.deliver({ ink: 'claims', ids: ['y'] });
    expect(claim).toHaveBeenLastCalledWith(['y']);
    f.deliver({ ink: 'wake' });
    await flush();
    expect(claim).toHaveBeenLastCalledWith(['x']);
    expect(f.sent.filter((m) => (m as { ink: string }).ink === 'frame')).toHaveLength(2);
    // Into the back-forward cache: still there. Gone for good: the top page is told.
    win.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
    expect(f.sent).toHaveLength(2);
    win.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: false }));
    expect(f.sent.at(-1)).toEqual({ ink: 'frame' });
    // Notes it cannot place go to the top page with its place, once per change.
    j.lost(['x']);
    j.lost(['x']);
    await flush();
    const told = f.sent.filter((m) => (m as { lost?: string[] }).lost?.length);
    expect(told).toEqual([{ ink: 'frame', url: 'https://f.test/', path, lost: ['x'] }]);
    j.stop();
    expect(f.heard.size).toBe(0);
  });
});

test('framePlace: the place among the parent page frames, and empty without one', () => {
  const me = {} as Window;
  const parent = { frames: Object.assign([{}, me], { length: 2 }) };
  expect(framePlace(Object.assign(me, { parent }) as unknown as Window)).toEqual({
    css: '',
    xpath: '(//iframe|//frame)[2]',
  });
  // The top page is its own parent, and not among its frames.
  const top = { frames: Object.assign([], { length: 0 }) } as unknown as Window & { parent: Window };
  top.parent = top;
  expect(framePlace(top)).toEqual({ css: '', xpath: '' });
});

test('hasFrameNotes', () => {
  expect(hasFrameNotes(null)).toBe(false);
  expect(hasFrameNotes(recordWith(note()))).toBe(false);
  expect(hasFrameNotes(recordWith(note(), note('https://f.test/')))).toBe(true);
});

test('frameOptions is empty when the background has no tab address', async () => {
  expect(await frameOptions(fakeApi({ top: undefined }).api)).toEqual({});
});

test('frameOptions falls back to the place among the parent page frames', async () => {
  const me = window as unknown as { parent: unknown };
  me.parent = { frames: [me] };
  const o = await frameOptions(fakeApi({ top: { url: 'https://t.test/', frameId: 1 } }).api);
  expect(o.frame?.path).toEqual({ css: '', xpath: '(//iframe|//frame)[1]' });
});

describe('shadowAccessor', () => {
  const root = {} as ShadowRoot;
  test('uses Firefox element.openOrClosedShadowRoot first', () => {
    const el = { openOrClosedShadowRoot: () => root, shadowRoot: null } as unknown as Element;
    expect(shadowAccessor({} as Api)(el)).toBe(root);
  });
  test('uses chrome.dom.openOrClosedShadowRoot', () => {
    const el = { shadowRoot: null } as unknown as Element;
    const api = { dom: { openOrClosedShadowRoot: () => root } } as unknown as Api;
    expect(shadowAccessor(api)(el)).toBe(root);
  });
  test('falls back to the open root when the accessor throws', () => {
    const el = { shadowRoot: root } as unknown as Element;
    const api = {
      dom: {
        openOrClosedShadowRoot: () => {
          throw new Error('not a host');
        },
      },
    } as unknown as Api;
    expect(shadowAccessor(api)(el)).toBe(root);
  });
});

test('captureVisible asks the background and survives a failure', async () => {
  const f = fakeApi({ capture: 'data:image/png;base64,AA' });
  expect(await hooksFor(f.api).captureVisible!()).toBe('data:image/png;base64,AA');
  (f.api.runtime.sendMessage as unknown as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('x'));
  expect(await hooksFor(f.api).captureVisible!()).toBeUndefined();
});

test('the addresses frame notes were written at, up to their query, once each', () => {
  const at = (url: string) => ({ anchor: { frame: { url, path: { css: '', xpath: '' } } } });
  const rec = { notes: [at('https://ad.test/x.html?n=1'), at('https://ad.test/x.html?n=2#f'), { anchor: {} }] };
  expect(noteAddresses(rec as never)).toEqual(['https://ad.test/x.html']);
  expect(noteAddresses(null)).toEqual([]);
});

test('wakeFrames sends again when a frame finishes loading', async () => {
  const f = fakeApi();
  const doc = Object.assign(new EventTarget(), { querySelector: () => null }) as unknown as Document;
  const stop = wakeFrames(f.api, doc, () => ['https://f.test/a']);
  expect(f.sent).toEqual([]);
  const ev = (localName: string) => {
    // Node has no DOM tree, so the event names its frame target itself.
    class FrameLoad extends Event {
      override get target() {
        return { localName } as unknown as EventTarget;
      }
    }
    doc.dispatchEvent(new FrameLoad('load'));
  };
  ev('img');
  ev('iframe');
  expect(f.sent).toEqual([{ ink: 'wakeFrames', u: ['https://f.test/a'] }]);
  stop();
  ev('iframe');
  expect(f.sent).toHaveLength(1);
});

describe('start with items the stub read', () => {
  const good = { v: 1, key: 'https://a.test/x', urls: [], title: '', updatedAt: 1, notes: [], deleted: [] };

  test('the viewer reads the settings and the record from them, not from storage', async () => {
    const f = fakeApi();
    const items = { cfg: { modifier: 'Alt' }, 'p:rk': good };
    await start({ api: f.api, top: true, pre: Promise.resolve(items) });
    const kv = created[0]!.kv;
    expect(await kv.get(['cfg', 'p:rk'])).toEqual(items);
    expect(f.api.storage.local.get).not.toHaveBeenCalled();
  });

  test('a record the store would not accept is never handed over: the viewer reads it through the store', async () => {
    const f = fakeApi();
    (f.api.storage.local.get as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({});
    const items = { cfg: { modifier: 'Alt' }, 'p:rk': { v: 1, key: 'k', notes: [{ id: 7 }] } };
    await start({ api: f.api, top: true, pre: Promise.resolve(items) });
    const kv = created[0]!.kv;
    expect(await kv.get(['cfg'])).toEqual({ cfg: { modifier: 'Alt' } });
    await kv.get(['p:rk']);
    expect(f.api.storage.local.get).toHaveBeenCalledWith(['p:rk']);
  });

  test('a record is handed over only as the clean copy the store accepts for this page', async () => {
    const f = fakeApi();
    (f.api.storage.local.get as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({});
    const extra = { ...good, evil: '<img>', notes: [] };
    await start({ api: f.api, top: true, pre: Promise.resolve({ 'p:rk': extra }) });
    const got = (await created[0]!.kv.get(['p:rk']))['p:rk'] as Record<string, unknown>;
    expect(got).toEqual(good);
    expect(got.evil).toBeUndefined();
    expect(f.api.storage.local.get).not.toHaveBeenCalled();
  });

  test('a record of another page under the same slot is never handed over', async () => {
    const f = fakeApi();
    (f.api.storage.local.get as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({});
    const other = { ...good, key: 'https://b.test/other', urls: ['https://b.test/other'] };
    await start({ api: f.api, top: true, pre: Promise.resolve({ cfg: {}, 'p:rk': other }) });
    await created[0]!.kv.get(['p:rk']);
    expect(f.api.storage.local.get).toHaveBeenCalledWith(['p:rk']);
  });

  test('a private window asks the viewer to keep ink in memory', async () => {
    const f = fakeApi();
    (f.api as unknown as { extension: object }).extension = { inIncognitoContext: true };
    await start({ api: f.api, top: true });
    expect(created[0]!.private).toBe(true);
    const g = fakeApi();
    await start({ api: g.api, top: true });
    expect(created[1]!.private).toBeUndefined();
  });
});

describe('the boot read', () => {
  const url = 'https://en.wikipedia.org/wiki/Mars';
  const id = pageIdentity(url);
  const slot = pageKeyOf(id.key);
  const rec = { v: 1, key: id.key, urls: [url], title: 'Mars', updatedAt: 1, notes: [], deleted: [] };
  // Ink written on the desktop site only: the mobile host has no index.
  const stored = {
    [idxKey('en.wikipedia.org')]: { v: 1, m: { [hashKey(url)]: hashKey(id.key) } },
    [slot]: rec,
    cfg: { v: 1, device: 'd1' },
  };

  test('reads every key the first load and the settings read, absent ones as undefined', async () => {
    expect(bootKeys(id)).toEqual([idxKey('en.wikipedia.org'), idxKey('en.m.wikipedia.org'), slot, 'cfg']);
    const kv = memoryKV(stored);
    const get = vi.fn(async (keys: string[]) => kv.get(keys));
    win.location.href = url;
    (win as unknown as { top: unknown }).top = win;
    vi.stubGlobal('chrome', { runtime: { id: 'x' }, storage: { local: { get } } });
    try {
      boot();
      const early = world().early!;
      expect(early.key).toBe(slot);
      const items = await early.items;
      expect(get).toHaveBeenCalledTimes(1);
      expect(Object.keys(items).sort()).toEqual([...bootKeys(id)].sort());
      expect(items[idxKey('en.m.wikipedia.org')]).toBeUndefined();
    } finally {
      delete (globalThis as { __ink?: unknown }).__ink;
    }
  });

  test('a second run of the boot read, as when a stale registration lists it after the viewer, reads nothing more', async () => {
    const kv = memoryKV(stored);
    const get = vi.fn(async (keys: string[]) => kv.get(keys));
    win.location.href = url;
    (win as unknown as { top: unknown }).top = win;
    vi.stubGlobal('chrome', { runtime: { id: 'x' }, storage: { local: { get } } });
    try {
      boot();
      const first = world().early;
      boot();
      expect(world().early).toBe(first);
      expect(get).toHaveBeenCalledTimes(1);
    } finally {
      delete (globalThis as { __ink?: unknown }).__ink;
    }
  });

  test('with no boot read, as for a viewer injected on pen-down, the viewer reads what it needs itself', async () => {
    const f = fakeApi();
    delete (globalThis as { __ink?: unknown }).__ink;
    win.location.href = url;
    await start({ api: f.api, top: true });
    expect(world().early).toBeUndefined();
    expect(created).toHaveLength(1);
    await created[0]!.kv.get([slot]);
    expect(f.api.storage.local.get).toHaveBeenCalled();
  });

  test('when the stub used the boot read, the viewer gets every key of it, not only those the stub read', async () => {
    const f = fakeApi();
    const kv = memoryKV(stored);
    const items: Record<string, unknown> = { ...(await kv.get(bootKeys(id))) };
    for (const k of bootKeys(id)) if (!(k in items)) items[k] = undefined;
    const ik = idxKey('en.wikipedia.org');
    (globalThis as { __ink?: unknown }).__ink = { early: { key: slot, items: Promise.resolve(items) } };
    try {
      win.location.href = url;
      const pre = Promise.resolve({ [ik]: stored[ik], cfg: stored.cfg, [slot]: rec });
      await start({ api: f.api, top: true, pre });
      const got = await created[0]!.kv.get([ik, idxKey('en.m.wikipedia.org'), slot]);
      expect(got).toEqual({ [ik]: stored[ik], [slot]: rec });
      expect(f.api.storage.local.get).not.toHaveBeenCalled();
    } finally {
      delete (globalThis as { __ink?: unknown }).__ink;
    }
  });

  test('the viewer loads the record and reads the settings from those items with no storage trip', async () => {
    const kv = memoryKV(stored);
    const items: Record<string, unknown> = { ...(await kv.get(bootKeys(id))) };
    for (const k of bootKeys(id)) if (!(k in items)) items[k] = undefined;
    const get = vi.spyOn(kv, 'get');
    const store = createStore(primedKV(kv, checkedPre(items, id)));
    const [cfg, loaded] = await Promise.all([store.config(), store.load(id)]);
    expect(loaded).toEqual(rec);
    expect(cfg.device).toBe('d1');
    expect(get).not.toHaveBeenCalled();
  });
});

describe('primedKV', () => {
  test('answers a read of known keys from the items, once, with absent keys left out', async () => {
    const kv = memoryKV();
    const get = vi.spyOn(kv, 'get');
    const p = primedKV(kv, { a: 1, b: undefined });
    expect(await p.get(['a', 'b'])).toEqual({ a: 1 });
    expect(get).not.toHaveBeenCalled();
    // A second read goes to storage: the items are a snapshot for the first read only.
    await kv.set({ a: 2 });
    expect(await p.get(['a'])).toEqual({ a: 2 });
    expect(get).toHaveBeenCalledTimes(1);
  });

  test('a read with an unknown key goes to storage', async () => {
    const kv = memoryKV();
    await kv.set({ c: 3 });
    const p = primedKV(kv, { a: 1 });
    expect(await p.get(['a', 'c'])).toEqual({ c: 3 });
  });

  test('a write or a change drops the known value', async () => {
    const kv = memoryKV();
    const p = primedKV(kv, { a: 1, b: 1 });
    await p.set({ a: 5 });
    expect(await p.get(['a'])).toEqual({ a: 5 });
    await kv.set({ b: 7 });
    expect(await p.get(['b'])).toEqual({ b: 7 });
  });
});
