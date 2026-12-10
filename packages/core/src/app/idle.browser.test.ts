/**
 * What PageInk leaves on a page between strokes. A stroke that ends or is cancelled leaves no
 * element of ours with a blend mode, a filter, a will-change or a transform it did not have before
 * the stroke, in the top page and in a frame's viewer: a layer over the whole screen that keeps one
 * of these costs the browser work in every frame of a scroll, which only a slow device shows. And
 * with Draw off no listener of ours that can cancel a touch or a wheel (not passive) is on the page,
 * apart from the capture's stylus guard on the window, so no scroll waits for our script.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { LAYER_TAG, OURS } from '../brand';
import { sendPointer } from '../capture/testkit';
import { memoryKV } from '../store/memory';
import { closeAll, frame, openViewer, type Rig, setPage, settle, until } from './testkit';

beforeAll(async () => {
  await page.viewport(1000, 800);
});
afterAll(async () => {
  await page.viewport(414, 896);
});
afterEach(() => {
  closeAll();
});

const PAGE = '<p>A short line of text.</p><div id="blank" style="height:700px"></div>';
const PROPS = ['mixBlendMode', 'filter', 'willChange', 'transform'] as const;

/** Every element of ours on the page: the layer's hosts and what is in them, and marked ones. */
function ours(): Element[] {
  const out: Element[] = [];
  const walk = (root: ParentNode): void => {
    for (const el of root.querySelectorAll('*')) {
      out.push(el);
      const sr = (el as Element & { shadowRoot?: ShadowRoot | null }).shadowRoot;
      if (sr) walk(sr);
    }
  };
  for (const el of document.querySelectorAll(`${LAYER_TAG},[${OURS}]`)) {
    out.push(el);
    const sr = closed.get(el) ?? el.shadowRoot;
    if (sr) walk(sr);
  }
  return out;
}
const closed = new WeakMap<Element, ShadowRoot>();

const look = (els: Element[]) =>
  new Map(
    els.map((el) => {
      const cs = getComputedStyle(el);
      return [el, PROPS.map((k) => `${k}:${cs[k]}`).join(';')] as const;
    }),
  );

/** What changed on the elements seen before, as `tag property before -> after`. */
function changed(before: Map<Element, string>): string[] {
  const now = look([...before.keys()]);
  const out: string[] = [];
  for (const [el, s] of before)
    if (el.isConnected && now.get(el) !== s) out.push(`${el.localName} ${s} -> ${now.get(el)}`);
  return out;
}

async function pen(x: number, y: number, end: 'pointerup' | 'pointercancel'): Promise<void> {
  sendPointer('pointerdown', x, y);
  for (let i = 1; i <= 12; i++) {
    await frame();
    sendPointer('pointermove', x + i * 15, y + Math.sin(i / 2) * 10);
  }
  await frame();
  sendPointer(end, x + 180, y);
}

async function open(guest: boolean): Promise<Rig> {
  setPage(PAGE);
  const rig = await openViewer(
    memoryKV(),
    guest
      ? {
          guest: true,
          frame: { url: location.href.split('#')[0]!, path: { css: '', xpath: '(//iframe|//frame)[1]' } },
          // The top page takes each gesture, as the one bar does.
          hooks: { onGesture: async () => {} },
        }
      : {},
  );
  const cmd = await rig.cmd();
  cmd.setDraw(true);
  await settle();
  closed.set(rig.v!.layer.host, rig.v!.layer.root);
  return rig;
}

describe('a stroke leaves no style behind on our elements', () => {
  for (const guest of [false, true])
    test(guest ? "in a frame's viewer" : 'in the top page', async () => {
      const rig = await open(guest);
      const cmd = await rig.cmd();
      const b = document.getElementById('blank')!.getBoundingClientRect();
      // One stroke first, so the wet canvas and the note's parts exist and are looked at.
      cmd.setTool('pen');
      await pen(b.left + 60, b.top + 100, 'pointerup');
      // A frame's viewer hands its strokes to the top page, so it keeps no note of its own.
      if (!guest) await until(() => rig.notes().length === 1, 'first written');
      await settle();
      const before = look(ours());
      expect(before.size).toBeGreaterThan(3);
      const steps: [string, () => Promise<void>][] = [
        ['a highlighter stroke', () => pen(b.left + 60, b.top + 200, 'pointerup')],
        ['a highlighter stroke cancelled', () => pen(b.left + 60, b.top + 300, 'pointercancel')],
        ['a pen stroke', () => pen(b.left + 60, b.top + 400, 'pointerup')],
        ['a pen stroke cancelled', () => pen(b.left + 60, b.top + 500, 'pointercancel')],
      ];
      for (const [name, run] of steps) {
        cmd.setTool(name.includes('highlighter') ? 'hi' : 'pen');
        await run();
        await settle();
        for (let i = 0; i < 6; i++) await frame();
        expect(changed(before), `after ${name}`).toEqual([]);
      }
    });
});

/** Listeners added and still on, by whom: recorded from the moment the viewer opens. */
type Reg = { target: string; type: string; passive: boolean; fn: unknown; capture: boolean; t: EventTarget };
const regs: Reg[] = [];
const name = (t: EventTarget): string =>
  t === window
    ? 'window'
    : t === document
      ? 'document'
      : t instanceof ShadowRoot
        ? 'shadow root'
        : (t as Element).localName;
const WATCHED = new Set(['touchstart', 'touchmove', 'wheel', 'mousewheel']);
/** Window, document and body touch and wheel listeners are passive unless asked not to be. */
const passiveOf = (t: EventTarget, type: string, o: unknown): boolean => {
  const p = typeof o === 'object' && o ? (o as AddEventListenerOptions).passive : undefined;
  if (p !== undefined) return p;
  return t === window || t === document || t === document.body || type === 'wheel';
};
const captureOf = (o: unknown): boolean =>
  typeof o === 'boolean' ? o : !!(o as EventListenerOptions | undefined)?.capture;

/** Where the two methods live: the prototype, and the window or the document when a test kit gave them their own. */
type Holder = {
  addEventListener: EventTarget['addEventListener'];
  removeEventListener: EventTarget['removeEventListener'];
};
const holders = (): Holder[] =>
  [EventTarget.prototype, window, document].filter(
    (h, i) => i === 0 || Object.hasOwn(h, 'addEventListener'),
  ) as unknown as Holder[];
const saved = new Map<Holder, [Holder['addEventListener'], Holder['removeEventListener']]>();

describe('with Draw off, nothing of ours can make a touch or a wheel wait', () => {
  beforeAll(() => {
    for (const h of holders()) {
      const add = h.addEventListener;
      const remove = h.removeEventListener;
      saved.set(h, [add, remove]);
      h.addEventListener = function (this: EventTarget, type: string, fn: unknown, o?: unknown) {
        if (WATCHED.has(type) && fn) {
          const r: Reg = {
            target: name(this),
            type,
            passive: passiveOf(this, type, o),
            fn,
            capture: captureOf(o),
            t: this,
          };
          regs.push(r);
          (o as AddEventListenerOptions | undefined)?.signal?.addEventListener('abort', () => {
            const i = regs.indexOf(r);
            if (i >= 0) regs.splice(i, 1);
          });
        }
        return add.call(this, type, fn as EventListener, o as AddEventListenerOptions);
      };
      h.removeEventListener = function (this: EventTarget, type: string, fn: unknown, o?: unknown) {
        const i = regs.findIndex(
          (r) => r.t === this && r.type === type && r.fn === fn && r.capture === captureOf(o),
        );
        if (i >= 0) regs.splice(i, 1);
        return remove.call(this, type, fn as EventListener, o as EventListenerOptions);
      };
    }
  });
  afterAll(() => {
    for (const [h, [add, remove]] of saved) {
      h.addEventListener = add;
      h.removeEventListener = remove;
    }
  });

  /**
   * The capture's touch listeners on the window are the stylus guard: they stop the page panning
   * under a pen and hear the first stylus touch on an iPad, whether Draw is on or not, and return at
   * once for a finger. They are the one known pair; anything else that can cancel is a regression.
   */
  const blocking = () =>
    regs
      .filter((r) => !r.passive)
      .map((r) => `${r.target} ${r.type}`)
      .sort();
  const GUARD = ['window touchmove', 'window touchstart'];

  test('in the top page, with the tools in, after a lasso selection was made and let go', async () => {
    regs.length = 0;
    const rig = await open(false);
    const cmd = await rig.cmd();
    const b = document.getElementById('blank')!.getBoundingClientRect();
    await pen(b.left + 60, b.top + 100, 'pointerup');
    await until(() => rig.notes().length === 1, 'written');
    cmd.setTool('lasso');
    sendPointer('pointerdown', b.left + 20, b.top + 60);
    for (const [x, y] of [
      [b.left + 300, b.top + 60],
      [b.left + 300, b.top + 160],
      [b.left + 20, b.top + 160],
      [b.left + 20, b.top + 62],
    ] as const) {
      await frame();
      sendPointer('pointermove', x, y);
    }
    await frame();
    sendPointer('pointerup', b.left + 20, b.top + 62);
    await until(() => rig.viewer.state().selected.length === 1, 'selected');
    // While there is a selection, a finger on its grab area must not pan: that one may cancel.
    expect(blocking()).toContain('shadow root touchstart');
    cmd.setTool('pen');
    cmd.setDraw(false);
    await settle();
    expect(rig.viewer.state().selected).toEqual([]);
    expect(blocking()).toEqual(GUARD);
  });

  test("in a frame's viewer", async () => {
    regs.length = 0;
    const rig = await open(true);
    const cmd = await rig.cmd();
    const b = document.getElementById('blank')!.getBoundingClientRect();
    await pen(b.left + 60, b.top + 100, 'pointerup');
    cmd.setDraw(false);
    await settle();
    expect(blocking()).toEqual(GUARD);
  });
});
