/**
 * A lasso selection moved on a page that shows an app in a frame of another site, as the owner
 * does on an iPad. The note is on the app's content, the lasso is drawn inside the frame, and the
 * press that moves it lands inside the frame. Every animation frame of the move is recorded in the
 * top page and in the frame: the ink is under the pen within 1 px and at most a frame late, it is
 * not cut by the frame's box, no line is drawn in either document, and the frame shows no copy of
 * it at the old place. The drop is where the last frame showed it, the note is saved once, one Undo
 * takes it back, and after a reload it is where it was dropped and goes with the app's scroll.
 *
 * Also: out of the frame onto the page's own words (it becomes a note on those words), from the
 * page into the frame (it becomes a note on the app's content), and a selection of a note on the
 * app and a note on the page at once.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Frame, Page } from '@playwright/test';
import {
  barClick,
  expect,
  type InkNote,
  inLayer,
  type Pt,
  readStorage,
  ring,
  stroke,
  stubDone,
  test,
} from './fixtures';

const ROWS = Array.from(
  { length: 40 },
  (_, i) => `<div class="row" id="r${i + 1}">Row ${i + 1} of the app list, item ${i + 1}</div>`,
).join('');
const APP = `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;font:16px/1.4 sans-serif;background:#f4f6fb;color:#222}
.row{height:40px;line-height:40px;padding:0 12px;border-bottom:1px solid #ddd}
</style></head><body>${ROWS}</body></html>`;
/** The shell: the page's own words above and under the app frame. */
const SHELL = (
  b: string,
) => `<!doctype html><html><head><meta charset="utf-8"><title>Shell with an app</title><style>
body{margin:0;padding-top:40px;font:17px/1.5 Georgia,serif;color:#222;background:#fff}
p{margin:0;padding:8px 20px;height:28px}
iframe{display:block;border:0;width:760px;height:440px;margin:0 20px}
</style></head><body>
<p id="t1">The page's own words, one: a line above the app to write on.</p>
<p id="t2">The page's own words, two: a second line above the app.</p>
<iframe id="app" title="app frame" sandbox="allow-scripts allow-same-origin" src="${b}/app.html"></iframe>
<p id="t3">The page's own words, three: a line under the app.</p>
</body></html>`;

function serve(body: () => string): Promise<Server> {
  const s = createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(body());
  });
  return new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(s)));
}

test.use({ build: 'bench' });

let shell: Server;
let appSrv: Server;
let A = '';
let B = '';
test.beforeAll(async () => {
  appSrv = await serve(() => APP);
  B = `http://127.0.0.1:${(appSrv.address() as AddressInfo).port}`;
  shell = await serve(() => SHELL(B));
  A = `http://localhost:${(shell.address() as AddressInfo).port}`;
});
test.afterAll(() => {
  shell?.close();
  appSrv?.close();
});

async function appFrame(page: Page): Promise<Frame> {
  let f: Frame | null = null;
  await expect
    .poll(async () => {
      f = page.frames().find((x) => x !== page.mainFrame() && x.url().startsWith(B)) ?? null;
      return !!f && (await f.evaluate(() => !!document.getElementById('r1')).catch(() => false));
    })
    .toBe(true);
  return f!;
}

const notesOf = async (ext: Page, top: string): Promise<InkNote[]> => {
  const all = await readStorage(ext);
  const out: InkNote[] = [];
  for (const v of Object.values(all)) {
    const rec = v as { key?: string; notes?: InkNote[] };
    if (
      rec?.key &&
      rec.notes &&
      /^https?:/.test(rec.key) &&
      new URL(rec.key).pathname === new URL(top).pathname
    )
      out.push(...rec.notes);
  }
  return out;
};
/** A note on the app's content (FORMAT "Boxes", `s`). */
const onApp = (n: InkNote) => !!(n.anchor as unknown as { box?: { s?: unknown } }).box?.s;

type Box = { l: number; t: number; r: number; b: number };
type Rect = { x: number; y: number; w: number; h: number };
const mid = (b: Box): Pt => ({ x: (b.l + b.r) / 2, y: (b.t + b.b) / 2 });
const off = (a: Box, b: Box) =>
  Math.max(Math.abs(a.l - b.l), Math.abs(a.t - b.t), Math.abs(a.r - b.r), Math.abs(a.b - b.b));
const shifted = (b: Box, dx: number, dy: number): Box => ({
  l: b.l + dx,
  t: b.t + dy,
  r: b.r + dx,
  b: b.b + dy,
});

async function rowBox(f: Frame, id: string): Promise<Rect> {
  const b = (await f.locator(`#${id}`).boundingBox())!;
  return { x: b.x, y: b.y, w: Math.min(b.width, 260), h: b.height };
}
async function textBox(page: Page, id: string): Promise<Rect> {
  const b = (await page.locator(`#${id}`).boundingBox())!;
  return { x: b.x + 20, y: b.y, w: 240, h: b.height };
}

/** A pen ring round a box: a note there. */
async function ringAt(page: Page, ext: Page, top: string, r: Rect): Promise<void> {
  const n = (await notesOf(ext, top)).length;
  await stroke(page, ring({ x: r.x + r.w / 2, y: r.y + r.h / 2 }, r.w / 2, r.h / 2 + 4));
  await expect.poll(async () => (await notesOf(ext, top)).length, { timeout: 15_000 }).toBe(n + 1);
}

type Node0 = {
  nodeName: string;
  backendNodeId: number;
  children?: Node0[];
  shadowRoots?: Node0[];
  contentDocument?: Node0;
};
/**
 * The ink the frame draws on its own content (held.ts) is in closed shadow roots: through the
 * browser's protocol, its paths go to the frame's `__held` list. Returns how many notes it holds.
 */
async function exposeHeld(page: Page, f: Frame): Promise<number> {
  await f.evaluate(() => {
    (window as unknown as { __held: Element[] }).__held = [];
  });
  let cdp = null;
  for (let t: Frame | null = f; t && !cdp; t = t.parentFrame())
    cdp = await page
      .context()
      .newCDPSession(t)
      .catch(() => null);
  cdp ??= await page.context().newCDPSession(page);
  try {
    const { root } = (await cdp.send('DOM.getDocument', { depth: -1, pierce: true })) as { root: Node0 };
    const roots: Node0[] = [];
    const walk = (n: Node0): void => {
      if (n.nodeName === 'INK-HELD' && n.shadowRoots?.length) roots.push(n.shadowRoots[0]!);
      for (const c of [
        ...(n.children ?? []),
        ...(n.shadowRoots ?? []),
        ...(n.contentDocument ? [n.contentDocument] : []),
      ])
        walk(c);
    };
    walk(root);
    let groups = 0;
    for (const sr of roots) {
      const { object } = (await cdp.send('DOM.resolveNode', { backendNodeId: sr.backendNodeId })) as {
        object: { objectId: string };
      };
      const r = (await cdp.send('Runtime.callFunctionOn', {
        objectId: object.objectId,
        functionDeclaration:
          'function(){ const w = this.ownerDocument.defaultView; if (!w.__held) return 0; w.__held.push(...this.querySelectorAll("path")); return this.querySelectorAll("g").length; }',
        returnByValue: true,
      })) as { result: { value: number } };
      groups += r.result.value ?? 0;
    }
    return groups;
  } finally {
    await cdp.detach().catch(() => {});
  }
}

/** The box of the ink the frame holds now, in the top page's client space. */
async function heldBox(page: Page, f: Frame): Promise<Box | null> {
  await exposeHeld(page, f);
  const fb = (await (await f.frameElement()).boundingBox())!;
  const b = await f.evaluate(() => {
    let b: number[] | null = null;
    for (const p of (window as unknown as { __held: Element[] }).__held) {
      const r = p.getBoundingClientRect();
      if (!p.isConnected || !(r.width > 0)) continue;
      b = b
        ? [
            Math.min(b[0]!, r.left),
            Math.min(b[1]!, r.top),
            Math.max(b[2]!, r.right),
            Math.max(b[3]!, r.bottom),
          ]
        : [r.left, r.top, r.right, r.bottom];
    }
    return b;
  });
  return b && { l: b[0]! + fb.x, t: b[1]! + fb.y, r: b[2]! + fb.x, b: b[3]! + fb.y };
}

/**
 * The ink the top page shows now, in its client space: the box of each note's paths, each cut by
 * the boxes that clip it (a part of the layer over a frame cuts at the frame's box), with the
 * hidden ones left out.
 */
const shownBoxes = (page: Page) =>
  inLayer(page, (root) => {
    const out: number[][] = [];
    for (const g of root.querySelectorAll('g[data-note]')) {
      let b: number[] | null = null;
      for (const p of g.querySelectorAll('path')) {
        const r = p.getBoundingClientRect();
        if (!(r.width > 0) || getComputedStyle(p).visibility === 'hidden') continue;
        let v = [r.left, r.top, r.right, r.bottom];
        for (let e: Element | null = p.parentElement; e; e = e.parentElement) {
          if (getComputedStyle(e).overflow === 'visible') continue;
          const c = e.getBoundingClientRect();
          v = [
            Math.max(v[0]!, c.left),
            Math.max(v[1]!, c.top),
            Math.min(v[2]!, c.right),
            Math.min(v[3]!, c.bottom),
          ];
        }
        if (v[2]! <= v[0]! || v[3]! <= v[1]!) continue;
        b = b
          ? [Math.min(b[0]!, v[0]!), Math.min(b[1]!, v[1]!), Math.max(b[2]!, v[2]!), Math.max(b[3]!, v[3]!)]
          : v;
      }
      if (b) out.push(b);
    }
    return out.map((b) => ({ l: b[0]!, t: b[1]!, r: b[2]!, b: b[3]! })).sort((a, z) => a.t - z.t);
  });

/**
 * Starts a recorder in the top page and in the frame. In every animation frame of each: the boxes
 * of the ink the top page shows (as shownBoxes), whether a capture canvas in either has anything
 * painted (a lasso's line is drawn there), and how many paths of the frame's own drawing of its
 * notes are shown. Also the pointer's moves each document gets, in the top page's client space,
 * with their times in ms since 1970.
 */
async function startRecording(page: Page, f: Frame): Promise<void> {
  await exposeHeld(page, f);
  const fb = (await (await f.frameElement()).boundingBox())!;
  for (const [t, o] of [
    [page, { x: 0, y: 0 }],
    [f, { x: fb.x, y: fb.y }],
  ] as const) {
    await inLayer(t, (root) => {
      (window as unknown as { __lr: ShadowRoot }).__lr = root;
    });
    await t.evaluate((o) => {
      const w = window as unknown as {
        __lr?: ShadowRoot;
        __held?: Element[];
        __rec: { frames: unknown[]; moves: unknown[]; on: boolean };
      };
      const rec = { frames: [] as unknown[], moves: [] as unknown[], on: true };
      w.__rec = rec;
      const T = performance.timeOrigin;
      addEventListener(
        'pointermove',
        (e) => {
          if (e.buttons) rec.moves.push([T + e.timeStamp, e.clientX + o.x, e.clientY + o.y]);
        },
        true,
      );
      const wet = (c: HTMLCanvasElement): boolean => {
        if (!c.width || !c.height) return false;
        const d = c.getContext('2d')?.getImageData(0, 0, c.width, c.height).data;
        for (let i = 3; d && i < d.length; i += 4) if (d[i]) return true;
        return false;
      };
      const tick = (ts: number) => {
        if (!rec.on) return;
        const root = w.__lr;
        const boxes: number[][] = [];
        for (const g of root ? root.querySelectorAll('g[data-note]') : []) {
          let b: number[] | null = null;
          for (const p of g.querySelectorAll('path')) {
            const r = p.getBoundingClientRect();
            if (!(r.width > 0) || getComputedStyle(p).visibility === 'hidden') continue;
            let v = [r.left, r.top, r.right, r.bottom];
            for (let e: Element | null = p.parentElement; e; e = e.parentElement) {
              if (getComputedStyle(e).overflow === 'visible') continue;
              const c = e.getBoundingClientRect();
              v = [
                Math.max(v[0]!, c.left),
                Math.max(v[1]!, c.top),
                Math.min(v[2]!, c.right),
                Math.min(v[3]!, c.bottom),
              ];
            }
            if (v[2]! <= v[0]! || v[3]! <= v[1]!) continue;
            b = b
              ? [
                  Math.min(b[0]!, v[0]!),
                  Math.min(b[1]!, v[1]!),
                  Math.max(b[2]!, v[2]!),
                  Math.max(b[3]!, v[3]!),
                ]
              : v;
          }
          if (b) boxes.push([b[0]! + o.x, b[1]! + o.y, b[2]! + o.x, b[3]! + o.y]);
        }
        const lined = root ? [...root.querySelectorAll('canvas')].some(wet) : false;
        const held = (w.__held ?? []).filter(
          (p) => p.isConnected && p.getBoundingClientRect().width > 0,
        ).length;
        rec.frames.push([T + ts, boxes, lined, held, document.querySelectorAll('ink-held').length]);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    }, o);
  }
}

type RecFrame = [number, number[][], boolean, number, number];
type Rec = { frames: RecFrame[]; moves: [number, number, number][] };
async function stopRecording(page: Page, f: Frame): Promise<{ top: Rec; app: Rec }> {
  const get = (t: Page | Frame) =>
    t.evaluate(() => {
      const w = window as unknown as { __rec: Rec & { on: boolean } };
      w.__rec.on = false;
      return { frames: w.__rec.frames, moves: w.__rec.moves };
    });
  return { top: await get(page), app: await get(f) };
}

/** A pen drag from a point, one move per frame, as input to the top page's window. */
async function drag(page: Page, from: Pt, dx: number, dy: number, n = 30): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const base = { button: 'left', clickCount: 1, pointerType: 'pen', force: 0.5 };
  const send = (type: string, p: Pt, buttons: number) =>
    cdp.send('Input.dispatchMouseEvent', { ...base, type, x: p.x, y: p.y, buttons } as never);
  await send('mouseMoved', from, 0);
  await send('mousePressed', from, 1);
  for (let i = 1; i <= n; i++) {
    await send('mouseMoved', { x: from.x + (dx * i) / n, y: from.y + (dy * i) / n }, 1);
    await page.waitForTimeout(16);
  }
  await send('mouseReleased', { x: from.x + dx, y: from.y + dy }, 0);
  await cdp.detach();
}

/**
 * Judges each frame from the first move to the last: every note the top page shows is its start
 * box moved by the pen's travel as of the last move before that frame or the one before it, within
 * 1 px and uncut; no capture canvas has a line; the frame shows none of its own copy.
 */
function judge(rec: { top: Rec; app: Rec }, from: Pt, start: Box[]): { bad: string[]; frames: number } {
  const moves = [...rec.top.moves, ...rec.app.moves].sort((a, b) => a[0] - b[0]);
  const bad: string[] = [];
  const t0 = moves[0]?.[0] ?? 0;
  const t1 = moves[moves.length - 1]?.[0] ?? 0;
  let frames = 0;
  for (const [t, boxes, lined] of rec.top.frames) {
    if (t <= t0 || t > t1) continue;
    frames++;
    const at = `top page at ${Math.round(t - t0)} ms`;
    const want = moves
      .filter((m) => m[0] < t)
      .slice(-2)
      .map((m) => [m[1] - from.x, m[2] - from.y] as const);
    const got = boxes.map((b) => ({ l: b[0]!, t: b[1]!, r: b[2]!, b: b[3]! }));
    if (got.length !== start.length) bad.push(`${at}: ${got.length} notes shown, not ${start.length}`);
    else {
      const err = Math.min(
        ...want.map(([dx, dy]) =>
          Math.max(...start.map((s) => Math.min(...got.map((g) => off(g, shifted(s, dx, dy)))))),
        ),
      );
      if (err > 1) bad.push(`${at}: ink ${err.toFixed(1)} px from the pen`);
    }
    if (lined) bad.push(`${at}: a line on the capture canvas`);
  }
  for (const [t, , lined, held] of rec.app.frames) {
    if (t <= t0 || t > t1) continue;
    const at = `app frame at ${Math.round(t - t0)} ms`;
    if (lined) bad.push(`${at}: a line on its capture canvas`);
    if (held) bad.push(`${at}: the frame shows its own copy (${held} paths)`);
  }
  return { bad, frames };
}

const selShown = (page: Page) =>
  inLayer(
    page,
    (r) => !![...r.querySelectorAll('rect.sel')].some((e) => (e as SVGGraphicsElement).getBBox().width > 0),
  );

/** A lasso loop round boxes, drawn with the pen. Waits for the selection. */
async function lassoRound(page: Page, b: Box): Promise<void> {
  // From its lowest point, round and back to it.
  const pts = ring(mid(b), (b.r - b.l) / 2 + 26, (b.b - b.t) / 2 + 20, 40);
  await stroke(page, [...pts.slice(10), ...pts.slice(1, 11)]);
  await expect.poll(() => selShown(page)).toBe(true);
  await page.waitForTimeout(300);
}
const union = (bs: Box[]): Box => ({
  l: Math.min(...bs.map((b) => b.l)),
  t: Math.min(...bs.map((b) => b.t)),
  r: Math.max(...bs.map((b) => b.r)),
  b: Math.max(...bs.map((b) => b.b)),
});

/** Records a drag of the selection from the middle of `grab` by (dx, dy) and judges it. */
async function moveSel(page: Page, f: Frame, grab: Box, dx: number, dy: number, name: string) {
  const start = (await shownBoxes(page))!;
  const from = mid(grab);
  await startRecording(page, f);
  await drag(page, from, dx, dy);
  await page.waitForTimeout(300);
  const rec = await stopRecording(page, f);
  const j = judge(rec, from, start);
  console.log(
    `LASSOFRAME ${name} ${JSON.stringify({ frames: j.frames, bad: j.bad.length, first: j.bad.slice(0, 4), moves: [rec.top.moves.length, rec.app.moves.length] })}`,
  );
  expect.soft(j.bad.slice(0, 6), `${name}: ${j.bad.length} bad of ${j.frames} frames`).toEqual([]);
  expect.soft(j.frames, `${name}: frames recorded`).toBeGreaterThan(10);
  // The drop: where the last frame showed it.
  await page.waitForTimeout(400);
  const want = start.map((s) => shifted(s, dx, dy));
  const end = (await shownBoxes(page))!;
  const drop = Math.max(...want.map((w) => Math.min(...end.map((e) => off(e, w)))));
  expect.soft(drop, `${name}: the drop is where the last frame showed it`).toBeLessThanOrEqual(1);
  return { start, want };
}

/** Undo, then Redo: one Undo puts the selection back where it was, Redo where it was dropped. */
async function undoRedo(page: Page, f: Frame, start: Box[], want: Box[], name: string): Promise<void> {
  // Wherever it is drawn: by the page, or by the frame on its content.
  const near = async (bs: Box[]) => {
    const h = await heldBox(page, f);
    const got = [...((await shownBoxes(page)) ?? []), ...(h ? [h] : [])];
    return (
      got.length === bs.length && Math.max(...bs.map((b) => Math.min(...got.map((g) => off(g, b))))) <= 1
    );
  };
  await barClick(page, 'Undo');
  await expect.soft.poll(() => near(start), { message: `${name}: one Undo puts it back` }).toBe(true);
  await barClick(page, 'Redo');
  await expect.soft.poll(() => near(want), { message: `${name}: Redo moves it again` }).toBe(true);
}

/** Opens the shell, waits for the app, turns the bar's Draw on by writing. */
async function open(context: import('@playwright/test').BrowserContext) {
  const top = `${A}/shell.html`;
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  const f = await appFrame(page);
  await page.waitForTimeout(800);
  return { top, page, f };
}

/** After a reload: the frame holds the note at `want`, drawn once, and it goes with the app's scroll. */
async function heldAfterReload(page: Page, name: string, want: Box): Promise<void> {
  await page.reload();
  await stubDone(page);
  const f = await appFrame(page);
  await expect
    .poll(() => exposeHeld(page, f), { timeout: 15_000, message: `${name}: the frame holds it` })
    .toBe(1);
  await page.waitForTimeout(500);
  const h = (await heldBox(page, f))!;
  expect.soft(off(h, want), `${name}: after a reload, where it was dropped`).toBeLessThanOrEqual(1);
  await f.evaluate(() => scrollTo(0, 120));
  await page.waitForTimeout(300);
  const s = (await heldBox(page, f))!;
  expect
    .soft(off(s, shifted(want, 0, -120)), `${name}: it goes with the app's scroll`)
    .toBeLessThanOrEqual(1);
  expect.soft((await shownBoxes(page))?.length, `${name}: the page does not draw it too`).toBe(0);
}

test('lasso in an app frame: a note on the app, selected and moved inside the frame, is under the pen in every frame and stays where it was dropped', async ({
  context,
  ext,
}) => {
  test.setTimeout(150_000);
  const { top, page, f } = await open(context);
  await ringAt(page, ext, top, await rowBox(f, 'r3'));
  expect((await notesOf(ext, top)).filter(onApp)).toHaveLength(1);
  await expect.poll(() => exposeHeld(page, f), { timeout: 15_000 }).toBe(1);
  await page.waitForTimeout(400);
  const ink = (await heldBox(page, f))!;
  await barClick(page, 'Lasso');
  await page.waitForTimeout(300);
  // The lasso starts and ends inside the frame.
  await lassoRound(page, ink);
  const { start, want } = await moveSel(page, f, ink, 120, 160, 'in the app');
  const after = await notesOf(ext, top);
  expect.soft(after, 'saved once').toHaveLength(1);
  expect.soft(after.filter(onApp), 'on the app content').toHaveLength(1);
  await undoRedo(page, f, start, want, 'in the app');
  await heldAfterReload(page, 'in the app', want[0]!);
  expect.soft(await notesOf(ext, top)).toHaveLength(1);
  await page.close();
});

test('lasso in an app frame: a note on the app moved onto the page’s own words becomes a note on those words', async ({
  context,
  ext,
}) => {
  test.setTimeout(150_000);
  const { top, page, f } = await open(context);
  await ringAt(page, ext, top, await rowBox(f, 'r2'));
  await expect.poll(() => exposeHeld(page, f), { timeout: 15_000 }).toBe(1);
  await page.waitForTimeout(400);
  const ink = (await heldBox(page, f))!;
  await barClick(page, 'Lasso');
  await page.waitForTimeout(300);
  await lassoRound(page, ink);
  // Onto the first line of the page's words, above the frame.
  const t1 = await textBox(page, 't1');
  const dy = t1.y + t1.h / 2 - mid(ink).y;
  const { start, want } = await moveSel(page, f, ink, 0, dy, 'app to page');
  const after = await notesOf(ext, top);
  expect.soft(after, 'saved once').toHaveLength(1);
  expect.soft(after.filter(onApp), 'no longer on the app content').toHaveLength(0);
  await undoRedo(page, f, start, want, 'app to page');
  await page.reload();
  await stubDone(page);
  const f2 = await appFrame(page);
  await page.waitForTimeout(1200);
  const got = (await shownBoxes(page)) ?? [];
  expect.soft(got.length, 'after a reload the page draws it').toBe(1);
  expect.soft(got[0] && off(got[0], want[0]!), 'after a reload, where it was dropped').toBeLessThanOrEqual(1);
  // The app's scroll does not move a note on the page's words.
  await f2.evaluate(() => scrollTo(0, 120));
  await page.waitForTimeout(300);
  const still = (await shownBoxes(page)) ?? [];
  expect.soft(still[0] && off(still[0], want[0]!), 'the app scroll leaves it').toBeLessThanOrEqual(1);
  await page.close();
});

test('lasso in an app frame: a note on the page’s words moved into the frame becomes a note on the app', async ({
  context,
  ext,
}) => {
  test.setTimeout(150_000);
  const { top, page, f } = await open(context);
  await ringAt(page, ext, top, await textBox(page, 't1'));
  expect((await notesOf(ext, top)).filter(onApp)).toHaveLength(0);
  await page.waitForTimeout(400);
  const ink = (await shownBoxes(page))![0]!;
  await barClick(page, 'Lasso');
  await page.waitForTimeout(300);
  await lassoRound(page, ink);
  const r6 = await rowBox(f, 'r6');
  const dy = r6.y + r6.h / 2 - mid(ink).y;
  const { start, want } = await moveSel(page, f, ink, 0, dy, 'page to app');
  const after = await notesOf(ext, top);
  expect.soft(after, 'saved once').toHaveLength(1);
  expect.soft(after.filter(onApp), 'now on the app content').toHaveLength(1);
  await undoRedo(page, f, start, want, 'page to app');
  await heldAfterReload(page, 'page to app', want[0]!);
  await page.close();
});

test('lasso in an app frame: a note on the app and a note on the page selected together move together', async ({
  context,
  ext,
}) => {
  test.setTimeout(150_000);
  const { top, page, f } = await open(context);
  await ringAt(page, ext, top, await textBox(page, 't1'));
  await ringAt(page, ext, top, await rowBox(f, 'r2'));
  await expect.poll(() => exposeHeld(page, f), { timeout: 15_000 }).toBe(1);
  await page.waitForTimeout(400);
  const a = (await heldBox(page, f))!;
  const b = (await shownBoxes(page))![0]!;
  await barClick(page, 'Lasso');
  await page.waitForTimeout(300);
  // One loop round both: it starts on the page's words and crosses into the frame.
  await lassoRound(page, union([a, b]));
  const { start, want } = await moveSel(page, f, a, 60, 40, 'both');
  expect.soft(start.length, 'both shown by the page while selected').toBe(2);
  const after = await notesOf(ext, top);
  expect.soft(after, 'two notes, each saved once').toHaveLength(2);
  await undoRedo(page, f, start, want, 'both');
  await page.close();
});
