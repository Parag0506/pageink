/**
 * The options of a tool on the bar: a chunk of its own, loaded the first time a tool button is
 * pressed again while its tool is in use. A pen button and the highlighter offer colours and
 * sizes, the eraser what it takes and its size. A colour chosen here is the one that button keeps
 * (InkCommands.setColor with its slot). The dialog sits beside the bar like the More menu, and
 * every option is a bar button: same size, same focus ring, same press on pointerup.
 */
import { addSheet, rootOf } from '../css';
import type { EraserMode, InkColor, InkState, StrokeTool, UiHost } from '../types';

/** What the bar gives the options. */
export interface OptsHost {
  host: UiHost;
  bar: HTMLElement;
  /** The bar's buttons by slot: the pen, the pointer (no options), the highlighter, the eraser. */
  btns: HTMLButtonElement[];
  btn(
    label: string,
    title: string,
    ic: string,
    act: (byKey: boolean) => void,
    cls?: string,
    text?: string,
  ): HTMLButtonElement;
  edge(): string;
  screen(): { l: number; t: number; r: number; b: number; k: number };
  wake(): void;
  arm(): void;
  real(e: Event): boolean;
}

export interface Opts {
  /** The button the options are open from. */
  at?: HTMLButtonElement;
  open(b: HTMLButtonElement, byKey: boolean): void;
  /** Close them. True when they were open. */
  close(refocus: boolean): boolean;
  render(s: InkState): void;
  /** Keep them on the screen after the bar moved. */
  fit(): void;
  destroy(): void;
}

/** Pen colours, by name, in the order of their names: ink-1 to ink-8. */
const INK = ['Navy', 'Red', 'Blue', 'Green', 'Purple', 'Orange', 'Brown', 'Magenta'];
/** Highlighter colours: hi-1 to hi-6. */
const HI = ['Yellow', 'Green', 'Pink', 'Blue', 'Orange', 'Purple'];
/** Widths, as the settings keep them. The middle one is the default. */
export const SIZES: Record<StrokeTool | 'eraser', number[]> = {
  pen: [1, 1.5, 2, 3, 5],
  hi: [8, 11, 14, 20, 28],
  eraser: [4, 8, 14, 22, 32],
};
const SIZE_NAMES = ['Extra thin', 'Thin', 'Medium', 'Thick', 'Extra thick'];
const ERASER_SIZE_NAMES = ['Extra small', 'Small', 'Medium', 'Large', 'Extra large'];
const MODES: [EraserMode, string][] = [
  ['whole', 'Whole stroke'],
  ['partial', 'Part of a stroke'],
];

// The dialog is a pop like the More menu. Its options are at least a bar button in size, 44 px on a
// coarse pointer, and a checked one looks like a pressed tool. Samples are drawn in the text colour,
// so they follow the theme and forced colours.
const CSS = `
.iu .opt{flex-direction:column;gap:0;padding:6px;width:max-content;max-width:calc(100vw - 16px);
max-height:calc(100vh - 16px);overflow:auto;overscroll-behavior:contain}
.iu[data-edge=bottom] .opt,.iu[data-edge=top] .opt{left:50%;transform:translateX(-50%)}
.iu[data-edge=left] .opt,.iu[data-edge=right] .opt{top:50%;transform:translateY(-50%)}
.iu .grp{display:flex;flex-wrap:wrap;gap:2px;padding:4px 0}
.iu .grp+.grp{border-top:1px solid var(--line)}
.iu .grp.cs{display:grid;grid-template-columns:repeat(4,minmax(var(--b),1fr));gap:0}
.iu .grp.cs.h{grid-template-columns:repeat(3,minmax(var(--b),1fr))}
.iu .opt button[aria-checked=true]{background:var(--act);color:var(--acc)}
.iu .opt button.c[aria-checked=true]{background:transparent}
.iu .opt .sw{width:20px;height:20px}
.iu .opt [aria-checked=true]>.sw{box-shadow:0 0 0 2px var(--solid),0 0 0 4px var(--acc)}
.iu .opt .m{padding:0 12px;white-space:nowrap}
.iu .sm{display:block;flex:none;pointer-events:none;overflow:visible;fill:none}
@media (forced-colors:active){.iu .opt [aria-checked=true]{border:2px solid}}
`;

const NS = 'http://www.w3.org/2000/svg';

/** A line as thick as the size, or a ring as wide as the eraser, in the text colour. */
function sample(doc: Document, t: StrokeTool | 'eraser', w: number): SVGSVGElement {
  const svg = doc.createElementNS(NS, 'svg');
  const set = (el: Element, a: Record<string, string | number>): void => {
    for (const k in a) el.setAttribute(k, String(a[k]));
  };
  set(svg, {
    width: 28,
    height: 28,
    viewBox: '0 0 28 28',
    class: 'sm',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  const hi = t === 'hi';
  const el = doc.createElementNS(NS, t === 'eraser' ? 'circle' : 'line');
  // The eraser's ring at 0.4 of its radius, so the largest fits. The highlighter's line at half its
  // width, flat ended and faint like it.
  set(
    el,
    t === 'eraser'
      ? { cx: 14, cy: 14, r: Math.max(2, w * 0.4), stroke: 'currentColor', 'stroke-width': 1.6 }
      : {
          x1: 4,
          x2: 24,
          y1: 14,
          y2: 14,
          stroke: 'currentColor',
          'stroke-width': hi ? w / 2 : w,
          'stroke-linecap': hi ? 'butt' : 'round',
          'stroke-opacity': hi ? 0.55 : 1,
        },
  );
  svg.append(el);
  return svg;
}

export function makeOpts(o: OptsHost): Opts {
  const { host, bar, btns } = o;
  const doc = bar.ownerDocument;
  const win = doc.defaultView ?? window;
  const dlg = doc.createElement('div');
  dlg.className = 'pop opt';
  dlg.id = 'iu-opt';
  dlg.setAttribute('role', 'dialog');
  dlg.hidden = true;
  bar.append(dlg);
  const sheet = addSheet(rootOf(host.mount), CSS, host.mount);

  /** Each option with what makes it checked, and what it does. */
  const checks = new Map<HTMLButtonElement, [(s: InkState) => boolean, () => void]>();
  /** The options of each button, built the first time they open. */
  const built: Node[][] = [];
  let slot = -1;

  function fill(i: number): Node[] {
    const group = (label: string, cls = ''): HTMLElement => {
      const g = doc.createElement('div');
      g.className = `grp ${cls}`;
      g.setAttribute('role', 'radiogroup');
      g.setAttribute('aria-label', label);
      return g;
    };
    const radio = (
      g: HTMLElement,
      name: string,
      cls: string,
      act: () => void,
      on: (s: InkState) => boolean,
      kid: Node,
    ): void => {
      const b = o.btn(name, name, '', act, cls);
      b.setAttribute('role', 'radio');
      b.append(kid);
      g.append(b);
      checks.set(b, [on, act]);
    };
    const tool: StrokeTool | 'eraser' = i > 2 ? 'eraser' : i > 1 ? 'hi' : 'pen';
    const sizes = group('Size');
    SIZES[tool].forEach((w, k) => {
      radio(
        sizes,
        (tool === 'eraser' ? ERASER_SIZE_NAMES : SIZE_NAMES)[k]!,
        'z',
        () => (tool === 'eraser' ? host.cmd.setEraser({ size: w }) : host.cmd.setWidth(tool, w)),
        (s) => (tool === 'eraser' ? (s.eraserSize ?? 8) : s.width) === w,
        sample(doc, tool, w),
      );
    });
    let first: HTMLElement;
    if (tool === 'eraser') {
      first = group('Erase');
      for (const [m, name] of MODES)
        radio(
          first,
          name,
          'm',
          () => host.cmd.setEraser({ mode: m }),
          (s) => (s.eraserMode ?? 'whole') === m,
          doc.createTextNode(name),
        );
    } else {
      first = group('Colour', tool === 'hi' ? 'cs h' : 'cs');
      (tool === 'hi' ? HI : INK).forEach((name, k) => {
        const c: InkColor = `${tool === 'hi' ? 'hi' : 'ink'}-${k + 1}`;
        const sw = doc.createElement('span');
        sw.className = 'sw';
        sw.dataset.c = c;
        radio(
          first,
          name,
          'c',
          () => host.cmd.setColor(c, i),
          (s) => (s.inks?.[i] ?? (i ? (i > 1 ? 'hi-1' : 'ink-2') : 'ink-1')) === c,
          sw,
        );
      });
    }
    return [first, sizes];
  }

  function render(s: InkState): void {
    for (const [b, [on]] of checks) b.setAttribute('aria-checked', String(on(s)));
    // One tab stop in each group: the checked option, else the first.
    for (const g of dlg.children) {
      const rs = [...g.children] as HTMLButtonElement[];
      const stop = rs.find((r) => r.getAttribute('aria-checked') === 'true') ?? rs[0];
      for (const r of rs) r.tabIndex = r === stop ? 0 : -1;
    }
    for (const sw of dlg.querySelectorAll<HTMLElement>('.sw'))
      sw.style.background = host.cssColor(sw.dataset.c as InkColor, slot > 1 ? 'hi' : 'pen');
  }

  /** The room beside the bar, or above or below it, and no more. */
  function fit(): void {
    if (!api.at) return;
    const sc = o.screen();
    const r = bar.getBoundingClientRect();
    const e = o.edge();
    const side = e === 'left' || e === 'right';
    const room = side ? (e === 'left' ? sc.r - r.right : r.left - sc.l) : sc.r - sc.l;
    const high = side ? sc.b - sc.t : e === 'bottom' ? r.top - sc.t : sc.b - r.bottom;
    // 8 px to the bar and 8 px to the edge of the screen, or 8 px to each edge of the screen.
    dlg.style.maxWidth = `${Math.max(0, room - (side ? 24 : 16)) * sc.k}px`;
    dlg.style.maxHeight = `${Math.max(0, high - (side ? 16 : 24)) * sc.k}px`;
  }

  /** Whether an event is on this element. Events from a closed root are aimed at its host. */
  function within(e: Event, el: Element): boolean {
    const t = e.target;
    if (t instanceof Node && el.contains(t)) return true;
    const sr = rootOf(host.mount);
    if (!('host' in sr) || t !== sr.host) return false;
    const at = sr.elementFromPoint((e as MouseEvent).clientX, (e as MouseEvent).clientY);
    return !!at && el.contains(at);
  }

  // A press anywhere but the dialog and its own button closes it. The press goes on, so a stroke
  // that starts there is written.
  const onOutside = (e: Event): void => {
    if (api.at && o.real(e) && !within(e, dlg) && !within(e, api.at)) api.close(false);
  };
  // Arrows move through a group and choose as they go, like any group of radio buttons.
  const onKey = (e: KeyboardEvent): void => {
    const t = e.target;
    if (!o.real(e) || !(t instanceof HTMLButtonElement) || e.ctrlKey || e.metaKey || e.altKey) return;
    const rs = [...(t.parentElement?.children ?? [])] as HTMLButtonElement[];
    const i = rs.indexOf(t);
    const n = rs.length;
    const k = e.key;
    const j =
      k === 'ArrowRight' || k === 'ArrowDown'
        ? (i + 1) % n
        : k === 'ArrowLeft' || k === 'ArrowUp'
          ? (i - 1 + n) % n
          : k === 'Home'
            ? 0
            : k === 'End'
              ? n - 1
              : -1;
    if (j < 0) return;
    e.preventDefault();
    rs[j]!.focus();
    checks.get(rs[j]!)?.[1]();
  };
  const offFront = host.front?.on('pointerdown', onOutside);
  win.addEventListener('pointerdown', onOutside, true);
  win.addEventListener('resize', fit);
  dlg.addEventListener('keydown', onKey);

  const api: Opts = {
    open(b, byKey) {
      const i = btns.indexOf(b);
      if (i !== slot) {
        slot = i;
        built[i] ??= fill(i);
        dlg.replaceChildren(...built[i]);
        dlg.setAttribute('aria-label', `${b.getAttribute('aria-label')?.replace(/,.*/, '')} options`);
      }
      api.at = b;
      // Checked before it shows, so no option fades in to its checked look.
      render(host.state());
      dlg.hidden = false;
      fit();
      // Focus moves into the dialog only for keyboard users, so a tap never takes it from the page.
      if (byKey) dlg.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
      o.wake();
    },
    close(refocus) {
      const b = api.at;
      if (!b) return false;
      const had = dlg.contains((rootOf(host.mount) as ShadowRoot).activeElement);
      api.at = undefined;
      dlg.hidden = true;
      if (refocus && had) b.focus();
      o.arm();
      return true;
    },
    render(s) {
      if (!api.at) return;
      // The tool changed: its options go.
      if (api.at.getAttribute('aria-pressed') !== 'true') api.close(false);
      else render(s);
    },
    fit,
    destroy() {
      offFront?.();
      win.removeEventListener('pointerdown', onOutside, true);
      win.removeEventListener('resize', fit);
      sheet.remove();
    },
  };
  return api;
}
