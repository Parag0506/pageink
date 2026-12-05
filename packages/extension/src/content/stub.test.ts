import { hashKey, idxKey } from 'pageink-core/hash';
import type { Front, InkCommands, InkState, Viewer } from 'pageink-core/types';
import { describe, expect, test, vi } from 'vitest';
import type { Api } from '../api';
import type { Load, LoaderModule } from './modules';
import { startStub } from './stub';

type Listener = { type: string; opts: AddEventListenerOptions | boolean | undefined };

function setup(
  o: {
    stored?: Record<string, unknown>;
    top?: boolean;
    penReady?: boolean;
    contentType?: string;
    /** The frame's size, for a subframe. */
    size?: number;
    /** Leave out the test seam: only trusted events count, as on a real page. */
    strict?: boolean;
  } = {},
) {
  const added: Listener[] = [];
  const removed: Listener[] = [];
  const target = new EventTarget();
  const domReads: string[] = [];
  const document = new Proxy(
    {},
    {
      get(_t, p) {
        domReads.push(String(p));
        // The one property the stub reads: is this the browser's PDF viewer.
        if (p === 'contentType') return o.contentType ?? 'text/html';
        throw new Error(`stub touched document.${String(p)}`);
      },
    },
  );
  // A page that rewrites a blank frame with document.open() takes its listeners off.
  let opened: (() => void) | undefined;
  const win = {
    performance,
    innerWidth: o.size ?? 600,
    innerHeight: o.size ?? 400,
    MutationObserver: class {
      constructor(fn: () => void) {
        opened = fn;
      }
      observe() {}
    },
    location: { hostname: 'a.test', href: 'https://a.test/x' },
    document,
    addEventListener(type: string, fn: EventListener, opts?: AddEventListenerOptions) {
      added.push({ type, opts });
      target.addEventListener(type, fn, opts);
    },
    removeEventListener(type: string, fn: EventListener, opts?: AddEventListenerOptions) {
      removed.push({ type, opts });
      target.removeEventListener(type, fn, opts);
    },
    dispatchEvent: (e: Event) => target.dispatchEvent(e),
  } as unknown as Window & { top: unknown };
  (win as { top: unknown }).top = o.top === false ? {} : win;

  let onMessage: ((m: unknown, s: unknown, reply: (r?: unknown) => void) => boolean | undefined) | undefined;
  const get = vi.fn(async (_keys: string[]) => o.stored ?? {});
  const api = {
    storage: { local: { get } },
    runtime: {
      onMessage: { addListener: (fn: typeof onMessage) => (onMessage = fn) },
    },
  } as unknown as Api;

  let state: Partial<InkState> = { draw: false, notes: 3 };
  const cmd = { setDraw: vi.fn((on: boolean) => (state = { ...state, draw: on })) } as unknown as InkCommands;
  const viewer = {
    tools: vi.fn(async () => cmd),
    adopt: vi.fn(),
    destroy: vi.fn(),
    state: () => state as InkState,
  } as unknown as Viewer & {
    tools: ReturnType<typeof vi.fn>;
    adopt: ReturnType<typeof vi.fn>;
    destroy: ReturnType<typeof vi.fn>;
  };
  const loader: LoaderModule = {
    start: vi.fn(async () => viewer),
  };
  const pdf = { start: vi.fn() };
  const load = vi.fn(async (name: string) =>
    name === 'loader' ? loader : name === 'pdf' ? pdf : { attachTools: vi.fn() },
  ) as unknown as Load & ReturnType<typeof vi.fn>;

  startStub({ win, api, load, penReady: o.penReady ?? false, ...(o.strict ? {} : { real: () => true }) });
  const send = (m: unknown) =>
    new Promise<unknown>((res) => {
      const r = onMessage?.(m, {}, res);
      if (r !== true) res('sync');
    });
  const pointer = (type: string, pointerType: string, mod = false) => {
    const e = new Event(type) as PointerEvent;
    Object.assign(e, { pointerType, pointerId: 1, getModifierState: () => mod });
    win.dispatchEvent(e);
    return e;
  };
  const flush = () => new Promise((r) => setTimeout(r, 0));
  /** document.open() in the frame: every listener goes, and the page's nodes are replaced. */
  const open = () => {
    for (const a of [...added]) target.removeEventListener(a.type, () => {}, a.opts);
    opened?.();
  };
  return {
    o,
    win,
    api,
    get,
    load,
    loader,
    pdf,
    viewer,
    cmd,
    added,
    removed,
    send,
    pointer,
    flush,
    domReads,
    open,
  };
}

describe('stub', () => {
  test('top frame reads the index and cfg in one call and adds only the early window listeners', async () => {
    const s = setup();
    await s.flush();
    expect(s.get).toHaveBeenCalledTimes(1);
    expect(s.get).toHaveBeenCalledWith([idxKey('a.test'), 'cfg']);
    expect(s.added).toEqual(
      ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'click', 'dragstart', 'selectstart'].map(
        (type) => ({
          type,
          opts: true,
        }),
      ),
    );
    expect(s.load).not.toHaveBeenCalled();
    // One property read, no layout: is this the browser's PDF viewer.
    expect(s.domReads).toEqual(['contentType']);
  });

  test('loads the loader when the host has an index entry', async () => {
    const s = setup({ stored: { [idxKey('a.test')]: { v: 1, m: { x: 'y' } } } });
    await s.flush();
    expect(s.load.mock.calls).toEqual([['loader', undefined]]);
    expect(s.loader.start).toHaveBeenCalledWith(expect.objectContaining({ top: true }));
    expect(s.viewer.tools).not.toHaveBeenCalled();
  });

  test('pen-down loads loader then tools and hands over the buffered events', async () => {
    const s = setup();
    await s.flush();
    const down = s.pointer('pointerdown', 'pen');
    const move = s.pointer('pointermove', 'pen');
    await s.flush();
    // One request for the viewer and the tools together.
    expect(s.load.mock.calls).toEqual([['loader', true]]);
    expect(s.viewer.tools).toHaveBeenCalledTimes(1);
    expect(s.viewer.adopt).toHaveBeenCalledWith([down, move]);
    s.pointer('pointerdown', 'pen');
    await s.flush();
    expect(s.viewer.tools).toHaveBeenCalledTimes(1);
  });

  test('the front hands window events to the loaded code first, and a stopped event goes no further', async () => {
    const s = setup();
    await s.flush();
    s.pointer('pointerdown', 'pen');
    await s.flush();
    const { front } = (s.loader.start as ReturnType<typeof vi.fn>).mock.calls[0]![0] as { front: Front };
    const seen: string[] = [];
    const off = front.on('pointerdown', (e) => {
      seen.push(`a:${e.type}`);
      e.stopImmediatePropagation();
    });
    front.on('pointerdown', (e) => seen.push(`b:${e.type}`));
    front.on('click', (e) => seen.push(`b:${e.type}`));
    s.pointer('pointerdown', 'pen');
    s.win.dispatchEvent(new Event('click'));
    expect(seen).toEqual(['a:pointerdown', 'b:click']);
    off();
    s.pointer('pointerdown', 'pen');
    expect(seen).toEqual(['a:pointerdown', 'b:click', 'b:pointerdown']);
    // Capture has the pen now. The stub does not load the tools again.
    expect(s.viewer.tools).toHaveBeenCalledTimes(1);
  });

  test('events a page script makes load nothing, reach no consumer and block no touch', async () => {
    const s = setup({ strict: true, stored: { cfg: { penReady: true } } });
    await s.flush();
    s.pointer('pointerdown', 'pen');
    s.pointer('pointerdown', 'mouse', true);
    await s.flush();
    expect(s.load).not.toHaveBeenCalled();
    const e = new Event('touchstart', { cancelable: true }) as TouchEvent;
    Object.assign(e, { changedTouches: [{ touchType: 'stylus' }] });
    s.win.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
    // Once the tools are in through the popup, fake events still reach no consumer.
    await s.send({ ink: 'draw' });
    const { front } = (s.loader.start as ReturnType<typeof vi.fn>).mock.calls[0]![0] as { front: Front };
    const seen: string[] = [];
    front.on('pointerdown', (ev) => seen.push(ev.type));
    front.on('click', (ev) => seen.push(ev.type));
    s.pointer('pointerdown', 'pen');
    s.win.dispatchEvent(new Event('click'));
    expect(seen).toEqual([]);
    expect(s.viewer.adopt).toHaveBeenCalledWith([]);
  });

  test('a site left in draw mode loads the viewer at once, unless the reader turned that off', async () => {
    const s = setup({ stored: { cfg: { drawOn: ['a.test'] } } });
    await s.flush();
    expect(s.load.mock.calls.map((c) => c[0])).toEqual(['loader']);
    const t = setup({ stored: { cfg: { drawOn: ['a.test'], rememberDraw: false } } });
    await t.flush();
    expect(t.load).not.toHaveBeenCalled();
    const u = setup({ stored: { cfg: { drawOn: ['b.test'] } } });
    await u.flush();
    expect(u.load).not.toHaveBeenCalled();
  });

  test('settings of the wrong shape in storage count as absent', async () => {
    // A string off list would match by substring, and an object would throw.
    for (const cfg of [{ off: 'xa.test.y' }, { off: { includes: 1 } }, { drawOn: 'a.test' }, 'cfg']) {
      const s = setup({ stored: { cfg } });
      await s.flush();
      expect(s.load).not.toHaveBeenCalled();
      s.pointer('pointerdown', 'pen');
      await s.flush();
      expect(s.load).toHaveBeenCalledWith('loader', true);
    }
  });

  test('a pen that needs the toggle never holds back a stylus touch', async () => {
    const s = setup({ stored: { cfg: { penNeedsToggle: true, penReady: true } } });
    await s.flush();
    expect(s.added.some((a) => a.type.startsWith('touch'))).toBe(false);
  });

  test('pointerrawupdate is not buffered', async () => {
    const s = setup();
    await s.flush();
    s.pointer('pointerdown', 'pen');
    expect(s.added.map((a) => a.type)).not.toContain('pointerrawupdate');
  });

  test('a plain mouse press does nothing, a press with the modifier draws', async () => {
    const s = setup({ stored: { cfg: { modifier: 'Alt' } } });
    await s.flush();
    s.pointer('pointerdown', 'mouse');
    s.pointer('pointerdown', 'touch');
    await s.flush();
    expect(s.load).not.toHaveBeenCalled();
    s.pointer('pointerdown', 'mouse', true);
    await s.flush();
    expect(s.viewer.tools).toHaveBeenCalled();
  });

  test('does nothing on a host where ink is off', async () => {
    const s = setup({ stored: { cfg: { off: ['a.test'] }, [idxKey('a.test')]: { v: 1, m: {} } } });
    await s.flush();
    s.pointer('pointerdown', 'pen');
    expect(await s.send({ ink: 'draw' })).toBe('sync');
    await s.flush();
    expect(s.load).not.toHaveBeenCalled();
    expect(await s.send({ ink: 'state' })).toEqual({ loaded: false, off: true, draw: false, notes: 0 });
  });

  test('draw toggle loads the tools and flips draw', async () => {
    const s = setup();
    await s.flush();
    await s.send({ ink: 'draw' });
    expect(s.cmd.setDraw).toHaveBeenCalledWith(true);
    expect(await s.send({ ink: 'state' })).toEqual({ loaded: true, off: false, draw: true, notes: 3 });
    await s.send({ ink: 'draw', on: true });
    expect(s.cmd.setDraw).toHaveBeenLastCalledWith(true);
  });

  test('ignores messages that are not ours', async () => {
    const s = setup();
    // The runtime hands on only this extension's messages, each an object.
    expect(await s.send({ other: 1 })).toBe('sync');
  });

  test('penReady blocks stylus touches only', async () => {
    const s = setup({ stored: { cfg: { penReady: true } } });
    await s.flush();
    expect(s.added.filter((a) => a.type.startsWith('touch'))).toEqual([
      { type: 'touchstart', opts: { capture: true, passive: false } },
      { type: 'touchmove', opts: { capture: true, passive: false } },
    ]);
    const touch = (touchType: string) => {
      const e = new Event('touchstart', { cancelable: true }) as TouchEvent;
      Object.assign(e, { changedTouches: [{ touchType }] });
      s.win.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(touch('direct')).toBe(false);
    expect(touch('stylus')).toBe(true);
  });

  test('penReady off adds no touch listener', async () => {
    const s = setup({ stored: { cfg: { penReady: false } }, penReady: true });
    await s.flush();
    expect(s.added.some((a) => a.type.startsWith('touch'))).toBe(false);
  });

  test('a subframe does no storage read and wakes on a frame message', async () => {
    const s = setup({ top: false });
    await s.flush();
    expect(s.get).not.toHaveBeenCalled();
    expect(s.load).not.toHaveBeenCalled();
    await s.send({ ink: 'wake' });
    await s.flush();
    expect(s.loader.start).toHaveBeenCalledWith(expect.objectContaining({ top: false }));
  });

  test('a subframe wakes on pen-down', async () => {
    const s = setup({ top: false });
    s.pointer('pointerdown', 'pen');
    await s.flush();
    expect(s.viewer.adopt).toHaveBeenCalled();
  });

  test('a subframe loads nothing when Draw turns on; the first pointer down then loads it with the pen', async () => {
    const s = setup({ top: false });
    await s.flush();
    const pen = { draw: true, tool: 'hi', color: 'hi-1' };
    expect(await s.send({ ink: 'down', m: { k: 'pen', s: pen } })).toBe('sync');
    await s.flush();
    expect(s.load).not.toHaveBeenCalled();
    // A mouse with Draw on, with no modifier: the frame loads, and the gesture is kept.
    s.pointer('pointerdown', 'mouse');
    s.pointer('pointermove', 'mouse');
    await s.flush();
    expect(s.loader.start).toHaveBeenCalledWith(expect.objectContaining({ top: false, pen }));
    expect(s.viewer.adopt.mock.calls[0]![0]).toHaveLength(2);
  });

  test('with Draw off a mouse in a subframe loads nothing', async () => {
    const s = setup({ top: false });
    await s.send({ ink: 'down', m: { k: 'pen', s: { draw: false, tool: 'pen', color: 'ink-1' } } });
    s.pointer('pointerdown', 'mouse');
    await s.flush();
    expect(s.load).not.toHaveBeenCalled();
  });

  test('a frame too small to write in, or hidden, loads nothing when woken', async () => {
    for (const size of [0, 1, 23]) {
      const s = setup({ top: false, size });
      await s.send({ ink: 'wake' });
      await s.flush();
      expect(s.load).not.toHaveBeenCalled();
    }
    const s = setup({ top: false, size: 24 });
    await s.send({ ink: 'wake' });
    await s.flush();
    expect(s.load).toHaveBeenCalled();
  });

  test('a blank frame a script rewrote with document.open() still takes a pen', async () => {
    const s = setup({ top: false });
    await s.flush();
    const before = s.added.length;
    s.open();
    expect(s.added.length).toBeGreaterThan(before);
    expect(s.added.slice(before).map((a) => a.type)).toEqual([
      'pointerdown',
      'pointermove',
      'pointerup',
      'pointercancel',
      'click',
      'dragstart',
      'selectstart',
    ]);
  });

  test('while the tools load after a pen-down, a drag the stroke would start is stopped, and only then', async () => {
    const s = setup();
    await s.flush();
    const drag = () => {
      const e = new Event('dragstart', { cancelable: true });
      s.win.dispatchEvent(e);
      return e.defaultPrevented;
    };
    // Nothing loading: a drag is the page's.
    expect(drag()).toBe(false);
    s.pointer('pointerdown', 'pen');
    expect(drag()).toBe(true);
    await s.flush();
    // The tools are in: capture decides from here on, and the stub leaves drags alone.
    expect(drag()).toBe(false);
  });

  test('a reader who is not writing drags as usual: a mouse, a finger, and while Draw turns on', async () => {
    const s = setup();
    await s.flush();
    const drag = () => {
      const e = new Event('dragstart', { cancelable: true });
      s.win.dispatchEvent(e);
      return e.defaultPrevented;
    };
    // A mouse with no modifier and a finger write nothing with Draw off: their drags are the page's.
    s.pointer('pointerdown', 'mouse');
    expect(drag()).toBe(false);
    s.pointer('pointerdown', 'touch');
    expect(drag()).toBe(false);
    expect(s.load).not.toHaveBeenCalled();
    // Draw turning on loads the tools with no stroke started: a drag meanwhile is not stopped.
    let done: () => void = () => {};
    s.viewer.tools.mockImplementationOnce(() => new Promise((r) => (done = () => r(s.cmd))));
    void s.send({ ink: 'draw', on: true });
    await s.flush();
    expect(drag()).toBe(false);
    done();
    await s.flush();
    await s.flush();
    expect(drag()).toBe(false);
  });

  test('a pen that comes in held from another document loads the tools, its moves kept; a held mouse does not', async () => {
    const s = setup({ top: false });
    await s.flush();
    const held = (pointerType: string, buttons = 1) => {
      const e = new Event('pointermove') as PointerEvent;
      Object.assign(e, { pointerType, pointerId: 1, buttons, getModifierState: () => false });
      s.win.dispatchEvent(e);
      return e;
    };
    // A hovering pen, with no button held, loads nothing. Nor does a held mouse or finger.
    held('pen', 0);
    held('mouse');
    held('touch');
    await s.flush();
    expect(s.load).not.toHaveBeenCalled();
    const a = held('pen');
    const b = held('pen');
    for (let i = 0; i < 4; i++) await s.flush();
    expect(s.viewer.adopt).toHaveBeenCalledTimes(1);
    expect(s.viewer.adopt.mock.calls[0]![0]).toEqual([a, b]);
  });

  test('in a frame, with Draw on and one finger writing, a finger touch is held back until the tools load', async () => {
    const s = setup({ top: false });
    await s.flush();
    const touchOf = (touchType: string) => {
      const e = new Event('touchstart', { cancelable: true });
      Object.defineProperty(e, 'changedTouches', { value: [{ touchType }] });
      s.win.dispatchEvent(e);
      return e.defaultPrevented;
    };
    // A frame of a build that does not hold the pen back hears no touch at all.
    expect(touchOf('direct')).toBe(false);
    await s.send({ ink: 'down', m: { k: 'pen', s: { draw: true, tool: 'pen', color: 'ink-1' } } });
    expect(touchOf('direct')).toBe(false);
    await s.send({
      ink: 'down',
      m: { k: 'pen', s: { draw: true, tool: 'pen', color: 'ink-1', touchDraw: 'finger' } },
    });
    expect(touchOf('direct')).toBe(true);
    // Draw off: fingers scroll again.
    await s.send({
      ink: 'down',
      m: { k: 'pen', s: { draw: false, tool: 'pen', color: 'ink-1', touchDraw: 'finger' } },
    });
    expect(touchOf('direct')).toBe(false);
  });

  test('in the top page, with Draw on and one finger writing, a finger touch is left to capture, so a tap on a control still clicks', async () => {
    const s = setup({ stored: { cfg: { penReady: true } } });
    await s.flush();
    const touchOf = (touchType: string) => {
      const e = new Event('touchstart', { cancelable: true });
      Object.defineProperty(e, 'changedTouches', { value: [{ touchType }] });
      s.win.dispatchEvent(e);
      return e.defaultPrevented;
    };
    await s.send({
      ink: 'down',
      m: { k: 'pen', s: { draw: true, tool: 'pen', color: 'ink-1', touchDraw: 'finger' } },
    });
    // The top page's tools come in by the popup, not by a stroke here, so the stub's touch
    // listener stays. A finger touch is capture's to judge: a control keeps its tap.
    expect(touchOf('direct')).toBe(false);
    expect(touchOf('stylus')).toBe(true);
  });

  test('while a pen stroke waits for the tools, a text selection is stopped; with no stroke it is the page’s', async () => {
    const s = setup();
    await s.flush();
    const sel = () => {
      const e = new Event('selectstart', { cancelable: true });
      s.win.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(sel()).toBe(false);
    s.viewer.tools.mockReturnValueOnce(new Promise(() => {}));
    s.pointer('pointerdown', 'pen');
    expect(sel()).toBe(true);
  });

  test('Draw turned on and off from the popup once the tools are in: a mouse press and drag selects text as usual', async () => {
    const s = setup();
    await s.flush();
    await s.send({ ink: 'draw', on: true });
    await s.send({ ink: 'draw', on: false });
    const sel = () => {
      const e = new Event('selectstart', { cancelable: true });
      s.win.dispatchEvent(e);
      return e.defaultPrevented;
    };
    s.pointer('pointerdown', 'mouse');
    s.pointer('pointermove', 'mouse');
    expect(sel()).toBe(false);
    expect(s.viewer.adopt).toHaveBeenCalledTimes(1);
  });

  test('when the tools fail to load, the stub lets go: drags are the page’s and no event is kept', async () => {
    const s = setup();
    await s.flush();
    s.viewer.tools.mockRejectedValueOnce(new Error('gone'));
    s.pointer('pointerdown', 'pen');
    for (let i = 0; i < 4; i++) await s.flush();
    const e = new Event('dragstart', { cancelable: true });
    s.win.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(false);
    // A later pen-down tries again, and its events go to the viewer then.
    s.pointer('pointerdown', 'pen');
    s.pointer('pointermove', 'pen');
    for (let i = 0; i < 4; i++) await s.flush();
    expect(s.viewer.adopt).toHaveBeenCalledTimes(1);
    expect((s.viewer.adopt.mock.calls[0]![0] as Event[]).map((x) => x.type)).toEqual([
      'pointerdown',
      'pointermove',
    ]);
  });

  test('a release build leaves no performance entry on the page', async () => {
    // Only the bench build times the stub (__INK_BENCH__).
    performance.clearMeasures('ink:stub');
    const s = setup({ stored: { [idxKey('a.test')]: { v: 1, m: {} } } });
    await s.flush();
    expect(performance.getEntriesByName('ink:stub')).toEqual([]);
  });

  test('site off from the popup removes the viewer and stops listening; on again comes back', async () => {
    const idx = { [idxKey('a.test')]: { v: 1, m: { x: 'y' } } };
    const s = setup({ stored: idx });
    await s.flush();
    expect(s.loader.start).toHaveBeenCalledTimes(1);
    await s.send({ ink: 'site', on: false });
    await s.flush();
    expect(s.viewer.destroy).toHaveBeenCalledTimes(1);
    expect(s.removed.map((r) => r.type)).toContain('pointerdown');
    s.pointer('pointerdown', 'pen');
    await s.send({ ink: 'draw' });
    await s.flush();
    expect(s.loader.start).toHaveBeenCalledTimes(1);
    expect(await s.send({ ink: 'state' })).toMatchObject({ off: true, loaded: false });

    // The popup wrote cfg before it sent the message, so the read sees the site on.
    s.o.stored = { ...idx, cfg: { off: [] } };
    await s.send({ ink: 'site', on: true });
    await s.flush();
    // Each start with ink reads the index and settings, then the record beside the loader import.
    expect(s.get).toHaveBeenCalledTimes(4);
    expect(s.loader.start).toHaveBeenCalledTimes(2);
    s.pointer('pointerdown', 'pen');
    await s.flush();
    expect(s.viewer.tools).toHaveBeenCalled();
  });

  test('a page with ink: the record its address points at is read beside the loader import', async () => {
    const ik = idxKey('a.test');
    const rec = { v: 1, key: 'https://a.test/x', notes: [] };
    const index = { v: 1, m: { [hashKey('https://a.test/x')]: 'rk' } };
    const s = setup({ stored: { [ik]: index, cfg: { modifier: 'Alt' }, 'p:rk': rec } });
    await s.flush();
    expect(s.get.mock.calls.map((c) => c[0])).toEqual([[ik, 'cfg'], 'p:rk']);
    const ctx = (s.loader.start as ReturnType<typeof vi.fn>).mock.calls[0]![0] as {
      pre: Promise<Record<string, unknown>>;
    };
    // Known keys come with it, absent ones as undefined, so the viewer reads none of them again.
    expect(await ctx.pre).toEqual({ [ik]: index, cfg: { modifier: 'Alt' }, 'p:rk': rec });
  });

  test('a record read the boot script started is used when the index points at its slot', async () => {
    const ik = idxKey('a.test');
    const rec = { v: 1, key: 'https://a.test/x', notes: [] };
    const index = { v: 1, m: { [hashKey('https://a.test/x')]: 'rk' } };
    const g = globalThis as { __ink?: Record<string, unknown> };
    g.__ink = { early: { key: 'p:rk', items: Promise.resolve({ 'p:rk': rec }) } };
    try {
      const s = setup({ stored: { [ik]: index } });
      await s.flush();
      expect(s.get.mock.calls.map((c) => c[0])).toEqual([[ik, 'cfg']]);
      const ctx = (s.loader.start as ReturnType<typeof vi.fn>).mock.calls[0]![0] as {
        pre: Promise<Record<string, unknown>>;
      };
      expect((await ctx.pre)['p:rk']).toBe(rec);
      // Another slot: the early read is not used.
      g.__ink = { early: { key: 'p:other', items: Promise.resolve({}) } };
      const t = setup({ stored: { [ik]: index, 'p:rk': rec } });
      await t.flush();
      expect(t.get.mock.calls.map((c) => c[0])).toEqual([[ik, 'cfg'], 'p:rk']);
    } finally {
      delete g.__ink;
    }
  });

  test('a page without ink reads storage once and loads nothing', async () => {
    const s = setup({ stored: {} });
    await s.flush();
    expect(s.get).toHaveBeenCalledTimes(1);
    expect(s.loader.start).not.toHaveBeenCalled();
  });

  test('site off from the bar reaches the stub through the loader', async () => {
    const s = setup({ stored: { [idxKey('a.test')]: { v: 1, m: { x: 'y' } } } });
    await s.flush();
    const ctx = (s.loader.start as ReturnType<typeof vi.fn>).mock.calls[0]![0] as { off: () => void };
    ctx.off();
    await s.flush();
    expect(s.viewer.destroy).toHaveBeenCalled();
    expect(await s.send({ ink: 'state' })).toMatchObject({ off: true });
  });
});

describe('stub on a PDF document', () => {
  test('hands the page to the PDF chunk with the settings, loads no viewer and drops its pen listener', async () => {
    const cfg = { pdf: false, modifier: 'Alt' };
    const s = setup({ contentType: 'application/pdf', stored: { cfg, [idxKey('a.test')]: { v: 1, m: {} } } });
    await s.flush();
    await s.flush();
    expect(s.load).toHaveBeenCalledWith('pdf');
    expect(s.load).not.toHaveBeenCalledWith('loader');
    expect(s.pdf.start).toHaveBeenCalledTimes(1);
    expect(s.pdf.start.mock.calls[0]![0]).toMatchObject({ cfg });
    expect(s.removed.some((l) => l.type === 'pointerdown')).toBe(true);
    s.pointer('pointerdown', 'pen');
    await s.flush();
    expect(s.load).not.toHaveBeenCalledWith('loader');
  });

  test('leaves a PDF alone on a site where ink is off', async () => {
    const s = setup({ contentType: 'application/pdf', stored: { cfg: { off: ['a.test'] } } });
    await s.flush();
    expect(s.load).not.toHaveBeenCalled();
  });

  test('ordinary pages never load the PDF chunk', async () => {
    const s = setup({ stored: { [idxKey('a.test')]: { v: 1, m: {} } } });
    await s.flush();
    expect(s.load).not.toHaveBeenCalledWith('pdf');
  });
});
