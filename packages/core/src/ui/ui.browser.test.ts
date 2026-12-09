import { afterEach, describe, expect, test, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { quiet, until } from '../testkit';
import type { Front, InkState, Ui } from '../types';
import { COLORS, type FakeHost, fakeHost } from './fake';
import { createUi, resetUiSession } from './index';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const f of cleanup.splice(0)) f();
  resetUiSession();
});

function setup(opts: { barHideMs?: number; state?: Partial<InkState>; strict?: boolean } = {}) {
  const mount = document.createElement('div');
  document.body.append(mount);
  const host = fakeHost(mount, opts);
  const ui = createUi(host);
  cleanup.push(() => {
    ui.destroy();
    mount.remove();
  });
  const q = <T extends Element = HTMLButtonElement>(sel: string) => mount.querySelector(sel) as T;
  const b = (label: string) => q(`button[aria-label="${label}"]`);
  return { mount, host, ui, q, b, root: q<HTMLElement>('.iu') };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const key = (target: EventTarget, k: string, init: KeyboardEventInit = {}) =>
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key: k, bubbles: true, composed: true, cancelable: true, ...init }),
  );
const tap = (el: Element, pointerType = 'pen') => {
  const o = { bubbles: true, composed: true, pointerType, pointerId: 7, isPrimary: true };
  el.dispatchEvent(new PointerEvent('pointerdown', o));
  el.dispatchEvent(new PointerEvent('pointerup', o));
  // The browser follows with a click; it must not act a second time.
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, detail: 1 }));
};

describe('styles under a strict style-src', () => {
  test('the bar adopts one sheet on its shadow root and removes it on destroy', () => {
    const hostEl = document.createElement('div');
    document.body.append(hostEl);
    const shadow = hostEl.attachShadow({ mode: 'closed' });
    const mount = document.createElement('div');
    shadow.append(mount);
    const ui = createUi(fakeHost(mount));
    try {
      expect(shadow.querySelectorAll('style').length).toBe(0);
      expect(shadow.adoptedStyleSheets.length).toBe(1);
      const bar = mount.querySelector<HTMLElement>('.bar')!;
      // The sheet applies: the bar is a fixed flex box.
      expect(getComputedStyle(bar).position).toBe('fixed');
      expect(getComputedStyle(bar).display).toBe('flex');
      ui.destroy();
      expect(shadow.adoptedStyleSheets.length).toBe(0);
    } finally {
      ui.destroy();
      hostEl.remove();
    }
  });
});

describe('pages that stop events at the window', () => {
  test('a click on the bar still acts once, through the front', () => {
    const hostEl = document.createElement('div');
    document.body.append(hostEl);
    const shadow = hostEl.attachShadow({ mode: 'closed' });
    const mount = document.createElement('div');
    shadow.append(mount);
    const subs = new Map<string, ((e: Event) => void)[]>();
    const relay = (e: Event) => {
      for (const f of subs.get(e.type) ?? []) f(e);
    };
    const stop = (e: Event) => e.stopImmediatePropagation();
    window.addEventListener('click', relay, true);
    window.addEventListener('click', stop, true);
    const host = {
      ...fakeHost(mount, { state: { canUndo: true } }),
      front: {
        on(type: string, fn: (e: Event) => void) {
          subs.set(type, [...(subs.get(type) ?? []), fn]);
          return () =>
            subs.set(
              type,
              (subs.get(type) ?? []).filter((x) => x !== fn),
            );
        },
      } as Front,
    };
    const ui = createUi(host);
    try {
      const undo = mount.querySelector<HTMLButtonElement>('button[aria-label="Undo"]')!;
      const r = undo.getBoundingClientRect();
      const at = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, detail: 1 };
      undo.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, ...at }));
      expect(host.cmd.undo).toHaveBeenCalledTimes(1);
      // Without the page in the way, the bar's own listener sees it too, and it still acts once.
      window.removeEventListener('click', stop, true);
      undo.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, ...at }));
      expect(host.cmd.undo).toHaveBeenCalledTimes(2);
      ui.destroy();
      expect([...subs.values()].every((l) => l.length === 0)).toBe(true);
    } finally {
      window.removeEventListener('click', relay, true);
      window.removeEventListener('click', stop, true);
      ui.destroy();
      hostEl.remove();
    }
  });
});

describe('bar theme', () => {
  test('follows the ink theme by default, and a host theme when one is given', () => {
    const a = document.createElement('div');
    const b = document.createElement('div');
    document.body.append(a, b);
    const inkLight = fakeHost(a, { state: { theme: 'light' } });
    const own = { ...fakeHost(b, { state: { theme: 'light' } }), uiTheme: 'dark' as const };
    const u1 = createUi(inkLight);
    const u2 = createUi(own);
    try {
      expect(a.querySelector('.iu')?.getAttribute('data-theme')).toBe('light');
      // Dark chrome around white paper: the bar is dark, the ink keeps its light colours.
      expect(b.querySelector('.iu')?.getAttribute('data-theme')).toBe('dark');
      own.set({ theme: 'light' });
      expect(b.querySelector('.iu')?.getAttribute('data-theme')).toBe('dark');
    } finally {
      u1.destroy();
      u2.destroy();
      a.remove();
      b.remove();
    }
  });

  test('the ! of the warning mark keeps 4.5:1 against its circle (WCAG 1.4.3)', () => {
    const { q } = setup({ state: { warn: 'Could not save' } });
    const wn = q<HTMLElement>('.wn');
    expect(wn.hidden).toBe(false);
    const lum = (c: string) => {
      const [r = 0, g = 0, b = 0] = (c.match(/[\d.]+/g) ?? []).map((v) => {
        const s = Number(v) / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const s = getComputedStyle(wn);
    const [hi, lo] = [lum(s.color), lum(s.backgroundColor)].sort((x, y) => y - x) as [number, number];
    expect((hi + 0.05) / (lo + 0.05)).toBeGreaterThanOrEqual(4.5);
  });

  test('auto follows the reader colour scheme', () => {
    const a = document.createElement('div');
    document.body.append(a);
    const host = { ...fakeHost(a), uiTheme: 'auto' as const };
    const u = createUi(host);
    try {
      const want = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
      expect(a.querySelector('.iu')?.getAttribute('data-theme')).toBe(want);
    } finally {
      u.destroy();
      a.remove();
    }
  });
});

describe('bar', () => {
  test('is a labelled toolbar and every control is a button with a label and a title', () => {
    const { mount, q } = setup({ state: { tray: 2 } });
    const bar = q<HTMLElement>('.bar');
    expect(bar.getAttribute('role')).toBe('toolbar');
    expect(bar.getAttribute('aria-label')).toBe('PageInk tools');
    const all = [...mount.querySelectorAll('button')];
    expect(all.length).toBeGreaterThan(15);
    for (const el of all) {
      expect(el.getAttribute('type')).toBe('button');
      expect(el.getAttribute('aria-label'), el.outerHTML).toBeTruthy();
      expect(el.title, el.outerHTML).toBeTruthy();
    }
    for (const t of mount.querySelectorAll('.iu *'))
      expect(t.textContent ?? '').not.toContain(String.fromCharCode(0x2014));
  });

  test('each bar button calls the right command', () => {
    const { host, b, q } = setup({ state: { canUndo: true, canRedo: true } });
    q('.draw').click();
    expect(host.cmd.setDraw).toHaveBeenLastCalledWith(true);
    q('.draw').click();
    expect(host.cmd.setDraw).toHaveBeenLastCalledWith(false);
    b('Pointer').click();
    expect(host.cmd.setTool).toHaveBeenLastCalledWith('pointer');
    b('Pen').click();
    expect(host.cmd.setTool).toHaveBeenLastCalledWith('pen');
    b('Highlighter').click();
    expect(host.cmd.setTool).toHaveBeenLastCalledWith('hi');
    expect(host.cmd.setColor).toHaveBeenLastCalledWith('hi-1');
    b('Eraser').click();
    expect(host.cmd.setTool).toHaveBeenLastCalledWith('eraser');
    b('Lasso').click();
    expect(host.cmd.setTool).toHaveBeenLastCalledWith('lasso');
    b('Undo').click();
    b('Redo').click();
    expect(host.cmd.undo).toHaveBeenCalledOnce();
    expect(host.cmd.redo).toHaveBeenCalledOnce();
  });

  test('state changes update the bar in place', () => {
    const { host, b, q } = setup({ state: { tray: 0 } });
    const draw = q('.draw');
    const undo = b('Undo');
    expect(draw.getAttribute('aria-pressed')).toBe('false');
    expect(undo.getAttribute('aria-disabled')).toBe('true');
    expect(b('Redo').getAttribute('aria-disabled')).toBe('true');
    expect(b('Pen').getAttribute('aria-pressed')).toBe('true');
    const tray = q('button[aria-haspopup=dialog]');
    expect(tray.hidden).toBe(true);

    host.set({ draw: true, canUndo: true, tool: 'eraser', tray: 3 });
    expect(q('.draw')).toBe(draw);
    expect(b('Undo')).toBe(undo);
    expect(draw.getAttribute('aria-pressed')).toBe('true');
    expect(undo.getAttribute('aria-disabled')).toBe('false');
    expect(b('Eraser').getAttribute('aria-pressed')).toBe('true');
    expect(b('Pen').getAttribute('aria-pressed')).toBe('false');
    expect(tray.hidden).toBe(false);
    expect(tray.getAttribute('aria-label')).toBe('Moved notes, 3');
    expect(tray.querySelector('.cnt')?.textContent).toBe('3');
  });

  test('disabled undo and redo do nothing', () => {
    const { host, b } = setup();
    b('Undo').click();
    b('Redo').click();
    expect(host.cmd.undo).not.toHaveBeenCalled();
    expect(host.cmd.redo).not.toHaveBeenCalled();
  });

  test('swatches use host colours and follow the theme', () => {
    const { host, q } = setup();
    const sw = q<HTMLElement>('.sw');
    expect(getComputedStyle(sw).backgroundColor).toBe('rgb(20, 20, 20)');
    host.set({ theme: 'dark' });
    expect(getComputedStyle(sw).backgroundColor).toBe('rgb(240, 240, 240)');
    expect(q('.iu').getAttribute('data-theme')).toBe('dark');
    expect(getComputedStyle(q<HTMLElement>('.hib')).backgroundColor).toBe('rgb(150, 130, 0)');
  });

  test('a pen tap acts on pointerup and the click after it is ignored', () => {
    const { host, b } = setup();
    tap(b('Eraser'), 'pen');
    expect(host.cmd.setTool).toHaveBeenCalledTimes(1);
    expect(host.cmd.setTool).toHaveBeenLastCalledWith('eraser');
    tap(b('Lasso'), 'touch');
    expect(host.cmd.setTool).toHaveBeenCalledTimes(2);
  });

  test('a finger that moves before lifting does not act', () => {
    const { host, b } = setup();
    const o = { bubbles: true, composed: true, pointerType: 'touch', pointerId: 9 };
    b('Eraser').dispatchEvent(new PointerEvent('pointerdown', { ...o, clientX: 10, clientY: 10 }));
    b('Eraser').dispatchEvent(new PointerEvent('pointerup', { ...o, clientX: 10, clientY: 60 }));
    expect(host.cmd.setTool).not.toHaveBeenCalled();
  });

  test('pressing a button never takes focus from the page', async () => {
    const input = document.createElement('input');
    document.body.append(input);
    cleanup.push(() => input.remove());
    input.focus();
    const { host, ui, b } = setup();
    ui.wake();
    expect(document.activeElement).toBe(input);
    await userEvent.click(b('Eraser'));
    expect(host.cmd.setTool).toHaveBeenLastCalledWith('eraser');
    expect(document.activeElement).toBe(input);
    // Park the mouse away from the bar so later tests start without hover.
    await userEvent.hover(input);
  });

  test('dragging the grip moves the bar to the nearest edge and the session remembers it', async () => {
    const { q, root } = setup();
    const start = root.getAttribute('data-edge');
    expect(['right', 'bottom']).toContain(start);
    const grip = q('.grip');
    const o = { bubbles: true, pointerId: 3, pointerType: 'mouse', button: 0 };
    grip.dispatchEvent(new PointerEvent('pointerdown', { ...o, clientX: 300, clientY: 300 }));
    grip.dispatchEvent(new PointerEvent('pointermove', { ...o, clientX: 200, clientY: 200 }));
    expect(q('.bar').classList.contains('drag')).toBe(true);
    grip.dispatchEvent(new PointerEvent('pointerup', { ...o, clientX: 5, clientY: 200 }));
    grip.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
    expect(root.getAttribute('data-edge')).toBe('left');
    expect(q('.bar').getAttribute('aria-orientation')).toBe('vertical');
    // The buttons run down the edge.
    expect(q('.draw').getBoundingClientRect().top).toBeLessThan(
      q('button[aria-label=More]').getBoundingClientRect().top,
    );
    expect(q('.bar').getBoundingClientRect().height).toBeGreaterThan(
      q('.bar').getBoundingClientRect().width * 3,
    );
    cleanup.shift()?.();
    const again = setup();
    expect(again.root.getAttribute('data-edge')).toBe('left');
  });

  test('the grip moves the bar to the next edge from the keyboard', () => {
    const { q, root } = setup();
    const before = root.getAttribute('data-edge');
    q('.grip').click();
    expect(root.getAttribute('data-edge')).not.toBe(before);
  });

  const onScreen = (el: Element) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
  };
  /** One drag of the grip, as the browser sends it for this kind of pointer. */
  const dragGrip = (grip: Element, pointerType: string, path: [number, number][], end = 'pointerup') => {
    const g = grip.getBoundingClientRect();
    const o = { bubbles: true, composed: true, pointerId: 5, pointerType, button: 0, isPrimary: true };
    const at = (x: number, y: number) => ({ ...o, clientX: x, clientY: y });
    grip.dispatchEvent(new PointerEvent('pointerdown', at(g.left + g.width / 2, g.top + g.height / 2)));
    const seen: boolean[] = [];
    for (const [x, y] of path) {
      grip.dispatchEvent(new PointerEvent('pointermove', at(x, y)));
      seen.push(onScreen(grip.closest('.bar') as Element));
    }
    const [x, y] = end === 'pointercancel' ? [0, 0] : (path.at(-1) as [number, number]);
    grip.dispatchEvent(new PointerEvent(end, at(x, y)));
    if (end === 'pointerup')
      grip.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, detail: 1 }));
    return seen;
  };

  for (const kind of ['pen', 'touch', 'mouse']) {
    test(`a ${kind} drags the bar to any edge, and it stays on the screen all the way`, () => {
      const { q, root } = setup();
      const drops: [string, number, number][] = [
        ['left', 4, innerHeight / 2],
        ['top', innerWidth / 2, 4],
        ['right', innerWidth - 4, innerHeight / 2],
        ['bottom', innerWidth / 2, innerHeight - 4],
        ['left', 4, innerHeight / 2],
      ];
      for (const [edge, x, y] of drops) {
        const g = q('.grip').getBoundingClientRect();
        const seen = dragGrip(q('.grip'), kind, [
          [(g.left + x) / 2, (g.top + y) / 2],
          [x, y],
        ]);
        expect(seen, `on the way to the ${edge} edge`).toEqual([true, true]);
        expect(root.getAttribute('data-edge')).toBe(edge);
        expect(q('.bar').classList.contains('drag')).toBe(false);
        expect(onScreen(q('.bar')), `docked at the ${edge} edge`).toBe(true);
        for (const b of q('.bar').querySelectorAll(':scope > button:not([hidden])'))
          expect(onScreen(b), `${b.getAttribute('aria-label')} at the ${edge} edge`).toBe(true);
      }
    });
  }

  test('a drag past the edge of the screen cannot take the bar off it', () => {
    const { q, root } = setup();
    const seen = dragGrip(q('.grip'), 'touch', [
      [-300, -300],
      [5000, 5000],
      [-300, 200],
    ]);
    expect(seen).toEqual([true, true, true]);
    expect(root.getAttribute('data-edge')).toBe('left');
    expect(onScreen(q('.bar'))).toBe(true);
  });

  test('a drag the browser cancels leaves the bar where it was', () => {
    const { q, root } = setup();
    for (let i = 0; i < 4 && root.getAttribute('data-edge') !== 'bottom'; i++) q('.grip').click();
    expect(root.getAttribute('data-edge')).toBe('bottom');
    // The cancel event carries no useful point. It must not send the bar to the top left.
    dragGrip(q('.grip'), 'touch', [[200, 300]], 'pointercancel');
    expect(root.getAttribute('data-edge')).toBe('bottom');
    expect(q('.bar').classList.contains('drag')).toBe(false);
    expect(q<HTMLElement>('.bar').style.transform).toBe('');
    expect(onScreen(q('.bar'))).toBe(true);
  });

  test('at phone width the bar at the bottom uses the whole width before it wraps', () => {
    const { q, root } = setup();
    for (let i = 0; i < 4 && root.getAttribute('data-edge') !== 'bottom'; i++) q('.grip').click();
    const bar = q('.bar').getBoundingClientRect();
    const one = q('.draw').getBoundingClientRect().height;
    // One row of buttons fits in 414 px, so the bar is one row high and covers no more.
    expect(innerWidth).toBe(414);
    expect(bar.height).toBeLessThan(one * 1.5);
    expect(Math.abs(bar.left + bar.right - innerWidth)).toBeLessThanOrEqual(1);
  });
});

describe('only real input counts', () => {
  test('clicks, taps and keys a page script makes press nothing, real ones still work', async () => {
    const { host, b, q } = setup({ strict: true, state: { draw: true, canUndo: true, canRedo: true } });
    for (const label of ['Undo', 'Redo', 'Eraser', 'Draw', 'More']) {
      b(label).click();
      tap(b(label));
      tap(b(label), 'mouse');
    }
    // The clear step, reached only through a fake menu.
    (q('[role=menu]') as HTMLElement).hidden = false;
    for (const el of q<HTMLElement>('[role=menu]').querySelectorAll('button')) {
      (el as HTMLElement).hidden = false;
      (el as HTMLButtonElement).click();
    }
    key(document.body, 'z', { ctrlKey: true });
    key(document.body, 'z', { metaKey: true, shiftKey: true });
    key(document.body, 'e');
    key(document.body, 'Escape');
    key(b('Undo'), 'Escape');
    for (const [name, fn] of Object.entries(host.cmd)) {
      expect(fn, name).not.toHaveBeenCalled();
    }
    expect(host.state().draw).toBe(true);
    await userEvent.click(b('Undo'));
    expect(host.cmd.undo).toHaveBeenCalledTimes(1);
    await userEvent.keyboard('{Control>}z{/Control}');
    expect(host.cmd.undo).toHaveBeenCalledTimes(2);
    await userEvent.keyboard('{Escape}');
    expect(host.cmd.setDraw).toHaveBeenLastCalledWith(false);
    await userEvent.hover(document.body, { position: { x: 1, y: 1 } });
  });
});

describe('menu', () => {
  test('menu items call the right commands', async () => {
    const { host, b, q } = setup();
    const more = b('More');
    const menu = q<HTMLElement>('[role=menu]');
    expect(menu.hidden).toBe(true);
    const cases: [string, keyof FakeHost['cmd'], unknown[]][] = [
      ['Save as image', 'exportImage', []],
      ['Save notes as Markdown', 'exportMarkdown', []],
      ['Copy for chat', 'copyForChat', []],
      ['Copy for agent', 'copyForAgent', []],
      ['Print', 'print', []],
      ['Turn ink off for this site', 'setSiteOff', [true]],
    ];
    for (const [label, name, args] of cases) {
      more.click();
      expect(menu.hidden).toBe(false);
      expect(more.getAttribute('aria-expanded')).toBe('true');
      b(label).click();
      expect(menu.hidden).toBe(true);
      await wait(0);
      expect(host.cmd[name]).toHaveBeenCalledWith(...args);
    }
    expect(b('Turn ink on for this site')).toBeTruthy();
  });

  test('clear page needs the confirm step', async () => {
    const { host, b, q } = setup();
    b('More').click();
    b('Clear page').click();
    expect(host.cmd.clearPage).not.toHaveBeenCalled();
    expect(q('.warn').textContent).toBe('Remove all ink on this page? This cannot be undone.');
    expect(b('Clear page').hidden).toBe(true);
    b('Cancel').click();
    expect(b('Clear page').hidden).toBe(false);
    expect(host.cmd.clearPage).not.toHaveBeenCalled();
    b('Clear page').click();
    b('Remove').click();
    await wait(0);
    expect(host.cmd.clearPage).toHaveBeenCalledOnce();
    expect(q<HTMLElement>('[role=menu]').hidden).toBe(true);
  });

  test('keyboard opens the menu, arrows move, Escape closes and returns focus', () => {
    const { b, q } = setup();
    const more = b('More');
    more.focus();
    more.click(); // keyboard activation has detail 0
    expect(document.activeElement).toBe(b('Save as image'));
    key(document.activeElement as Element, 'ArrowDown');
    expect(document.activeElement).toBe(b('Save notes as Markdown'));
    key(document.activeElement as Element, 'ArrowUp');
    key(document.activeElement as Element, 'ArrowUp');
    expect(document.activeElement).toBe(b('Turn ink off for this site'));
    key(document.activeElement as Element, 'Escape');
    expect(q<HTMLElement>('[role=menu]').hidden).toBe(true);
    expect(document.activeElement).toBe(more);
  });

  test('"Copy for agent" sits under "Copy for chat" with its icon, and the keyboard reaches it', async () => {
    const { host, b, q } = setup({ strict: true });
    const menu = q<HTMLElement>('[role=menu]');
    const labels = [...menu.querySelectorAll('button')].map((x) => x.getAttribute('aria-label'));
    expect(labels.indexOf('Copy for agent')).toBe(labels.indexOf('Copy for chat') + 1);
    const item = b('Copy for agent');
    expect(item.getAttribute('role')).toBe('menuitem');
    expect(item.textContent).toBe('Copy for agent');
    expect(item.querySelector('svg path')?.getAttribute('d')).toBeTruthy();
    // Real key presses only: Enter opens the menu, three arrows down, Enter copies.
    b('More').focus();
    await userEvent.keyboard('{Enter}');
    expect(menu.hidden).toBe(false);
    expect(document.activeElement).toBe(b('Save as image'));
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');
    expect(document.activeElement).toBe(item);
    await userEvent.keyboard('{Enter}');
    await wait(0);
    expect(host.cmd.copyForAgent).toHaveBeenCalledOnce();
    expect(host.cmd.copyForChat).not.toHaveBeenCalled();
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(b('More'));
  });

  test('the same one-line note shows again once the state has let it go', () => {
    const { host, b, q } = setup();
    const msg = q<HTMLElement>('.note .msg');
    const line = 'Copied 2 marks for your agent. Paste into a chat.';
    host.set({ tip: line });
    expect(msg.hidden).toBe(false);
    // Any use of the bar puts the note away.
    b('More').click();
    expect(msg.hidden).toBe(true);
    host.set({ tip: undefined });
    host.set({ tip: line });
    expect(msg.hidden).toBe(false);
    expect(msg.textContent).toBe(line);
  });
});

describe('the agent chip', () => {
  /** A host with an agent link, as the agent build gives one. The commands change it in place. */
  function withAgent(since: number) {
    const mount = document.createElement('div');
    document.body.append(mount);
    const host = fakeHost(mount, { strict: true });
    const agent = {
      since,
      off: false,
      stop: vi.fn(() => {
        agent.off = true;
        host.set({});
      }),
      start: vi.fn(() => {
        agent.off = false;
        host.set({});
      }),
      fresh: vi.fn(() => {
        agent.since = new Date(2026, 10, 26, 11, 5).getTime();
        host.set({});
      }),
    };
    host.agent = agent;
    const ui = createUi(host);
    cleanup.push(() => {
      ui.destroy();
      mount.remove();
    });
    const q = <T extends Element = HTMLButtonElement>(sel: string) => mount.querySelector(sel) as T;
    return { host, agent, q, b: (label: string) => q(`button[aria-label="${label}"]`) };
  }

  test('a bar with no agent link has no chip and no agent items', () => {
    const { q, b } = setup();
    expect(q('.ag')).toBeNull();
    expect(b('Start fresh')).toBeNull();
    expect(b('Turn agent link off')).toBeNull();
    // "Copy for agent" is there in every build.
    expect(b('Copy for agent')).toBeTruthy();
  });

  test('says the link is on and since when, turns it off and on, and starts it fresh, by keyboard', async () => {
    const { agent, q, b } = withAgent(new Date(2026, 10, 26, 9, 7).getTime());
    const chip = q('.bar > .ag');
    expect(chip.getAttribute('aria-label')).toBe('Agent link on since 09:07');
    expect(chip.hasAttribute('data-off')).toBe(false);
    const menu = q<HTMLElement>('[role=menu]');
    expect(menu.querySelector('.warn')!.textContent).toBe(
      'Agent link on since 09:07. Your agent reads only marks made on this page since then.',
    );
    // The chip is a stop on the toolbar: arrows reach it, Enter opens the menu on its first item.
    b('More').focus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(document.activeElement).toBe(chip);
    await userEvent.keyboard('{Enter}');
    expect(menu.hidden).toBe(false);
    expect(document.activeElement).toBe(b('Start fresh'));
    await userEvent.keyboard('{Enter}');
    await wait(0);
    expect(agent.fresh).toHaveBeenCalledOnce();
    expect(chip.getAttribute('aria-label')).toBe('Agent link on since 11:05');
    // Turn it off: the chip says so, and the item turns it back on.
    chip.focus();
    await userEvent.keyboard('{Enter}{ArrowDown}{Enter}');
    await wait(0);
    expect(agent.stop).toHaveBeenCalledOnce();
    expect(chip.getAttribute('aria-label')).toBe('Agent link off');
    expect(chip.hasAttribute('data-off')).toBe(true);
    expect(b('Turn agent link on')).toBeTruthy();
    expect(menu.querySelector('.warn')!.textContent).toBe(
      'Agent link off. Your agent cannot read ink on this page.',
    );
    chip.focus();
    await userEvent.keyboard('{Enter}{ArrowDown}{Enter}');
    await wait(0);
    expect(agent.start).toHaveBeenCalledOnce();
    expect(chip.getAttribute('aria-label')).toBe('Agent link on since 11:05');
    // Escape closes the menu and puts focus back.
    chip.focus();
    await userEvent.keyboard('{Enter}');
    expect(menu.hidden).toBe(false);
    await userEvent.keyboard('{Escape}');
    expect(menu.hidden).toBe(true);
  });
});

describe('keyboard', () => {
  test('arrow keys move through the toolbar with one tab stop', () => {
    const { q, b } = setup();
    const bar = q('.bar');
    const stops = [...bar.querySelectorAll(':scope > button')].filter(
      (x) => (x as HTMLElement).tabIndex === 0,
    );
    expect(stops).toEqual([q('.draw')]);
    q('.draw').focus();
    key(q('.draw'), 'ArrowRight');
    expect(document.activeElement).toBe(b('Pen'));
    expect(b('Pen').tabIndex).toBe(0);
    expect(q('.draw').tabIndex).toBe(-1);
    key(document.activeElement as Element, 'ArrowDown');
    expect(document.activeElement).toBe(b('Pointer'));
    key(document.activeElement as Element, 'End');
    expect(document.activeElement).toBe(b('More'));
    key(document.activeElement as Element, 'ArrowRight');
    expect(document.activeElement).toBe(q('.grip'));
    key(document.activeElement as Element, 'ArrowLeft');
    expect(document.activeElement).toBe(b('More'));
  });

  test('shortcuts work while draw is on', () => {
    const { host } = setup({ state: { draw: true, canUndo: true, canRedo: true } });
    key(document.body, 'h');
    expect(host.cmd.setTool).toHaveBeenLastCalledWith('hi');
    key(document.body, 'E');
    expect(host.cmd.setTool).toHaveBeenLastCalledWith('eraser');
    key(document.body, 'l');
    expect(host.cmd.setTool).toHaveBeenLastCalledWith('lasso');
    key(document.body, 'p');
    expect(host.cmd.setTool).toHaveBeenLastCalledWith('pen');
    expect(host.cmd.setColor).toHaveBeenLastCalledWith('ink-1');
    key(document.body, 'z', { ctrlKey: true });
    expect(host.cmd.undo).toHaveBeenCalledOnce();
    key(document.body, 'z', { metaKey: true, shiftKey: true });
    expect(host.cmd.redo).toHaveBeenCalledOnce();
    key(document.body, 'Escape');
    expect(host.cmd.setDraw).toHaveBeenLastCalledWith(false);
  });

  test('shortcuts do nothing while draw is off', () => {
    const { host } = setup({ state: { canUndo: true } });
    key(document.body, 'h');
    key(document.body, 'z', { ctrlKey: true });
    expect(host.cmd.setTool).not.toHaveBeenCalled();
    expect(host.cmd.undo).not.toHaveBeenCalled();
  });

  test('shortcuts are ignored while the page focus is in a field', () => {
    const { host } = setup({ state: { draw: true, canUndo: true } });
    const fields = [
      document.createElement('input'),
      document.createElement('textarea'),
      document.createElement('select'),
      document.createElement('div'),
    ];
    (fields[3] as HTMLElement).contentEditable = 'true';
    for (const f of fields) {
      document.body.append(f);
      f.focus();
      key(f, 'h');
      key(f, 'z', { ctrlKey: true });
      key(f, 'Escape');
      f.remove();
    }
    expect(host.cmd.setTool).not.toHaveBeenCalled();
    expect(host.cmd.undo).not.toHaveBeenCalled();
    expect(host.cmd.setDraw).not.toHaveBeenCalled();
  });

  test('a field inside an open shadow root counts as a field', () => {
    const { host } = setup({ state: { draw: true } });
    const h = document.createElement('div');
    const sr = h.attachShadow({ mode: 'open' });
    const input = document.createElement('input');
    sr.append(input);
    document.body.append(h);
    input.focus();
    key(input, 'h');
    h.remove();
    expect(host.cmd.setTool).not.toHaveBeenCalled();
  });
});

describe('selection', () => {
  test('selection row shows with a selection and calls the commands', () => {
    const { host, b, q } = setup();
    const row = q<HTMLElement>('.sel');
    expect(row.hidden).toBe(true);
    host.set({ selected: ['n1', 'n2'] });
    expect(row.hidden).toBe(false);
    expect(row.getAttribute('role')).toBe('toolbar');
    // Join and Split are gone: they changed nothing anyone could see.
    expect([...row.querySelectorAll('button')].map((x) => x.getAttribute('aria-label'))).toEqual([
      'Delete',
      'Done',
    ]);
    b('Delete').click();
    expect(host.cmd.deleteNotes).toHaveBeenCalledWith(['n1', 'n2']);
    b('Done').click();
    expect(host.cmd.clearSelection).toHaveBeenCalledOnce();
    expect(row.hidden).toBe(true);
  });
});

describe('auto hide', () => {
  // The hide timers here are short, so quiet() waits for them: a hide that is due has
  // happened, and one that is not scheduled cannot come later.
  const hidden = (root: HTMLElement) => root.classList.contains('hid');

  test('the bar hides after barHideMs and wake brings it back', async () => {
    const { ui, root, q } = setup({ barHideMs: 40 });
    expect(hidden(root)).toBe(false);
    await quiet();
    expect(hidden(root)).toBe(true);
    // The bar fades out, then turns hidden.
    await until(() => getComputedStyle(q('.bar')).visibility === 'hidden', 'bar hidden');
    expect(getComputedStyle(q('.hdl')).visibility).toBe('visible');
    ui.wake();
    expect(hidden(root)).toBe(false);
    expect(getComputedStyle(q('.bar')).visibility).toBe('visible');
  });

  test('a tap or hover on the handle brings the bar back', async () => {
    const { root, q } = setup({ barHideMs: 30 });
    await quiet();
    expect(hidden(root)).toBe(true);
    tap(q('.hdl'), 'touch');
    expect(hidden(root)).toBe(false);
    await quiet();
    expect(hidden(root)).toBe(true);
    q('.hdl').dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'pen' }));
    expect(hidden(root)).toBe(false);
  });

  test('never hides while draw is on, a menu is open, or something is selected', async () => {
    const { host, root, b } = setup({ barHideMs: 30, state: { draw: true } });
    await quiet();
    expect(hidden(root)).toBe(false);
    host.set({ draw: false });
    b('More').click();
    await quiet();
    expect(hidden(root)).toBe(false);
    key(root, 'Escape');
    (document.activeElement as HTMLElement)?.blur();
    host.set({ selected: ['a'] });
    await quiet();
    expect(hidden(root)).toBe(false);
    host.set({ selected: [] });
    await quiet();
    expect(hidden(root)).toBe(true);
  });

  test('turning draw on shows a hidden bar', async () => {
    const { host, root } = setup({ barHideMs: 30 });
    await quiet();
    expect(hidden(root)).toBe(true);
    host.set({ draw: true });
    expect(hidden(root)).toBe(false);
  });

  test('waking never moves focus', async () => {
    const input = document.createElement('input');
    document.body.append(input);
    cleanup.push(() => input.remove());
    const { ui, host } = setup({ barHideMs: 30 });
    input.focus();
    await quiet();
    ui.wake();
    host.set({ draw: true });
    expect(document.activeElement).toBe(input);
  });
});

describe('destroy', () => {
  test('removes every node and every listener', () => {
    const add = vi.spyOn(document, 'addEventListener');
    const rem = vi.spyOn(document, 'removeEventListener');
    const mount = document.createElement('div');
    document.body.append(mount);
    const host = fakeHost(mount, { barHideMs: 20, state: { draw: true } });
    const ui: Ui = createUi(host);
    // The bar's root, and the box that keeps room at the end of the page.
    expect(mount.childElementCount).toBe(2);
    expect(host.subs.size).toBe(1);
    ui.destroy();
    expect(mount.childNodes.length).toBe(0);
    expect(host.subs.size).toBe(0);
    for (const call of add.mock.calls) {
      expect(rem.mock.calls.some((r) => r[0] === call[0] && r[1] === call[1])).toBe(true);
    }
    key(document.body, 'h');
    expect(host.cmd.setTool).not.toHaveBeenCalled();
    ui.wake();
    ui.openTray();
    expect(mount.childNodes.length).toBe(0);
    add.mockRestore();
    rem.mockRestore();
    mount.remove();
  });
});

describe('the options of a tool', () => {
  /** The options dialog. It is built the first time it opens, from a chunk of its own. */
  const dlg = (mount: Element) => mount.querySelector<HTMLElement>('.opt');
  const open = (mount: Element) => dlg(mount)?.hidden === false;
  const groups = (d: Element) => [...d.querySelectorAll<HTMLElement>('[role=radiogroup]')];
  const radios = (g: Element) => [...g.querySelectorAll<HTMLButtonElement>('[role=radio]')];
  const names = (els: Element[]) => els.map((e) => e.getAttribute('aria-label'));
  const checked = (d: Element) =>
    groups(d).map((g) => names(radios(g).filter((r) => r.getAttribute('aria-checked') === 'true')));
  const opt = (mount: Element, label: string) =>
    dlg(mount)!.querySelector<HTMLButtonElement>(`[role=radio][aria-label="${label}"]`)!;

  test('the bar has its buttons in their order, the pointer second, and says that a second press opens the options', () => {
    const { q, b } = setup();
    const bar = names([...q('.bar').querySelectorAll(':scope > button')]);
    expect(bar.slice(bar.indexOf('Draw'), bar.indexOf('Lasso') + 1)).toEqual([
      'Draw',
      'Pen',
      'Pointer',
      'Highlighter',
      'Eraser',
      'Lasso',
    ]);
    expect(b('Pen').title).toBe('Pen (P). Press again for options');
    expect(b('Pointer').title).toBe('Pointer, writes nothing');
    expect(b('Highlighter').title).toBe('Highlighter (H). Press again for options');
    expect(b('Eraser').title).toBe('Eraser (E). Press again for options');
    // They stay toggle buttons: pressed or not, and no pop-up of their own.
    for (const l of ['Pen', 'Pointer', 'Highlighter', 'Eraser']) {
      expect(b(l).getAttribute('aria-pressed')).toMatch(/^(true|false)$/);
      expect(b(l).hasAttribute('aria-haspopup')).toBe(false);
    }
    // Nothing of the options is built until they are asked for.
    expect(dlg(q('.iu'))).toBeNull();
  });

  test('a tool not in use is picked by the first press, its options open on the second and close on the third', async () => {
    const { host, mount, b } = setup({ state: { tool: 'eraser' } });
    b('Pen').click();
    expect(host.cmd.setTool).toHaveBeenLastCalledWith('pen');
    await wait(50);
    expect(open(mount)).toBe(false);
    b('Pen').click();
    await until(() => open(mount), 'pen options');
    const d = dlg(mount)!;
    expect(d.getAttribute('role')).toBe('dialog');
    expect(d.getAttribute('aria-label')).toBe('Pen options');
    expect(groups(d).map((g) => g.getAttribute('aria-label'))).toEqual(['Colour', 'Size']);
    expect(names(radios(groups(d)[0]!))).toEqual([
      'Navy',
      'Red',
      'Blue',
      'Green',
      'Purple',
      'Orange',
      'Brown',
      'Magenta',
    ]);
    expect(names(radios(groups(d)[1]!))).toEqual(['Extra thin', 'Thin', 'Medium', 'Thick', 'Extra thick']);
    // Each colour shows its colour.
    for (const [i, r] of radios(groups(d)[0]!).entries())
      expect(getComputedStyle(r.querySelector('.sw')!).backgroundColor).toBe(COLORS[`light:ink-${i + 1}`]);
    b('Pen').click();
    await until(() => !open(mount), 'closed by a third press');
  });

  test('a colour chosen for the pen is the pen button’s colour, and the size is the pen’s', async () => {
    const { host, mount, b } = setup({ state: { tool: 'pen', color: 'ink-1', width: 2 } });
    const sw = (l: string) => getComputedStyle(b(l).querySelector('.sw')!).backgroundColor;
    b('Pen').click();
    await until(() => open(mount), 'open');
    expect(checked(dlg(mount)!)).toEqual([['Navy'], ['Medium']]);
    opt(mount, 'Blue').click();
    expect(host.cmd.setColor).toHaveBeenLastCalledWith('ink-3', 0);
    opt(mount, 'Thick').click();
    expect(host.cmd.setWidth).toHaveBeenLastCalledWith('pen', 3);
    expect(checked(dlg(mount)!)).toEqual([['Blue'], ['Thick']]);
    // The button shows its new colour and stays pressed. Red is one of its colours.
    expect(sw('Pen')).toBe(COLORS['light:ink-3']);
    expect(b('Pen').getAttribute('aria-pressed')).toBe('true');
    opt(mount, 'Red').click();
    expect(host.cmd.setColor).toHaveBeenLastCalledWith('ink-2', 0);
    expect(sw('Pen')).toBe(COLORS['light:ink-2']);
    // The pointer has no options: a press on it, picked, does nothing more.
    b('Pointer').click();
    await until(() => !open(mount), 'the pen options close as the tool changes');
    expect(host.cmd.setTool).toHaveBeenLastCalledWith('pointer');
    b('Pointer').click();
    await wait(50);
    expect(open(mount)).toBe(false);
    // In the dark the swatches follow the theme.
    b('Pen').click();
    b('Pen').click();
    await until(() => open(mount), 'open again');
    host.set({ theme: 'dark' });
    expect(sw('Pen')).toBe(COLORS['dark:ink-2']);
    expect(getComputedStyle(opt(mount, 'Green').querySelector('.sw')!).backgroundColor).toBe(
      COLORS['dark:ink-4'],
    );
  });

  test('the highlighter has six colours and its own sizes; the eraser what it takes and its size', async () => {
    const { host, mount, b } = setup({ state: { tool: 'hi', color: 'hi-1', width: 14 } });
    b('Highlighter').click();
    await until(() => open(mount), 'highlighter options');
    let d = dlg(mount)!;
    expect(d.getAttribute('aria-label')).toBe('Highlighter options');
    expect(names(radios(groups(d)[0]!))).toEqual(['Yellow', 'Green', 'Pink', 'Blue', 'Orange', 'Purple']);
    expect(checked(d)).toEqual([['Yellow'], ['Medium']]);
    opt(mount, 'Pink').click();
    expect(host.cmd.setColor).toHaveBeenLastCalledWith('hi-3', 2);
    expect(getComputedStyle(b('Highlighter').querySelector('.hib')!).backgroundColor).toBe(
      COLORS['light:hi-3'],
    );
    opt(mount, 'Extra thick').click();
    expect(host.cmd.setWidth).toHaveBeenLastCalledWith('hi', 28);
    // Picking the eraser closes the highlighter's options.
    b('Eraser').click();
    await until(() => !open(mount), 'closed as the tool changed');
    b('Eraser').click();
    await until(() => open(mount), 'eraser options');
    d = dlg(mount)!;
    expect(d.getAttribute('aria-label')).toBe('Eraser options');
    expect(groups(d).map((g) => g.getAttribute('aria-label'))).toEqual(['Erase', 'Size']);
    expect(names(radios(groups(d)[0]!))).toEqual(['Whole stroke', 'Part of a stroke']);
    expect(names(radios(groups(d)[1]!))).toEqual(['Extra small', 'Small', 'Medium', 'Large', 'Extra large']);
    // Whole strokes at 8 px until the reader picks others.
    expect(checked(d)).toEqual([['Whole stroke'], ['Small']]);
    opt(mount, 'Part of a stroke').click();
    expect(host.cmd.setEraser).toHaveBeenLastCalledWith({ mode: 'partial' });
    opt(mount, 'Large').click();
    expect(host.cmd.setEraser).toHaveBeenLastCalledWith({ size: 22 });
    expect(checked(d)).toEqual([['Part of a stroke'], ['Large']]);
  });

  test('from the keyboard: focus goes in, arrows choose, Tab moves between groups, Escape closes and gives focus back', async () => {
    const { host, mount, b } = setup({ state: { draw: true, tool: 'pen', color: 'ink-1', width: 2 } });
    const pen = b('Pen');
    pen.focus();
    pen.click(); // keyboard activation has detail 0
    await until(() => open(mount), 'open');
    const d = dlg(mount)!;
    // Focus lands on the checked colour; each group has one tab stop.
    expect(document.activeElement).toBe(opt(mount, 'Navy'));
    for (const g of groups(d)) expect(radios(g).filter((r) => r.tabIndex === 0)).toHaveLength(1);
    key(document.activeElement!, 'ArrowRight');
    expect(document.activeElement).toBe(opt(mount, 'Red'));
    expect(host.cmd.setColor).toHaveBeenLastCalledWith('ink-2', 0);
    key(document.activeElement!, 'End');
    expect(host.cmd.setColor).toHaveBeenLastCalledWith('ink-8', 0);
    key(document.activeElement!, 'ArrowRight');
    expect(host.cmd.setColor).toHaveBeenLastCalledWith('ink-1', 0);
    key(document.activeElement!, 'Escape');
    expect(open(mount)).toBe(false);
    expect(document.activeElement).toBe(pen);
    // Escape closed the options only: Draw stays on.
    expect(host.cmd.setDraw).not.toHaveBeenCalled();
  });

  test('the menu, the tray, a stroke on the page and a press outside close the options', async () => {
    const { host, mount, ui, b } = setup({ state: { tool: 'pen', tray: 1 } });
    const reopen = async () => {
      b('Pen').click();
      await until(() => open(mount), 'open');
    };
    await reopen();
    b('More').click();
    expect(open(mount)).toBe(false);
    expect(mount.querySelector<HTMLElement>('[role=menu]')!.hidden).toBe(false);
    b('More').click();
    await reopen();
    b('Moved notes, 1').click();
    expect(open(mount)).toBe(false);
    b('Moved notes, 1').click();
    await reopen();
    // The tools call dismiss as a stroke begins.
    ui.dismiss();
    expect(open(mount)).toBe(false);
    await reopen();
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
    expect(open(mount)).toBe(false);
    void host;
  });

  test('the options never let the bar hide while open, and their options are as large as bar buttons', async () => {
    const { mount, b, root } = setup({ barHideMs: 40, state: { tool: 'eraser' } });
    b('Eraser').click();
    await until(() => open(mount), 'open');
    await wait(120);
    expect(root.classList.contains('hid')).toBe(false);
    const bar = b('Eraser').getBoundingClientRect();
    for (const r of dlg(mount)!.querySelectorAll('[role=radio]')) {
      const box = r.getBoundingClientRect();
      expect(box.height).toBeGreaterThanOrEqual(bar.height - 0.5);
      expect(box.width).toBeGreaterThanOrEqual(bar.width - 0.5);
    }
    // No em dash in any text of the options.
    for (const t of dlg(mount)!.querySelectorAll('*'))
      expect(t.textContent ?? '').not.toContain(String.fromCharCode(0x2014));
  });
});

describe('the bar looks the same whoever writes', () => {
  /** The whole screen as pixels, read in CSS px. */
  async function pixels(): Promise<(x: number, y: number) => number[]> {
    const b64 = await page.screenshot({ save: false });
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    const g = c.getContext('2d')!;
    g.drawImage(bmp, 0, 0);
    const data = g.getImageData(0, 0, c.width, c.height).data;
    const k = c.width / innerWidth;
    return (x, y) => {
      const i = (Math.floor(y * k) * c.width + Math.floor(x * k)) * 4;
      return [data[i]!, data[i + 1]!, data[i + 2]!];
    };
  }

  /** Every pixel of the bar but the finger button's, as one string per row. */
  async function barLook(bar: HTMLElement, finger: HTMLElement): Promise<string[]> {
    await new Promise((r) => setTimeout(r, 400)); // the bar's colour changes have run their course
    const at = await pixels();
    const b = bar.getBoundingClientRect();
    const f = finger.getBoundingClientRect();
    const rows: string[] = [];
    for (let y = Math.ceil(b.top); y < b.bottom; y++) {
      let row = '';
      for (let x = Math.ceil(b.left); x < b.right; x++)
        row +=
          x >= f.left - 1 && x <= f.right + 1 && y >= f.top - 1 && y <= f.bottom + 1 ? '.' : at(x, y).join();
      rows.push(row);
    }
    return rows;
  }

  for (const theme of ['light', 'dark'] as const)
    for (const frames of [false, true])
      test(`${theme}${frames ? ', with a frame of the other theme' : ''}: the finger button changes only itself`, async () => {
        const { host, q, b, mount } = setup({
          state: { draw: true, tool: 'pen', color: 'ink-1', touch: true, fingers: false, theme },
        });
        // A page with an app in a frame of the other theme used to split the swatches in two.
        if (frames) Object.assign(host, { mix: () => (theme === 'light' ? 'dark' : 'light') });
        host.set({ theme });
        const bar = q<HTMLElement>('.bar');
        const finger = b('One finger writes');
        expect(finger.hidden).toBe(false);
        const before = await barLook(bar, finger);
        finger.click();
        expect(host.cmd.setTouchDraw).toHaveBeenLastCalledWith('finger');
        host.set({ touchDraw: 'finger', fingers: true });
        expect(finger.getAttribute('aria-pressed')).toBe('true');
        const after = await barLook(bar, finger);
        const changed = before.findIndex((r, i) => r !== after[i]);
        expect(changed, `bar row ${changed} changed`).toBe(-1);
        // Each swatch is one solid colour: what the pen draws on the top page.
        for (const sw of mount.querySelectorAll<HTMLElement>('.sw, .hib'))
          expect(getComputedStyle(sw).backgroundImage).toBe('none');
      });
});
