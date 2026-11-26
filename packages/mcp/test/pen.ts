/**
 * Draw in the server's own browser window, as the person would: real pen input through the
 * debugging protocol, the same events as the extension's e2e kit
 * (packages/extension/e2e/fixtures.ts, `stroke`). Tests run the server in process and draw
 * through its own link (penOn). The launcher for trials with a real coding agent
 * (test/port-server.ts) gives its browser a debugging port, and connectPen draws through that.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LAYER_TAG } from 'pageink-core/brand';
import { type BrowserContext, chromium, type Page } from 'playwright-core';
import type { ChromiumLink } from '../src/browser';

export type Pt = { x: number; y: number };
export type Box = { x: number; y: number; w: number; h: number };

/** The debugging port the server's browser wrote into its profile. */
function portOf(profileRoot: string): number {
  const home = join(profileRoot, 'pageink-mcp');
  for (const d of readdirSync(home)) {
    try {
      const [port] = readFileSync(join(home, d, 'DevToolsActivePort'), 'utf8').split('\n');
      if (port && Number(port) > 0) return Number(port);
    } catch {
      // Not the profile folder, or not written yet.
    }
  }
  throw new Error('The server’s browser has no debugging port. Start it with test/port-server.ts.');
}

export interface Pen {
  /** The browser contexts the pen reaches. */
  contexts(): BrowserContext[];
  /** The server's tab: the one page that shows `url`. */
  page(url: string): Promise<Page>;
  close(): Promise<void>;
}

/** A pen in the window of a link that runs in this process: it uses the link's own tab. */
export function penOn(link: ChromiumLink): Pen {
  const inner = link as unknown as { page: Page | null; ctx: BrowserContext | null };
  return {
    contexts: () => (inner.ctx ? [inner.ctx] : []),
    async page(url) {
      for (let i = 0; i < 100; i++) {
        const p = inner.page;
        if (p?.url().startsWith(url)) return p;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(`no tab shows ${url}`);
    },
    close: async () => {},
  };
}

/** A pen in the window of test/port-server.ts, over its debugging port. Trials only. */
export async function connectPen(profileRoot: string): Promise<Pen> {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${portOf(profileRoot)}`);
  return {
    contexts: () => browser.contexts(),
    async page(url) {
      for (let i = 0; i < 100; i++) {
        const p = browser
          .contexts()
          .flatMap((c) => c.pages())
          .find((x) => x.url().startsWith(url));
        if (p) return p;
        await new Promise((r) => setTimeout(r, 100));
      }
      throw new Error(`no tab shows ${url}`);
    },
    // Only this connection closes: the server's browser stays.
    close: () => browser.close(),
  };
}

/** The input clock, as in the e2e kit: strokes keep the gaps they were given. */
let lastInput = 0;
const STEP_MS = 4;
function stamp(gap = Number.POSITIVE_INFINITY): number {
  const now = Date.now();
  lastInput = lastInput ? Math.min(now, lastInput + gap) : now;
  return lastInput / 1000;
}

export function line(a: Pt, b: Pt, step = 4): Pt[] {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / step));
  return Array.from({ length: n + 1 }, (_, i) => ({
    x: a.x + ((b.x - a.x) * i) / n,
    y: a.y + ((b.y - a.y) * i) / n,
  }));
}

export function ring(c: Pt, rx: number, ry: number, n = 28): Pt[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return { x: c.x + Math.cos(a) * rx, y: c.y + Math.sin(a) * ry };
  });
}

/**
 * Handwriting: the word "blue" as four quick strokes, in a box `h` px tall from `at`. Each
 * stroke follows the one before within the time the page joins into one note.
 */
export function blue(at: Pt, h = 26): Pt[][] {
  const u = h / 2;
  const p = (x: number, y: number): Pt => ({ x: at.x + x * u, y: at.y + y * u });
  const curve = (pts: [number, number][]) =>
    pts.flatMap(([x, y], i) => (i ? line(p(...pts[i - 1]!), p(x, y), 3) : [p(x, y)]));
  return [
    // b
    curve([
      [0, 0],
      [0, 2],
      [0.2, 1.4],
      [0.6, 1.2],
      [0.9, 1.5],
      [0.7, 1.95],
      [0.2, 2],
    ]),
    // l
    curve([
      [1.3, 0],
      [1.3, 2],
    ]),
    // u
    curve([
      [1.7, 1],
      [1.7, 1.8],
      [2.0, 2],
      [2.4, 1.8],
      [2.4, 1],
      [2.4, 2],
    ]),
    // e
    curve([
      [2.8, 1.5],
      [3.5, 1.5],
      [3.4, 1.1],
      [3.1, 1.0],
      [2.8, 1.3],
      [2.85, 1.85],
      [3.2, 2],
      [3.5, 1.85],
    ]),
  ];
}

/** One pen stroke along the points. `after` starts it that many ms after the last input. */
export async function stroke(page: Page, pts: Pt[], o: { after?: number } = {}): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const base = { button: 'left', clickCount: 1, pointerType: 'pen', force: 0.5, modifiers: 0 };
  const send = (type: string, p: Pt, buttons: number, timestamp: number) =>
    cdp.send('Input.dispatchMouseEvent', { ...base, type, x: p.x, y: p.y, buttons, timestamp } as never);
  const first = pts[0]!;
  await send('mouseMoved', first, 0, stamp(o.after));
  await send('mousePressed', first, 1, stamp(STEP_MS));
  for (const p of pts.slice(1)) await send('mouseMoved', p, 1, stamp(STEP_MS));
  await send('mouseReleased', pts[pts.length - 1]!, 0, stamp(STEP_MS));
  await cdp.detach();
}

/** Several strokes written as one: each starts 120 ms after the one before ends. */
export async function strokes(page: Page, list: Pt[][]): Promise<void> {
  for (const [i, s] of list.entries()) await stroke(page, s, i ? { after: 120 } : {});
}

export async function boxOf(page: Page, selector: string): Promise<Box> {
  const b = await page.locator(selector).first().boundingBox();
  if (!b) throw new Error(`no box for ${selector}`);
  return { x: b.x, y: b.y, w: b.width, h: b.height };
}

export const centre = (b: Box): Pt => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

/** Run a function on the ink layer's closed shadow root, which only the debugging protocol reaches. */
export async function inLayer<R>(page: Page, fn: string): Promise<R | null> {
  const cdp = await page.context().newCDPSession(page);
  try {
    type Node = { nodeName: string; backendNodeId: number; children?: Node[]; shadowRoots?: Node[] };
    const { root } = (await cdp.send('DOM.getDocument', { depth: -1, pierce: true })) as { root: Node };
    const find = (n: Node): Node | null => {
      if (n.nodeName === LAYER_TAG.toUpperCase() && n.shadowRoots?.length) return n;
      for (const c of [...(n.children ?? []), ...(n.shadowRoots ?? [])]) {
        const f = find(c);
        if (f) return f;
      }
      return null;
    };
    const sr = find(root)?.shadowRoots?.[0];
    if (!sr) return null;
    const { object } = (await cdp.send('DOM.resolveNode', { backendNodeId: sr.backendNodeId })) as {
      object: { objectId: string };
    };
    const r = (await cdp.send('Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration: `function(){ return (${fn})(this); }`,
      returnByValue: true,
    })) as { result: { value: R } };
    return r.result.value;
  } finally {
    await cdp.detach().catch(() => {});
  }
}

/** Click a button of the bar with the mouse, as the person would. Wakes the bar first when it hid. */
export async function barClick(page: Page, label: string): Promise<void> {
  const at = (sel: string) =>
    inLayer<Pt | null>(
      page,
      `(root) => { const el = [...root.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.getClientRects().length > 0); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }`,
    );
  if (await inLayer<boolean>(page, '(root) => !!root.querySelector(".iu.hid")')) {
    const h = await at('.iu button.hdl');
    if (h) await page.mouse.click(h.x, h.y);
  }
  const p = await at(`.iu button[aria-label=${JSON.stringify(label)}]`);
  if (!p) throw new Error(`no bar button ${label}`);
  await page.mouse.click(p.x, p.y);
}

/** Notes the layer shows now. */
export function shownNotes(page: Page): Promise<number> {
  return inLayer<number>(
    page,
    '(root) => new Set([...root.querySelectorAll("[data-note]")].map((e) => e.getAttribute("data-note"))).size',
  ).then((n) => n ?? 0);
}

/** Set keys in the extension's own storage, as its options page or the person's choice would. */
export async function setStorage(pen: Pen, items: Record<string, unknown>): Promise<void> {
  const sw = pen
    .contexts()
    .flatMap((c) => c.serviceWorkers())
    .find((w) => w.url().startsWith('chrome-extension://'));
  if (!sw) throw new Error('no extension service worker');
  type Local = { storage: { local: { set(i: Record<string, unknown>): Promise<void> } } };
  await sw.evaluate((i) => (globalThis as unknown as { chrome: Local }).chrome.storage.local.set(i), items);
}
