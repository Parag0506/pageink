// Who writes on a touch screen with Draw on: the pen, and one finger only until a pen has been
// used on the device, or as the reader chose. The pen memory is kept in the settings, so it holds
// for a fresh viewer, as after a reload, a restore or a restart.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { swipeAlong, touchEmulation } from '../capture/testkit';
import { memoryKV } from '../store/memory';
import type { InkConfig, KV } from '../types';
import {
  articleHtml,
  closeAll,
  isChromium,
  line,
  openViewer,
  type Rig,
  setPage,
  settle,
  stroke,
  tap,
  tapUntil,
  textRect,
  until,
} from './testkit';
import { FINGER_TIP, PEN_TIP, SCROLL_TIP } from './tools';
import { DRAW_OFFER, DRAW_TIP_PEN, DRAW_TIP_SCROLL } from './view';

beforeAll(async () => {
  await page.viewport(900, 800);
  await touchEmulation(true);
});
// Emulated touch makes the pointer coarse for every later file in this browser.
afterAll(async () => {
  await touchEmulation(false);
  await page.viewport(414, 896);
});
afterEach(() => {
  closeAll();
  document.body.innerHTML = '';
  scrollTo(0, 0);
});

const host = location.hostname;
const cfgOf = async (kv: KV): Promise<Partial<InkConfig>> =>
  ((await kv.get(['cfg'])).cfg ?? {}) as Partial<InkConfig>;
const q = (rig: Rig, sel: string) => rig.v!.layer.root.querySelector<HTMLElement>(sel)!;
const el = (id: string) => document.getElementById(id)!;

async function waitFor(f: () => Promise<boolean>, label: string): Promise<void> {
  const end = performance.now() + 15_000;
  while (!(await f())) {
    if (performance.now() > end) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => requestAnimationFrame(r));
  }
}

async function open(cfg: Partial<InkConfig> = {}, kv: KV = memoryKV({ cfg: { v: 1, device: 'd', ...cfg } })) {
  setPage(articleHtml(24));
  const rig = await openViewer(kv, { touchScreen: true, touchFirst: true });
  await rig.cmd();
  return rig;
}

/** One finger up the screen, in a part of the page with words under it. */
async function fingerScroll(): Promise<void> {
  const x = innerWidth / 2;
  const y0 = innerHeight - 120;
  await swipeAlong([line([x, y0], [x, y0 - 300], 12)]);
  await settle();
}

/** One finger along a line of words. */
async function fingerStroke(): Promise<void> {
  const w = textRect(el('p1'), 'Paragraph 1');
  await swipeAlong([line([w.left, w.top + w.height / 2], [w.right, w.top + w.height / 2], 12)]);
  await settle();
}

async function penStroke(): Promise<void> {
  const w = textRect(el('p2'), 'Paragraph 2');
  await stroke(line([w.left, w.top + w.height / 2], [w.right, w.top + w.height / 2], 12), 'pen');
  await settle();
}

describe('automatic', () => {
  test('with no pen ever used, one finger writes with Draw on, and the bar says so', async () => {
    const rig = await open();
    (await rig.cmd()).setDraw(true);
    expect(rig.viewer.state().fingers).toBe(true);
    expect(rig.viewer.state().tip).toBe(FINGER_TIP);
    expect(q(rig, 'button.draw').hasAttribute('data-fingers')).toBe(true);
    await fingerStroke();
    await until(() => rig.notes().length === 1, 'a finger note');
  });

  test('once the pen writes, a finger scrolls and makes no ink, and the pen is remembered', async () => {
    const kv = memoryKV({ cfg: { v: 1, device: 'd' } });
    const rig = await open({}, kv);
    (await rig.cmd()).setDraw(true);
    await penStroke();
    await until(() => rig.notes().length === 1, 'a pen note');
    expect(rig.viewer.state().fingers).toBe(false);
    expect(q(rig, 'button.draw').hasAttribute('data-fingers')).toBe(false);
    expect(q(rig, 'button.draw').title).toContain('fingers scroll');
    await waitFor(async () => (await cfgOf(kv)).penSeen === true, 'penSeen saved');
    const y = scrollY;
    await fingerScroll();
    expect(rig.notes()).toHaveLength(1);
    // Only trusted touches scroll natively. NEEDS_CDP.
    if (isChromium) expect(scrollY).toBeGreaterThan(y + 100);
  });

  test('a fresh viewer after a reload: the first finger drag with Draw on scrolls', async () => {
    const kv = memoryKV({ cfg: { v: 1, device: 'd' } });
    const first = await open({}, kv);
    (await first.cmd()).setDraw(true);
    await penStroke();
    await waitFor(async () => (await cfgOf(kv)).penSeen === true, 'penSeen saved');
    closeAll();

    // The page again, its first input a finger. Draw was left on at the site, and since only
    // the pen writes now, it is back on by itself.
    const again = await open({}, kv);
    expect(again.viewer.state().fingers).toBe(false);
    await until(() => again.viewer.state().draw, 'draw back on');
    expect(again.viewer.state().tip).toBe(DRAW_TIP_PEN);
    const before = again.notes().length;
    await fingerScroll();
    await fingerStroke();
    expect(again.notes()).toHaveLength(before);
    // The pen still writes, from its first point.
    await penStroke();
    await until(() => again.notes().length === before + 1, 'a pen note');
  });
});

describe('the tip as Draw turns on', () => {
  const drawAt = (rig: Rig): [number, number] => {
    const r = q(rig, 'button.draw').getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  };

  test('a mouse click on Draw on a touch laptop shows no tip about fingers', async () => {
    setPage(articleHtml(24));
    const rig = await openViewer(memoryKV({ cfg: { v: 1, device: 'd' } }), {
      touchScreen: true,
      touchFirst: false,
    });
    await rig.cmd();
    await tapUntil(
      () => drawAt(rig),
      () => rig.viewer.state().draw,
      'the Draw button',
    );
    expect(rig.viewer.state().fingers).toBe(true);
    expect([FINGER_TIP, PEN_TIP]).not.toContain(rig.viewer.state().tip);
  });

  test('a pen tap on Draw on the same laptop says what fingers do', async () => {
    // A pen tap reaches the bar inside its closed shadow root only as real input. NEEDS_CDP.
    if (!isChromium) return;
    setPage(articleHtml(24));
    const rig = await openViewer(memoryKV({ cfg: { v: 1, device: 'd' } }), {
      touchScreen: true,
      touchFirst: false,
    });
    await rig.cmd();
    const [x, y] = drawAt(rig);
    await until(() => document.elementFromPoint(x, y)?.localName === 'ink-layer', 'the Draw button');
    await tap(x, y, 'pen');
    await until(() => rig.viewer.state().draw, 'Draw on');
    // The pen tap was the first pen seen here, so fingers now scroll.
    await until(() => rig.viewer.state().fingers === false, 'fingers scroll');
    expect(rig.viewer.state().tip).toBe(PEN_TIP);
  });

  test('where a finger is the main pointer, Draw turned on from outside the page says so too', async () => {
    const rig = await open();
    (await rig.cmd()).setDraw(true);
    expect(rig.viewer.state().tip).toBe(FINGER_TIP);
  });

  test('a pen that lands on the tip writes on the page under it, and the tip goes', async () => {
    // The one-time hint after the first ink was shown before, so no other line takes its place.
    const rig = await open({ penSeen: true, hinted: true });
    (await rig.cmd()).setDraw(true);
    expect(rig.viewer.state().tip).toBe(PEN_TIP);
    const note = q(rig, '.note');
    await until(() => !note.hidden && note.getBoundingClientRect().width > 0, 'the tip on screen');
    const r = note.getBoundingClientRect();
    const y = r.top + r.height / 2;
    expect(document.elementFromPoint(r.left + 20, y)?.localName).not.toBe('ink-layer');
    await stroke(line([r.left + 20, y], [r.left + 120, y + 10], 12), 'pen');
    await until(() => rig.notes().length === 1, 'a pen note started on the tip');
    expect(rig.viewer.state().tip).toBeUndefined();
  });
});

describe('events a page script makes', () => {
  test('a made pen or stylus event does not count as a pen and changes nothing about fingers', async () => {
    const kv = memoryKV({ cfg: { v: 1, device: 'd' } });
    setPage(articleHtml(24));
    // No test seam: only events the browser made count, as in the extension.
    const rig = await openViewer(kv, { touchScreen: true, touchFirst: true, real: undefined });
    (await rig.cmd()).setDraw(true);
    expect(rig.viewer.state().fingers).toBe(true);
    const p = el('p2');
    const r = p.getBoundingClientRect();
    const at = { clientX: r.left + 10, clientY: r.top + 5, bubbles: true, composed: true, cancelable: true };
    for (const type of ['pointerover', 'pointermove', 'pointerdown', 'pointerup'])
      p.dispatchEvent(
        new PointerEvent(type, {
          ...at,
          pointerType: 'pen',
          pointerId: 9,
          buttons: type === 'pointerdown' ? 1 : 0,
        }),
      );
    // A stylus touch as iPad Safari sends it, but made by the page.
    const t = new Event('touchstart', { bubbles: true, cancelable: true, composed: true });
    const touch = { identifier: 3, target: p, clientX: at.clientX, clientY: at.clientY, touchType: 'stylus' };
    for (const k of ['changedTouches', 'touches', 'targetTouches'])
      Object.defineProperty(t, k, { value: [touch] });
    p.dispatchEvent(t);
    await settle();
    expect(rig.viewer.state().fingers).toBe(true);
    expect(q(rig, 'button.draw').hasAttribute('data-fingers')).toBe(true);
    expect(rig.notes()).toHaveLength(0);
    const cfg = await cfgOf(kv);
    expect(cfg.penSeen).toBeUndefined();
    expect(cfg.stylusSeen).toBeUndefined();
  });
});

describe('the reader chooses', () => {
  test('fingers always scroll: a finger never writes, even with no pen ever used', async () => {
    const rig = await open({ touchDraw: 'pen' });
    (await rig.cmd()).setDraw(true);
    expect(rig.viewer.state().fingers).toBe(false);
    // No pen has been used here, so the tip does not speak of one.
    expect(rig.viewer.state().tip).toBe(SCROLL_TIP);
    await fingerStroke();
    await fingerScroll();
    expect(rig.notes()).toHaveLength(0);
  });

  test('pen and finger: one finger writes, even after a pen was used', async () => {
    const rig = await open({ touchDraw: 'finger', penSeen: true });
    (await rig.cmd()).setDraw(true);
    expect(rig.viewer.state().fingers).toBe(true);
    await fingerStroke();
    await until(() => rig.notes().length === 1, 'a finger note');
  });

  test('the bar menu offers the three choices, checks the one in effect, and keeps the choice', async () => {
    const kv = memoryKV({ cfg: { v: 1, device: 'd', penSeen: true } });
    const rig = await open({}, kv);
    const cmd = await rig.cmd();
    const items = [...rig.v!.layer.root.querySelectorAll<HTMLElement>('[role=menuitemradio]')];
    expect(items.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Fingers scroll once a pen is used',
      'Fingers always scroll',
      'One finger writes',
    ]);
    expect(items.map((b) => b.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
    cmd.setDraw(true);
    cmd.setTouchDraw?.('finger');
    expect(rig.viewer.state().fingers).toBe(true);
    expect(rig.viewer.state().tip).toBe(FINGER_TIP);
    expect(items.map((b) => b.getAttribute('aria-checked'))).toEqual(['false', 'false', 'true']);
    await waitFor(async () => (await cfgOf(kv)).touchDraw === 'finger', 'choice saved');
    await fingerStroke();
    await until(() => rig.notes().length === 1, 'a finger note');
    cmd.setTouchDraw?.('auto');
    expect(rig.viewer.state().fingers).toBe(false);
    expect(rig.viewer.state().tip).toBe(PEN_TIP);
  });

  test('on a screen with no touch the menu leaves the choice out', async () => {
    setPage(articleHtml());
    const rig = await openViewer(memoryKV(), { touchScreen: false, touchFirst: false });
    await rig.cmd();
    q(rig, 'button[aria-label=More]').click();
    const items = [...rig.v!.layer.root.querySelectorAll<HTMLElement>('[role=menuitemradio]')];
    expect(items.length).toBe(3);
    expect(items.every((b) => b.hidden)).toBe(true);
  });
});

describe('draw mode left on at a site', () => {
  test('where fingers scroll, it comes back on, and a finger still scrolls', async () => {
    const kv = memoryKV({ cfg: { v: 1, device: 'd', penSeen: true, drawOn: [host] } });
    setPage(articleHtml(24));
    const rig = await openViewer(kv, { touchScreen: true, touchFirst: true });
    await until(() => rig.viewer.state().draw, 'draw back on');
    expect(rig.viewer.state().tip).toBe(DRAW_TIP_PEN);
    await fingerStroke();
    await fingerScroll();
    expect(rig.notes()).toHaveLength(0);
  });

  test('where fingers always scroll and no pen was used, it comes back and the tip names no pen', async () => {
    const kv = memoryKV({ cfg: { v: 1, device: 'd', touchDraw: 'pen', drawOn: [host] } });
    setPage(articleHtml(24));
    const rig = await openViewer(kv, { touchScreen: true, touchFirst: true });
    await until(() => rig.viewer.state().draw, 'draw back on');
    expect(rig.viewer.state().tip).toBe(DRAW_TIP_SCROLL);
  });

  test('where a finger would write, the bar offers it instead', async () => {
    const kv = memoryKV({ cfg: { v: 1, device: 'd', drawOn: [host] } });
    setPage(articleHtml(24));
    const rig = await openViewer(kv, { touchScreen: true, touchFirst: true });
    await until(() => rig.viewer.state().tip === DRAW_OFFER, 'the offer');
    expect(rig.viewer.state().draw).toBe(false);
  });
});
