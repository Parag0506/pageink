// The tip as Draw turns on, on a touch screen: "Draw is on. Fingers scroll. Tap the finger on the
// bar to write with one." It goes by itself TIP_MS after it shows, and at once at the reader's
// first stroke, scroll, tap on the page or tap on the bar. Changes to the page, passes and new
// renders never bring it back or restart its clock. It shows at most once per page load, and not
// at all on a site where the reader has ink or once they have used the finger button.
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
import { swipeAlong, touchEmulation } from '../capture/testkit';
import { idxKey } from '../hash';
import { memoryKV } from '../store/memory';
import type { InkConfig, KV } from '../types';
import {
  articleHtml,
  closeAll,
  line,
  openViewer,
  type Rig,
  setPage,
  settle,
  stroke,
  tapUntil,
  textRect,
  until,
} from './testkit';
import { SCROLL_TIP, TIP_MS } from './tools';
import { DRAW_TIP } from './view';

beforeAll(async () => {
  await page.viewport(900, 800);
  await touchEmulation(true);
});
afterAll(async () => {
  await touchEmulation(false);
  await page.viewport(414, 896);
});
afterEach(() => {
  vi.useRealTimers();
  closeAll();
  document.body.innerHTML = '';
  scrollTo(0, 0);
});

const host = location.hostname;
const kvOf = (cfg: Partial<InkConfig> = {}, more: Record<string, unknown> = {}): KV =>
  memoryKV({ cfg: { v: 1, device: 'd', hinted: true, ...cfg }, ...more });
const tipOf = (rig: Rig) => rig.viewer.state().tip;
const msgOf = (rig: Rig) => rig.v!.layer.root.querySelector<HTMLElement>('.note .msg')!;
/** The tip as the reader sees it: in the state and on the bar. */
const shown = (rig: Rig) =>
  tipOf(rig) === SCROLL_TIP && !msgOf(rig).hidden && msgOf(rig).textContent === SCROLL_TIP;

/** Only the tip's own clock is fake: the page's frames, idle callbacks and storage run as usual. */
const fakeClock = () =>
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });

async function open(kv: KV = kvOf(), html = articleHtml(24)): Promise<Rig> {
  setPage(html);
  const rig = await openViewer(kv, { touchScreen: true, touchFirst: true });
  await rig.cmd();
  return rig;
}

/** Draw on from outside the page (the popup or the shortcut), then the tip, if it comes. */
async function drawOn(rig: Rig): Promise<void> {
  (await rig.cmd()).setDraw(true);
  await settle();
}

const p = (id: string) => document.getElementById(id)!;

describe('the tip goes by itself', () => {
  test(`${TIP_MS} ms after it shows, and not before`, async () => {
    const rig = await open();
    fakeClock();
    await drawOn(rig);
    expect(shown(rig)).toBe(true);
    // The bar's status line carries it, so a screen reader says it as it shows.
    expect(msgOf(rig).getAttribute('role')).toBe('status');
    vi.advanceTimersByTime(TIP_MS - 1);
    await settle();
    expect(shown(rig)).toBe(true);
    vi.advanceTimersByTime(1);
    await settle();
    expect(tipOf(rig)).toBeUndefined();
    expect(msgOf(rig).hidden).toBe(true);
  });

  test('a page that changes every second neither keeps it nor brings it back, nor do new renders', async () => {
    const rig = await open(kvOf(), `${articleHtml(24)}<p id="clock">00:00:00</p>`);
    fakeClock();
    // The page's own clock, as on a time site: a new text every second.
    let n = 0;
    const tick = setInterval(() => {
      n++;
      p('clock').textContent = `00:00:${String(n).padStart(2, '0')}`;
    }, 1000);
    await drawOn(rig);
    expect(shown(rig)).toBe(true);
    for (let s = 1; s < TIP_MS / 1000; s++) {
      vi.advanceTimersByTime(1000);
      // A change of state the bar renders again, as a pass after the change would make.
      rig.v!.setState({ canUndo: false });
      await settle();
      expect(p('clock').textContent).toBe(`00:00:0${s}`);
      expect(shown(rig), `after ${s} s`).toBe(true);
    }
    vi.advanceTimersByTime(1000);
    await settle();
    expect(tipOf(rig)).toBeUndefined();
    for (let s = 0; s < 6; s++) {
      vi.advanceTimersByTime(1000);
      rig.v!.setState({ canUndo: false });
      await settle();
    }
    expect(n).toBe(TIP_MS / 1000 + 6);
    expect(tipOf(rig)).toBeUndefined();
    expect(msgOf(rig).hidden).toBe(true);
    clearInterval(tick);
  });
});

// Input helpers wait on real timers, so these run on the real clock, and each checks that the tip
// went before its own clock could have ended it.
describe('the tip goes at once', () => {
  test('at the first stroke', async () => {
    const rig = await open();
    await drawOn(rig);
    expect(shown(rig)).toBe(true);
    const t0 = performance.now();
    const w = textRect(p('p2'), 'Paragraph 2');
    await stroke(line([w.left, w.top + w.height / 2], [w.right, w.top + w.height / 2], 12), 'pen');
    await until(() => tipOf(rig) === undefined, 'the tip gone after the stroke');
    expect(performance.now() - t0).toBeLessThan(TIP_MS);
    expect(msgOf(rig).hidden).toBe(true);
  });

  test('at the first finger scroll', async () => {
    const rig = await open();
    await drawOn(rig);
    expect(shown(rig)).toBe(true);
    const t0 = performance.now();
    const x = innerWidth / 2;
    await swipeAlong([line([x, innerHeight - 120], [x, innerHeight - 420], 12)]);
    await until(() => tipOf(rig) === undefined, 'the tip gone after the scroll');
    expect(performance.now() - t0).toBeLessThan(TIP_MS);
    expect(rig.notes()).toHaveLength(0);
  });

  test('at the first wheel or trackpad scroll', async () => {
    const rig = await open();
    await drawOn(rig);
    expect(shown(rig)).toBe(true);
    const t0 = performance.now();
    p('p3').dispatchEvent(new WheelEvent('wheel', { deltaY: 120, bubbles: true, composed: true }));
    await until(() => tipOf(rig) === undefined, 'the tip gone after the wheel');
    expect(performance.now() - t0).toBeLessThan(TIP_MS);
  });

  test('at the first tap on the page', async () => {
    const rig = await open();
    await drawOn(rig);
    expect(shown(rig)).toBe(true);
    const t0 = performance.now();
    const w = textRect(p('p4'), 'Paragraph 4');
    const y = w.top + w.height / 2;
    await swipeAlong([line([w.left + 10, y], [w.left + 10, y], 2)]);
    await until(() => tipOf(rig) === undefined, 'the tip gone after a tap on the page');
    expect(performance.now() - t0).toBeLessThan(TIP_MS);
    expect(rig.notes()).toHaveLength(0);
  });

  test('at the first tap on the bar', async () => {
    const rig = await open();
    await drawOn(rig);
    expect(shown(rig)).toBe(true);
    const t0 = performance.now();
    // Undo, which has nothing to undo: the tap alone ends the tip.
    await tapUntil(
      () => {
        const r = rig.v!.layer.root.querySelector('button[aria-label=Undo]')!.getBoundingClientRect();
        return [r.left + r.width / 2, r.top + r.height / 2];
      },
      () => tipOf(rig) === undefined,
      'Undo',
    );
    expect(performance.now() - t0).toBeLessThan(TIP_MS);
    expect(msgOf(rig).hidden).toBe(true);
  });
});

describe('when the tip shows', () => {
  test('once per page load: Draw off and on again brings no tip', async () => {
    const rig = await open();
    const cmd = await rig.cmd();
    await drawOn(rig);
    expect(shown(rig)).toBe(true);
    cmd.setDraw(false);
    expect(tipOf(rig)).toBeUndefined();
    await drawOn(rig);
    expect(rig.viewer.state().draw).toBe(true);
    expect(tipOf(rig)).toBeUndefined();
    // A new load of the page shows it again.
    closeAll();
    const again = await open();
    await drawOn(again);
    expect(shown(again)).toBe(true);
  });

  test('not on a site where the reader has ink', async () => {
    const rig = await open(kvOf({}, { [idxKey(host)]: { m: { a: 'b' } } }));
    await drawOn(rig);
    expect(rig.viewer.state().draw).toBe(true);
    expect(tipOf(rig)).toBeUndefined();
  });

  test.each(['auto', 'finger'] as const)(
    'not once the reader has used the finger button (saved choice %s)',
    async (touchDraw) => {
      const rig = await open(kvOf({ touchDraw }));
      await drawOn(rig);
      expect(rig.viewer.state().draw).toBe(true);
      expect(tipOf(rig)).toBeUndefined();
    },
  );

  test('using the finger button shows no tip of its own', async () => {
    const rig = await open();
    const cmd = await rig.cmd();
    await drawOn(rig);
    cmd.setTouchDraw?.('finger');
    cmd.setTouchDraw?.('auto');
    await settle();
    expect(tipOf(rig)).toBeUndefined();
  });

  test('Draw left on at the site comes back with the tip once, and with none where the reader has ink', async () => {
    const kv = kvOf({ drawOn: [host] });
    setPage(articleHtml(24));
    fakeClock();
    const rig = await openViewer(kv, { touchScreen: true, touchFirst: true });
    await until(() => tipOf(rig) === SCROLL_TIP, 'the tip as Draw comes back');
    expect(rig.viewer.state().draw).toBe(true);
    vi.advanceTimersByTime(TIP_MS);
    await settle();
    expect(tipOf(rig)).toBeUndefined();
    vi.useRealTimers();
    closeAll();

    setPage(articleHtml(24));
    const inked = await openViewer(kvOf({ drawOn: [host] }, { [idxKey(host)]: { m: { a: 'b' } } }), {
      touchScreen: true,
      touchFirst: true,
    });
    await until(() => inked.viewer.state().draw, 'Draw back on');
    await settle();
    expect(tipOf(inked)).toBeUndefined();
  });

  test('on a computer, Draw left on comes back with its own tip, which goes by itself too', async () => {
    setPage(articleHtml(24));
    fakeClock();
    const rig = await openViewer(kvOf({ drawOn: [host] }), { touchScreen: false, touchFirst: false });
    await until(() => tipOf(rig) === DRAW_TIP, 'the tip as Draw comes back');
    vi.advanceTimersByTime(TIP_MS - 1);
    await settle();
    expect(tipOf(rig)).toBe(DRAW_TIP);
    vi.advanceTimersByTime(1);
    await settle();
    expect(tipOf(rig)).toBeUndefined();
  });
});
