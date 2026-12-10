/**
 * Ink on a frame's content (anchor/framed.ts). The host says what each frame shows (FrameContent):
 * its scroll and its theme. Ink over a frame takes the colours under it; ink over a frame whose
 * document scrolls is on that content: it follows the content's scroll at once, is cut to the
 * frame's box, follows the frame when the page's layout moves it, comes back on the same content
 * after a reload, waits hidden until the frame says where its content is, and goes to the tray
 * when the frame says nothing.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { closeAll, drawn, openViewer, type Rig, setPage, settle, until, wait } from '../app/testkit';
import { PALETTES } from '../render/theme';
import { memoryKV } from '../store/memory';
import type { FrameContent, FrameRef, Gesture, Held, HostHooks, KV, Note } from '../types';
import { majority } from './framed';

beforeAll(async () => {
  await page.viewport(1000, 800);
});
afterAll(async () => {
  await page.viewport(414, 896);
});
afterEach(() => {
  closeAll();
  document.body.innerHTML = '';
});

const ROWS = Array.from(
  { length: 60 },
  (_, i) => `<div style="height:40px">Row ${i + 1} of the list</div>`,
).join('');

/** A dark shell with an app in a frame, the app light (or dark) and taller than its frame. */
async function shell(o: { shell?: string; app?: string; frameBg?: string } = {}): Promise<HTMLIFrameElement> {
  setPage(
    `<style>body{margin:0;background:${o.shell ?? '#1f1f1e'};color:#eee}header{height:60px}` +
      `iframe{display:block;margin-left:200px;width:500px;height:400px;border:0;background:${o.frameBg ?? 'transparent'}}</style>` +
      `<header>Shell</header><main id="main"><iframe id="app"></iframe></main><p>Shell text below the app frame.</p>`,
  );
  const f = document.getElementById('app') as HTMLIFrameElement;
  const loaded = new Promise((r) => f.addEventListener('load', r, { once: true }));
  f.srcdoc = `<!doctype html><body style="margin:0;background:${o.app ?? '#f4f6fb'};font:16px sans-serif">${ROWS}</body>`;
  await loaded;
  return f;
}

/** A viewer whose host hands the frame chunk what frames say, and records what it asks. */
async function top(kv: KV): Promise<{ rig: Rig; said: () => (c: FrameContent) => void; asked: number[][] }> {
  let said: ((c: FrameContent) => void) | undefined;
  const asked: number[][] = [];
  const hooks: HostHooks = {
    onFrames(s) {
      said = s;
      return (q) => void asked.push(q);
    },
  };
  const rig = await openViewer(kv, { hooks });
  return { rig, said: () => said!, asked };
}

/** A pen stroke across a row of the app, in the top page's document space. */
function across(f: HTMLIFrameElement, row: number, scroll = 0, tool: Gesture['tool'] = 'pen'): Gesture {
  const r = f.getBoundingClientRect();
  const y = r.top + scrollY + row * 40 + 20 - scroll;
  const t = performance.now();
  const samples = Array.from({ length: 12 }, (_, i) => ({
    x: r.left + 40 + i * 20,
    y: y + (i % 2) * 6,
    p: 0.5,
    t: t + i * 8,
  }));
  return { tool, pointerType: 'pen', samples, t0: t, t1: t + 88 };
}

const app = (o: Partial<FrameContent> = {}): FrameContent => ({ q: [0], x: 0, y: 0, t: 'light', s: 1, ...o });

/** The colour a note's first stroke is painted with. */
function fill(rig: Rig, id: string): string {
  const p = rig.v!.layer.root.querySelector<SVGPathElement>(`g[data-note="${id}"] path`)!;
  return getComputedStyle(p).fill;
}
const rgb = (hex: string): string => {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`;
};

/** The box a note on a frame's content is cut to: the outer box of its part of the layer. */
function cut(rig: Rig, id: string): { r: DOMRect; overflow: string; visibility: string } | null {
  const g = rig.v!.layer.root.querySelector(`g[data-note="${id}"]`);
  const box = g?.closest('svg')?.parentElement;
  if (box?.localName !== 'div') return null;
  const cs = getComputedStyle(box);
  return { r: box.getBoundingClientRect(), overflow: cs.overflow, visibility: cs.visibility };
}

/** Writes across a row with the frame saying what it shows, as a frame's host does with each gesture. */
async function write(
  t: Awaited<ReturnType<typeof top>>,
  f: HTMLIFrameElement,
  row: number,
  c: FrameContent,
  tool: Gesture['tool'] = 'pen',
): Promise<string> {
  const cmd = await t.rig.cmd();
  await until(() => !!t.said(), 'the frame chunk');
  const n = t.rig.notes().length;
  t.said()(c);
  cmd.gesture!(across(f, row, c.y, tool));
  await until(() => t.rig.notes().length === n + 1, 'the note');
  await settle();
  return t.rig.notes()[n]!.id;
}

describe('ink on a frame content', () => {
  test('a dark shell with a light app: the ink takes the app colours, kept with the note', async () => {
    const f = await shell();
    const kv = memoryKV();
    const t = await top(kv);
    const id = await write(t, f, 5, app());
    expect(t.rig.v!.layer.theme()).toBe('dark');
    const note = t.rig.notes()[0]!;
    expect(note.anchor.box?.th).toBe('light');
    expect(note.strokes[0]!.color).toBe('ink-1');
    await until(() => fill(t.rig, id) === rgb(PALETTES.light['ink-1']), 'dark ink on the light app');
    // The bar's pen swatch shows both: the page's colour and the app's, one half each.
    const sw = t.rig.v!.layer.root.querySelector<HTMLElement>('.iu .sw')!;
    await until(() => sw.style.background.includes('gradient'), 'a swatch of both colours');
    expect(sw.style.background).toContain(rgb(PALETTES.dark['ink-1']));
    expect(sw.style.background).toContain(rgb(PALETTES.light['ink-1']));
  });

  test('a page whose frames are all of its own theme: the swatch shows one colour', async () => {
    const f = await shell({ shell: '#ffffff' });
    const t = await top(memoryKV());
    await write(t, f, 5, app());
    await settle();
    const sw = t.rig.v!.layer.root.querySelector<HTMLElement>('.iu .sw')!;
    expect(sw.style.background).toBe(rgb(PALETTES.light['ink-1']));
  });

  test('a light shell with a dark app: light ink, and the highlighter blends as on a dark page', async () => {
    const f = await shell({ shell: '#ffffff', app: '#16181d' });
    const t = await top(memoryKV());
    const id = await write(t, f, 5, app({ t: 'dark' }), 'hi');
    expect(t.rig.v!.layer.theme()).toBe('light');
    const p = t.rig.v!.layer.root.querySelector<SVGPathElement>(`g[data-note="${id}"] path`)!;
    await until(() => getComputedStyle(p).fill === rgb(PALETTES.dark['hi-1']), 'the dark highlighter colour');
    expect(getComputedStyle(p.closest('svg')!).mixBlendMode).toBe('screen');
  });

  test('a frame PageInk is not in: the frame element background decides, else the page theme', async () => {
    const f = await shell({ frameBg: '#ffffff' });
    const t = await top(memoryKV());
    const cmd = await t.rig.cmd();
    await until(() => !!t.said(), 'the frame chunk');
    cmd.gesture!(across(f, 5));
    await until(() => t.rig.notes().length === 1, 'the note');
    await settle();
    const n = t.rig.notes()[0]!;
    expect(n.anchor.box?.th).toBe('light');
    expect(n.anchor.box?.s).toBeUndefined();
    await until(() => fill(t.rig, n.id) === rgb(PALETTES.light['ink-1']), 'dark ink on the white frame');
    // No background on the frame element: nothing tells, so the page's theme stays.
    f.style.background = 'transparent';
    cmd.gesture!(across(f, 8));
    await until(() => t.rig.notes().length === 2, 'the second note');
    await settle();
    const m = t.rig.notes()[1]!;
    expect(m.anchor.box?.th).toBeUndefined();
    await until(() => fill(t.rig, m.id) === rgb(PALETTES.dark['ink-1']), 'the page colours');
  });

  test('follows the content as it scrolls, at once, cut to the frame box', async () => {
    const f = await shell();
    const t = await top(memoryKV());
    const id = await write(t, f, 5, app());
    expect(t.rig.notes()[0]!.anchor.box?.s).toEqual({ q: [], x: 0, y: 0 });
    // The frame is asked to say what it shows from now on.
    expect(t.asked).toEqual([[0]]);
    const d0 = drawn(t.rig, id)!;
    const fr = f.getBoundingClientRect();
    const c0 = cut(t.rig, id)!;
    expect(c0.overflow).toBe('hidden');
    expect(Math.abs(c0.r.left - fr.left) + Math.abs(c0.r.top - fr.top)).toBeLessThan(1);
    expect(Math.abs(c0.r.width - f.clientWidth) + Math.abs(c0.r.height - f.clientHeight)).toBeLessThan(1);
    // The frame says it scrolled 120 px: the ink moves with no pass.
    t.said()(app({ y: 120 }));
    const d1 = drawn(t.rig, id)!;
    expect(Math.round(d0.y - d1.y)).toBe(120);
    // Placed again for the tools once the scroll stops.
    const y0 = t.rig.placed(id)!.origin.y;
    await wait(250);
    await settle();
    expect(Math.round(y0 - t.rig.placed(id)!.origin.y)).toBe(120);
    // Scrolled out of the frame: the box still cuts it there.
    t.said()(app({ y: 400 }));
    expect(drawn(t.rig, id)!.y + drawn(t.rig, id)!.h).toBeLessThan(fr.top + scrollY);
    expect(cut(t.rig, id)!.overflow).toBe('hidden');
  });

  test('follows the frame when the page layout moves or widens it', async () => {
    const f = await shell();
    const t = await top(memoryKV());
    const id = await write(t, f, 5, app());
    const d0 = drawn(t.rig, id)!;
    f.style.marginLeft = '60px';
    f.style.width = '700px';
    await until(() => Math.abs(drawn(t.rig, id)!.x - (d0.x - 140)) < 1, 'with the frame');
    expect(Math.abs(cut(t.rig, id)!.r.width - 700)).toBeLessThan(1);
  });

  test('after a reload: hidden until the frame says its scroll, then on the same content', async () => {
    const f = await shell();
    const kv = memoryKV();
    const t = await top(kv);
    // Written with the app scrolled 400 px: row 15 then sits at the top of the frame.
    const id = await write(t, f, 15, app({ y: 400 }));
    expect(t.rig.notes()[0]!.anchor.box?.s).toEqual({ q: [], x: 0, y: 400 });
    closeAll();
    const t2 = await top(kv);
    await t2.rig.viewer.ready;
    await t2.rig.cmd();
    await until(() => t2.asked.length > 0, 'the frame asked');
    expect(t2.rig.viewer.state().tray).toBe(0);
    expect(cut(t2.rig, id)?.visibility).toBe('hidden');
    // The app came back at the top: row 15 is 400 px lower than when written.
    t2.said()(app({ y: 0 }));
    await until(() => cut(t2.rig, id)?.visibility === 'visible', 'shown');
    const fr = f.getBoundingClientRect();
    const d = drawn(t2.rig, id)!;
    const rowTop = fr.top + scrollY + 15 * 40;
    expect(Math.abs(d.y + d.h / 2 - (rowTop + 23))).toBeLessThan(8);
  });

  test('a frame that says nothing: the note goes to the tray, never shown at a guess', async () => {
    const f = await shell();
    const kv = memoryKV();
    const t = await top(kv);
    const id = await write(t, f, 5, app({ y: 100 }));
    closeAll();
    void f;
    const t2 = await top(kv);
    await t2.rig.viewer.ready;
    await t2.rig.cmd();
    await until(() => t2.asked.length > 0, 'the frame asked');
    expect(cut(t2.rig, id)?.visibility).toBe('hidden');
    await until(() => t2.rig.viewer.state().tray === 1, 'in the tray', 4000);
    // It says something later: the note is back on its content.
    t2.said()(app({ y: 100 }));
    await until(() => t2.rig.viewer.state().tray === 0 && cut(t2.rig, id)?.visibility === 'visible', 'back');
  });

  test('a note that reaches from the page onto the frame stays with the page, never cut to the frame', async () => {
    const f = await shell();
    const t = await top(memoryKV());
    const cmd = await t.rig.cmd();
    await until(() => !!t.said(), 'the frame chunk');
    t.said()(app());
    const r = f.getBoundingClientRect();
    const tt = performance.now();
    // From the shell, left of the frame, to 70 px into it: under half of the ink is over it.
    const samples = Array.from({ length: 14 }, (_, i) => ({
      x: r.left - 110 + i * 14,
      y: r.top + scrollY + 120 + (i % 2) * 8,
      p: 0.5,
      t: tt + i * 8,
    }));
    cmd.gesture!({ tool: 'pen', pointerType: 'pen', samples, t0: tt, t1: tt + 104 });
    await until(() => t.rig.notes().length === 1, 'the note');
    await settle();
    const n = t.rig.notes()[0]!;
    expect(n.anchor.box?.s).toBeUndefined();
    expect(cut(t.rig, n.id)?.overflow ?? 'visible').toBe('visible');
  });

  test('a frame whose document does not scroll: placed as before, in the colours under it', async () => {
    const f = await shell();
    const t = await top(memoryKV());
    const id = await write(t, f, 2, app({ s: undefined }));
    const n = t.rig.notes()[0]!;
    expect(n.anchor.box?.s).toBeUndefined();
    expect(n.anchor.box?.th).toBe('light');
    expect(t.asked).toEqual([]);
    await until(() => fill(t.rig, id) === rgb(PALETTES.light['ink-1']), 'dark ink on the light app');
    // Not cut to the frame: ink over a frame that does not scroll may reach past it, as before.
    expect(cut(t.rig, id)?.overflow ?? 'visible').toBe('visible');
  });
});

/** A viewer whose host also takes the ink the frame chunk gives a frame to draw (HostHooks.onHold). */
async function held(kv: KV) {
  let said: ((c: FrameContent) => void) | undefined;
  const given: { q: number[]; d: Held }[] = [];
  const hooks: HostHooks = {
    onFrames(s) {
      said = s;
      return () => {};
    },
    onHold: (q, d) => void given.push({ q, d }),
  };
  const rig = await openViewer(kv, { hooks });
  return { rig, said: () => said!, asked: [] as number[][], given };
}

/** Whether the top page shows its own drawing of a note. */
const shown = (rig: Rig, id: string): boolean =>
  [...rig.v!.layer.root.querySelectorAll<SVGGElement>(`g[data-note="${id}"]`)].some(
    (g) => getComputedStyle(g).visibility !== 'hidden' && g.querySelector('path'),
  );

describe('ink a frame draws on its own content', () => {
  test('the frame gets the ink in its document space; the page hides its own once the frame shows it', async () => {
    const f = await shell();
    const t = await held(memoryKV());
    // Written with the app scrolled 80 px, over row 5 of the frame's screen.
    const id = await write(t, f, 5, app({ y: 80 }));
    t.said()(app({ y: 80 }));
    await until(() => t.given.some((x) => x.d.g.length > 0), 'ink given to the frame');
    const last = t.given.at(-1)!;
    expect(last.q).toEqual([0]);
    const [k, tf, ...ps] = last.d.g[0]!;
    expect(k).toBe(0);
    expect(ps[0]![0]).toBe(PALETTES.light['ink-1']);
    // Its place in the frame's document: the page's drawing less the frame's content box, plus the scroll.
    const m = /translate\(([-\d.]+)[ ,]+([-\d.]+)\)/.exec(tf)!;
    const fr = f.getBoundingClientRect();
    const p = t.rig.placed(id)!.origin;
    expect(Math.abs(Number(m[1]) - (p.x - fr.left - scrollX))).toBeLessThan(1);
    expect(Math.abs(Number(m[2]) - (p.y - fr.top - scrollY + 80))).toBeLessThan(1);
    expect(shown(t.rig, id)).toBe(true);
    // The frame says it shows that version: drawn once, by the frame.
    t.said()(app({ y: 80, h: last.d.v }));
    expect(shown(t.rig, id)).toBe(false);
    // An older version, or a new document that holds none: the page draws it again.
    t.said()(app({ y: 80 }));
    expect(shown(t.rig, id)).toBe(true);
  });

  test('while a note is selected the page draws it and the frame holds nothing', async () => {
    const f = await shell();
    const t = await held(memoryKV());
    const id = await write(t, f, 5, app());
    t.said()(app());
    await until(() => t.given.some((x) => x.d.g.length > 0), 'ink given to the frame');
    t.said()(app({ h: t.given.at(-1)!.d.v }));
    expect(shown(t.rig, id)).toBe(false);
    t.rig.v!.layer.setSelected([id]);
    await until(() => t.given.at(-1)!.d.g.length === 0, 'nothing held while selected');
    expect(shown(t.rig, id)).toBe(true);
    t.said()(app({ h: t.given.at(-1)!.d.v }));
    expect(shown(t.rig, id)).toBe(true);
    t.rig.v!.layer.setSelected([]);
    await until(() => t.given.at(-1)!.d.g.length > 0, 'held again');
  });

  test('the viewer stops (ink off for the site): the frame lets go of the ink', async () => {
    const f = await shell();
    const t = await held(memoryKV());
    await write(t, f, 5, app());
    t.said()(app());
    await until(() => t.given.some((x) => x.d.g.length > 0), 'ink given to the frame');
    const n = t.given.length;
    closeAll();
    await until(() => t.given.length > n && t.given.at(-1)!.d.g.length === 0, 'nothing held');
  });

  test('a picture of the page keeps a note the frame draws', async () => {
    const f = await shell();
    const t = await held(memoryKV());
    const id = await write(t, f, 5, app());
    t.said()(app());
    await until(() => t.given.some((x) => x.d.g.length > 0), 'ink given to the frame');
    t.said()(app({ h: t.given.at(-1)!.d.v }));
    expect(shown(t.rig, id)).toBe(false);
    const d = t.rig.notes()[0]!.strokes[0]!.d;
    const svg = t.rig.v!.layer.toSVG({ x: 0, y: 0, w: 2000, h: 2000 });
    expect(svg).toContain(d.slice(0, 20));
  });

  test('a note erased: the frame is given no ink for it', async () => {
    const f = await shell();
    const t = await held(memoryKV());
    const id = await write(t, f, 5, app());
    t.said()(app());
    await until(() => t.given.some((x) => x.d.g.length > 0), 'ink given to the frame');
    const cmd = await t.rig.cmd();
    cmd.gesture!(across(f, 5, 0, 'eraser'));
    await until(() => !t.rig.notes().some((n) => n.id === id), 'erased');
    await until(() => t.given.at(-1)!.d.g.length === 0, 'no ink held');
  });
});

/** A stroke 220 px wide across row 5 of the frame, starting `before` px left of the frame's edge. */
function from(f: HTMLIFrameElement, before: number): Gesture {
  const r = f.getBoundingClientRect();
  const y = r.top + scrollY + 5 * 40 + 20;
  const t = performance.now();
  const samples = Array.from({ length: 12 }, (_, i) => ({
    x: r.left - before + i * 20,
    y: y + (i % 2) * 6,
    p: 0.5,
    t: t + i * 8,
  }));
  return { tool: 'pen', pointerType: 'pen', samples, t0: t, t1: t + 88 };
}

async function writeG(t: Awaited<ReturnType<typeof top>>, g: Gesture, c: FrameContent) {
  const cmd = await t.rig.cmd();
  await until(() => !!t.said(), 'the frame chunk');
  const n = t.rig.notes().length;
  t.said()(c);
  cmd.gesture!(g);
  await until(() => t.rig.notes().length === n + 1, 'the note');
  await settle();
  return t.rig.notes()[n]!;
}

describe('one theme for a note, by vote of what is painted under it', () => {
  test('all over a dark app: the dark theme (light ink)', async () => {
    const f = await shell({ shell: '#ffffff', app: '#16181d' });
    const t = await top(memoryKV());
    const n = await writeG(t, from(f, -40), app({ t: 'dark' }));
    expect(n.anchor.box?.th).toBe('dark');
  });

  test('all over a light app: the light theme (dark ink)', async () => {
    const f = await shell();
    const t = await top(memoryKV());
    const n = await writeG(t, from(f, -40), app());
    expect(n.anchor.box?.th).toBe('light');
  });

  test('60 % over a dark app and 40 % over the white page: the dark theme', async () => {
    const f = await shell({ shell: '#ffffff', app: '#16181d' });
    const t = await top(memoryKV());
    const n = await writeG(t, from(f, 88), app({ t: 'dark' }));
    expect(n.anchor.box?.th ?? 'light').toBe('dark');
  });

  test('a loop that starts on a dark app, 60 % over the white page: dark ink, seen on the page', async () => {
    const f = await shell({ shell: '#ffffff', app: '#16181d' });
    const t = await top(memoryKV());
    const n = await writeG(t, from(f, 132), app({ t: 'dark' }));
    expect(n.anchor.box?.th ?? 'light').toBe('light');
    await until(() => fill(t.rig, n.id) === rgb(PALETTES.light['ink-1']), 'dark ink');
  });

  test('a tie goes to the page theme', () => {
    expect(majority(20, 20, 'dark')).toBe('dark');
    expect(majority(20, 20, 'light')).toBe('light');
    expect(majority(24, 25, 'light')).toBe('dark');
    expect(majority(25, 24, 'dark')).toBe('light');
  });

  test('a frame with no background over a white page, its app light: dark ink', async () => {
    const f = await shell({ shell: '#ffffff', frameBg: 'transparent' });
    const t = await top(memoryKV());
    const n = await writeG(t, from(f, -40), app());
    expect(n.anchor.box?.th).toBe('light');
  });

  test('a frame with no background over a dark shell, its app on a white box: still dark ink on the app', async () => {
    const f = await shell({ frameBg: 'transparent' });
    const t = await top(memoryKV());
    const n = await writeG(t, from(f, -40), app());
    expect(n.anchor.box?.th).toBe('light');
    await until(() => fill(t.rig, n.id) === rgb(PALETTES.light['ink-1']), 'dark ink on the white app');
  });
});

describe('ink in an element that scrolls inside a frame', () => {
  test('the note keeps the scroller with its content place, only the frame draws it, and it is given to the frame by scroller', async () => {
    const f = await shell();
    const t = await held(memoryKV());
    const e = '0,50,0,80,#list';
    // The frame's document does not scroll; a list in it does, under the stroke.
    const id = await write(t, f, 5, app({ s: undefined, e }));
    expect(t.rig.notes()[0]!.anchor.box?.s).toEqual({ q: [], x: 0, y: 0, e });
    t.said()(app({ s: undefined }));
    await until(() => t.given.some((x) => x.d.e === e && x.d.g.length > 0), 'ink given for the list');
    // The page cannot follow the list's scroll: it never shows its own drawing of the note.
    expect(shown(t.rig, id)).toBe(false);
  });

  test('a stroke less than half over the frame stays with the page, scroller or not', async () => {
    const f = await shell();
    const t = await top(memoryKV());
    const n = await writeG(t, from(f, 132), app({ s: undefined, e: '0,50,0,80,#list' }));
    expect(n.anchor.box?.s).toBeUndefined();
  });
});

describe('ads and players are not app frames', () => {
  test('a frame in a fixed box (a floating player, a bar): its ink is never put on its content', async () => {
    const f = await shell();
    const box = document.createElement('div');
    box.style.cssText = 'position:fixed;right:0;bottom:0;width:500px;height:400px';
    f.style.marginLeft = '0';
    box.append(f);
    document.body.append(box);
    await new Promise((r) => f.addEventListener('load', r, { once: true }));
    const t = await top(memoryKV());
    const n = await writeG(t, from(f, -40), app());
    expect(n.anchor.box?.s).toBeUndefined();
  });
});

/** What a frame says its ink is on (FrameRef): an anchor in its own document. Made up here. */
const REF: FrameRef = {
  a: {
    type: 'text',
    quote: { exact: 'plum trees', prefix: 'The ', suffix: ' along the north wall' },
    path: { css: '#a1', xpath: '/html/body/p[1]' },
    pos: { start: 4, end: 14 },
    hash: 'h1',
    place: 'on',
  },
  f: { w: 80, h: 22, fontPx: 16, viewportW: 500 },
  x: 16,
  y: 210,
};

/** Whether the page draws a note so it can be seen: drawn and not cut to nothing or hidden. */
const seen = (rig: Rig, id: string): boolean =>
  !rig.v!.placer.hidden?.().some((n) => n.id === id) && !!rig.v!.placer.get(id) && shown(rig, id);

describe('a note on one view of an app frame', () => {
  test('the note keeps what the frame says the ink is on, and shows only while the frame finds it', async () => {
    const f = await shell();
    const t = await held(memoryKV());
    const id = await write(t, f, 5, app({ r: REF }));
    expect(t.rig.notes()[0]!.anchor.box?.s).toEqual({ q: [], x: 0, y: 0, r: REF });
    const y0 = t.rig.placed(id)!.origin.y;
    // The frame places it where it was written.
    t.said()(app({ p: { [id]: [0, 0, 1] } }));
    await until(() => seen(t.rig, id), 'shown');
    // The app shows another view: the frame no longer finds it. Hidden on the page too, and not moved.
    t.said()(app({ p: { [id]: 0 } }));
    await until(() => !seen(t.rig, id), 'hidden');
    await settle();
    expect(t.rig.viewer.state().tray).toBe(0);
    // The frame is still given its ink, with what it is on and where it was written, to show it again.
    await until(() => t.given.at(-1)?.d.n?.[id] !== undefined, 'given');
    const last = t.given.at(-1)!.d;
    expect(last.i).toEqual([id]);
    // `w`: where the note's origin was in the frame's document when written.
    const fr = f.getBoundingClientRect();
    const w = last.n![id]!.w;
    expect(last.n![id]).toEqual({ r: REF, th: 'light', w });
    expect(Math.abs(w[1] - (y0 - fr.top - scrollY))).toBeLessThan(1);
    // Back, 40 px lower in the frame's document: the page places it there.
    t.said()(app({ p: { [id]: [0, 40, 1] } }));
    await until(() => seen(t.rig, id), 'shown again');
    expect(Math.round(t.rig.placed(id)!.origin.y - y0)).toBe(40);
  });

  test('ink the page writes itself on the content (a join, a split, a move) is on what the nearest shown note is on', async () => {
    const f = await shell();
    const t = await held(memoryKV());
    const a = await write(t, f, 5, app({ r: REF }));
    // The frame shows the first note 20 px lower than written.
    t.said()(app({ p: { [a]: [0, 20, 1] } }));
    await until(() => seen(t.rig, a), 'shown');
    // Ink with no reference from the frame, as the page writes for a join: the frame says only
    // what it shows. Before, such a note had no reference and stayed hidden on every view.
    // Apart in time and place, so it is a note of its own.
    await wait(1700);
    const b = await write(t, f, 9, app({ p: { [a]: [0, 20, 1] } }));
    const r = t.rig.notes().find((n) => n.id === b)!.anchor.box?.s?.r;
    expect(r).toEqual({ ...REF, x: REF.x, y: REF.y + 20 });
    t.said()(app({ p: { [a]: [0, 20, 1], [b]: [0, 0, 1] } }));
    await until(() => seen(t.rig, b), 'the new note shown');
  });

  test('while a note is selected the frame still knows it, finds it, and the page keeps showing it', async () => {
    const f = await shell();
    const t = await held(memoryKV());
    const id = await write(t, f, 5, app({ r: REF }));
    t.said()(app({ p: { [id]: [0, 0, 1] } }));
    await until(() => seen(t.rig, id), 'shown');
    t.rig.v!.layer.setSelected([id]);
    // The frame draws none of it while it is selected, and is still told what it is on. Before,
    // it was told nothing, said nothing of it, and the page hid the selected note.
    await until(() => t.given.at(-1)!.d.g.length === 0, 'nothing drawn by the frame');
    expect(t.given.at(-1)!.d.n?.[id]?.r).toEqual(REF);
    t.said()(app({ p: { [id]: [0, 0, 1] } }));
    await settle();
    expect(seen(t.rig, id)).toBe(true);
  });

  test('after a reload: nothing shown at its old place until the frame finds it', async () => {
    const f = await shell();
    const kv = memoryKV();
    const t = await top(kv);
    const id = await write(t, f, 5, app({ r: REF }));
    closeAll();
    const t2 = await held(kv);
    await t2.rig.viewer.ready;
    await t2.rig.cmd();
    // The frame says where its content is, and that it places notes, none found yet.
    await until(() => !!t2.said(), 'the frame chunk');
    t2.said()(app({ p: {} }));
    await settle();
    await wait(100);
    expect(seen(t2.rig, id)).toBe(false);
    expect(t2.rig.viewer.state().tray).toBe(0);
    t2.said()(app({ p: { [id]: [0, 0, 1] } }));
    await until(() => seen(t2.rig, id), 'found');
  });

  test('a note written before references gets the ones the frame made, kept in the record', async () => {
    const f = await shell();
    const t = await held(memoryKV());
    const id = await write(t, f, 5, app());
    expect(t.rig.notes()[0]!.anchor.box?.s?.r).toBeUndefined();
    t.said()(app({ p: { [id]: [0, 0, 1] }, n: { [id]: REF } }));
    await until(() => t.rig.notes()[0]!.anchor.box?.s?.r !== undefined, 'kept');
    expect(t.rig.notes()[0]!.anchor.box?.s).toEqual({ q: [], x: 0, y: 0, r: REF });
    // A reference that is not one is left out.
    const bad = { ...REF, a: { ...REF.a, type: 'nothing' } } as unknown as FrameRef;
    const id2 = await write(t, f, 8, app());
    t.said()(app({ p: { [id2]: [0, 0, 1] }, n: { [id2]: bad } }));
    await settle();
    expect(t.rig.notes().find((n) => n.id === id2)!.anchor.box?.s?.r).toBeUndefined();
  });

  test('a frame that cannot place notes by what they are on: as before, at the place written', async () => {
    const f = await shell();
    const t = await held(memoryKV());
    const id = await write(t, f, 5, app({ r: REF }));
    t.said()(app());
    await until(() => seen(t.rig, id), 'shown as written');
  });
  test('an old note is laid on a view once, as one step the bar undoes; then it waits in the tray and is never laid again, also after a reload', async () => {
    const f = await shell();
    const kv = memoryKV();
    // Written in an earlier visit, before references: offset only.
    const t0 = await top(kv);
    const id = await write(t0, f, 5, app());
    closeAll();
    const t = await held(kv);
    // Without the bar's tools there is no undo: the frame may show it there, the page keeps nothing.
    await t.rig.viewer.ready;
    await until(() => !!t.said(), 'the frame chunk');
    t.said()(app({ p: { [id]: [0, 0, 1] }, n: { [id]: REF } }));
    await settle();
    const rec = () => (t.rig.viewer as unknown as { record(): { notes: Note[] } }).record().notes[0]!;
    expect(rec().anchor.box?.s?.r).toBeUndefined();
    const cmd = await t.rig.cmd();
    // The frame is told the scroll it was written at, as its box has the size it had then.
    t.said()(app({ p: {} }));
    await until(() => t.given.at(-1)?.d.n?.[id] !== undefined, 'given');
    expect(t.given.at(-1)!.d.n![id]!.s).toEqual([0, 0]);
    // The frame lays it on the view it shows: kept, as one step.
    t.said()(app({ p: { [id]: [0, 0, 1] }, n: { [id]: REF } }));
    await until(() => t.rig.notes()[0]!.anchor.box?.s?.r !== undefined, 'kept');
    expect(t.rig.viewer.state().canUndo).toBe(true);
    // Undo takes it off that view, ink kept: it waits in the tray, and is no longer given to the frame.
    cmd.undo();
    await until(() => t.rig.notes()[0]?.anchor.box?.s?.h === 1, 'sent back');
    expect(t.rig.notes()).toHaveLength(1);
    expect(t.rig.notes()[0]!.strokes.length).toBeGreaterThan(0);
    expect(t.rig.notes()[0]!.anchor.box?.s?.r).toBeUndefined();
    await until(() => t.rig.viewer.state().tray === 1, 'in the tray');
    // The frame offers its references again: never taken.
    t.said()(app({ p: { [id]: [0, 0, 1] }, n: { [id]: REF } }));
    await settle();
    await wait(100);
    expect(t.rig.notes()[0]!.anchor.box?.s?.r).toBeUndefined();
    expect(t.given.at(-1)?.d.n?.[id]).toBeUndefined();
    // Redo lays it back on that view.
    cmd.redo();
    await until(() => t.rig.notes()[0]!.anchor.box?.s?.r !== undefined, 'redone');
    cmd.undo();
    await until(
      () => t.rig.notes()[0]!.anchor.box?.s?.h === 1 && !t.rig.notes()[0]!.anchor.box?.s?.r,
      'undone',
    );
    await settle();
    closeAll();
    // After a reload: still in the tray, and not laid on the view that shows.
    const t2 = await held(kv);
    await t2.rig.cmd();
    await until(() => !!t2.said(), 'the frame chunk');
    t2.said()(app({ p: { [id]: [0, 0, 1] }, n: { [id]: REF } }));
    await settle();
    await wait(100);
    expect(t2.rig.notes()[0]!.anchor.box?.s?.r).toBeUndefined();
    await until(() => t2.rig.viewer.state().tray === 1, 'in the tray after a reload');
  });
});
