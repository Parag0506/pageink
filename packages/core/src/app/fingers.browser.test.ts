// Who writes on a touch screen with Draw on. Each touch decides for itself: a pen writes, a finger
// scrolls and zooms, and one finger writes only where the reader chose "One finger writes". No
// remembered pen and no other setting changes that. A mouse and a trackpad write as before.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { createProbe } from '../capture/probe';
import { swipeAlong, touchEmulation, touchEventOf } from '../capture/testkit';
import { memoryKV } from '../store/memory';
import type { InkConfig, KV, StrokeProbe } from '../types';
import { OFFER } from '../ui/ui';
import { fingersDraw } from './fingers';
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
import { FINGER_TIP, SCROLL_TIP } from './tools';
import { DRAW_OFFER, DRAW_TIP, DRAW_TIP_SCROLL } from './view';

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

/** Stored settings, with fields older versions saved too, such as penSeen from 0.2.0. */
type Stored = Partial<InkConfig> & { penSeen?: boolean };
const kvOf = (cfg: Stored = {}): KV => memoryKV({ cfg: { v: 1, device: 'd', ...cfg } });
/** What capture decided for each gesture, from its probe: the kind of pointer and whether it became ink. */
let seen: StrokeProbe[] = [];
const inkBy = (kind: StrokeProbe['pointerType']): number =>
  seen.filter((p) => p.outcome === 'ink' && p.pointerType === kind).length;

async function open(cfg: Stored = {}, kv: KV = kvOf(cfg)) {
  setPage(articleHtml(24));
  seen = [];
  const probe = createProbe(window, (p) => seen.push(p));
  const rig = await openViewer(kv, { touchScreen: true, touchFirst: true, hooks: { probe } });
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

/** Two fingers side by side along a line of words. They scroll and zoom, never write. */
async function twoFingers(): Promise<void> {
  const w = textRect(el('p3'), 'Paragraph 3');
  const y = w.top + w.height / 2;
  await swipeAlong([line([w.left, y], [w.right, y], 12), line([w.left, y + 40], [w.right, y + 40], 12)]);
  await settle();
}

async function mouseStroke(): Promise<void> {
  const w = textRect(el('p4'), 'Paragraph 4');
  await stroke(line([w.left, w.top + w.height / 2], [w.right, w.top + w.height / 2], 12), 'mouse');
  await settle();
}

describe('the rule, in every combination', () => {
  // The choice as saved, "Pen writes only in Draw mode", and whether 0.2.0 remembered a pen.
  const choices: (InkConfig['touchDraw'] | undefined)[] = [undefined, 'auto', 'pen', 'finger'];
  const cases = choices.flatMap((touchDraw) =>
    [false, true].flatMap((penNeedsToggle) =>
      [false, true].map((penSeen) => ({ touchDraw, penNeedsToggle, penSeen })),
    ),
  );

  test('fingersDraw is true for "One finger writes" only', () => {
    for (const c of cases)
      expect(fingersDraw(c as unknown as InkConfig), JSON.stringify(c)).toBe(c.touchDraw === 'finger');
  });

  test.each(cases.map((c) => [JSON.stringify(c), c] as const))(
    'Draw on, %s: a pen and a mouse write, two fingers never, one finger only with One finger writes',
    async (_name, c) => {
      const cfg: Stored = { penNeedsToggle: c.penNeedsToggle };
      if (c.touchDraw) cfg.touchDraw = c.touchDraw;
      if (c.penSeen) cfg.penSeen = true;
      const rig = await open(cfg);
      (await rig.cmd()).setDraw(true);
      const writes = c.touchDraw === 'finger';
      expect(rig.viewer.state().fingers).toBe(writes);
      expect(rig.viewer.state().tip).toBe(writes ? FINGER_TIP : SCROLL_TIP);
      expect(q(rig, 'button.draw').hasAttribute('data-fingers')).toBe(writes);
      expect(q(rig, 'button.draw').title).toBe(
        writes ? 'Draw: one finger writes (Esc to stop)' : 'Draw: fingers scroll (Esc to stop)',
      );
      const f = writes ? 1 : 0;
      // A finger before any pen was seen in this page.
      await fingerStroke();
      await until(() => inkBy('touch') === f, `finger: ${f} ink`);
      await twoFingers();
      await mouseStroke();
      await until(() => inkBy('mouse') === 1, 'a mouse stroke');
      await penStroke();
      await until(() => inkBy('pen') === 1, 'a pen stroke');
      // A finger after the pen: the pen changes nothing about fingers.
      await fingerStroke();
      await until(() => inkBy('touch') === 2 * f, `finger after the pen: ${2 * f} ink`);
      await settle();
      expect([inkBy('touch'), inkBy('mouse'), inkBy('pen')]).toEqual([2 * f, 1, 1]);
      expect(rig.notes().length).toBeGreaterThan(0);
      expect(rig.viewer.state().fingers).toBe(writes);
    },
  );

  test('0.2.0 with "Pen writes only in Draw mode" on and the default choice: one finger drag scrolls, not writes', async () => {
    // The case that wrote under a scrolling finger on an iPad in 0.2.0.
    const rig = await open({ penNeedsToggle: true, touchDraw: 'auto', penSeen: true });
    (await rig.cmd()).setDraw(true);
    const y = scrollY;
    await fingerStroke();
    await fingerScroll();
    expect(inkBy('touch')).toBe(0);
    expect(rig.notes()).toHaveLength(0);
    // Only trusted touches scroll natively. NEEDS_CDP.
    if (isChromium) expect(scrollY).toBeGreaterThan(y + 100);
  });

  test('with Draw off, no finger writes whatever is chosen, and the pen waits for Draw where asked', async () => {
    for (const touchDraw of choices)
      for (const penNeedsToggle of [false, true]) {
        await open({ penNeedsToggle, ...(touchDraw ? { touchDraw } : {}) });
        await fingerStroke();
        await penStroke();
        // The pen either writes or is skipped for want of Draw. Either way capture says so.
        await until(() => seen.some((p) => p.pointerType === 'pen'), 'the pen stroke');
        await settle();
        const label = `${touchDraw} ${penNeedsToggle}`;
        expect(inkBy('touch'), label).toBe(0);
        expect(inkBy('pen'), label).toBe(penNeedsToggle ? 0 : 1);
        closeAll();
      }
  });

  test('a stylus touch is kept for the pan guard and has no say in who writes', async () => {
    const kv = kvOf();
    const rig = await open({}, kv);
    (await rig.cmd()).setDraw(true);
    const p = el('p2');
    const r = p.getBoundingClientRect();
    const t = {
      identifier: 1,
      target: p,
      clientX: r.left + 10,
      clientY: r.top + 5,
      touchType: 'stylus' as const,
    };
    p.dispatchEvent(touchEventOf('touchstart', [t]));
    p.dispatchEvent(touchEventOf('touchend', [t], []));
    await waitFor(async () => (await cfgOf(kv)).stylusSeen === true, 'stylusSeen saved');
    expect(rig.viewer.state().fingers).toBe(false);
    expect('penSeen' in (await cfgOf(kv))).toBe(false);
  });
});

describe('the tip as Draw turns on', () => {
  const drawAt = (rig: Rig): [number, number] => {
    const r = q(rig, 'button.draw').getBoundingClientRect();
    return [r.left + r.width / 2, r.top + r.height / 2];
  };

  test('a mouse click on Draw on a touch laptop shows no tip about fingers', async () => {
    setPage(articleHtml(24));
    const rig = await openViewer(kvOf(), { touchScreen: true, touchFirst: false });
    await rig.cmd();
    await tapUntil(
      () => drawAt(rig),
      () => rig.viewer.state().draw,
      'the Draw button',
    );
    expect(rig.viewer.state().fingers).toBe(false);
    expect([FINGER_TIP, SCROLL_TIP]).not.toContain(rig.viewer.state().tip);
  });

  // A pen tap reaches the bar inside its closed shadow root only as real input. NEEDS_CDP.
  test.runIf(isChromium)('a pen tap on Draw on the same laptop says what fingers do', async () => {
    setPage(articleHtml(24));
    const rig = await openViewer(kvOf(), { touchScreen: true, touchFirst: false });
    await rig.cmd();
    const [x, y] = drawAt(rig);
    await until(() => document.elementFromPoint(x, y)?.localName === 'ink-layer', 'the Draw button');
    await tap(x, y, 'pen');
    await until(() => rig.viewer.state().draw, 'Draw on');
    expect(rig.viewer.state().fingers).toBe(false);
    expect(rig.viewer.state().tip).toBe(SCROLL_TIP);
  });

  test('where a finger is the main pointer, Draw turned on from outside the page says so too', async () => {
    const rig = await open();
    (await rig.cmd()).setDraw(true);
    expect(rig.viewer.state().tip).toBe(SCROLL_TIP);
  });

  test('a pen that lands on the tip writes on the page under it, and the tip goes', async () => {
    // The one-time hint after the first ink was shown before, so no other line takes its place.
    const rig = await open({ hinted: true });
    (await rig.cmd()).setDraw(true);
    expect(rig.viewer.state().tip).toBe(SCROLL_TIP);
    const msg = q(rig, '.note .msg');
    await until(() => !msg.hidden && msg.getBoundingClientRect().width > 0, 'the tip on screen');
    const r = msg.getBoundingClientRect();
    const y = r.top + r.height / 2;
    expect(document.elementFromPoint(r.left + 20, y)?.localName).not.toBe('ink-layer');
    await stroke(line([r.left + 20, y], [r.left + 120, y + 10], 12), 'pen');
    await until(() => rig.notes().length === 1, 'a pen note started on the tip');
    expect(rig.viewer.state().tip).toBeUndefined();
  });
});

describe('the finger button, for a reader with no pen', () => {
  const fg = (rig: Rig) => q(rig, 'button[aria-label="One finger writes"]');
  const tapFinger = (rig: Rig, want: boolean) =>
    tapUntil(
      () => {
        const r = fg(rig).getBoundingClientRect();
        return [r.left + r.width / 2, r.top + r.height / 2];
      },
      () => rig.viewer.state().fingers === want,
      'the finger button',
    );

  test('is on the bar of a touch screen, and the tip that says fingers scroll names it', async () => {
    const rig = await open({ hinted: true });
    (await rig.cmd()).setDraw(true);
    expect(fg(rig).hidden).toBe(false);
    // An icon like the other tools, with a name, a title and a pressed state, after the lasso.
    expect(fg(rig).textContent).toBe('');
    expect(fg(rig).querySelector('svg.ic')).toBeTruthy();
    expect(fg(rig).title).toBe('Fingers scroll. Tap so one finger writes');
    expect(fg(rig).getAttribute('aria-pressed')).toBe('false');
    expect(fg(rig).previousElementSibling?.getAttribute('aria-label')).toMatch(/^Lasso/);
    expect(rig.viewer.state().tip).toBe(SCROLL_TIP);
    expect(q(rig, '.note .msg').textContent).toBe(
      'Draw is on. Fingers scroll. Tap the finger on the bar to write with one.',
    );
  });

  test('the tip stays up while fingers scroll and other tools are picked, and goes with a pen stroke', async () => {
    const rig = await open({ hinted: true });
    const cmd = await rig.cmd();
    cmd.setDraw(true);
    await fingerScroll();
    await fingerStroke();
    cmd.setTool('hi');
    cmd.setColor('ink-2');
    expect(rig.viewer.state().tip).toBe(SCROLL_TIP);
    const msg = q(rig, '.note .msg');
    expect(msg.hidden).toBe(false);
    // A tap on another bar button leaves it too.
    await tapUntil(
      () => {
        const r = q(rig, 'button[aria-label=Undo]').getBoundingClientRect();
        return [r.left + r.width / 2, r.top + r.height / 2];
      },
      () => true,
      'Undo',
    );
    expect(rig.viewer.state().tip).toBe(SCROLL_TIP);
    expect(msg.hidden).toBe(false);
    await penStroke();
    await until(() => rig.viewer.state().tip === undefined, 'the tip gone after the pen');
  });

  test('it comes back each time Draw turns on, and goes with Draw off', async () => {
    const rig = await open({ hinted: true });
    const cmd = await rig.cmd();
    for (let i = 0; i < 2; i++) {
      cmd.setDraw(true);
      expect(rig.viewer.state().tip).toBe(SCROLL_TIP);
      cmd.setDraw(false);
      expect(rig.viewer.state().tip).toBeUndefined();
    }
  });

  test('one tap lets one finger write and is kept; the next Draw has a finger write at once; one tap puts fingers back', async () => {
    const kv = kvOf({ hinted: true });
    const rig = await open({}, kv);
    (await rig.cmd()).setDraw(true);
    // A real tap: the bar takes no event a script makes. A mouse's tap, so no tip follows it.
    await tapFinger(rig, true);
    expect(rig.viewer.state().touchDraw).toBe('finger');
    expect(fg(rig).getAttribute('aria-pressed')).toBe('true');
    expect(fg(rig).title).toBe('One finger writes. Tap so fingers scroll');
    expect(q(rig, 'button.draw').title).toBe('Draw: one finger writes (Esc to stop)');
    await waitFor(async () => (await cfgOf(kv)).touchDraw === 'finger', 'choice saved');
    await fingerStroke();
    await until(() => inkBy('touch') === 1, 'a finger stroke');
    closeAll();

    // A fresh page: Draw on, and a finger writes with no extra tap. The tip says so.
    const again = await open({}, kv);
    const cmd = await again.cmd();
    cmd.setDraw(true);
    expect(again.viewer.state().fingers).toBe(true);
    expect(again.viewer.state().tip).toBe(FINGER_TIP);
    expect(fg(again).getAttribute('aria-pressed')).toBe('true');
    await fingerStroke();
    await until(() => inkBy('touch') === 1, 'a finger stroke at once');
    await twoFingers();
    await settle();
    expect(inkBy('touch')).toBe(1);

    // Back to fingers scrolling, from the same button.
    await tapFinger(again, false);
    expect(again.viewer.state().touchDraw).toBe('auto');
    await waitFor(async () => (await cfgOf(kv)).touchDraw === 'auto', 'choice saved back');
  });

  test('is not on the bar of a screen with no touch', async () => {
    setPage(articleHtml());
    const desk = await openViewer(kvOf(), { touchScreen: false, touchFirst: false });
    (await desk.cmd()).setDraw(true);
    expect(fg(desk).hidden).toBe(true);
  });

  test('both tips that say fingers scroll end with the words the bar keeps up', () => {
    for (const t of [SCROLL_TIP, DRAW_TIP_SCROLL]) expect(t.endsWith(OFFER)).toBe(true);
    for (const t of [FINGER_TIP, DRAW_TIP, DRAW_OFFER]) expect(t.endsWith(OFFER)).toBe(false);
  });
});

describe('events a page script makes', () => {
  test('a made pen or stylus event changes nothing and is not kept', async () => {
    const kv = kvOf();
    setPage(articleHtml(24));
    // No test seam: only events the browser made count, as in the extension.
    const rig = await openViewer(kv, { touchScreen: true, touchFirst: true, real: undefined });
    (await rig.cmd()).setDraw(true);
    expect(rig.viewer.state().fingers).toBe(false);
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
    expect(rig.viewer.state().fingers).toBe(false);
    expect(rig.notes()).toHaveLength(0);
    expect((await cfgOf(kv)).stylusSeen).toBeUndefined();
  });
});

describe('the reader chooses', () => {
  test('the choice from another tab or the settings page reaches an open page', async () => {
    const kv = kvOf({ touchDraw: 'pen' });
    const rig = await open({}, kv);
    const cmd = await rig.cmd();
    cmd.setDraw(true);
    // "Fingers always scroll", saved by 0.2.0, reads as fingers scroll.
    expect(rig.viewer.state().fingers).toBe(false);
    cmd.setTouchDraw?.('finger');
    expect(rig.viewer.state().fingers).toBe(true);
    expect(rig.viewer.state().tip).toBe(FINGER_TIP);
    await fingerStroke();
    await until(() => rig.notes().length === 1, 'a finger note');
    cmd.setTouchDraw?.('auto');
    expect(rig.viewer.state().fingers).toBe(false);
    expect(rig.viewer.state().tip).toBe(SCROLL_TIP);
  });

  test('the More menu has no choice about fingers any more: the bar has the finger button', async () => {
    const rig = await open();
    await rig.cmd();
    expect(rig.v!.layer.root.querySelectorAll('[role=menuitemradio]').length).toBe(0);
  });
});

describe('draw mode left on at a site', () => {
  test.each([
    ['the default choice', {}],
    ['"Pen writes only in Draw mode" on', { penNeedsToggle: true }],
    ['"Fingers always scroll" saved by 0.2.0', { touchDraw: 'pen' as const }],
  ])('with %s, it comes back on, says fingers scroll, and a finger still scrolls', async (_n, cfg) => {
    const kv = kvOf({ ...cfg, drawOn: [host] });
    setPage(articleHtml(24));
    const rig = await openViewer(kv, { touchScreen: true, touchFirst: true });
    await until(() => rig.viewer.state().draw, 'draw back on');
    expect(rig.viewer.state().tip).toBe(DRAW_TIP_SCROLL);
    expect(q(rig, 'button[aria-label="One finger writes"]').hidden).toBe(false);
    await fingerStroke();
    await fingerScroll();
    expect(rig.notes()).toHaveLength(0);
  });

  test('where One finger writes is chosen, the bar offers it instead', async () => {
    const kv = kvOf({ touchDraw: 'finger', drawOn: [host] });
    setPage(articleHtml(24));
    const rig = await openViewer(kv, { touchScreen: true, touchFirst: true });
    await until(() => rig.viewer.state().tip === DRAW_OFFER, 'the offer');
    expect(rig.viewer.state().draw).toBe(false);
  });
});
