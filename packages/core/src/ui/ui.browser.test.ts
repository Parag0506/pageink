import { afterEach, describe, expect, test, vi } from 'vitest';
import { userEvent } from 'vitest/browser';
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
    b('Marker').click();
    expect(host.cmd.setTool).toHaveBeenLastCalledWith('hi');
    expect(host.cmd.setColor).toHaveBeenLastCalledWith('hi-1');
    b('Pen').click();
    expect(host.cmd.setTool).toHaveBeenLastCalledWith('pen');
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
    const tray = q('button[aria-controls=iu-tray]');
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
    const { host, b, q } = setup();
    const sw = (label: string) =>
      getComputedStyle(b(label).querySelector<HTMLElement>('.hib')!).backgroundColor;
    expect(sw('Pen')).toBe('rgb(20, 20, 20)');
    host.set({ theme: 'dark' });
    expect(sw('Pen')).toBe('rgb(240, 240, 240)');
    expect(q('.iu').getAttribute('data-theme')).toBe('dark');
    expect(sw('Marker')).toBe('rgb(150, 130, 0)');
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

describe('the pen and the marker', () => {
  test('are toggle buttons with a name, a pressed state and a swatch of their own colour', () => {
    const { host, b, q } = setup();
    const tools = ['Pen', 'Marker'];
    const bar = [...q('.bar').querySelectorAll(':scope > button')].map((x) => x.getAttribute('aria-label'));
    // The four tools, in their place on the bar.
    expect(bar.slice(bar.indexOf('Pen'), bar.indexOf('Pen') + 4)).toEqual([...tools, 'Eraser', 'Lasso']);
    const sw = (label: string) =>
      getComputedStyle(b(label).querySelector<HTMLElement>('.hib')!).backgroundColor;
    const pressed = () => tools.filter((t) => b(t).getAttribute('aria-pressed') === 'true');
    for (const t of tools) expect(b(t).title).toBeTruthy();
    expect(pressed()).toEqual(['Pen']);
    expect([sw('Pen'), sw('Marker')]).toEqual([COLORS['light:ink-1'], COLORS['light:hi-1']]);
    // Each tool keeps showing its own colour while another one is in use.
    host.set({ tool: 'pen', color: 'ink-5' });
    host.set({ tool: 'hi', color: 'hi-3' });
    expect(pressed()).toEqual(['Marker']);
    expect([sw('Pen'), sw('Marker')]).toEqual([COLORS['light:ink-5'], COLORS['light:hi-3']]);
    host.set({ tool: 'eraser', color: 'ink-5' });
    expect(pressed()).toEqual([]);
    host.set({ theme: 'dark' });
    expect(sw('Pen')).toBe(COLORS['dark:ink-5']);
    expect(sw('Marker')).toBe(COLORS['dark:hi-3']);
  });

  test('the old labels are gone', () => {
    const { b } = setup();
    for (const l of ['Pen, first colour', 'Pen, second colour', 'Highlighter']) expect(b(l)).toBeNull();
  });

  test('choosing Pen keeps an ink colour that is not the first', () => {
    const { host, b } = setup({ state: { tool: 'eraser', color: 'ink-5' } });
    b('Pen').click();
    expect(host.cmd.setTool).toHaveBeenLastCalledWith('pen');
    expect(host.cmd.setColor).not.toHaveBeenCalled();
  });

  test('a colour of the other family is put right after the tool is chosen', () => {
    const { host, b } = setup({ state: { tool: 'eraser', color: 'hi-2' } });
    b('Pen').click();
    expect(host.cmd.setColor).toHaveBeenLastCalledWith('ink-1');
    host.set({ tool: 'eraser', color: 'ink-5' });
    b('Marker').click();
    expect(host.cmd.setColor).toHaveBeenLastCalledWith('hi-1');
    host.set({ tool: 'eraser', color: 'hi-4' });
    host.cmd.setColor.mockClear();
    b('Marker').click();
    expect(host.cmd.setColor).not.toHaveBeenCalled();
  });
});

describe('the options of a tool', () => {
  const STYLES = {
    pen: { tool: 'pen', color: 'ink-3', width: 3 },
    hi: { tool: 'hi', color: 'hi-4', width: 20 },
  } as const satisfies Record<string, Partial<InkState>>;
  const LABEL = { pen: 'Pen', hi: 'Marker' } as const;
  const dlg = (mount: Element) => mount.querySelector<HTMLElement>('.opt') as HTMLElement;
  const groups = (d: Element) => [...d.querySelectorAll<HTMLElement>('[role=radiogroup]')];
  const radios = (g: Element) => [...g.querySelectorAll<HTMLButtonElement>('[role=radio]')];
  const checked = (g: Element) => radios(g).filter((r) => r.getAttribute('aria-checked') === 'true');

  /** A rig with the tool in use and its options open, as a keyboard opens them. */
  function opened(tool: keyof typeof STYLES, extra: Partial<InkState> = {}) {
    const r = setup({ state: { draw: true, ...STYLES[tool], ...extra } });
    r.b(LABEL[tool]).click();
    return { ...r, d: dlg(r.mount) };
  }

  test('pressing a tool that is not in use picks it, pressing it again opens its options', () => {
    const { host, mount, b } = setup({ state: { tool: 'eraser' } });
    const d = dlg(mount);
    expect(d.hidden).toBe(true);
    b('Pen').click();
    expect(host.cmd.setTool).toHaveBeenLastCalledWith('pen');
    expect(d.hidden).toBe(true);
    expect(b('Pen').getAttribute('aria-expanded')).toBe('false');
    b('Pen').click();
    expect(d.hidden).toBe(false);
    expect(d.getAttribute('role')).toBe('dialog');
    expect(d.getAttribute('aria-label')).toBe('Pen options');
    expect(b('Pen').getAttribute('aria-expanded')).toBe('true');
    expect(b('Pen').getAttribute('aria-haspopup')).toBe('dialog');
    expect(b('Pen').getAttribute('aria-controls')).toBe(d.id);
    b('Pen').click();
    expect(d.hidden).toBe(true);
    expect(b('Pen').getAttribute('aria-expanded')).toBe('false');
  });

  test('each tool names its own dialog, and only one tool is expanded', () => {
    const { host, mount, b } = setup({ state: { draw: true } });
    for (const [t, name] of [
      ['hi', 'Marker'],
      ['pen', 'Pen'],
    ] as const) {
      host.set({ tool: t });
      b(name).click();
      expect(dlg(mount).hidden).toBe(false);
      expect(dlg(mount).getAttribute('aria-label')).toBe(`${name} options`);
      expect(['Pen', 'Marker'].filter((n) => b(n).getAttribute('aria-expanded') === 'true')).toEqual([name]);
      b(name).click();
    }
  });

  test.each([
    ['pen', 8, ['Navy', 'Red', 'Blue', 'Green', 'Purple', 'Orange', 'Brown', 'Magenta']],
    ['hi', 6, ['Yellow', 'Green', 'Pink', 'Blue', 'Orange', 'Purple']],
  ] as const)('%s: two radio groups, with %i colours and five sizes', (tool, n, colours) => {
    const { d } = opened(tool);
    const [c, z] = groups(d) as [HTMLElement, HTMLElement];
    expect(groups(d).map((g) => g.getAttribute('aria-label'))).toEqual(['Colour', 'Size']);
    expect(radios(c).map((r) => r.getAttribute('aria-label'))).toEqual(colours);
    expect(radios(c)).toHaveLength(n);
    expect(radios(z).map((r) => r.getAttribute('aria-label'))).toEqual(
      [1, 2, 3, 4, 5].map((i) => `Size ${i} of 5`),
    );
    for (const r of d.querySelectorAll('[role=radio]')) expect((r as HTMLElement).title).toBeTruthy();
    // Each colour shows its colour.
    const fam = tool === 'hi' ? 'hi' : 'ink';
    for (const [i, r] of radios(c).entries())
      expect(getComputedStyle(r.querySelector('.sw') as Element).backgroundColor).toBe(
        COLORS[`light:${fam}-${i + 1}`],
      );
  });

  test('exactly one option of each group is checked, and it is the one the state says', () => {
    const want = { pen: ['Blue', 'Size 4 of 5'], hi: ['Blue', 'Size 4 of 5'] } as const;
    for (const tool of ['pen', 'hi'] as const) {
      const { d } = opened(tool);
      const got = groups(d).map((g) => {
        expect(checked(g), tool).toHaveLength(1);
        return checked(g)[0]?.getAttribute('aria-label');
      });
      expect(got, tool).toEqual(want[tool]);
    }
  });

  test('the checked size follows the state', () => {
    const { d, host } = opened('pen', { width: 2 });
    const z = groups(d)[1] as HTMLElement;
    expect(checked(z)[0]?.getAttribute('aria-label')).toBe('Size 3 of 5');
    host.set({ width: 5 });
    expect(checked(z)[0]?.getAttribute('aria-label')).toBe('Size 5 of 5');
  });

  test('a width that matches no preset checks none, and the group can still be reached by Tab', () => {
    const { d } = opened('pen', { width: 2.2 });
    const z = groups(d)[1] as HTMLElement;
    expect(checked(z)).toHaveLength(0);
    expect(radios(z).map((r) => r.tabIndex)).toEqual([0, -1, -1, -1, -1]);
  });

  test('the sizes are 1, 1.5, 2, 3 and 5 for the pen, and 8, 11, 14, 20 and 28 for the marker', () => {
    const want = { pen: [1, 1.5, 2, 3, 5], hi: [8, 11, 14, 20, 28] };
    for (const tool of ['pen', 'hi'] as const) {
      const { d, host } = opened(tool);
      radios(groups(d)[1] as HTMLElement).forEach((r, i) => {
        r.click();
        expect(host.cmd.setWidth).toHaveBeenLastCalledWith(tool, want[tool][i]);
      });
    }
  });

  test('choosing a colour or a size calls the command, and the choice shows at once', () => {
    const { d, host } = opened('pen');
    const [c, z] = groups(d) as [HTMLElement, HTMLElement];
    const pick = (g: HTMLElement, name: string) =>
      radios(g).find((r) => r.getAttribute('aria-label') === name)!;
    pick(c, 'Red').click();
    expect(host.cmd.setColor).toHaveBeenLastCalledWith('ink-2');
    expect(checked(c)[0]?.getAttribute('aria-label')).toBe('Red');
    pick(z, 'Size 5 of 5').click();
    expect(host.cmd.setWidth).toHaveBeenLastCalledWith('pen', 5);
    expect(checked(z)[0]?.getAttribute('aria-label')).toBe('Size 5 of 5');
    const m = opened('hi');
    pick(groups(m.d)[0] as HTMLElement, 'Pink').click();
    expect(m.host.cmd.setColor).toHaveBeenLastCalledWith('hi-3');
  });

  test('each size is a stroke sample of its thickness', () => {
    const w = (r: Element) => Number(r.querySelector('line')?.getAttribute('stroke-width'));
    const { d } = opened('pen');
    expect(radios(groups(d)[1] as HTMLElement).map(w)).toEqual([1, 1.5, 2, 3, 5]);
    const m = opened('hi');
    const mw = radios(groups(m.d)[1] as HTMLElement).map(w);
    expect(mw.every((x, i) => x > 0 && (i === 0 || x > (mw[i - 1] as number)))).toBe(true);
  });

  test('arrows move through a group and choose, wrapping at the ends; Tab has one stop in each group', () => {
    const { d, host } = opened('pen');
    const [c, z] = groups(d) as [HTMLElement, HTMLElement];
    for (const g of [c, z]) expect(radios(g).filter((r) => r.tabIndex === 0)).toEqual(checked(g));
    // Opened from the keyboard: focus is on the colour that is checked.
    const root = d.getRootNode() as Document;
    expect(root.activeElement).toBe(checked(c)[0]);
    key(checked(c)[0] as Element, 'ArrowRight');
    expect(host.cmd.setColor).toHaveBeenLastCalledWith('ink-4');
    expect(root.activeElement).toBe(radios(c)[3]);
    expect(radios(c)[3]?.tabIndex).toBe(0);
    expect(radios(c)[2]?.tabIndex).toBe(-1);
    key(radios(c)[3] as Element, 'ArrowDown');
    expect(host.cmd.setColor).toHaveBeenLastCalledWith('ink-5');
    key(radios(c)[4] as Element, 'ArrowLeft');
    expect(host.cmd.setColor).toHaveBeenLastCalledWith('ink-4');
    key(radios(c)[3] as Element, 'ArrowUp');
    key(radios(c)[2] as Element, 'Home');
    expect(host.cmd.setColor).toHaveBeenLastCalledWith('ink-1');
    key(radios(c)[0] as Element, 'ArrowLeft');
    expect(host.cmd.setColor).toHaveBeenLastCalledWith('ink-8');
    key(radios(c)[7] as Element, 'ArrowRight');
    expect(host.cmd.setColor).toHaveBeenLastCalledWith('ink-1');
    key(radios(c)[0] as Element, 'End');
    expect(host.cmd.setColor).toHaveBeenLastCalledWith('ink-8');
    // Arrows stay inside their group.
    radios(z)[4]?.focus();
    key(radios(z)[4] as Element, 'ArrowRight');
    expect(host.cmd.setWidth).toHaveBeenLastCalledWith('pen', 1);
    expect(radios(c).some((r) => r === root.activeElement)).toBe(false);
    expect(radios(z)[0]).toBe(root.activeElement);
  });

  test('Escape closes the dialog and puts focus on the tool button, with draw mode still on', () => {
    const { d, host, b } = opened('hi');
    const root = d.getRootNode() as Document;
    expect(d.contains(root.activeElement)).toBe(true);
    key(root.activeElement as Element, 'Escape');
    expect(d.hidden).toBe(true);
    expect(root.activeElement).toBe(b('Marker'));
    expect(b('Marker').getAttribute('aria-expanded')).toBe('false');
    expect(host.cmd.setDraw).not.toHaveBeenCalled();
    expect(host.state().draw).toBe(true);
    // The next Escape is the one that turns draw mode off.
    key(root.activeElement as Element, 'Escape');
    expect(host.cmd.setDraw).toHaveBeenLastCalledWith(false);
  });

  test('Escape pressed on the page closes the dialog before it turns draw mode off', () => {
    const { mount, host, b } = setup({ state: { draw: true, ...STYLES.pen } });
    tap(b('Pen'));
    expect(dlg(mount).hidden).toBe(false);
    key(document.body, 'Escape');
    expect(dlg(mount).hidden).toBe(true);
    expect(host.cmd.setDraw).not.toHaveBeenCalled();
    key(document.body, 'Escape');
    expect(host.cmd.setDraw).toHaveBeenLastCalledWith(false);
  });

  test('a tap opens it without moving focus, and a tap on the tool again closes it', () => {
    const { mount, b } = setup({ state: { draw: true, ...STYLES.pen } });
    const before = document.activeElement;
    tap(b('Pen'));
    expect(dlg(mount).hidden).toBe(false);
    expect(document.activeElement).toBe(before);
    tap(b('Pen'));
    expect(dlg(mount).hidden).toBe(true);
  });

  test('a pointer down outside closes it and is left alone for the page', () => {
    const { mount, b } = setup({ state: { draw: true, ...STYLES.pen } });
    tap(b('Pen'));
    const d = dlg(mount);
    const seen: PointerEvent[] = [];
    const on = (e: Event) => seen.push(e as PointerEvent);
    window.addEventListener('pointerdown', on);
    cleanup.push(() => window.removeEventListener('pointerdown', on));
    const o = {
      bubbles: true,
      composed: true,
      cancelable: true,
      pointerType: 'pen',
      pointerId: 5,
      isPrimary: true,
    };
    // Inside the dialog it stays open.
    radios(groups(d)[0] as HTMLElement)[0]?.dispatchEvent(new PointerEvent('pointerdown', o));
    expect(d.hidden).toBe(false);
    const down = new PointerEvent('pointerdown', o);
    document.body.dispatchEvent(down);
    expect(d.hidden).toBe(true);
    // The page still gets the event, so the stroke that began there goes on.
    expect(seen).toContain(down);
    expect(down.defaultPrevented).toBe(false);
    expect(b('Pen').getAttribute('aria-expanded')).toBe('false');
  });

  test('dismiss closes it, for a stroke that begins where the page would stop the press', () => {
    const { mount, b, ui } = setup({ state: { draw: true, ...STYLES.pen } });
    tap(b('Pen'));
    expect(dlg(mount).hidden).toBe(false);
    ui.dismiss();
    expect(dlg(mount).hidden).toBe(true);
    expect(b('Pen').getAttribute('aria-expanded')).toBe('false');
    // With nothing open it does nothing.
    ui.dismiss();
    expect(dlg(mount).hidden).toBe(true);
  });

  test('a click a page script makes opens nothing', () => {
    const { mount, b } = setup({ strict: true, state: { draw: true, ...STYLES.pen } });
    b('Pen').click();
    expect(dlg(mount).hidden).toBe(true);
  });

  test('it closes when the tool changes, and another tool on the bar closes it too', () => {
    const { host, mount, b } = setup({ state: { draw: true, ...STYLES.pen } });
    b('Pen').click();
    host.set({ tool: 'eraser' });
    expect(dlg(mount).hidden).toBe(true);
    expect(b('Pen').getAttribute('aria-expanded')).toBe('false');
    host.set({ tool: 'pen' });
    b('Pen').click();
    expect(dlg(mount).hidden).toBe(false);
    b('Marker').click();
    expect(dlg(mount).hidden).toBe(true);
    expect(b('Marker').getAttribute('aria-expanded')).toBe('false');
  });

  test('it replaces the menu and the tray, and they replace it', () => {
    const { mount, b, q } = setup({ state: { draw: true, tray: 1, ...STYLES.pen } });
    b('Pen').click();
    b('More').click();
    expect(dlg(mount).hidden).toBe(true);
    expect(q<HTMLElement>('.menu').hidden).toBe(false);
    b('Pen').click();
    expect(q<HTMLElement>('.menu').hidden).toBe(true);
    expect(dlg(mount).hidden).toBe(false);
  });

  test('the bar does not hide while the dialog is open', async () => {
    const { host, root, b } = setup({ barHideMs: 30, state: { draw: false, ...STYLES.pen } });
    b('Pen').click();
    (document.activeElement as HTMLElement | null)?.blur();
    await quiet();
    expect(root.classList.contains('hid')).toBe(false);
    host.set({ tool: 'eraser' });
    await quiet();
    expect(root.classList.contains('hid')).toBe(true);
  });

  test('destroy takes the dialog and its listeners away', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const rem = vi.spyOn(window, 'removeEventListener');
    const mount = document.createElement('div');
    document.body.append(mount);
    const host = fakeHost(mount, { state: { draw: true, ...STYLES.pen } });
    const ui = createUi(host);
    mount.querySelector<HTMLButtonElement>('button[aria-label=Pen]')?.click();
    ui.destroy();
    expect(mount.childNodes.length).toBe(0);
    for (const call of add.mock.calls)
      expect(rem.mock.calls.some((r) => r[0] === call[0] && r[1] === call[1])).toBe(true);
    add.mockRestore();
    rem.mockRestore();
    mount.remove();
  });
});

describe('the options of the eraser', () => {
  const dlg = (mount: Element) => mount.querySelector<HTMLElement>('.opt') as HTMLElement;
  const groups = (d: Element) => [...d.querySelectorAll<HTMLElement>('[role=radiogroup]')];
  const radios = (g: Element) => [...g.querySelectorAll<HTMLButtonElement>('[role=radio]')];
  const checked = (g: Element) => radios(g).filter((r) => r.getAttribute('aria-checked') === 'true');
  const names = (g: Element) => radios(g).map((r) => r.getAttribute('aria-label'));

  /** A rig with the eraser in use and its options open. */
  function opened(extra: Partial<InkState> = {}) {
    const r = setup({ state: { draw: true, tool: 'eraser', ...extra } });
    r.b('Eraser').click();
    return { ...r, d: dlg(r.mount) };
  }

  test('pressing the eraser picks it, pressing it again opens a dialog called Eraser options', () => {
    const { host, mount, b } = setup({ state: { tool: 'pen' } });
    const d = dlg(mount);
    b('Eraser').click();
    expect(host.cmd.setTool).toHaveBeenLastCalledWith('eraser');
    expect(d.hidden).toBe(true);
    expect(b('Eraser').getAttribute('aria-expanded')).toBe('false');
    b('Eraser').click();
    expect(d.hidden).toBe(false);
    expect(d.getAttribute('role')).toBe('dialog');
    expect(d.getAttribute('aria-label')).toBe('Eraser options');
    expect(b('Eraser').getAttribute('aria-expanded')).toBe('true');
    expect(b('Eraser').getAttribute('aria-haspopup')).toBe('dialog');
    expect(b('Eraser').getAttribute('aria-controls')).toBe(d.id);
    b('Eraser').click();
    expect(d.hidden).toBe(true);
    expect(b('Eraser').getAttribute('aria-expanded')).toBe('false');
  });

  test('only the eraser is expanded while its dialog is open, and the pen and marker are not', () => {
    const { b } = opened();
    expect(['Pen', 'Marker', 'Eraser'].filter((n) => b(n).getAttribute('aria-expanded') === 'true')).toEqual([
      'Eraser',
    ]);
  });

  test('two radio groups: Mode, with Partial and Whole stroke, and Size, with five sizes', () => {
    const { d } = opened();
    const [m, z] = groups(d) as [HTMLElement, HTMLElement];
    expect(groups(d).map((g) => g.getAttribute('aria-label'))).toEqual(['Mode', 'Size']);
    expect(names(m)).toEqual(['Partial', 'Whole stroke']);
    expect(names(z)).toEqual([1, 2, 3, 4, 5].map((i) => `Size ${i} of 5`));
    for (const r of d.querySelectorAll('[role=radio]')) expect((r as HTMLElement).title).toBeTruthy();
    // The modes say what they do in words that stay on the button.
    expect(radios(m).map((r) => r.textContent?.trim())).toEqual(['Partial', 'Whole stroke']);
  });

  test('exactly one option of each group is checked: Partial and the 8 px size by default', () => {
    const { d } = opened();
    const got = groups(d).map((g) => {
      expect(checked(g)).toHaveLength(1);
      return checked(g)[0]?.getAttribute('aria-label');
    });
    expect(got).toEqual(['Partial', 'Size 2 of 5']);
  });

  test('the checked options follow the state', () => {
    const { d, host } = opened({ eraserMode: 'whole', eraserSize: 22 });
    const [m, z] = groups(d) as [HTMLElement, HTMLElement];
    expect(checked(m)[0]?.getAttribute('aria-label')).toBe('Whole stroke');
    expect(checked(z)[0]?.getAttribute('aria-label')).toBe('Size 4 of 5');
    host.set({ eraserMode: 'partial', eraserSize: 4 });
    expect(checked(m)[0]?.getAttribute('aria-label')).toBe('Partial');
    expect(checked(z)[0]?.getAttribute('aria-label')).toBe('Size 1 of 5');
  });

  test('a size that matches no preset checks none, and the group can still be reached by Tab', () => {
    const { d } = opened({ eraserSize: 10 });
    const z = groups(d)[1] as HTMLElement;
    expect(checked(z)).toHaveLength(0);
    expect(radios(z).map((r) => r.tabIndex)).toEqual([0, -1, -1, -1, -1]);
  });

  test('the sizes are radii of 4, 8, 14, 22 and 32 px, and a choice calls setEraser and shows at once', () => {
    const { d, host } = opened();
    const [m, z] = groups(d) as [HTMLElement, HTMLElement];
    radios(z).forEach((r, i) => {
      r.click();
      expect(host.cmd.setEraser).toHaveBeenLastCalledWith({ size: [4, 8, 14, 22, 32][i] });
      expect(checked(z)[0]).toBe(r);
    });
    radios(m)[1]?.click();
    expect(host.cmd.setEraser).toHaveBeenLastCalledWith({ mode: 'whole' });
    expect(checked(m)[0]?.getAttribute('aria-label')).toBe('Whole stroke');
    radios(m)[0]?.click();
    expect(host.cmd.setEraser).toHaveBeenLastCalledWith({ mode: 'partial' });
    expect(checked(m)[0]?.getAttribute('aria-label')).toBe('Partial');
    // The pen and marker commands are not touched.
    expect(host.cmd.setWidth).not.toHaveBeenCalled();
    expect(host.cmd.setColor).not.toHaveBeenCalled();
  });

  test('each size is a circle sample, larger for a larger eraser, in the text colour', () => {
    const { d } = opened();
    const rs = radios(groups(d)[1] as HTMLElement).map((r) => {
      const c = r.querySelector('circle');
      expect(c, 'a circle').not.toBeNull();
      expect(c?.getAttribute('stroke')).toBe('currentColor');
      return Number(c?.getAttribute('r'));
    });
    expect(rs.every((x, i) => x > 0 && (i === 0 || x > (rs[i - 1] as number)))).toBe(true);
    // The biggest sample still fits the 28 unit box it is drawn in.
    expect(rs[4]).toBeLessThanOrEqual(13);
  });

  test('arrows move through a group and choose, wrapping at the ends; Tab has one stop in each group', () => {
    const { d, host } = opened();
    const [m, z] = groups(d) as [HTMLElement, HTMLElement];
    for (const g of [m, z]) expect(radios(g).filter((r) => r.tabIndex === 0)).toEqual(checked(g));
    const root = d.getRootNode() as Document;
    // Opened from the keyboard, focus is on the checked mode.
    expect(root.activeElement).toBe(checked(m)[0]);
    key(checked(m)[0] as Element, 'ArrowRight');
    expect(host.cmd.setEraser).toHaveBeenLastCalledWith({ mode: 'whole' });
    expect(root.activeElement).toBe(radios(m)[1]);
    key(radios(m)[1] as Element, 'ArrowDown');
    expect(host.cmd.setEraser).toHaveBeenLastCalledWith({ mode: 'partial' });
    key(radios(m)[0] as Element, 'ArrowLeft');
    expect(host.cmd.setEraser).toHaveBeenLastCalledWith({ mode: 'whole' });
    radios(z)[4]?.focus();
    key(radios(z)[4] as Element, 'ArrowRight');
    expect(host.cmd.setEraser).toHaveBeenLastCalledWith({ size: 4 });
    expect(radios(z)[0]).toBe(root.activeElement);
    key(radios(z)[0] as Element, 'End');
    expect(host.cmd.setEraser).toHaveBeenLastCalledWith({ size: 32 });
  });

  test('Escape closes the dialog and puts focus on the Eraser button, with draw mode still on', () => {
    const { d, host, b } = opened();
    const root = d.getRootNode() as Document;
    expect(d.contains(root.activeElement)).toBe(true);
    key(root.activeElement as Element, 'Escape');
    expect(d.hidden).toBe(true);
    expect(root.activeElement).toBe(b('Eraser'));
    expect(b('Eraser').getAttribute('aria-expanded')).toBe('false');
    expect(host.cmd.setDraw).not.toHaveBeenCalled();
    key(root.activeElement as Element, 'Escape');
    expect(host.cmd.setDraw).toHaveBeenLastCalledWith(false);
  });

  test('a tap opens it without moving focus, and a tap on the Eraser again closes it', () => {
    const { mount, b } = setup({ state: { draw: true, tool: 'eraser' } });
    const before = document.activeElement;
    tap(b('Eraser'));
    expect(dlg(mount).hidden).toBe(false);
    expect(document.activeElement).toBe(before);
    tap(b('Eraser'));
    expect(dlg(mount).hidden).toBe(true);
  });

  test('a pointer down outside closes it and is left alone for the page; dismiss closes it too', () => {
    const { mount, b, ui } = setup({ state: { draw: true, tool: 'eraser' } });
    tap(b('Eraser'));
    const d = dlg(mount);
    const o = {
      bubbles: true,
      composed: true,
      cancelable: true,
      pointerType: 'pen',
      pointerId: 5,
      isPrimary: true,
    };
    radios(groups(d)[0] as HTMLElement)[0]?.dispatchEvent(new PointerEvent('pointerdown', o));
    expect(d.hidden).toBe(false);
    const down = new PointerEvent('pointerdown', o);
    document.body.dispatchEvent(down);
    expect(d.hidden).toBe(true);
    expect(down.defaultPrevented).toBe(false);
    tap(b('Eraser'));
    expect(d.hidden).toBe(false);
    ui.dismiss();
    expect(d.hidden).toBe(true);
    expect(b('Eraser').getAttribute('aria-expanded')).toBe('false');
  });

  test('it closes when the tool changes, and the dialogs of the pen and the eraser take each other place', () => {
    const { host, mount, b } = setup({ state: { draw: true, tool: 'eraser' } });
    b('Eraser').click();
    host.set({ tool: 'pen' });
    expect(dlg(mount).hidden).toBe(true);
    expect(b('Eraser').getAttribute('aria-expanded')).toBe('false');
    b('Pen').click();
    expect(dlg(mount).getAttribute('aria-label')).toBe('Pen options');
    expect(names(groups(dlg(mount))[0] as HTMLElement)).toContain('Navy');
    host.set({ tool: 'eraser' });
    expect(dlg(mount).hidden).toBe(true);
    b('Eraser').click();
    expect(dlg(mount).getAttribute('aria-label')).toBe('Eraser options');
    expect(groups(dlg(mount)).map((g) => g.getAttribute('aria-label'))).toEqual(['Mode', 'Size']);
  });

  test('the bar does not hide while the dialog is open, and the Eraser button keeps no colour swatch', async () => {
    const { host, root, b } = setup({ barHideMs: 30, state: { draw: false, tool: 'eraser' } });
    expect(b('Eraser').querySelector('.hib')).toBeNull();
    b('Eraser').click();
    (document.activeElement as HTMLElement | null)?.blur();
    await quiet();
    expect(root.classList.contains('hid')).toBe(false);
    host.set({ tool: 'pen' });
    await quiet();
    expect(root.classList.contains('hid')).toBe(true);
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
    expect(document.activeElement).toBe(b('Marker'));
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

  test('a shortcut with a modifier key does nothing', () => {
    const { host } = setup({ state: { draw: true } });
    for (const k of ['p', 'h', 'e', 'l'])
      for (const m of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }]) key(document.body, k, m);
    expect(host.cmd.setTool).not.toHaveBeenCalled();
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
    b('Join').click();
    expect(host.cmd.joinSelected).toHaveBeenCalledOnce();
    b('Split').click();
    expect(host.cmd.splitSelected).toHaveBeenCalledOnce();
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
