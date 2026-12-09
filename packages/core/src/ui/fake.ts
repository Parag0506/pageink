// Test helper: a UiHost that records commands and lets a test drive state.
import { vi } from 'vitest';
import { PALETTES } from '../render/theme';
import type {
  EraserMode,
  InkColor,
  InkCommands,
  InkState,
  Note,
  StrokeTool,
  TrayItem,
  UiHost,
} from '../types';

export interface FakeHost extends UiHost {
  set(patch: Partial<InkState>): void;
  items: TrayItem[];
  subs: Set<(s: InkState) => void>;
  cmd: { [K in keyof InkCommands]: InkCommands[K] & ReturnType<typeof vi.fn> };
}

export const COLORS: Record<string, string> = {
  'light:ink-1': 'rgb(20, 20, 20)',
  'light:ink-2': 'rgb(200, 30, 30)',
  'light:hi-1': 'rgb(255, 220, 0)',
  'light:hi-2': 'rgb(120, 220, 120)',
  'dark:ink-1': 'rgb(240, 240, 240)',
  'dark:ink-2': 'rgb(255, 120, 120)',
  'dark:hi-1': 'rgb(150, 130, 0)',
  'dark:hi-2': 'rgb(40, 120, 40)',
};
// The other colour names as the real palettes have them, so each swatch in a test has its own colour.
for (const t of ['light', 'dark'] as const)
  for (const [k, v] of Object.entries(PALETTES[t]))
    if (/^(ink|hi)-/.test(k))
      COLORS[`${t}:${k}`] ??=
        `rgb(${[1, 3, 5].map((i) => Number.parseInt(v.slice(i, i + 2), 16)).join(', ')})`;

export function fakeHost(
  mount: HTMLElement,
  opts: { barHideMs?: number; state?: Partial<InkState>; strict?: boolean } = {},
): FakeHost {
  let s: InkState = {
    draw: false,
    tool: 'pen',
    color: 'ink-1',
    canUndo: false,
    canRedo: false,
    notes: 0,
    tray: 0,
    selected: [],
    theme: 'light',
    off: false,
    ...opts.state,
  };
  const subs = new Set<(s: InkState) => void>();
  const set = (p: Partial<InkState>) => {
    s = { ...s, ...p };
    for (const cb of subs) cb(s);
  };
  const p = () => vi.fn(() => Promise.resolve());
  const cmd = {
    setDraw: vi.fn((on: boolean) => set({ draw: on })),
    setTool: vi.fn((tool: InkState['tool']) => set({ tool })),
    // With a slot, the bar button keeps the colour, as the tools do (InkConfig.inks).
    setColor: vi.fn((color: InkColor, slot?: number) => {
      const inks = [...(s.inks ?? ['ink-1', 'ink-2', 'hi-1'])];
      if (slot !== undefined) inks[slot] = color;
      set(slot === undefined ? { color } : { color, inks });
    }),
    setWidth: vi.fn((_tool: StrokeTool, width: number) => set({ width })),
    setEraser: vi.fn((o: { mode?: EraserMode; size?: number }) =>
      set({
        ...(o.mode ? { eraserMode: o.mode } : {}),
        ...(o.size === undefined ? {} : { eraserSize: o.size }),
      }),
    ),
    undo: vi.fn(),
    redo: vi.fn(),
    place: vi.fn((id: string | null) => set({ placing: id ?? undefined })),
    deleteNotes: vi.fn(),
    joinSelected: vi.fn(),
    splitSelected: vi.fn(),
    clearSelection: vi.fn(() => set({ selected: [] })),
    clearPage: vi.fn(),
    exportImage: p(),
    exportMarkdown: p(),
    copyForChat: p(),
    copyForAgent: p(),
    print: vi.fn(),
    setSiteOff: vi.fn((off: boolean) => set({ off })),
    setTouchDraw: vi.fn(),
  };
  const host: FakeHost = {
    mount,
    state: () => s,
    subscribe: (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    cmd: cmd as FakeHost['cmd'],
    tray: () => host.items,
    cssColor: (c: InkColor, _t: StrokeTool) => COLORS[`${s.theme}:${c}`] ?? 'rgb(1, 2, 3)',
    barHideMs: opts.barHideMs ?? 60_000,
    set,
    items: [],
    subs,
  };
  // Tests drive the bar with events they make. Strict hosts take only real input, as a page does.
  if (!opts.strict) host.real = () => true;
  return host;
}

export function note(id: string, d = 'M0 0L100 0L100 50Z'): Note {
  return {
    id,
    createdAt: 1,
    updatedAt: 1,
    device: 'd',
    kind: 'ink',
    anchor: {
      type: 'text',
      quote: { exact: 'q', prefix: '', suffix: '' },
      path: { css: 'p', xpath: '/p' },
      pos: { start: 0, end: 1 },
      hash: 'h',
      place: 'on',
    },
    frame: { w: 100, h: 20, fontPx: 16, viewportW: 1000 },
    strokes: [{ id: `${id}-s`, t: 1, tool: 'pen', color: 'ink-1', w: 2, pts: [], d }],
  };
}
