/**
 * A shell page that shows a small app in a sandboxed frame of another site. The shell does not
 * scroll: a fixed header, a side panel, and the app frame in the rest. The app's document scrolls
 * inside its frame. The frame's address carries a token that changes on every load, and the shell
 * can make the frame again, as a re-render does. Some variants show the app through a second frame
 * the first one writes (inline, blob or a blank frame filled by a script). A shared form shows the
 * app in a full size frame under a thin header.
 *
 * Each variant: one bar; a pen stroke over a row of the app lands there; the note stays on that
 * row while the app's content scrolls; it is back after a reload and after the frame is made
 * again; taps, the wheel and typing reach the app with Draw off; a finger scrolls the app with
 * Draw on and fingers scrolling; no error from the extension in the console.
 *
 * Then: the place of the note in every frame of a scroll of the app and of a change of the shell's
 * layout, the note cut to the frame's box, the ink's colours on what is under it (a dark shell over
 * a light app, a light shell over a dark app, a shell that follows a dark system, a frame PageInk
 * cannot get into), and a frame that says nothing after a reload.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ConsoleMessage, Frame, Page } from '@playwright/test';
import {
  barClick,
  expect,
  type InkNote,
  inLayer,
  layerInfo,
  line,
  type Pt,
  readStorage,
  ring,
  seedStorage,
  stroke,
  stubDone,
  tabId,
  test,
  touch,
} from './fixtures';

/** A policy like a strict app host: inline scripts and styles run, nothing from elsewhere. */
const APP_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline' blob:; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data: blob:; frame-src 'self' blob: data:; connect-src 'self'";

const ROWS = Array.from(
  { length: 60 },
  (_, i) => `<div class="row" id="r${i + 1}">Row ${i + 1} of the app list, item ${i + 1}</div>`,
).join('');

/**
 * The app itself: a button, a field and a list taller than its frame. Its document scrolls; with
 * `escroll` only the list scrolls, inside the document, which does not. `wrap`:
 * an app that follows the system's light or dark setting (color-scheme "light dark") with no
 * background of its own, its content on a white box, as generated apps often are. `bars`: that
 * app with a sticky header of its own (`#hd`, 50 px, opaque, no z-index), a bar fixed to the
 * bottom, from 120 px of each side (`#ft`, 48 px, opaque, z-index 4), and a red mark
 * along the left edge of row 3, drawn inside the row so its layout does not change. `late`: that
 * app's header 300 px down, under an intro, so it sticks only after 300 px of scroll; no bottom bar.
 */
const app = (tone: string) => (tone === 'views' ? viewsApp() : listApp(tone));

/** Made-up rows of one view of the app with views. */
const viewRows = (v: string, name: string, words: string[]) =>
  Array.from(
    { length: 40 },
    (_, i) =>
      `<div class="row" id="${v}${i + 1}">${name} row ${i + 1}: ${words[i % words.length]} ${words[(i * 3 + 1) % words.length]}</div>`,
  ).join('');

/**
 * An app that shows views without the shell's address changing: a hash change inside its frame
 * hides one section and shows another (the hidden attribute), or puts a view's HTML into a mount
 * in place of what was there, then scrolls to the top. Its document scrolls under a sticky header.
 * `render()` makes the nodes of the view showing again, equal to what they were.
 */
const viewsApp = () => `<!doctype html><html><head><meta charset="utf-8"><style>
html{color-scheme:light}body{margin:0;font:16px/1.4 sans-serif;background:#fff;color:#222}
header{position:sticky;top:0;height:50px;background:#e8ecf4;display:flex;align-items:center;gap:12px;padding:0 12px;z-index:3}
.row{height:40px;line-height:40px;padding:0 12px;border-bottom:1px solid #ddd;white-space:nowrap;overflow:hidden}
</style></head><body><header><a href="#a">Orchard</a><a href="#b">Harbour</a><a href="#c">Ledger</a></header>
<section id="va"><p id="intro" style="margin:8px 12px">The orchard list keeps every tree by its row, with the fruit it bore last season and the work it needs before the frost, written out in full so that it wraps on a narrow screen and its rows move down as the screen gets narrower.</p>${viewRows('a', 'Orchard', ['plum', 'pear', 'quince', 'medlar', 'damson', 'greengage', 'cobnut'])}</section>
<section id="vb" hidden>${viewRows('b', 'Harbour', ['mackerel', 'herring', 'skiff', 'mooring', 'lantern', 'net'])}</section>
<div id="mount"></div>
<script>
const LEDGER = ${JSON.stringify(viewRows('c', 'Ledger', ['tally', 'crate', 'barrel', 'sack', 'bale'])).replace(/</g, '\\u003c')};
function go() {
  const h = location.hash.slice(1) || 'a';
  document.getElementById('va').hidden = h !== 'a';
  document.getElementById('vb').hidden = h !== 'b';
  document.getElementById('mount').innerHTML = h === 'c' ? LEDGER : '';
  scrollTo(0, 0);
}
addEventListener('hashchange', go);
go();
window.render = () => {
  for (const s of document.querySelectorAll('section:not([hidden]),#mount')) s.innerHTML = s.innerHTML;
};
</script></body></html>`;

const listApp = (tone: string) => `<!doctype html><html><head><meta charset="utf-8"><style>
${
  tone === 'escroll'
    ? 'html,body{margin:0;height:100%;overflow:hidden}html{color-scheme:light dark}body{font:16px/1.4 sans-serif}#wrap{background:#fff;color:#222;height:100vh}#rows{height:calc(100vh - 60px);overflow:auto}'
    : tone === 'wrap' || tone === 'bars' || tone === 'late'
      ? 'html{color-scheme:light dark}body{margin:0;font:16px/1.4 sans-serif}#wrap{background:#fff;color:#222;min-height:100vh}' +
        '#hd{position:sticky;top:0;height:50px;line-height:50px;padding:0 12px;background:#e6e6e6}#ft{position:fixed;left:120px;right:120px;bottom:0;height:48px;background:#dddddd;z-index:4}#r3{box-shadow:inset 8px 0 #f00}#intro{height:300px}'
      : `html{color-scheme:${tone === '1' ? 'dark' : 'light'}}body{margin:0;font:16px/1.4 sans-serif;background:${tone === '1' ? '#16181d;color:#ddd' : '#f4f6fb'}}`
}
.top{padding:10px;display:flex;gap:8px;align-items:center}
.row{height:40px;line-height:40px;padding:0 12px;border-bottom:1px solid #ddd}
</style></head><body><div id="wrap">${tone === 'late' ? '<div id="intro">Intro</div>' : ''}${tone === 'bars' || tone === 'late' ? '<div id="hd">App header</div>' : ''}<div class="top"><button id="btn">Add</button><input id="field" placeholder="Type"><span id="count">0</span></div>
<div id="rows">${ROWS}</div></div>${tone === 'bars' ? '<div id="ft">Composer</div>' : ''}
<script>
window.taps = 0;
document.getElementById('btn').addEventListener('click', () => { window.taps++; document.getElementById('count').textContent = String(window.taps); });
</script></body></html>`;

/** The page the app frame loads, on the other site. `inner` makes it a host of a second frame. */
function hostPage(inner: string | null, tone: string): string {
  const APP = app(tone);
  if (!inner) return APP;
  const json = JSON.stringify(APP).replace(/</g, '\\u003c');
  const make =
    inner === 'srcdoc'
      ? 'f.srcdoc = APP;'
      : inner === 'blob'
        ? "f.src = URL.createObjectURL(new Blob([APP], { type: 'text/html' }));"
        : "f.src = 'about:blank'; document.body.appendChild(f); const d = f.contentDocument; d.open(); d.write(APP); d.close();";
  return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;overflow:hidden}iframe{border:0;width:100%;height:100%;display:block}
</style></head><body><script>
const APP = ${json};
const f = document.createElement('iframe');
f.id = 'inner';
f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');
${make}
if (!f.isConnected) document.body.appendChild(f);
</script></body></html>`;
}

/**
 * The shell page in the shape of a real one, read from its structure: html and body hide what
 * overflows and paint a dark grey, color-scheme "light dark"; a header 45 px high in a box fixed to
 * the top; the app frame, with no background of its own, absolutely placed over the rest of the
 * window in a box under it, sandboxed with scripts, its own origin, forms, pointer lock and popups;
 * and a second frame of 1 px, hidden. Nothing in the top layer, and nodes others add are left alone.
 */
function realShell(b: string, q: URLSearchParams): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>Shell page</title><style>
html,body{margin:0;height:100%;overflow:hidden;background:rgb(31,31,31);color:#eee;color-scheme:light dark;font:15px sans-serif}
#bar{position:fixed;left:0;right:0;top:0;height:45px}header{height:45px;display:flex;align-items:center;padding:0 12px}
main{position:absolute;top:45px;left:0;right:0;bottom:0}#box{position:relative;height:100%}
#box iframe{position:absolute;inset:0;width:100%;height:100%;border:0;overflow:clip;background:transparent}
#aux{position:absolute;width:1px;height:1px;visibility:hidden;border:0}
</style></head><body><div id="bar"><header>Shell page header</header></div><main id="main"><div id="box"></div></main><iframe id="aux"></iframe><script>
const B = ${JSON.stringify(b)};
const TONE = ${JSON.stringify(q.get('app') ?? 'wrap')};
function make() {
  const f = document.createElement('iframe');
  f.title = 'app frame';
  f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-pointer-lock allow-popups');
  const token = Math.random().toString(36).slice(2);
  // The view the app starts on: the shell's own fragment, handed to the frame's address.
  f.src = B + '/app/' + token + '/host.html?t=' + token + '&inner=&dark=' + TONE + location.hash;
  document.getElementById('box').replaceChildren(f);
}
make();
window.rerender = make;
window.widen = () => { document.getElementById('main').style.left = '60px'; };
${q.get('modal') === '1' ? MODAL : ''}${q.get('sweep') === '1' ? SWEEP : ''}
</script></body></html>`;
}

/**
 * modal=1: the shell opens a modal dialog over the whole window (the browser's top layer), or an
 * open popover with popover=1; `openModal()` and `closeModal()`.
 */
const MODAL = `
const dlg = document.createElement('dialog');
dlg.id = 'dlg';
dlg.style.cssText = 'width:100vw;height:100vh;max-width:none;max-height:none;margin:0;padding:0;border:0;background:rgba(0,0,0,.4)';
dlg.innerHTML = '<p style="background:#fff;color:#000;margin:80px auto;width:300px;padding:20px">Shell dialog</p>';
document.body.append(dlg);
const pop = document.createElement('div');
pop.id = 'pop';
pop.setAttribute('popover', 'manual');
pop.style.cssText = 'inset:0;width:100vw;height:100vh;margin:0;border:0;background:rgba(0,0,0,.3)';
document.body.append(pop);
window.openModal = (p) => (p ? pop.showPopover() : dlg.showModal());
window.closeModal = () => { if (dlg.open) dlg.close(); if (pop.matches(':popover-open')) pop.hidePopover(); };
`;

/** sweep=1: the shell keeps only its own nodes in html and body, as some app shells do on each render. */
const SWEEP = `
window.sweep = () => {
  for (const n of [...document.documentElement.children]) if (n !== document.head && n !== document.body) n.remove();
  for (const n of [...document.body.children]) if (!['bar', 'main', 'aux', 'dlg', 'pop'].includes(n.id) && n.localName !== 'script') n.remove();
};
setInterval(window.sweep, 1000);
`;

/** The shell page. `bare` is the shared form: a thin header and the frame at full size. */
function shellPage(b: string, q: URLSearchParams): string {
  if (q.get('shape') === 'real') return realShell(b, q);
  const sandbox = q.get('sandbox') ?? 'allow-scripts allow-same-origin allow-forms';
  const inner = q.get('inner') ?? '';
  const bare = q.get('bare') === '1';
  const layout = bare
    ? `header{height:36px}main{position:absolute;top:36px;left:0;right:0;bottom:0}`
    : `header{height:56px}aside{position:absolute;top:56px;left:0;width:300px;bottom:0;overflow:auto;border-right:1px solid #ccc;padding:8px;box-sizing:border-box}
main{position:absolute;top:56px;left:300px;right:0;bottom:0;padding:16px;box-sizing:border-box}`;
  const long =
    q.get('long') === '1'
      ? Array.from({ length: 40 }, (_, i) => `<p>Shell message ${i + 1} in the side panel.</p>`).join('')
      : '';
  const side = bare
    ? ''
    : `<aside id="side"><p>Shell side panel with the conversation text, long enough to be read.</p>${long}<input id="chat" placeholder="Reply"></aside>`;
  // dark: a dark shell. scheme: a shell with no background of its own that follows the system.
  const tone =
    q.get('tone') === 'dark'
      ? 'html{color-scheme:dark}body{background:#1f1f1e;color:#eee}'
      : q.get('tone') === 'scheme'
        ? 'html{color-scheme:light dark}'
        : q.get('tone') === 'light'
          ? 'body{background:#ffffff}'
          : '';
  // The frame element's own background: white by default, none with fbg=none.
  const fbg = q.get('fbg') === 'none' ? 'transparent' : '#fff';
  return `<!doctype html><html><head><meta charset="utf-8"><title>Shell page</title><style>
html,body{margin:0;height:100%;overflow:hidden;font:15px sans-serif}
header{position:absolute;top:0;left:0;right:0;background:#222;color:#fff;display:flex;align-items:center;padding:0 12px}
${layout}
iframe{border:0;width:100%;height:100%;display:block;background:${fbg}}
${tone}
</style></head><body><header>Shell page header</header>${side}<main id="main"></main><script>
const B = ${JSON.stringify(b)};
const SANDBOX = ${JSON.stringify(sandbox)};
const INNER = ${JSON.stringify(inner)};
// With #silent, the frame shows the page the test kept, one no extension gets into, at the same address.
const SRC = ${JSON.stringify(q.get('src') ?? '')} || (location.hash === '#silent' ? localStorage.getItem('silent') : '');
const DARK = ${JSON.stringify(q.get('app') === 'dark' ? '1' : q.get('app') === 'wrap' ? 'wrap' : '')};
function make() {
  const f = document.createElement('iframe');
  f.title = 'app frame';
  if (SANDBOX !== 'none') f.setAttribute('sandbox', SANDBOX);
  const token = Math.random().toString(36).slice(2);
  f.src = SRC || B + '/app/' + token + '/host.html?t=' + token + '&inner=' + INNER + '&dark=' + DARK;
  document.getElementById('main').replaceChildren(f);
}
if (!${JSON.stringify(q.get('late') === '1')}) make();
window.rerender = make;
window.widen = () => { document.getElementById('main').style.left = '60px'; };
</script></body></html>`;
}

function serve(handler: (u: URL) => { body: string; csp?: string }): Promise<Server> {
  const s = createServer((req, res) => {
    const u = new URL(req.url ?? '/', 'http://x');
    const { body, csp } = handler(u);
    const h: Record<string, string> = {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
    };
    if (csp) h['content-security-policy'] = csp;
    res.writeHead(200, h).end(body);
  });
  return new Promise((ok) => s.listen(0, '127.0.0.1', () => ok(s)));
}

let shellServer: Server;
let appServer: Server;
let A = '';
let B = '';

test.beforeAll(async () => {
  appServer = await serve((u) => ({
    body: hostPage(u.searchParams.get('inner') || null, u.searchParams.get('dark') ?? ''),
    csp: APP_CSP,
  }));
  B = `http://127.0.0.1:${(appServer.address() as AddressInfo).port}`;
  shellServer = await serve((u) => ({ body: shellPage(B, u.searchParams) }));
  A = `http://localhost:${(shellServer.address() as AddressInfo).port}`;
});

test.afterAll(() => {
  shellServer?.close();
  appServer?.close();
});

/** The frame that holds the app's rows, at any depth. */
async function appFrame(page: Page): Promise<Frame> {
  let found: Frame | null = null;
  await expect
    .poll(async () => {
      for (const f of page.frames()) {
        if (f === page.mainFrame()) continue;
        if (await f.evaluate(() => !!document.getElementById('rows')).catch(() => false)) {
          found = f;
          return true;
        }
      }
      return false;
    })
    .toBe(true);
  return found!;
}

type Rect = { x: number; y: number; w: number; h: number };

/** A row's box in the top page's client space. */
async function rowBox(f: Frame, id: string): Promise<Rect> {
  const b = (await f.locator(`#${id}`).boundingBox())!;
  return { x: b.x, y: b.y, w: Math.min(b.width, 300), h: b.height };
}

/** Every note stored for the shell page, whatever form of its address the key was made from. */
const notesOf = async (ext: Page, top: string): Promise<InkNote[]> => {
  const all = await readStorage(ext);
  const path = new URL(top).pathname;
  const out: InkNote[] = [];
  for (const v of Object.values(all)) {
    const rec = v as { key?: string; notes?: InkNote[] };
    if (rec?.key && rec.notes && /^https?:/.test(rec.key) && new URL(rec.key).pathname === path)
      out.push(...rec.notes);
  }
  return out;
};

/** The box part of a stored note, as the frame chunk writes it. */
type BoxPart = { s?: { q: number[]; x: number; y: number }; th?: string };
const boxOf = (n: InkNote | undefined): BoxPart | undefined =>
  (n?.anchor as unknown as { box?: BoxPart } | undefined)?.box;

/** Bars in the top page and in each frame. */
async function barCounts(page: Page): Promise<number[]> {
  const out: number[] = [];
  for (const f of page.frames()) {
    const n = await inLayer(f === page.mainFrame() ? page : f, (r) => r.querySelectorAll('.iu').length).catch(
      () => null,
    );
    out.push(n ?? 0);
  }
  return out;
}

/** Centres and boxes of every note drawn by the top page. */
async function drawnTop(page: Page): Promise<{ c: Pt; box: Rect }[]> {
  const info = await layerInfo(page);
  return (info?.notes ?? []).map((n) => ({
    c: { x: n.box.x + n.box.w / 2, y: n.box.y + n.box.h / 2 },
    box: n.box,
  }));
}

/** Notes drawn by any frame's layer (should be none: a frame is a guest). */
async function drawnInFrames(page: Page): Promise<number> {
  let n = 0;
  for (const f of page.frames()) {
    if (f === page.mainFrame()) continue;
    const info = await layerInfo(f).catch(() => null);
    n += info?.notes.length ?? 0;
  }
  return n;
}

const setDraw = (ext: Page, tab: number, on: boolean) =>
  ext.evaluate(([t, o]) => chrome.tabs.sendMessage(t as number, { ink: 'draw', on: o }, { frameId: 0 }), [
    tab,
    on,
  ] as const);

const dist = (a: Pt, b: Pt) => Math.round(Math.hypot(a.x - b.x, a.y - b.y));
const mid = (r: Rect): Pt => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** A pen ring round a row, and the note it makes. */
async function ringRow(
  page: Page,
  ext: Page,
  top: string,
  f: Frame,
  id: string,
): Promise<{ c: Pt; n: number }> {
  const row = await rowBox(f, id);
  const c = mid(row);
  const n = (await notesOf(ext, top)).length;
  await stroke(page, ring(c, row.w / 2, row.h / 2 + 4));
  await expect.poll(async () => (await notesOf(ext, top)).length, { timeout: 15_000 }).toBe(n + 1);
  return { c, n };
}

type Variant = { name: string; q: string };
const VARIANTS: Variant[] = [
  {
    name: 'single frame, scripts and same origin',
    q: 'sandbox=allow-scripts%20allow-same-origin%20allow-forms',
  },
  { name: 'single frame, scripts only (opaque origin)', q: 'sandbox=allow-scripts%20allow-forms' },
  {
    name: 'nested, inline inner frame, outer same origin',
    q: 'sandbox=allow-scripts%20allow-same-origin&inner=srcdoc',
  },
  { name: 'nested, inline inner frame, outer opaque', q: 'sandbox=allow-scripts&inner=srcdoc' },
  { name: 'nested, blob inner frame', q: 'sandbox=allow-scripts%20allow-same-origin&inner=blob' },
  {
    name: 'nested, blank inner frame written by a script',
    q: 'sandbox=allow-scripts%20allow-same-origin&inner=write',
  },
  { name: 'shared form, bare page, opaque', q: 'sandbox=allow-scripts&bare=1' },
];

test.use({ build: 'bench' });

for (const v of VARIANTS) {
  test(`app frame: ${v.name}`, async ({ context, ext }) => {
    test.setTimeout(150_000);
    const top = `${A}/shell.html?${v.q}`;
    const page = await context.newPage();
    const logs: string[] = [];
    const onMsg = (m: ConsoleMessage) => {
      if (m.type() === 'error' || m.type() === 'warning')
        logs.push(`${m.type()}: ${m.text().slice(0, 300)} @ ${m.location().url}`);
    };
    page.on('console', onMsg);
    page.on('pageerror', (e) => logs.push(`pageerror: ${e.message.slice(0, 300)}`));
    await page.goto(top);
    await stubDone(page);
    let f = await appFrame(page);
    await page.waitForTimeout(800);
    const tab = await tabId(ext, `${A}/shell.html*`);
    const r: Record<string, unknown> = { variant: v.name, frames: page.frames().length };

    // Before any ink: taps, wheel and typing reach the app.
    const btn0 = (await f.locator('#btn').boundingBox())!;
    await page.mouse.click(btn0.x + btn0.width / 2, btn0.y + btn0.height / 2);
    const fb = (await f.locator('#field').boundingBox())!;
    await page.mouse.click(fb.x + 10, fb.y + fb.height / 2);
    await page.keyboard.type('abc');
    const row10 = await rowBox(f, 'r10');
    await page.mouse.move(row10.x + 50, row10.y + 10);
    await page.mouse.wheel(0, 200);
    await page.waitForTimeout(400);
    r.before = {
      taps: await f.evaluate(() => (window as unknown as { taps: number }).taps),
      typed: await f.evaluate(() => (document.getElementById('field') as HTMLInputElement).value),
      wheelScroll: await f.evaluate(() => scrollY),
    };
    await f.evaluate(() => scrollTo(0, 0));
    await page.waitForTimeout(200);

    // A pen stroke round row 6.
    const { c: rc } = await ringRow(page, ext, top, f, 'r6');
    const stored = await notesOf(ext, top);
    r.stored = stored.length;
    r.box = boxOf(stored[0]);
    await page.waitForTimeout(500);
    const d0 = await drawnTop(page);
    r.bars = await barCounts(page);
    r.drawnInFrames = await drawnInFrames(page);
    r.atWrite = d0[0] ? dist(d0[0].c, rc) : null;

    // The app's content scrolls by 240 px inside its frame.
    await f.evaluate(() => scrollTo(0, 240));
    await page.waitForTimeout(800);
    const rcS = mid(await rowBox(f, 'r6'));
    const d1 = await drawnTop(page);
    r.afterInnerScroll = {
      rowMoved: Math.round(rc.y - rcS.y),
      noteMoved: d0[0] && d1[0] ? Math.round(d0[0].c.y - d1[0].c.y) : null,
      noteToRow: d1[0] ? dist(d1[0].c, rcS) : null,
    };
    await f.evaluate(() => scrollTo(0, 0));
    await page.waitForTimeout(400);

    // Draw off, tools loaded: taps, wheel and typing still reach the app.
    const btn1 = (await f.locator('#btn').boundingBox())!;
    const taps0 = await f.evaluate(() => (window as unknown as { taps: number }).taps);
    await page.mouse.click(btn1.x + btn1.width / 2, btn1.y + btn1.height / 2);
    await page.mouse.move(row10.x + 50, row10.y + 10);
    await page.mouse.wheel(0, 200);
    await page.waitForTimeout(400);
    r.toolsLoadedDrawOff = {
      taps: (await f.evaluate(() => (window as unknown as { taps: number }).taps)) - taps0,
      wheelScroll: await f.evaluate(() => scrollY),
    };
    await f.evaluate(() => scrollTo(0, 0));

    // Draw on, fingers scroll (the default): a finger drag scrolls the app.
    await setDraw(ext, tab, true);
    await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
    await page.waitForTimeout(400);
    const notesBefore = (await notesOf(ext, top)).length;
    const fx = row10.x + 100;
    await touch(page, [line({ x: fx, y: row10.y + 200 }, { x: fx, y: row10.y - 100 }, 10)]);
    await page.waitForTimeout(600);
    r.drawOnFinger = {
      scroll: await f.evaluate(() => scrollY),
      newNotes: (await notesOf(ext, top)).length - notesBefore,
    };
    await setDraw(ext, tab, false);
    await page.waitForTimeout(300);
    const kept = (await notesOf(ext, top)).length;

    // Reload: the shell makes a new token for the frame.
    const src0 = await page.evaluate(() => document.querySelector('iframe')!.src);
    await page.reload();
    await stubDone(page);
    f = await appFrame(page);
    await page.waitForTimeout(1500);
    const src1 = await page.evaluate(() => document.querySelector('iframe')!.src);
    const rcR = mid(await rowBox(f, 'r6'));
    const d2 = await drawnTop(page);
    r.reload = {
      tokenChanged: src0 !== src1,
      shown: d2.length,
      noteToRow: d2[0] ? dist(d2[0].c, rcR) : null,
      stored: (await notesOf(ext, top)).length,
      kept,
    };

    // The shell makes the frame again, as a re-render does.
    await page.evaluate(() => (window as unknown as { rerender: () => void }).rerender());
    f = await appFrame(page);
    await page.waitForTimeout(1500);
    const rcE = mid(await rowBox(f, 'r6'));
    const d3 = await drawnTop(page);
    r.rerender = { shown: d3.length, noteToRow: d3[0] ? dist(d3[0].c, rcE) : null };

    // A second stroke after the re-render, in the new frame.
    const before2 = (await notesOf(ext, top)).length;
    const r3 = await rowBox(f, 'r3');
    await stroke(page, ring(mid(r3), r3.w / 2, r3.h / 2 + 4));
    await page.waitForTimeout(1500);
    r.strokeAfterRerender = (await notesOf(ext, top)).length - before2;
    r.tray = (await layerInfo(page))?.bar?.tray ?? null;
    r.logs = logs.filter((l) => !/favicon/.test(l));
    console.log(`APPFRAME ${JSON.stringify(r)}`);

    expect.soft(r.stored, 'stored').toBe(1);
    expect.soft(r.box, 'the note is on the app content').toMatchObject({ th: 'light', s: { x: 0, y: 0 } });
    expect
      .soft(
        (r.bars as number[]).reduce((a, b) => a + b, 0),
        'bars',
      )
      .toBe(1);
    expect.soft(r.drawnInFrames, 'frames draw nothing').toBe(0);
    expect.soft(r.atWrite as number, 'at write').toBeLessThan(12);
    const inner = r.afterInnerScroll as { noteToRow: number; noteMoved: number };
    expect.soft(inner.noteToRow, 'stays on the row while the app scrolls').toBeLessThan(12);
    expect.soft(inner.noteMoved, 'moves with the app').toBe(240);
    expect.soft((r.reload as { noteToRow: number }).noteToRow, 'after reload').toBeLessThan(12);
    expect.soft((r.rerender as { noteToRow: number }).noteToRow, 'after re-render').toBeLessThan(12);
    expect.soft(r.strokeAfterRerender, 'a stroke after the re-render').toBe(1);
    expect
      .soft((r.drawOnFinger as { scroll: number }).scroll, 'finger scrolls the app with Draw on')
      .toBeGreaterThan(50);
    expect.soft((r.toolsLoadedDrawOff as { taps: number }).taps, 'tap with Draw off').toBe(1);
    expect.soft(r.tray, 'nothing in the tray').toBe('0');
    expect.soft(r.logs, 'console').toEqual([]);
    await page.close();
  });
}

/**
 * Where the top page paints a note in each animation frame, with the time of that frame. Runs in
 * the top page until `n` frames are taken; read with `samples`.
 */
const sampleNote = (page: Page, n: number) =>
  inLayer(
    page,
    (root, k) => {
      const w = window as unknown as { __ps: [number, number, number][] };
      w.__ps = [];
      const g = root.querySelector('g[data-note] path[data-stroke]')!.parentElement!;
      const loop = (ts: number) => {
        const r = g.getBoundingClientRect();
        w.__ps.push([performance.timeOrigin + ts, r.left, r.top]);
        if (w.__ps.length < (k as number)) requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
      return true;
    },
    n,
  );
/** The samples in the order of their frames, one per frame. */
const samples = async (page: Page) => {
  const ps = await page.evaluate(() => (window as unknown as { __ps: [number, number, number][] }).__ps);
  return ps.sort((a, b) => a[0] - b[0]).filter((p, i, all) => !i || p[0] - all[i - 1]![0] > 0.5);
};

test('app frame: the note on the app content in every frame of a scroll of the app', async ({
  context,
  ext,
}) => {
  test.setTimeout(120_000);
  const top = `${A}/shell.html?sandbox=allow-scripts`;
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  const f = await appFrame(page);
  await page.waitForTimeout(800);
  await ringRow(page, ext, top, f, 'r8');
  await expect.poll(() => exposeHeld(page, f), { timeout: 15_000 }).toBe(1);
  await expect.poll(() => shownTop(page)).toBe(0);
  await expect
    .poll(async () => {
      await exposeHeld(page, f);
      return f.evaluate(() =>
        (window as unknown as { __held: Element[] }).__held.some(
          (p) => p.isConnected && getComputedStyle(p).visibility === 'visible',
        ),
      );
    })
    .toBe(true);
  // Sample the held path and its row together, before, during and after the 40 scroll steps.
  const STEP = 6;
  const N = 40;
  const frames = await f.evaluate(
    ([n, step]) =>
      new Promise<{ ink: number; row: number; scroll: number }[]>((done, reject) => {
        const paths = (window as unknown as { __held: Element[] }).__held;
        const row = document.getElementById('r8')!;
        const out: { ink: number; row: number; scroll: number }[] = [];
        const y0 = scrollY;
        let i = -5;
        const tick = () => {
          if (i >= 0 && i < n) scrollTo(0, y0 + (i + 1) * step);
          const p = paths.find((p) => p.isConnected && getComputedStyle(p).visibility === 'visible');
          if (!p) {
            reject(new Error(`The held path is missing in frame ${i}`));
            return;
          }
          out.push({
            ink: p.getBoundingClientRect().top,
            row: row.getBoundingClientRect().top,
            scroll: scrollY,
          });
          if (++i < n + 3) requestAnimationFrame(tick);
          else done(out);
        };
        requestAnimationFrame(tick);
      }),
    [N, STEP] as const,
  );
  expect(frames).toHaveLength(5 + N + 3);
  expect(frames.at(-1)!.scroll - frames[0]!.scroll).toBe(N * STEP);
  const base = frames[0]!.ink - frames[0]!.row;
  const error = (ink: number, row: number) => Math.abs(ink - row - base);
  const moving = frames.slice(0, 5 + N).map(({ ink, row }, i) => {
    let lag = 0;
    while (lag < 4 && i - lag > 0 && error(ink, frames[i - lag]!.row) > 0.6) lag++;
    return { err: Math.round(error(ink, row) * 10) / 10, lag };
  });
  const rest = frames.at(-1)!;
  const r = {
    framesSampled: frames.length,
    errPx: moving.map((p) => p.err),
    lagFrames: moving.map((p) => p.lag),
    maxErr: Math.max(...moving.map((p) => p.err)),
    restErr: Math.round(error(rest.ink, rest.row) * 10) / 10,
  };
  console.log(`APPFRAME held scroll per frame ${JSON.stringify(r)}`);
  test.info().annotations.push({ type: 'held scroll per frame', description: JSON.stringify(r) });
  expect(Math.max(...r.lagFrames)).toBeLessThanOrEqual(2);
  expect(r.maxErr).toBeLessThanOrEqual(2 * STEP + 0.6);
  expect(r.restErr).toBeLessThan(1);
  await page.close();
});

test('app frame: a note written after the app scrolled, then a reload, then the frame made wider', async ({
  context,
  ext,
}) => {
  test.setTimeout(120_000);
  const top = `${A}/shell.html?sandbox=allow-scripts`;
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  let f = await appFrame(page);
  await page.waitForTimeout(800);
  await f.evaluate(() => scrollTo(0, 400));
  await page.waitForTimeout(300);
  const { c: rc } = await ringRow(page, ext, top, f, 'r15');
  await page.waitForTimeout(500);
  const d0 = (await drawnTop(page))[0]!;
  const r: Record<string, unknown> = { atWrite: dist(d0.c, rc), box: boxOf((await notesOf(ext, top))[0]) };
  await page.reload();
  await stubDone(page);
  f = await appFrame(page);
  await page.waitForTimeout(1500);
  const d1 = (await drawnTop(page))[0];
  const rowR = await rowBox(f, 'r15');
  r.reload = { appScroll: await f.evaluate(() => scrollY), noteToRow: d1 ? dist(d1.c, mid(rowR)) : null };
  // The frame gets wider, as when a side panel closes or a tablet turns: the change is made in an
  // animation frame of the top page, and the note is read in the next one, which shows what the
  // frame of the change painted.
  await sampleNote(page, 8);
  const wt = await page.evaluate(
    () =>
      new Promise<number>((done) =>
        requestAnimationFrame((ts) => {
          (window as unknown as { widen: () => void }).widen();
          done(performance.timeOrigin + ts);
        }),
      ),
  );
  await page.waitForTimeout(500);
  const ps = await samples(page);
  const fb1 = (await (await f.frameElement()).boundingBox())!;
  const rowW = await rowBox(f, 'r15');
  // The note's left edge against the row's, in each frame: before, then right after the change.
  const dx = ps.map((p) => Math.round(p[1] - rowW.x));
  // The first frame after the one the change was made in shows what that frame painted.
  const next = ps.findIndex((p) => p[0] > wt + 1);
  r.wider = {
    frameLeft: Math.round(fb1.x),
    noteLeftLessRowLeftPerFrame: dx,
    changeAt: next,
    noteToRow: dist(mid((await drawnTop(page))[0]!.box), mid(rowW)),
  };
  console.log(`APPFRAME ${JSON.stringify(r)}`);
  expect.soft(r.box, 'written on the scrolled content').toMatchObject({ s: { x: 0, y: 400 } });
  expect.soft((r.reload as { noteToRow: number }).noteToRow, 'on its row after reload').toBeLessThan(12);
  expect
    .soft((r.wider as { noteToRow: number }).noteToRow, 'on its row once the frame is wider')
    .toBeLessThan(12);
  // In the frame after the change, the note is where it ends: it moved in the frame of the change.
  expect.soft(next, 'sampled before and after the change').toBeGreaterThan(0);
  expect.soft(Math.abs(dx[next]! - dx.at(-1)!), 'moved in the frame of the change').toBeLessThan(2);
  await page.close();
});

test('app frame: a note scrolled out of the app is cut to the frame box', async ({ context, ext }) => {
  const top = `${A}/shell.html?sandbox=allow-scripts`;
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  const f = await appFrame(page);
  await page.waitForTimeout(800);
  await ringRow(page, ext, top, f, 'r3');
  await page.waitForTimeout(500);
  const cutOf = () =>
    inLayer(page, (root) => {
      const g = root.querySelector('g[data-note]')!;
      const box = g.closest('svg')!.parentElement!;
      const b = box.getBoundingClientRect();
      return {
        tag: box.localName,
        overflow: getComputedStyle(box).overflow,
        box: { x: b.left, y: b.top, w: b.width, h: b.height },
        ink: g.getBoundingClientRect().top,
      };
    });
  await f.evaluate(() => scrollTo(0, 300));
  await page.waitForTimeout(600);
  const c = (await cutOf())!;
  const fr = (await (await f.frameElement()).boundingBox())!;
  // The header's pixels, where the ink would be without the cut: none of the pen's dark blue.
  const shot = await page.screenshot({ clip: { x: fr.x, y: 0, width: 300, height: fr.y } });
  const r = { cut: c, frame: fr, shotBytes: shot.length };
  console.log(`APPFRAME cut ${JSON.stringify(r)}`);
  expect(c.ink).toBeLessThan(fr.y);
  expect(c.tag).toBe('div');
  expect(c.overflow).toBe('hidden');
  expect(Math.abs(c.box.x - fr.x) + Math.abs(c.box.y - fr.y)).toBeLessThan(1);
  expect(Math.abs(c.box.w - fr.width) + Math.abs(c.box.h - fr.height)).toBeLessThan(1);
  await page.close();
});

test('app frame: after a reload into a frame PageInk cannot get into, the note waits in the tray', async ({
  context,
  ext,
}) => {
  test.setTimeout(90_000);
  const top = `${A}/shell.html?sandbox=allow-scripts`;
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  const f = await appFrame(page);
  await page.waitForTimeout(800);
  await f.evaluate(() => scrollTo(0, 120));
  await ringRow(page, ext, top, f, 'r8');
  await page.waitForTimeout(600);
  // The same shell, its frame now showing a page no extension gets into.
  const silent = await ext.evaluate(() => chrome.runtime.getURL('pdf.html'));
  const shown: number[] = [];
  const tray: string[] = [];
  const s = (await notesOf(ext, top))[0]!;
  await page.evaluate((u) => localStorage.setItem('silent', u), silent);
  await page.goto(`${top}#silent`);
  await page.reload();
  await stubDone(page);
  expect(page.frames().some((x) => x.url().startsWith('chrome-extension://'))).toBe(true);
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(400);
    const info = await layerInfo(page);
    shown.push(
      (await inLayer(
        page,
        (root) =>
          [...root.querySelectorAll('g[data-note]')].filter((g) => {
            const box = g.closest('svg')?.parentElement;
            return !box || getComputedStyle(box).visibility !== 'hidden';
          }).length,
      )) ?? 0,
    );
    tray.push(info?.badge?.text ?? info?.bar?.tray ?? '');
  }
  const r = { box: boxOf(s), shownEach400ms: shown, trayEach400ms: tray };
  console.log(`APPFRAME silent reload ${JSON.stringify(r)}`);
  expect.soft(r.box?.s, 'written on the content').toBeTruthy();
  expect.soft(Math.max(...shown), 'never shown at a guess').toBe(0);
  expect.soft(tray.at(-1), 'then counted in the tray').toBe('1');
  await page.close();
});

test('app frame no extension gets into: with Draw off a finger tap reaches it', async ({ context, ext }) => {
  test.setTimeout(120_000);
  const silent = await ext.evaluate(() => chrome.runtime.getURL('pdf.html'));
  const top = `${A}/shell.html?sandbox=none&src=${encodeURIComponent(silent)}`;
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  await page.waitForTimeout(800);
  const tab = await tabId(ext, `${A}/shell.html*`);
  const fr = page.frames().find((x) => x.url().startsWith('chrome-extension://'))!;
  await fr.evaluate(() => {
    const w = window as unknown as { seen: Record<string, number> };
    w.seen = {};
    for (const t of ['pointerdown', 'click', 'touchstart'])
      addEventListener(t, () => (w.seen[t] = (w.seen[t] ?? 0) + 1), true);
  });
  const seen = () => fr.evaluate(() => ({ ...(window as unknown as { seen: Record<string, number> }).seen }));
  const b = (await (await fr.frameElement()).boundingBox())!;
  const c = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  await touch(page, [[c]]);
  await page.waitForTimeout(400);
  const off = await seen();
  await setDraw(ext, tab, true);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  await page.waitForTimeout(800);
  await touch(page, [[c]]);
  await touch(page, [line({ x: c.x, y: c.y + 100 }, { x: c.x, y: c.y - 100 }, 10)]);
  await page.waitForTimeout(400);
  const on = await seen();
  const r = { drawOff: off, drawOn: on, notes: (await notesOf(ext, top)).length };
  console.log(`APPFRAME silent ${JSON.stringify(r)}`);
  expect(off.click).toBe(1);
  await page.close();
});

/** The stroke colours of every note the top page draws, as computed, and the blend of its surface. */
const inkColours = (page: Page) =>
  inLayer(page, (root) => ({
    theme: (root.host as HTMLElement).dataset.theme ?? '',
    strokes: [...root.querySelectorAll<SVGPathElement>('g[data-note] path[data-stroke]')].map((p) => {
      const cs = getComputedStyle(p);
      return cs.fill && cs.fill !== 'none' ? cs.fill : cs.stroke;
    }),
    /** The highlighter's strokes: their colour and how their surface blends with the page. */
    hi: [...root.querySelectorAll<SVGPathElement>('svg.hi g[data-note] path[data-stroke]')].map((p) => ({
      fill: getComputedStyle(p).fill,
      blend: getComputedStyle(p.closest('svg')!).mixBlendMode,
    })),
  }));

/** The frame's own layer theme, when it has one. */
const frameTheme = (f: Frame) =>
  inLayer(f, (root) => (root.host as HTMLElement).dataset.theme ?? '').catch(() => null);

const lum = (c: string): number | null => {
  const m = c.match(/rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/);
  if (!m) return null;
  const ch = (v: number) => {
    const x = v / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  };
  return Math.round((0.2126 * ch(+m[1]!) + 0.7152 * ch(+m[2]!) + 0.0722 * ch(+m[3]!)) * 100) / 100;
};

for (const c of [
  { name: 'dark shell, light app', q: 'tone=dark', scheme: 'light' as const, dark: false },
  {
    name: 'shell that follows the system, system dark, light app',
    q: 'tone=scheme',
    scheme: 'dark' as const,
    dark: false,
  },
  { name: 'plain light shell, system dark, light app', q: '', scheme: 'dark' as const, dark: false },
  { name: 'light shell, dark app', q: 'tone=light&app=dark', scheme: 'light' as const, dark: true },
]) {
  test(`app frame pen colour: ${c.name}`, async ({ context, ext }) => {
    const top = `${A}/shell.html?sandbox=allow-scripts&${c.q}`;
    const page = await context.newPage();
    await page.emulateMedia({ colorScheme: c.scheme });
    await page.goto(top);
    await stubDone(page);
    const f = await appFrame(page);
    await page.waitForTimeout(800);
    await ringRow(page, ext, top, f, 'r6');
    await page.waitForTimeout(500);
    const ink = (await inkColours(page))!;
    const appBg = await f.evaluate(() => getComputedStyle(document.body).backgroundColor);
    await page.reload();
    await stubDone(page);
    await appFrame(page);
    await page.waitForTimeout(1500);
    const again = (await inkColours(page))!;
    const r = {
      topTheme: ink.theme,
      frameTheme: await frameTheme(f),
      stroke: ink.strokes[0],
      strokeLum: lum(ink.strokes[0] ?? ''),
      afterReload: again.strokes[0],
      appBgLum: lum(appBg),
      stored: boxOf((await notesOf(ext, top))[0])?.th,
    };
    console.log(`APPFRAME colour ${c.name} ${JSON.stringify(r)}`);
    // Readable on what is under it: dark ink on the light app, light ink on the dark one, also
    // after a reload, and kept with the note.
    if (c.dark) expect.soft(r.strokeLum!, 'light ink on the dark app').toBeGreaterThan(0.6);
    else expect.soft(r.strokeLum!, 'dark ink on the light app').toBeLessThan(0.3);
    expect.soft(r.afterReload, 'the same after a reload').toBe(r.stroke);
    expect.soft(r.stored, 'kept with the note').toBe(c.dark ? 'dark' : 'light');
    await page.close();
  });
}

test('app frame highlighter: on a light app in a dark shell it blends as on a light page', async ({
  context,
  ext,
}) => {
  const top = `${A}/shell.html?sandbox=allow-scripts&tone=dark`;
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  const f = await appFrame(page);
  await page.waitForTimeout(800);
  const tab = await tabId(ext, `${A}/shell.html*`);
  // The highlighter, by its key with the focus on the page.
  await ringRow(page, ext, top, f, 'r2');
  await setDraw(ext, tab, true);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  await page.keyboard.press('h');
  await expect.poll(async () => (await layerInfo(page))?.bar?.tool).toMatch(/Highlighter/);
  const row = await rowBox(f, 'r6');
  const n = (await notesOf(ext, top)).length;
  await stroke(
    page,
    line({ x: row.x + 10, y: row.y + row.h / 2 }, { x: row.x + row.w, y: row.y + row.h / 2 }),
    {
      kind: 'mouse',
    },
  );
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(n + 1);
  await page.waitForTimeout(500);
  const ink = (await inkColours(page))!;
  console.log(`APPFRAME highlighter ${JSON.stringify(ink)}`);
  expect(ink.hi).toHaveLength(1);
  // The light page's highlighter colour, multiplied into the app under it.
  expect(ink.hi[0]).toEqual({ fill: 'rgb(255, 225, 77)', blend: 'multiply' });
  await page.close();
});

test('app frame pen colour: a frame PageInk cannot get into takes its element background', async ({
  context,
  ext,
}) => {
  const silent = await ext.evaluate(() => chrome.runtime.getURL('pdf.html'));
  const out: Record<string, unknown> = {};
  for (const fbg of ['white', 'none']) {
    // A path of its own for each, so the notes of one are not read as the other's.
    const top = `${A}/shell-${fbg}.html?sandbox=none&tone=dark&fbg=${fbg}&src=${encodeURIComponent(silent)}`;
    const page = await context.newPage();
    await page.goto(top);
    await stubDone(page);
    await page.waitForTimeout(800);
    const tab = await tabId(ext, `${A}/shell-${fbg}.html*`);
    await setDraw(ext, tab, true);
    await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
    await page.waitForTimeout(800);
    const b = (await page.locator('iframe').boundingBox())!;
    const n = (await notesOf(ext, top)).length;
    await stroke(page, ring({ x: b.x + 200, y: b.y + 150 }, 80, 20), { kind: 'mouse' });
    await expect.poll(async () => (await notesOf(ext, top)).length).toBe(n + 1);
    await page.waitForTimeout(500);
    const ink = (await inkColours(page))!;
    out[fbg] = {
      stroke: ink.strokes.at(-1),
      lum: lum(ink.strokes.at(-1) ?? ''),
      th: boxOf((await notesOf(ext, top)).at(-1))?.th ?? null,
    };
    await setDraw(ext, tab, false);
    await page.close();
  }
  console.log(`APPFRAME colour silent ${JSON.stringify(out)}`);
  // A white frame element: dark ink. None: nothing tells, so the shell's own (light ink on dark).
  expect.soft((out.white as { lum: number }).lum).toBeLessThan(0.3);
  expect.soft((out.white as { th: string }).th).toBe('light');
  expect.soft((out.none as { th: string | null }).th).toBe(null);
  expect.soft((out.none as { lum: number }).lum).toBeGreaterThan(0.6);
});

for (const c of [
  { name: 'Draw on first, then the frame is made', drawFirst: true, silent: false },
  { name: 'a pen on the shell first, then the frame is made', drawFirst: false, silent: false },
  { name: 'Draw on first, then a frame no extension gets into is made', drawFirst: true, silent: true },
]) {
  test(`app frame made late: ${c.name}`, async ({ context, ext }) => {
    const silent = c.silent
      ? `&src=${encodeURIComponent(await ext.evaluate(() => chrome.runtime.getURL('pdf.html')))}`
      : '';
    const top = `${A}/shell.html?sandbox=${c.silent ? 'none' : 'allow-scripts'}&late=1${silent}`;
    const page = await context.newPage();
    await page.goto(top);
    await stubDone(page);
    await page.waitForTimeout(600);
    const tab = await tabId(ext, `${A}/shell.html*`);
    if (c.drawFirst) {
      await setDraw(ext, tab, true);
      await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
    } else {
      const side = (await page.locator('#side p').first().boundingBox())!;
      await stroke(page, line({ x: side.x + 20, y: side.y + 8 }, { x: side.x + 200, y: side.y + 10 }));
      await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
    }
    const n0 = (await notesOf(ext, top)).length;
    await page.evaluate(() => (window as unknown as { rerender: () => void }).rerender());
    let target: Rect;
    if (c.silent) {
      await page.waitForTimeout(1500);
      const b = (await page.locator('iframe').boundingBox())!;
      target = { x: b.x + 100, y: b.y + 100, w: 200, h: 40 };
    } else {
      const f = await appFrame(page);
      await page.waitForTimeout(800);
      target = await rowBox(f, 'r4');
    }
    const tries: number[] = [];
    for (let i = 0; i < 3; i++) {
      await stroke(page, ring({ x: target.x + target.w / 2, y: target.y + target.h / 2 + i * 50 }, 80, 14));
      await page.waitForTimeout(1200);
      tries.push((await notesOf(ext, top)).length - n0);
    }
    console.log(`APPFRAME late ${c.name} ${JSON.stringify({ notesAfterEachStroke: tries })}`);
    expect(tries).toEqual([1, 2, 3]);
    await page.close();
  });
}

test('app frame: a note over the app does not move when the shell side panel scrolls', async ({
  context,
  ext,
}) => {
  const top = `${A}/shell.html?sandbox=allow-scripts&long=1`;
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  const f = await appFrame(page);
  await page.waitForTimeout(800);
  await ringRow(page, ext, top, f, 'r6');
  await page.waitForTimeout(500);
  const a = (await drawnTop(page))[0]!;
  await page.locator('#side').evaluate((el) => el.scrollBy(0, 300));
  await page.waitForTimeout(800);
  const side = (await page.locator('#side').boundingBox())!;
  await page.mouse.move(side.x + 100, side.y + 200);
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(800);
  const b = (await drawnTop(page))[0]!;
  const r = {
    sideScroll: await page.locator('#side').evaluate((el) => el.scrollTop),
    noteMoved: dist(a.c, b.c),
  };
  console.log(`APPFRAME side scroll ${JSON.stringify(r)}`);
  expect(r.sideScroll).toBeGreaterThan(0);
  expect(r.noteMoved).toBeLessThan(2);
  await page.close();
});

/** A pen that hovers along points, no button held. */
async function hoverPen(page: Page, pts: Pt[]): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  for (const p of pts)
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: p.x,
      y: p.y,
      pointerType: 'pen',
      buttons: 0,
    } as never);
  await cdp.detach();
}

test('app frame: a pen hovering or writing over the app selects no text', async ({ context, ext }) => {
  test.setTimeout(120_000);
  const top = `${A}/shell.html?sandbox=allow-scripts%20allow-same-origin`;
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  const f = await appFrame(page);
  await page.waitForTimeout(800);
  const tab = await tabId(ext, `${A}/shell.html*`);
  await f.evaluate(() => {
    const w = window as unknown as { sel: Record<string, number> };
    w.sel = {};
    for (const t of ['selectstart', 'selectionchange', 'pointerdown', 'pointermove', 'dragstart'])
      document.addEventListener(t, () => (w.sel[t] = (w.sel[t] ?? 0) + 1), true);
  });
  const state = async () => {
    const s = await f.evaluate(() => ({
      ...(window as unknown as { sel: Record<string, number> }).sel,
      text: getSelection()?.toString().slice(0, 40) ?? '',
    }));
    await f.evaluate(() => {
      getSelection()?.removeAllRanges();
      (window as unknown as { sel: Record<string, number> }).sel = {};
    });
    return s;
  };
  const across = async (id: string) => {
    const b = await rowBox(f, id);
    return line({ x: b.x + 10, y: b.y + b.h / 2 }, { x: b.x + b.w - 10, y: b.y + b.h / 2 + 2 }, 6);
  };
  const r: Record<string, unknown> = {};
  await state();
  await hoverPen(page, await across('r2'));
  await page.waitForTimeout(300);
  r.hoverBeforeTools = await state();
  await stroke(page, await across('r3'));
  await page.waitForTimeout(1200);
  r.firstStrokeDrawOff = { ...(await state()), notes: (await notesOf(ext, top)).length };
  await hoverPen(page, await across('r4'));
  await page.waitForTimeout(300);
  r.hoverToolsLoaded = await state();
  await stroke(page, await across('r5'));
  await page.waitForTimeout(800);
  r.secondStrokeDrawOff = { ...(await state()), notes: (await notesOf(ext, top)).length };
  await setDraw(ext, tab, true);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  await page.waitForTimeout(400);
  await stroke(page, await across('r7'));
  await page.waitForTimeout(800);
  r.strokeDrawOn = { ...(await state()), notes: (await notesOf(ext, top)).length };
  await setDraw(ext, tab, false);
  await page.waitForTimeout(400);
  // A mouse drag with Draw off selects as it would without the extension.
  const m = await across('r9');
  await page.mouse.move(m[0]!.x, m[0]!.y);
  await page.mouse.down();
  await page.mouse.move(m.at(-1)!.x, m.at(-1)!.y, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  r.mouseDragDrawOff = await state();
  console.log(`APPFRAME select ${JSON.stringify(r)}`);
  for (const k of [
    'hoverBeforeTools',
    'firstStrokeDrawOff',
    'hoverToolsLoaded',
    'secondStrokeDrawOff',
    'strokeDrawOn',
  ])
    expect.soft((r[k] as { text: string }).text, k).toBe('');
  expect.soft((r.mouseDragDrawOff as { text: string }).text, 'mouse selects').not.toBe('');
  await page.close();
});

test('app frame, the real shape: a dark shell over an app that follows a dark system on a white box', async ({
  context,
  ext,
}) => {
  // The app's own PageInk reads what is painted under the stroke, not only the document's colours.
  const top = `${A}/shell.html?shape=real`;
  const page = await context.newPage();
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(top);
  await stubDone(page);
  const f = await appFrame(page);
  await page.waitForTimeout(800);
  const row = await rowBox(f, 'r6');
  await stroke(page, ring(mid(row), row.w / 2, row.h / 2 + 4));
  await page.waitForTimeout(250);
  // The live stroke the frame draws while the pen writes, and the note the top page keeps.
  const live = await inLayer(f, (root) => {
    const c = [...root.querySelectorAll('canvas')].find((x) => x.width > 0);
    const ctx = c?.getContext('2d');
    const d = ctx?.getImageData(0, 0, c!.width, c!.height).data;
    if (!d) return null;
    for (let i = 3; i < d.length; i += 4) if (d[i]! > 200) return [d[i - 3], d[i - 2], d[i - 1]];
    return null;
  }).catch(() => null);
  await expect.poll(async () => (await notesOf(ext, top)).length, { timeout: 15_000 }).toBe(1);
  await page.waitForTimeout(500);
  const ink = (await inkColours(page))!;
  const r = {
    stroke: ink.strokes[0],
    strokeLum: lum(ink.strokes[0] ?? ''),
    live,
    stored: boxOf((await notesOf(ext, top))[0]),
  };
  console.log(`APPFRAME real shape colour ${JSON.stringify(r)}`);
  expect.soft(r.strokeLum!, 'dark ink on the white box').toBeLessThan(0.3);
  expect.soft(r.stored?.th, 'kept with the note').toBe('light');
  if (live) expect.soft(lum(`rgb(${live.join(',')})`)!, 'the live stroke is dark too').toBeLessThan(0.3);
  // The frame's own layer, which draws the live stroke, takes the same theme.
  expect.soft(await frameTheme(f), 'the frame layer draws its live stroke in light colours').toBe('light');
  await page.close();
});

test('app frame, the real shape: the bar shows and is reachable, and the note follows the app', async ({
  context,
  ext,
}) => {
  const top = `${A}/shell.html?shape=real`;
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  const f = await appFrame(page);
  await page.waitForTimeout(800);
  const { c: rc } = await ringRow(page, ext, top, f, 'r6');
  await page.waitForTimeout(1200);
  const bar = await inLayer(page, (root) => {
    const b = root.querySelector<HTMLElement>('.iu [role="toolbar"]');
    const r = b?.getBoundingClientRect();
    return r?.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
  });
  const hit = bar
    ? await page.evaluate(
        ([x, y]) => document.elementFromPoint(x as number, y as number)?.localName ?? null,
        [bar.x, bar.y] as const,
      )
    : null;
  await f.evaluate(() => scrollTo(0, 200));
  await page.waitForTimeout(600);
  const rcS = mid(await rowBox(f, 'r6'));
  const d = (await drawnTop(page))[0];
  const r = { bar, hit, noteToRow: d ? dist(d.c, rcS) : null, rowMoved: Math.round(rc.y - rcS.y) };
  console.log(`APPFRAME real shape bar ${JSON.stringify(r)}`);
  expect.soft(hit, 'the bar is what a finger reaches').toBe('ink-layer');
  expect.soft(r.noteToRow!, 'on its row after the app scrolled').toBeLessThan(12);
  await page.close();
});

test('app frame: with ink off for the shell page, a pen over the app leaves no ink and the app gets the pen', async ({
  context,
  ext,
}) => {
  await seedStorage(ext, { cfg: { off: ['localhost'] } });
  const top = `${A}/shell.html?shape=real`;
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  const f = await appFrame(page);
  await page.waitForTimeout(800);
  await f.evaluate(() => {
    const w = window as unknown as { downs: number };
    w.downs = 0;
    addEventListener('pointerdown', () => w.downs++, true);
  });
  const row = await rowBox(f, 'r6');
  await stroke(page, ring(mid(row), row.w / 2, row.h / 2 + 4));
  await page.waitForTimeout(3000);
  // What the frame still paints of the stroke, on its live canvas, three seconds on.
  const held = await inLayer(f, (root) =>
    [...root.querySelectorAll('canvas')].some((c) => {
      const d = c.getContext('2d')?.getImageData(0, 0, c.width, c.height).data;
      return !!d && d.some((v, i) => i % 4 === 3 && v > 0);
    }),
  ).catch(() => false);
  const r = {
    held,
    frameLayer: await inLayer(f, (root) => !!root).catch(() => false),
    downs: await f.evaluate(() => (window as unknown as { downs: number }).downs),
    stored: (await notesOf(ext, top)).length,
  };
  console.log(`APPFRAME site off ${JSON.stringify(r)}`);
  // A second stroke: nothing of PageInk wakes in the frame, and the app hears it as without PageInk.
  await f.evaluate(() => {
    const w = window as unknown as { sel: number };
    w.sel = 0;
    document.addEventListener('selectionchange', () => w.sel++);
  });
  const row2 = await rowBox(f, 'r9');
  await stroke(page, line({ x: row2.x + 10, y: row2.y + 20 }, { x: row2.x + 250, y: row2.y + 22 }));
  await page.waitForTimeout(800);
  const again = {
    layer: await inLayer(f, (root) => !!root).catch(() => null),
    downs: await f.evaluate(() => (window as unknown as { downs: number }).downs),
  };
  console.log(`APPFRAME site off again ${JSON.stringify(again)}`);
  expect.soft(r.stored).toBe(0);
  expect.soft(!!r.held, 'no ink held in the frame').toBe(false);
  expect.soft(r.downs, 'the app hears the pen').toBe(1);
  expect.soft(again.layer ?? false, 'no PageInk layer in the frame').toBe(false);
  expect.soft(again.downs, 'the app hears the second pen').toBe(2);
  await page.close();
});

type Node0 = {
  nodeName: string;
  backendNodeId: number;
  children?: Node0[];
  shadowRoots?: Node0[];
  contentDocument?: Node0;
};

/**
 * The paths of the ink an app frame holds on its own content (content/held.ts), put on the frame's
 * window as `__held` so a script there can read them in each animation frame. Returns how many
 * groups of ink (notes) the frame holds. Its boxes have closed shadow roots, read through the
 * browser's tools as the layer is.
 */
async function exposeHeld(page: Page, f: Frame): Promise<number> {
  await f.evaluate(() => {
    (window as unknown as { __held: Element[] }).__held = [];
  });
  // The target that has the frame: its own, or that of the nearest frame above it in another process.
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

/** Notes the top page shows with its own drawing (not hidden because a frame holds them). */
const shownTop = (page: Page) =>
  inLayer(
    page,
    (root) =>
      [...root.querySelectorAll('g[data-note]')].filter(
        (g) => g.querySelector('path') && getComputedStyle(g).visibility !== 'hidden',
      ).length,
  );

/**
 * In each of n animation frames of the app, the held ink's top less its row's top; `fling` scrolls
 * the app as a finger does, by the browser's own touch scroll, while it samples.
 */
const trackHeld = (f: Frame, row: string, n: number, step: number) =>
  f.evaluate(
    ([id, k, s]) =>
      new Promise<{ d: number[]; moved: number }>((done) => {
        const w = window as unknown as { __held: Element[] };
        // The paths of the version the frame shows now: a newer one replaces the boxes.
        const p = w.__held.find((e) => e.isConnected)!;
        const r = document.getElementById(id as string)!;
        const d: number[] = [];
        const y0 = scrollY;
        let i = 0;
        const tick = () => {
          if (s) scrollTo(0, y0 + (i + 1) * (s as number));
          d.push(Math.round((p.getBoundingClientRect().top - r.getBoundingClientRect().top) * 10) / 10);
          if (++i < (k as number)) requestAnimationFrame(tick);
          else done({ d, moved: scrollY - y0 });
        };
        requestAnimationFrame(tick);
      }),
    [row, n, step] as const,
  );

test('app frame, the real shape: the app frame draws the note on its content, on its row in every frame of a scroll and a fling, drawn once', async ({
  context,
  ext,
}) => {
  test.setTimeout(150_000);
  const top = `${A}/shell.html?shape=real`;
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  let f = await appFrame(page);
  await page.waitForTimeout(800);
  await ringRow(page, ext, top, f, 'r8');
  await expect.poll(() => exposeHeld(page, f), { timeout: 15_000 }).toBe(1);
  await expect.poll(() => shownTop(page)).toBe(0);
  const r: Record<string, unknown> = { drawnInFrames: await drawnInFrames(page) };
  const base = (await trackHeld(f, 'r8', 1, 0)).d[0]!;
  // The ring round the row starts a few px above the row's top: the held ink is on its row.
  r.base = base;
  // 40 frames of 6 px, from the app's own animation frames.
  const sc = await trackHeld(f, 'r8', 40, 6);
  r.scroll = { worst: Math.max(...sc.d.map((v) => Math.abs(v - base))), moved: sc.moved };
  await f.evaluate(() => scrollTo(0, 0));
  await page.waitForTimeout(300);
  // A fling: the browser's own touch scroll, fast, over the app.
  const fb = (await (await f.frameElement()).boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const sampling = trackHeld(f, 'r8', 90, 0);
  await cdp.send('Input.synthesizeScrollGesture', {
    x: Math.round(fb.x + fb.width / 2),
    y: Math.round(fb.y + fb.height * 0.8),
    yDistance: -1200,
    speed: 4000,
    gestureSourceType: 'touch',
  });
  const fl = await sampling;
  await cdp.detach();
  r.fling = {
    worst: Math.max(...fl.d.map((v) => Math.abs(v - base))),
    moved: await f.evaluate(() => scrollY),
  };
  r.afterScrollShownTop = await shownTop(page);
  // Reload: the frame has a new address; the note is held again once it says where its content is.
  await page.reload();
  await stubDone(page);
  f = await appFrame(page);
  await expect.poll(() => exposeHeld(page, f), { timeout: 15_000 }).toBe(1);
  await expect
    .poll(() => shownTop(page), { timeout: 5000 })
    .toBe(0)
    .catch(() => {});
  r.reloadShownTop = await shownTop(page);
  await page.waitForTimeout(500);
  await exposeHeld(page, f);
  r.reloadOnRow = Math.abs((await trackHeld(f, 'r8', 1, 0)).d[0]! - base);
  // The shell makes the frame again.
  await page.evaluate(() => (window as unknown as { rerender: () => void }).rerender());
  f = await appFrame(page);
  await expect.poll(() => exposeHeld(page, f), { timeout: 15_000 }).toBe(1);
  await page.waitForTimeout(500);
  await exposeHeld(page, f);
  r.rerenderOnRow = Math.abs((await trackHeld(f, 'r8', 1, 0)).d[0]! - base);
  // The frame says it shows the ink a moment after it draws it.
  await expect
    .poll(() => shownTop(page), { timeout: 5000 })
    .toBe(0)
    .catch(() => {});
  r.rerenderShownTop = await shownTop(page);
  r.stored = (await notesOf(ext, top)).length;
  console.log(`APPFRAME held ${JSON.stringify(r)}`);
  test.info().annotations.push({ type: 'held per frame', description: JSON.stringify(r) });
  expect.soft(r.drawnInFrames, 'no guest layer draws it').toBe(0);
  expect.soft(Math.abs(base), 'held on its row: top of the ring less top of the row').toBeLessThan(12);
  expect.soft((r.scroll as { worst: number }).worst, 'scroll, worst px').toBeLessThanOrEqual(1);
  expect.soft((r.fling as { worst: number }).worst, 'fling, worst px').toBeLessThanOrEqual(1);
  expect.soft((r.fling as { moved: number }).moved, 'the fling scrolled the app').toBeGreaterThan(300);
  expect.soft(r.afterScrollShownTop, 'the page does not draw it too').toBe(0);
  expect.soft(r.reloadShownTop, 'after reload, drawn once').toBe(0);
  expect.soft(r.reloadOnRow as number, 'after reload, on its row').toBeLessThanOrEqual(1);
  expect.soft(r.rerenderOnRow as number, 'after re-render, on its row').toBeLessThanOrEqual(1);
  expect.soft(r.rerenderShownTop, 'after re-render, drawn once').toBe(0);
  expect.soft(r.stored).toBe(1);
  await page.close();
});

const HELD_VARIANTS = [
  { name: 'opaque origin', q: 'sandbox=allow-scripts%20allow-forms' },
  { name: 'a frame in a frame, blob', q: 'sandbox=allow-scripts%20allow-same-origin&inner=blob' },
  { name: 'a blank inner frame a script wrote', q: 'sandbox=allow-scripts%20allow-same-origin&inner=write' },
];
for (const v of HELD_VARIANTS) {
  test(`app frame held: ${v.name}, each note drawn once across the page and its frames`, async ({
    context,
    ext,
  }) => {
    test.setTimeout(120_000);
    const top = `${A}/shell.html?${v.q}`;
    const page = await context.newPage();
    await page.goto(top);
    await stubDone(page);
    const f = await appFrame(page);
    await page.waitForTimeout(800);
    await ringRow(page, ext, top, f, 'r4');
    await ringRow(page, ext, top, f, 'r7');
    await expect.poll(() => exposeHeld(page, f), { timeout: 15_000 }).toBe(2);
    await expect.poll(() => shownTop(page)).toBe(0);
    await f.evaluate(() => scrollTo(0, 120));
    await page.waitForTimeout(400);
    const r = {
      held: await exposeHeld(page, f),
      shownTop: await shownTop(page),
      guest: await drawnInFrames(page),
      onRow: await f.evaluate(() => {
        const p = (window as unknown as { __held: Element[] }).__held;
        const a = p.filter((e) => e.isConnected).map((e) => e.getBoundingClientRect());
        const r4 = document.getElementById('r4')!.getBoundingClientRect();
        const r7 = document.getElementById('r7')!.getBoundingClientRect();
        return a.map((b) =>
          Math.round(
            Math.min(
              Math.abs(b.top + b.height / 2 - (r4.top + r4.height / 2)),
              Math.abs(b.top + b.height / 2 - (r7.top + r7.height / 2)),
            ),
          ),
        );
      }),
    };
    console.log(`APPFRAME held ${v.name} ${JSON.stringify(r)}`);
    expect.soft(r.held + (r.shownTop ?? 0) + r.guest, 'each note drawn once').toBe(2);
    expect.soft(r.held, 'held by the frame').toBe(2);
    for (const d of r.onRow) expect.soft(d, 'on its row').toBeLessThan(8);
    await page.close();
  });
}

/** The fill of each path the app frame holds now, as computed in the frame. */
/** The colour name of each stroke of a stored note. */
const colours = (n: InkNote | undefined): string[] =>
  (n?.strokes ?? []).map((x) => (x as { color?: string }).color ?? '');

const heldFills = (f: Frame) =>
  f.evaluate(() =>
    (window as unknown as { __held: Element[] }).__held
      .filter((e) => e.isConnected)
      .map((e) => getComputedStyle(e).fill),
  );

test('app frame, the real shape: a colour from the pen options and the eraser that cuts on a note the frame holds, drawn once, and undo', async ({
  context,
  ext,
}) => {
  test.setTimeout(150_000);
  const top = `${A}/shell.html?shape=real`;
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  const f = await appFrame(page);
  await page.waitForTimeout(800);
  const tab = await tabId(ext, `${A}/shell.html*`);
  await setDraw(ext, tab, true);
  await expect.poll(async () => (await layerInfo(page))?.bar?.tool).toBe('Pen');
  // The first pen, pressed again, opens its options: blue.
  await barClick(page, 'Pen');
  await barClick(page, 'Blue');
  await page.keyboard.press('Escape');
  // The pen writes over the app with Draw off, as a pen does: the app frame hands the stroke on.
  await setDraw(ext, tab, false);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(false);
  const { c } = await ringRow(page, ext, top, f, 'r8');
  const wrote = (await notesOf(ext, top))[0]!;
  const r: Record<string, unknown> = {
    stored: colours(wrote),
    th: boxOf(wrote)?.th,
  };
  await expect.poll(() => exposeHeld(page, f), { timeout: 15_000 }).toBe(1);
  await expect.poll(() => shownTop(page)).toBe(0);
  // The frame can draw a newer version while it is read: each read exposes the ink it holds now.
  const heldNow = async (): Promise<string[]> => {
    await exposeHeld(page, f);
    return heldFills(f);
  };
  await expect.poll(async () => (await heldNow()).length).toBe(1);
  r.fills = await heldNow();
  // The eraser, pressed again, opens its options: part of a stroke. One pass down through the ring.
  await setDraw(ext, tab, true);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  await barClick(page, 'Eraser');
  await expect.poll(async () => (await layerInfo(page))?.bar?.tool).toBe('Eraser');
  await barClick(page, 'Eraser');
  await barClick(page, 'Part of a stroke');
  await page.keyboard.press('Escape');
  await setDraw(ext, tab, false);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(false);
  const row = await rowBox(f, 'r8');
  await stroke(page, line({ x: c.x, y: c.y - row.h - 20 }, { x: c.x, y: c.y + row.h + 20 }, 4));
  await expect
    .poll(async () => (await notesOf(ext, top))[0]?.strokes.some((x) => x.id === wrote.strokes[0]!.id))
    .toBe(false);
  const cut = (await notesOf(ext, top))[0]!.strokes;
  r.pieces = cut.length;
  r.piecesColour = [...new Set(colours((await notesOf(ext, top))[0]))];
  await expect.poll(() => exposeHeld(page, f), { timeout: 15_000 }).toBe(1);
  await expect.poll(() => shownTop(page)).toBe(0);
  await expect
    .poll(async () => (await heldNow()).length)
    .toBe(cut.length)
    .catch(() => {});
  r.cutHeldPaths = (await heldNow()).length;
  r.cutDrawn = (await exposeHeld(page, f)) + ((await shownTop(page)) ?? 0) + (await drawnInFrames(page));
  // Undo brings the whole stroke back, held by the frame again and drawn once.
  await setDraw(ext, tab, true);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  await barClick(page, 'Undo');
  await setDraw(ext, tab, false);
  await expect.poll(async () => (await notesOf(ext, top))[0]?.strokes.length).toBe(1);
  await expect.poll(() => exposeHeld(page, f), { timeout: 15_000 }).toBe(1);
  await expect.poll(() => shownTop(page)).toBe(0);
  await expect
    .poll(async () => (await heldNow()).length)
    .toBe(1)
    .catch(() => {});
  r.undoFills = await heldNow();
  r.undoHeldPaths = (r.undoFills as string[]).length;
  r.undoDrawn = (await exposeHeld(page, f)) + ((await shownTop(page)) ?? 0) + (await drawnInFrames(page));
  r.notes = (await notesOf(ext, top)).length;
  console.log(`APPFRAME options held ${JSON.stringify(r)}`);
  // Blue (ink-3) in the theme of what is under the ink: the light app takes light colours.
  const blue = r.th === 'dark' ? 'rgb(127, 176, 255)' : 'rgb(31, 95, 209)';
  expect.soft(r.stored, 'written in the colour picked').toEqual(['ink-3']);
  expect.soft(r.th, 'the light app under the ink').toBe('light');
  expect.soft(r.fills, 'the frame draws it in that colour').toEqual([blue]);
  expect.soft(r.pieces as number, 'cut into pieces').toBeGreaterThanOrEqual(2);
  expect.soft(r.piecesColour, 'the pieces keep the colour').toEqual(['ink-3']);
  expect.soft(r.cutHeldPaths, 'the frame draws every piece').toBe(r.pieces);
  expect.soft(r.cutDrawn, 'drawn once after the cut').toBe(1);
  expect.soft(r.undoHeldPaths, 'undo: one stroke again').toBe(1);
  expect.soft(r.undoFills, 'undo: in the same colour').toEqual([blue]);
  expect.soft(r.undoDrawn, 'drawn once after undo').toBe(1);
  expect.soft(r.notes).toBe(1);
  await page.close();
});

/** Where the bar's toolbar is, and what a finger reaches there. */
async function barHit(page: Page): Promise<{ bar: Pt | null; hit: string | null }> {
  const bar = await inLayer(page, (root) => {
    const b = root.querySelector<HTMLElement>('.iu [role="toolbar"]');
    const r = b?.getBoundingClientRect();
    return r?.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
  }).catch(() => null);
  const hit = bar
    ? await page.evaluate(
        ([x, y]) => document.elementFromPoint(x as number, y as number)?.localName ?? null,
        [bar.x, bar.y] as const,
      )
    : null;
  return { bar, hit };
}

for (const p of [
  { name: 'a modal dialog', arg: 0 },
  { name: 'an open popover', arg: 1 },
]) {
  test(`app frame, the real shape: the bar shows over ${p.name} of the shell, and a tap on it works`, async ({
    context,
    ext,
  }) => {
    const top = `${A}/shell.html?shape=real&modal=1`;
    const page = await context.newPage();
    await page.goto(top);
    await stubDone(page);
    const f = await appFrame(page);
    await page.waitForTimeout(800);
    await ringRow(page, ext, top, f, 'r6');
    await expect.poll(async () => (await barHit(page)).hit).toBe('ink-layer');
    await page.evaluate((a) => (window as unknown as { openModal: (p: number) => void }).openModal(a), p.arg);
    await page.waitForTimeout(800);
    const over = await barHit(page);
    // A tap on the bar's Draw button turns Draw on.
    const draw0 = (await layerInfo(page))?.bar?.draw;
    const btn = await inLayer(page, (root) => {
      const b = root.querySelector<HTMLElement>('.iu [role="toolbar"] button[aria-label="Draw"]');
      const r = b?.getBoundingClientRect();
      return r?.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
    });
    if (btn) await page.mouse.click(btn.x, btn.y);
    await page.waitForTimeout(500);
    const draw1 = (await layerInfo(page))?.bar?.draw;
    await page.evaluate(() => (window as unknown as { closeModal: () => void }).closeModal());
    await page.waitForTimeout(500);
    const after = await barHit(page);
    const r = { over, draw0, draw1, after };
    console.log(`APPFRAME bar over ${p.name} ${JSON.stringify(r)}`);
    expect.soft(over.hit, 'the bar is what a finger reaches over it').toBe('ink-layer');
    expect.soft(draw1, 'a tap on the bar acts').not.toBe(draw0);
    expect.soft(after.hit, 'still there once it closes').toBe('ink-layer');
    await page.close();
  });
}

test('app frame, the real shape: a shell that removes nodes it did not add keeps the bar and the note', async ({
  context,
  ext,
}) => {
  const top = `${A}/shell.html?shape=real&sweep=1`;
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  const f = await appFrame(page);
  await page.waitForTimeout(800);
  await ringRow(page, ext, top, f, 'r6');
  await page.waitForTimeout(2500);
  const r = {
    ...(await barHit(page)),
    hosts: await page.evaluate(() => document.querySelectorAll('ink-layer').length),
    notes: (await drawnTop(page)).length,
    stored: (await notesOf(ext, top)).length,
  };
  console.log(`APPFRAME swept ${JSON.stringify(r)}`);
  expect.soft(r.hit, 'the bar is what a finger reaches').toBe('ink-layer');
  expect.soft(r.notes, 'the note is drawn').toBe(1);
  expect.soft(r.stored).toBe(1);
  await page.close();
});

/** The text of the note PageInk shows on the page about what to turn on, or null. */
async function noteText(page: Page): Promise<string | null> {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { root } = (await cdp.send('DOM.getDocument', { depth: -1, pierce: true })) as {
      root: Node0 & { nodeValue?: string };
    };
    let out: string | null = null;
    const text = (n: Node0 & { nodeValue?: string }): string =>
      (n.nodeName === '#text' ? (n.nodeValue ?? '') : '') +
      [...(n.children ?? []), ...(n.shadowRoots ?? [])].map((c) => text(c)).join('');
    const walk = (n: Node0): void => {
      if (n.nodeName === 'INK-NOTE') out = text(n);
      for (const c of [...(n.children ?? []), ...(n.shadowRoots ?? [])]) walk(c);
    };
    walk(root);
    return out;
  } finally {
    await cdp.detach().catch(() => {});
  }
}

test('app frame no extension gets into: with Draw on the page says what to turn on, and nothing with Draw off', async ({
  context,
  ext,
}) => {
  const silent = await ext.evaluate(() => chrome.runtime.getURL('pdf.html'));
  const top = `${A}/shell.html?sandbox=none&src=${encodeURIComponent(silent)}`;
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  await page.waitForTimeout(800);
  const tab = await tabId(ext, `${A}/shell.html*`);
  const before = await noteText(page);
  await setDraw(ext, tab, true);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  await expect
    .poll(() => noteText(page), { timeout: 10_000 })
    .toContain('is not allowed in the app on this page');
  const said = await noteText(page);
  console.log(`APPFRAME told ${JSON.stringify({ before, said })}`);
  expect.soft(before, 'nothing with Draw off').toBeNull();
  expect
    .soft(said)
    .toContain(
      'To write on the app itself, click the puzzle piece by the address bar, then PageInk, and allow',
    );
  await page.close();
});

test('app frame pen colour: a loop that starts on a dark app and runs mostly over the white page is dark ink, seen on the page', async ({
  context,
  ext,
}) => {
  const top = `${A}/shell.html?tone=light&app=dark&sandbox=allow-scripts%20allow-same-origin%20allow-forms`;
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  const f = await appFrame(page);
  await page.waitForTimeout(800);
  const fb = (await (await f.frameElement()).boundingBox())!;
  const y = fb.y + 140;
  const n0 = (await notesOf(ext, top)).length;
  // A finger that writes, with Draw on: it stays with the document it went down in, as a pen does
  // on an iPad, so the whole loop is one gesture of the app frame.
  const { cfg } = await readStorage(ext, ['cfg']);
  await seedStorage(ext, { cfg: { ...(cfg as object), touchDraw: 'finger' } });
  await setDraw(ext, await tabId(ext, `${A}/shell.html*`), true);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  await page.waitForTimeout(400);
  // From 40 px inside the dark app, out over the shell's white side panel and back: most of it on the page.
  await touch(page, [
    [
      ...line({ x: fb.x + 40, y }, { x: fb.x - 220, y: y + 30 }, 8),
      ...line({ x: fb.x - 220, y: y + 30 }, { x: fb.x + 30, y: y + 60 }, 8),
    ],
  ]);
  await expect.poll(async () => (await notesOf(ext, top)).length, { timeout: 15_000 }).toBeGreaterThan(n0);
  await page.waitForTimeout(800);
  const notes = await notesOf(ext, top);
  const c = (await inkColours(page))!;
  const r = { th: notes.map((n) => boxOf(n)?.th ?? null), strokes: c.strokes, lum: c.strokes.map(lum) };
  console.log(`APPFRAME loop over page ${JSON.stringify(r)}`);
  for (const l of r.lum) expect.soft(l!, 'dark ink on the white page').toBeLessThan(0.3);
  expect.soft(r.th.includes('dark'), 'no note took the dark app theme').toBe(false);
  await page.close();
});

/** As trackHeld, with the app's list (#rows) scrolling instead of its document. */
const trackList = (f: Frame, row: string, n: number, step: number) =>
  f.evaluate(
    ([id, k, s]) =>
      new Promise<{ d: number[]; moved: number }>((done) => {
        const p = (window as unknown as { __held: Element[] }).__held.find((e) => e.isConnected)!;
        const r = document.getElementById(id as string)!;
        const list = document.getElementById('rows')!;
        const d: number[] = [];
        const y0 = list.scrollTop;
        let i = 0;
        const tick = () => {
          if (s) list.scrollTop = y0 + (i + 1) * (s as number);
          d.push(Math.round((p.getBoundingClientRect().top - r.getBoundingClientRect().top) * 10) / 10);
          if (++i < (k as number)) requestAnimationFrame(tick);
          else done({ d, moved: list.scrollTop - y0 });
        };
        requestAnimationFrame(tick);
      }),
    [row, n, step] as const,
  );

test('app frame, the real shape, a list that scrolls inside the app: the frame draws the note in the list, on its row in every frame of a scroll and a fling, and after a reload', async ({
  context,
  ext,
}) => {
  test.setTimeout(150_000);
  const top = `${A}/shell.html?shape=real&app=escroll`;
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  let f = await appFrame(page);
  await page.waitForTimeout(800);
  expect(await f.evaluate(() => document.scrollingElement!.scrollHeight <= innerHeight + 1)).toBe(true);
  await f.evaluate(() => (document.getElementById('rows')!.scrollTop = 80));
  await page.waitForTimeout(300);
  await ringRow(page, ext, top, f, 'r8');
  await expect.poll(() => exposeHeld(page, f), { timeout: 15_000 }).toBe(1);
  await page.waitForTimeout(500);
  await exposeHeld(page, f);
  const r: Record<string, unknown> = { box: boxOf((await notesOf(ext, top))[0]) };
  const base = (await trackList(f, 'r8', 1, 0)).d[0]!;
  r.base = base;
  r.inList = await f.evaluate(() =>
    (window as unknown as { __held: Element[] }).__held.some(
      (e) =>
        !!e.isConnected &&
        !!document
          .getElementById('rows')!
          .querySelector(':scope > *:last-child')
          ?.localName.endsWith('-held'),
    ),
  );
  const sc = await trackList(f, 'r8', 40, 6);
  r.scroll = { worst: Math.max(...sc.d.map((v) => Math.abs(v - base))), moved: sc.moved };
  await f.evaluate(() => (document.getElementById('rows')!.scrollTop = 0));
  await page.waitForTimeout(300);
  const fb = (await (await f.frameElement()).boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const sampling = trackList(f, 'r8', 90, 0);
  await cdp.send('Input.synthesizeScrollGesture', {
    x: Math.round(fb.x + fb.width / 2),
    y: Math.round(fb.y + fb.height * 0.8),
    yDistance: -900,
    speed: 4000,
    gestureSourceType: 'touch',
  });
  const fl = await sampling;
  await cdp.detach();
  r.fling = {
    worst: Math.max(...fl.d.map((v) => Math.abs(v - base))),
    moved: await f.evaluate(() => document.getElementById('rows')!.scrollTop),
  };
  r.shownTop = await shownTop(page);
  await page.reload();
  await stubDone(page);
  f = await appFrame(page);
  await expect.poll(() => exposeHeld(page, f), { timeout: 15_000 }).toBe(1);
  await page.waitForTimeout(500);
  await exposeHeld(page, f);
  r.reloadOnRow = Math.abs((await trackList(f, 'r8', 1, 0)).d[0]! - base);
  console.log(`APPFRAME held in a list ${JSON.stringify(r)}`);
  expect.soft((r.box as { s?: { e?: string } })?.s?.e, 'the note keeps its list').toMatch(/#rows$/);
  expect.soft(Math.abs(base), 'held on its row').toBeLessThan(12);
  expect.soft(r.inList, 'drawn in the list').toBe(true);
  expect.soft((r.scroll as { worst: number }).worst, 'scroll, worst px').toBeLessThanOrEqual(1);
  expect.soft((r.fling as { worst: number }).worst, 'fling, worst px').toBeLessThanOrEqual(1);
  expect.soft((r.fling as { moved: number }).moved, 'the fling scrolled the list').toBeGreaterThan(200);
  expect.soft(r.shownTop, 'the page does not draw it').toBe(0);
  expect.soft(r.reloadOnRow as number, 'after reload, on its row').toBeLessThanOrEqual(1);
  await page.close();
});

/** The frame of the app with views. */
async function viewsFrame(page: Page): Promise<Frame> {
  let found: Frame | null = null;
  await expect
    .poll(async () => {
      for (const f of page.frames())
        if (
          f !== page.mainFrame() &&
          (await f.evaluate(() => !!document.getElementById('va')).catch(() => false))
        ) {
          found = f;
          return true;
        }
      return false;
    })
    .toBe(true);
  return found!;
}

/**
 * The held ink of the note in each of n frames as painted (read after each frame's paint): its
 * top less the row's top while both are shown, 'hidden' when the ink is hidden, 'wrong' when the
 * ink shows while its row does not, and 'gone' once the page gave the frame a newer drawing. `act` runs in the frame first (a hash, or a render).
 */
const trackView = (f: Frame, row: string, n: number, act = '') =>
  f.evaluate(
    ([id, k, a]) =>
      new Promise<(number | 'hidden' | 'wrong' | 'gone')[]>((done) => {
        const w = window as unknown as { __held: Element[]; render(): void };
        const out: (number | 'hidden' | 'wrong' | 'gone')[] = [];
        const ch = new MessageChannel();
        const read = () => {
          const p = w.__held.find((e) => e.isConnected);
          const r = document.getElementById(id as string);
          const ink = !!p && getComputedStyle(p).visibility !== 'hidden';
          const on = !!r && r.getClientRects().length > 0;
          out.push(
            !p
              ? 'gone'
              : !ink
                ? 'hidden'
                : !on
                  ? 'wrong'
                  : Math.round((p!.getBoundingClientRect().top - r!.getBoundingClientRect().top) * 10) / 10,
          );
          if (out.length < (k as number)) requestAnimationFrame(() => ch.port2.postMessage(0));
          else done(out);
        };
        ch.port1.onmessage = read;
        if (a === 'render') w.render();
        else if (a) location.hash = a as string;
        requestAnimationFrame(() => ch.port2.postMessage(0));
      }),
    [row, n, act] as const,
  );

test('app frame, the real shape, an app with views: the note shows only with the view it was written on, in every frame, after a reload on another view, and on its row when the width changes', async ({
  context,
  ext,
}) => {
  test.setTimeout(180_000);
  const top = `${A}/shell.html?shape=real&app=views`;
  const page = await context.newPage();
  await page.setViewportSize({ width: 1000, height: 760 });
  await page.goto(top);
  await stubDone(page);
  let f = await viewsFrame(page);
  await page.waitForTimeout(800);
  const row = await rowBox(f, 'a6');
  await stroke(page, ring(mid(row), row.w / 2, row.h / 2 + 4));
  await expect.poll(async () => (await notesOf(ext, top)).length, { timeout: 15_000 }).toBe(1);
  await expect.poll(() => exposeHeld(page, f), { timeout: 15_000 }).toBe(1);
  await expect.poll(() => shownTop(page)).toBe(0);
  const s = boxOf((await notesOf(ext, top))[0]) as { s?: { r?: { a: { quote: { exact: string } } } } };
  const r: Record<string, unknown> = { ref: s?.s?.r?.a.quote.exact ?? null };
  const base = (await trackView(f, 'a6', 1))[0] as number;
  r.base = base;
  // Frames painted in a wrong place: shown on another view, or off its row (hidden counts when it
  // should show). Frames after the page gave the frame a newer drawing ('gone') are not counted here.
  const wrong = (xs: (number | string)[], hide: boolean) =>
    xs.filter(
      (x) =>
        x !== 'gone' &&
        (x === 'wrong' || (hide ? x !== 'hidden' : typeof x !== 'number' || Math.abs(x - base) > 1)),
    ).length;
  // Another view by the hash, a view put in the mount, then back.
  const toB = await trackView(f, 'a6', 8, '#b');
  r.toB = { wrong: wrong(toB, true), frames: toB };
  r.toBShownTop = await shownTop(page);
  const toC = await trackView(f, 'a6', 8, '#c');
  r.toC = { wrong: wrong(toC, true), frames: toC };
  const toA = await trackView(f, 'a6', 8, '#a');
  r.toA = { wrong: wrong(toA.slice(1), false), frames: toA };
  // The view showing made again with equal nodes: never hidden, never off its row.
  const again = await trackView(f, 'a6', 8, 'render');
  r.render = { wrong: wrong(again, false), frames: again };
  await page.waitForTimeout(600);
  r.afterShownTop = await shownTop(page);
  // A reload that starts on another view: the note waits, hidden, and shows when its view does.
  // Only the hash differs: a load of the page itself, not a move within it.
  await page.goto('about:blank');
  await page.goto(`${top}#b`);
  await stubDone(page);
  f = await viewsFrame(page);
  await expect.poll(() => exposeHeld(page, f), { timeout: 15_000 }).toBe(1);
  await page.waitForTimeout(1500);
  await exposeHeld(page, f);
  const onB = await trackView(f, 'a6', 20);
  r.reloadOnB = {
    wrong: wrong(onB, true),
    shownTop: await shownTop(page),
    frames: onB,
  };
  const info = await layerInfo(page);
  r.tray = info?.badge?.text || info?.bar?.tray || '0';
  const back = await trackView(f, 'a6', 8, '#a');
  r.reloadBackToA = { wrong: wrong(back.slice(1), false), frames: back };
  // The width of the frame changes, as on a rotation: the intro wraps and the rows move.
  const sampling = trackView(f, 'a6', 30);
  await page.waitForTimeout(50);
  await page.setViewportSize({ width: 620, height: 900 });
  const narrow = await sampling;
  // A path the page replaced since it was found reads as hidden: found again before it settles.
  await page.waitForTimeout(500);
  await exposeHeld(page, f);
  const narrowAfter = await trackView(f, 'a6', 20);
  const rowNow = await rowBox(f, 'a6');
  r.width = {
    rowMoved: Math.round(rowNow.y - row.y),
    wrong: wrong(narrow, false),
    worst: Math.max(
      ...[...narrow, ...narrowAfter].map((x) => (typeof x === 'number' ? Math.abs(x - base) : 0)),
    ),
    frames: narrow,
    after: { wrong: wrong(narrowAfter, false), frames: narrowAfter },
    settled: Math.abs(((await trackView(f, 'a6', 1))[0] as number) - base),
  };
  const sampling2 = trackView(f, 'a6', 30);
  await page.waitForTimeout(50);
  await page.setViewportSize({ width: 1000, height: 760 });
  const wide = await sampling2;
  await page.waitForTimeout(500);
  await exposeHeld(page, f);
  const wideAfter = await trackView(f, 'a6', 20);
  r.widthBack = {
    wrong: wrong(wide, false),
    frames: wide,
    after: { wrong: wrong(wideAfter, false), frames: wideAfter },
    settled: Math.abs(((await trackView(f, 'a6', 1))[0] as number) - base),
  };
  console.log(`APPFRAME views ${JSON.stringify(r)}`);
  test.info().annotations.push({ type: 'views per frame', description: JSON.stringify(r) });
  expect.soft(r.ref, 'what the ink is on in the app, kept with the note').toContain('Orchard row 6');
  expect.soft((r.toB as { wrong: number }).wrong, 'frames shown on view B').toBe(0);
  expect.soft(r.toBShownTop, 'the page does not draw it either').toBe(0);
  expect.soft((r.toC as { wrong: number }).wrong, 'frames shown on the mounted view').toBe(0);
  expect.soft((r.toA as { wrong: number }).wrong, 'back on view A, frames off its row').toBe(0);
  expect.soft((r.render as { wrong: number }).wrong, 'a render of equal nodes, frames hidden or off').toBe(0);
  expect.soft(r.afterShownTop, 'drawn once').toBe(0);
  expect.soft((r.reloadOnB as { wrong: number }).wrong, 'after a reload on view B, frames shown').toBe(0);
  expect
    .soft((r.reloadOnB as { shownTop: number }).shownTop, 'after a reload on view B, the page draws none')
    .toBe(0);
  expect.soft(r.tray, 'a note waiting for its view is not in the tray').toBe('0');
  expect.soft((r.reloadBackToA as { wrong: number }).wrong, 'then view A: on its row').toBe(0);
  expect
    .soft(Math.abs((r.width as { rowMoved: number }).rowMoved), 'the row moved with the width')
    .toBeGreaterThan(10);
  expect
    .soft((r.width as { wrong: number }).wrong, 'frames off its row while the width changed')
    .toBeLessThanOrEqual(2);
  expect.soft((r.width as { settled: number }).settled, 'on its row once settled').toBeLessThanOrEqual(1);
  expect
    .soft((r.widthBack as { wrong: number }).wrong, 'frames off its row, wider again')
    .toBeLessThanOrEqual(2);
  expect.soft((r.widthBack as { settled: number }).settled, 'on its row, wider again').toBeLessThanOrEqual(1);
  await page.close();
});

/** A pen line along the middle of a row, and the note it makes. */
async function lineRow(page: Page, ext: Page, top: string, f: Frame, id: string): Promise<void> {
  const row = await rowBox(f, id);
  const n = (await notesOf(ext, top)).length;
  const y = row.y + row.h / 2;
  await stroke(page, line({ x: row.x + 20, y }, { x: row.x + row.w - 20, y }));
  await expect.poll(async () => (await notesOf(ext, top)).length, { timeout: 15_000 }).toBe(n + 1);
}

/** What one screencast frame shows of the app with bars, in the frame's own px. */
type BarsShot = {
  /** Ink pixels in the header's band. */
  over: number;
  /** Ink pixels over the bottom bar, and beside it in the same band. */
  under: number;
  beside: number;
  /** The middles of the ink and of row 3's red mark below the header, and the mark's height; null when not shown. */
  ink: number | null;
  red: number | null;
  redH: number;
  /** The mark's top and bottom as shown. */
  redT: number;
  redB: number;
};

/**
 * Reads screencast frames (JPEG) in the shell page: the app's ink, by its colour, and the red
 * mark, against the frame's box `fb` and the ink's columns `ix` to `ix + iw`. A mark read 28 px
 * or more high is its whole row (JPEG edges lose a few).
 */
const readBars = (
  page: Page,
  frames: string[],
  vw: number,
  fb: { x: number; y: number; width: number; height: number },
  ink: number[],
  ix: number,
  iw: number,
) =>
  page.evaluate(
    async ([all, w, b, c, x0, cw]) => {
      const out: BarsShot[] = [];
      for (const b64 of all) {
        const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
        const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
        const cv = new OffscreenCanvas(bmp.width, bmp.height);
        const g = cv.getContext('2d', { willReadFrequently: true })!;
        g.drawImage(bmp, 0, 0);
        const k = bmp.width / w;
        const px = (x: number, y: number) =>
          g.getImageData(Math.round((b.x + x) * k), Math.round((b.y + y) * k), 1, 1).data;
        // Dark, and blue leading as in the pen's dark blue: the app's grey text never counts. A
        // thin line loses some of its blue to the JPEG, so the test is loose.
        const isInk = (d: Uint8ClampedArray) =>
          d[0]! + d[1]! + d[2]! < 560 && d[2]! - d[0]! >= 10 && d[2]! - d[1]! >= 5 && d[2]! > c[2]! - 40;
        const isRed = (d: Uint8ClampedArray) => d[0]! > 180 && d[1]! < 90 && d[2]! < 90;
        const count = (x: number, y: number, ww: number, h: number) => {
          let n = 0;
          for (let j = y + 1; j < y + h; j += 2)
            for (let i = x + 1; i < x + ww; i += 2) if (isInk(px(i, j))) n++;
          return n;
        };
        const mid = (x: number, ww: number, test: (d: Uint8ClampedArray) => boolean) => {
          let n = 0;
          let s = 0;
          let t = -1;
          let e = -1;
          for (let j = 52; j < b.height - 50; j++)
            for (let i = x; i < x + ww; i += 2)
              if (test(px(i, j))) {
                n++;
                s += j;
                if (t < 0) t = j;
                e = j;
              }
          return { m: n ? s / n : null, h: t < 0 ? 0 : e - t + 1, t, e };
        };
        const r = mid(2, 5, isRed);
        out.push({
          over: count(12, 0, b.width - 24, 50),
          under: count(124, b.height - 46, 166, 44),
          beside: count(12, b.height - 46, 104, 44),
          ink: mid(x0, cw, isInk).m,
          red: r.m,
          redH: r.h,
          redT: r.t,
          redB: r.e,
        });
      }
      return out;
    },
    [frames, vw, fb, ink, ix, iw] as const,
  );

test('app frame, the real shape, an app with a sticky header and a bar at the bottom: the note on its content passes under both in every frame of a scroll and a fling, and a note on the header stays on it', async ({
  context,
  ext,
}) => {
  test.setTimeout(240_000);
  const top = `${A}/shell.html?shape=real&app=bars`;
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  const f = await appFrame(page);
  await page.waitForTimeout(800);
  const row = await rowBox(f, 'r3');
  await lineRow(page, ext, top, f, 'r3');
  await expect.poll(() => exposeHeld(page, f), { timeout: 15_000 }).toBe(1);
  await expect.poll(() => shownTop(page)).toBe(0);
  await page.waitForTimeout(500);
  await exposeHeld(page, f);
  const fill = (await heldFills(f))[0] ?? '';
  const c = (fill.match(/\d+/g) ?? []).slice(0, 3).map(Number);
  const fb = (await (await f.frameElement()).boundingBox())!;
  const vw = page.viewportSize()!.width;
  const ix = row.x - fb.x + 30;
  const iw = row.w - 60;
  const r: Record<string, unknown> = { fill };

  /** Screencast frames while `act` runs and for `ms` after. */
  const cast = async (act: () => Promise<unknown>, ms: number) => {
    const frames: string[] = [];
    await page.screencast.start({
      size: page.viewportSize()!,
      quality: 100,
      onFrame: (x) => {
        frames.push(x.data.toString('base64'));
      },
    });
    try {
      await act();
      await page.waitForTimeout(ms);
    } finally {
      await page.screencast.stop();
    }
    return frames;
  };
  /** A screenshot of the page now, read as a screencast frame is. */
  const now = async () =>
    (
      await readBars(
        page,
        [(await page.screenshot({ type: 'jpeg', quality: 100 })).toString('base64')],
        vw,
        fb,
        c,
        ix,
        iw,
      )
    )[0]!;
  /**
   * Frames in which the ink shows over the header or the bottom bar, and how far the ink moved
   * against its row's mark across the frames that show the whole row (most gap less least).
   */
  const judge = (shots: BarsShot[]) => {
    const gaps = shots
      .filter(
        (x) => x.ink !== null && x.red !== null && x.redH >= 28 && x.redT >= 58 && x.redB <= fb.height - 56,
      )
      .map((x) => x.ink! - x.red!);
    return {
      frames: shots.length,
      overHeader: shots.filter((x) => x.over > 0).length,
      overBar: shots.filter((x) => x.under > 0).length,
      withRow: gaps.length,
      worst: gaps.length ? Math.round((Math.max(...gaps) - Math.min(...gaps)) * 10) / 10 : -1,
      gaps: gaps.map((g) => Math.round(g * 10) / 10),
    };
  };
  const s0 = await now();
  r.base = { ink: s0.ink, red: s0.red };
  // The app's own script scrolls it 6 px in each of its animation frames, 60 frames: row 3 passes
  // under the header.
  const scripted = await cast(
    () =>
      f.evaluate(
        () =>
          new Promise<void>((done) => {
            let i = 0;
            const tick = () => {
              scrollTo(0, ++i * 6);
              if (i < 60) requestAnimationFrame(tick);
              else done();
            };
            requestAnimationFrame(tick);
          }),
      ),
    300,
  );
  r.scroll = {
    ...judge(await readBars(page, scripted, vw, fb, c, ix, iw)),
    moved: await f.evaluate(() => scrollY),
  };
  // Back up, then a fling with a finger, the browser's own touch scroll.
  await f.evaluate(() => scrollTo(0, 0));
  await page.waitForTimeout(400);
  const cdp = await page.context().newCDPSession(page);
  const flung = await cast(
    () =>
      cdp.send('Input.synthesizeScrollGesture', {
        x: Math.round(fb.x + fb.width / 2),
        y: Math.round(fb.y + fb.height * 0.6),
        yDistance: -500,
        speed: 2500,
        gestureSourceType: 'touch',
      }),
    800,
  );
  await cdp.detach();
  r.fling = {
    ...judge(await readBars(page, flung, vw, fb, c, ix, iw)),
    moved: await f.evaluate(() => scrollY),
  };
  // A second note, on a row just above the bottom bar with the app scrolled, then the content
  // moved 60 px down: at rest that ink lies in the bar's band, none of it over the bar, some beside.
  await f.evaluate(() => scrollTo(0, 400));
  await page.waitForTimeout(400);
  // The row whose middle is nearest 90 px above the frame's bottom: 30 px above it once moved.
  const low = await f.evaluate((h) => {
    const rows = [...document.querySelectorAll('.row')];
    const d = (e: Element) => Math.abs(e.getBoundingClientRect().top + 20 - (h - 90));
    return rows.reduce((a, b) => (d(b) < d(a) ? b : a)).id;
  }, fb.height);
  await lineRow(page, ext, top, f, low);
  await expect.poll(() => exposeHeld(page, f), { timeout: 15_000 }).toBe(2);
  await page.waitForTimeout(500);
  await f.evaluate(() => scrollTo(0, 340));
  await page.waitForTimeout(400);
  const lo = await now();
  r.bottom = { row: low, under: lo.under, beside: lo.beside };

  // A note written on the app's header stays on it while the content scrolls.
  await f.evaluate(() => scrollTo(0, 0));
  await page.waitForTimeout(400);
  const hd = (await f.locator('#hd').boundingBox())!;
  const n0 = (await notesOf(ext, top)).length;
  await stroke(page, ring({ x: hd.x + 150, y: hd.y + hd.height / 2 }, 70, 14));
  await expect.poll(async () => (await notesOf(ext, top)).length, { timeout: 15_000 }).toBe(n0 + 1);
  await expect.poll(() => exposeHeld(page, f), { timeout: 15_000 }).toBe(3);
  await page.waitForTimeout(500);
  await exposeHeld(page, f);
  r.headerNote =
    (boxOf((await notesOf(ext, top)).at(-1)) as { s?: { e?: string } } | undefined)?.s?.e ?? null;
  r.onHeader = await f.evaluate(
    () =>
      new Promise<{ d: number[]; moved: number }>((done) => {
        const hdr = document.getElementById('hd')!;
        const h0 = hdr.getBoundingClientRect();
        const p = (window as unknown as { __held: Element[] }).__held
          .filter((e) => e.isConnected)
          .find((e) => {
            const b = e.getBoundingClientRect();
            return b.top >= h0.top - 20 && b.bottom <= h0.bottom + 20;
          });
        const d: number[] = [];
        let i = 0;
        // Read each frame as painted, then scroll 8 px more.
        const tick = () => {
          if (p)
            d.push(Math.round((p.getBoundingClientRect().top - hdr.getBoundingClientRect().top) * 10) / 10);
          scrollTo(0, ++i * 8);
          if (i < 50) requestAnimationFrame(tick);
          else done({ d, moved: scrollY });
        };
        requestAnimationFrame(tick);
      }),
  );
  console.log(`APPFRAME bars ${JSON.stringify(r)}`);
  test.info().annotations.push({ type: 'bars per frame', description: JSON.stringify(r) });
  const sc = r.scroll as ReturnType<typeof judge> & { moved: number };
  const fl = r.fling as ReturnType<typeof judge> & { moved: number };
  expect.soft(c.length, 'the ink colour is read').toBe(3);
  expect.soft(sc.overHeader, 'scroll: frames with ink over the header').toBe(0);
  expect.soft(sc.overBar, 'scroll: frames with ink over the bottom bar').toBe(0);
  expect.soft(s0.ink !== null && s0.red !== null, 'at rest: the ink and its row are in sight').toBe(true);
  expect.soft(sc.worst, 'scroll: px the ink moved against its row').toBeLessThanOrEqual(1.5);
  expect.soft(sc.withRow, 'scroll: frames with the row and the ink in sight').toBeGreaterThan(5);
  expect.soft(sc.moved, 'scroll: moved').toBe(360);
  expect.soft(fl.overHeader, 'fling: frames with ink over the header').toBe(0);
  expect.soft(fl.overBar, 'fling: frames with ink over the bottom bar').toBe(0);
  expect.soft(fl.worst, 'fling: px the ink moved against its row').toBeLessThanOrEqual(1.5);
  expect.soft(fl.moved, 'fling: moved').toBeGreaterThan(200);
  expect.soft(fl.withRow, 'fling: frames with the row and the ink in sight').toBeGreaterThan(0);
  expect.soft((r.bottom as { under: number }).under, 'at rest: ink over the bottom bar').toBe(0);
  expect
    .soft((r.bottom as { beside: number }).beside, 'at rest: ink beside the bottom bar')
    .toBeGreaterThan(0);
  expect.soft(r.headerNote, 'the note on the header keeps the header').toMatch(/#hd$/);
  const oh = r.onHeader as { d: number[]; moved: number };
  expect.soft(oh.d.length, 'the note on the header is held').toBeGreaterThan(40);
  expect
    .soft(Math.max(...oh.d) - Math.min(...oh.d), 'the note on the header: px it moved against the header')
    .toBeLessThanOrEqual(0.5);
  expect.soft(oh.moved, 'the content scrolled').toBeGreaterThan(300);
  await page.close();
});

/**
 * Pixels of the pen's red (ink-2 on a light page, #d03a2f) in a box of the top page's client space,
 * read from a screenshot.
 */
async function redIn(page: Page, b: { x: number; y: number; w: number; h: number }): Promise<number> {
  const png = (
    await page.screenshot({ clip: { x: b.x, y: b.y, width: b.w, height: b.h }, scale: 'css' })
  ).toString('base64');
  return page.evaluate(async (s) => {
    const bytes = Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
    const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const cv = new OffscreenCanvas(bmp.width, bmp.height);
    const g = cv.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(bmp, 0, 0);
    const d = g.getImageData(0, 0, bmp.width, bmp.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4)
      if (d[i]! > 150 && d[i + 1]! < 120 && d[i + 2]! < 110 && d[i]! - d[i + 1]! > 70) n++;
    return n;
  }, png);
}

/** Picks a pen colour or an eraser option from the bar with Draw on, then turns Draw off, as the tests above do. */
async function pickOff(page: Page, ext: Page, tab: number, tool: string, ...opts: string[]): Promise<void> {
  await setDraw(ext, tab, true);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  if ((await layerInfo(page))?.bar?.tool !== tool) {
    await barClick(page, tool);
    await expect.poll(async () => (await layerInfo(page))?.bar?.tool).toBe(tool);
  }
  if (opts.length) {
    await barClick(page, tool);
    for (const o of opts) await barClick(page, o);
  }
  await page.keyboard.press('Escape');
  await setDraw(ext, tab, false);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(false);
}

/** What a stored note on an app's content holds of what it is on there (FORMAT "Boxes", `s.r`). */
type FrameRef = { s?: { r?: { a: { path: { css: string }; quote: { exact: string } } } } };
const refOf = (n: InkNote | undefined) => (boxOf(n) as FrameRef | undefined)?.s?.r;

test('app frame, the real shape: the pointer over a note on the app writes nothing, leaves the note as it was, and is never what a stroke after it is on', async ({
  context,
  ext,
}) => {
  test.setTimeout(150_000);
  const top = `${A}/shell.html?shape=real`;
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  const f = await appFrame(page);
  await page.waitForTimeout(800);
  const tab = await tabId(ext, `${A}/shell.html*`);
  await ringRow(page, ext, top, f, 'r8');
  await expect.poll(() => exposeHeld(page, f), { timeout: 15_000 }).toBe(1);
  await page.waitForTimeout(600);
  const r: Record<string, unknown> = {};
  const box0 = (await f.evaluate(() => {
    const p = (window as unknown as { __held: Element[] }).__held.find((e) => e.isConnected);
    const b = p?.getBoundingClientRect();
    return b ? [b.left, b.top, b.width, b.height] : null;
  }))!;
  await setDraw(ext, tab, true);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  await barClick(page, 'Pointer');
  await expect.poll(async () => (await layerInfo(page))?.bar?.tool).toBe('Pointer');
  // Draw on is kept for the site: what is stored from here on.
  await page.waitForTimeout(800);
  const before = JSON.stringify(await readStorage(ext));
  // The pointer along row 8's ring and down over row 10.
  const r8 = await rowBox(f, 'r8');
  const r10 = await rowBox(f, 'r10');
  const wave = [
    ...line({ x: r8.x + 10, y: r8.y + r8.h / 2 }, { x: r8.x + r8.w - 10, y: r8.y + r8.h / 2 }, 4),
    ...line({ x: r8.x + r8.w - 10, y: r8.y + r8.h / 2 }, { x: r10.x + 20, y: r10.y + r10.h / 2 }, 4),
  ];
  await stroke(page, wave);
  await page.waitForTimeout(1500);
  r.storageSame = JSON.stringify(await readStorage(ext)) === before;
  await exposeHeld(page, f);
  const box1 = await f.evaluate(() => {
    const p = (window as unknown as { __held: Element[] }).__held.find((e) => e.isConnected);
    const b = p?.getBoundingClientRect();
    return b ? [b.left, b.top, b.width, b.height] : null;
  });
  r.noteSame = !!box1 && Math.max(...box1.map((v, i) => Math.abs(v - box0[i]!))) <= 0.5;
  r.drawn = (await exposeHeld(page, f)) + ((await shownTop(page)) ?? 0) + (await drawnInFrames(page));
  // At once, while its trail still shows: the pen round row 10, where the pointer went.
  await barClick(page, 'Pen');
  await expect.poll(async () => (await layerInfo(page))?.bar?.tool).toBe('Pen');
  const { n } = await ringRow(page, ext, top, f, 'r10').catch(() => ({ n: -1 }));
  r.notes = n;
  const all = await notesOf(ext, top);
  const last = all.at(-1);
  const ref = refOf(last);
  r.onApp = !!boxOf(last)?.s;
  r.on = ref?.a.quote.exact ?? null;
  r.ours =
    /ink-|data-ink/.test(ref?.a.path.css ?? '') ||
    /ink-|data-ink/.test((last?.anchor as { path?: { css: string } } | undefined)?.path?.css ?? '');
  r.k4 = ((last?.anchor as { refs?: { k?: number }[] } | undefined)?.refs ?? []).some((g) => g.k === 4);
  console.log(`APPFRAME pointer ${JSON.stringify(r)}`);
  expect.soft(r.storageSame, 'the pointer writes nothing').toBe(true);
  expect.soft(r.noteSame, 'the note on the app stays where it was').toBe(true);
  expect.soft(r.drawn, 'drawn once').toBe(1);
  expect.soft(r.onApp, 'the stroke after it is on the app').toBe(true);
  expect.soft(r.on, 'on row 10').toContain('Row 10');
  expect.soft(r.ours, 'never on PageInk').toBe(false);
  expect.soft(r.k4, 'no screen edge').toBe(false);
  await page.close();
});

/**
 * As trackView, for a note of several pieces: the top of all the held ink the frame shows now (each
 * piece is a path, in no set order) less the row's top.
 */
const trackPieces = (f: Frame, row: string, n: number, act = '') =>
  f.evaluate(
    ([id, k, a]) =>
      new Promise<(number | 'hidden' | 'wrong' | 'gone')[]>((done) => {
        const w = window as unknown as { __held: Element[] };
        const out: (number | 'hidden' | 'wrong' | 'gone')[] = [];
        const ch = new MessageChannel();
        const read = () => {
          const ps = w.__held.filter((e) => e.isConnected);
          const r = document.getElementById(id as string);
          const shown = ps.filter((p) => getComputedStyle(p).visibility !== 'hidden');
          const on = !!r && r.getClientRects().length > 0;
          out.push(
            !ps.length
              ? 'gone'
              : !shown.length
                ? 'hidden'
                : !on
                  ? 'wrong'
                  : Math.round(
                      (Math.min(...shown.map((p) => p.getBoundingClientRect().top)) -
                        r!.getBoundingClientRect().top) *
                        10,
                    ) / 10,
          );
          if (out.length < (k as number)) requestAnimationFrame(() => ch.port2.postMessage(0));
          else done(out);
        };
        ch.port1.onmessage = read;
        if (a) location.hash = a as string;
        requestAnimationFrame(() => ch.port2.postMessage(0));
      }),
    [row, n, act] as const,
  );

test('app frame, the real shape, an app with views: the eraser that cuts a note on the app keeps what it is on and its view in every piece, under the sticky header, after a reload and a width change', async ({
  context,
  ext,
}) => {
  test.setTimeout(240_000);
  const top = `${A}/shell.html?shape=real&app=views`;
  const page = await context.newPage();
  await page.setViewportSize({ width: 1000, height: 760 });
  await page.goto(top);
  await stubDone(page);
  let f = await viewsFrame(page);
  await page.waitForTimeout(800);
  const tab = await tabId(ext, `${A}/shell.html*`);
  await pickOff(page, ext, tab, 'Pen', 'Red');
  const row = await rowBox(f, 'a6');
  await stroke(page, ring(mid(row), row.w / 2, row.h / 2 + 4));
  await expect.poll(async () => (await notesOf(ext, top)).length, { timeout: 15_000 }).toBe(1);
  await expect.poll(() => exposeHeld(page, f), { timeout: 15_000 }).toBe(1);
  const wrote = (await notesOf(ext, top))[0]!;
  const r: Record<string, unknown> = { ref: refOf(wrote)?.a.quote.exact ?? null };
  await page.waitForTimeout(500);
  await exposeHeld(page, f);
  const base = (await trackPieces(f, 'a6', 1))[0] as number;
  // The eraser, part of a stroke, Large: one pass down through the ring's middle.
  await pickOff(page, ext, tab, 'Eraser', 'Part of a stroke', 'Large');
  const c = mid(await rowBox(f, 'a6'));
  await stroke(page, line({ x: c.x, y: c.y - 50 }, { x: c.x, y: c.y + 50 }, 2));
  await expect
    .poll(async () => (await notesOf(ext, top))[0]?.strokes.some((x) => x.id === wrote.strokes[0]!.id))
    .toBe(false);
  const cut = (await notesOf(ext, top))[0]!;
  r.notes = (await notesOf(ext, top)).length;
  r.pieces = cut.strokes.length;
  r.keptRef = JSON.stringify(refOf(cut)) === JSON.stringify(refOf(wrote));
  r.keptAnchor = JSON.stringify(cut.anchor) === JSON.stringify(wrote.anchor);
  // Exact to the ring: the pieces left and right of the pass end the radius and the ink's reach
  // from it (22 px, and 0.825 for a pen of width 2 at pressure 0.5).
  const xs = (cut.strokes as unknown as { pts: number[] }[]).map((s) => {
    const out: number[] = [];
    let x = 0;
    for (let i = 0; i < s.pts.length; i += 3) {
      x += s.pts[i]!;
      out.push(x / 10);
    }
    return out;
  });
  const all = xs.flat();
  const m = (Math.min(...all) + Math.max(...all)) / 2;
  const left = xs.filter((p) => p.reduce((a, b) => a + b, 0) / p.length < m);
  const right = xs.filter((p) => p.reduce((a, b) => a + b, 0) / p.length >= m);
  r.gap =
    left.length && right.length
      ? Math.round((Math.min(...right.flat()) - Math.max(...left.flat())) * 10) / 10
      : null;
  await expect
    .poll(async () => {
      await exposeHeld(page, f);
      return (await heldFills(f)).length;
    })
    .toBe(cut.strokes.length)
    .catch(() => {});
  r.heldPaths = (await heldFills(f)).length;
  r.drawn = (await exposeHeld(page, f)) + ((await shownTop(page)) ?? 0) + (await drawnInFrames(page));
  // Its view: hidden on view B, on its row back on view A.
  const toB = await trackPieces(f, 'a6', 8, '#b');
  r.onB = toB.filter((x) => x !== 'hidden' && x !== 'gone').length;
  const toA = await trackPieces(f, 'a6', 8, '#a');
  r.backOnA = toA.slice(1).filter((x) => typeof x !== 'number' || Math.abs(x - base) > 1).length;
  // Under the sticky header: the app scrolled so the row's middle is 10 px under the header's
  // bottom edge. No red over the header, some below it.
  const fb = (await (await f.frameElement()).boundingBox())!;
  const hdr = await f.evaluate(() => document.querySelector('header')!.getBoundingClientRect().bottom);
  await f.evaluate((h) => {
    const e = document.getElementById('a6')!;
    scrollTo(0, scrollY + e.getBoundingClientRect().top + 20 - h + 10);
  }, hdr);
  await page.waitForTimeout(600);
  r.overHeader = await redIn(page, { x: fb.x + 2, y: fb.y + 1, w: fb.width - 4, h: hdr - 2 });
  r.belowHeader = await redIn(page, { x: fb.x + 2, y: fb.y + hdr + 1, w: fb.width - 4, h: 40 });
  await f.evaluate(() => scrollTo(0, 0));
  // A reload, then a narrower window: every piece on its row, still with what it is on.
  await page.reload();
  await stubDone(page);
  f = await viewsFrame(page);
  await expect.poll(() => exposeHeld(page, f), { timeout: 15_000 }).toBe(1);
  await page.waitForTimeout(800);
  await exposeHeld(page, f);
  r.reloadPaths = (await heldFills(f)).length;
  r.reloadOnRow = Math.abs(((await trackPieces(f, 'a6', 1))[0] as number) - base);
  await page.setViewportSize({ width: 620, height: 900 });
  await page.waitForTimeout(1200);
  await exposeHeld(page, f);
  r.narrowPaths = (await heldFills(f)).length;
  r.narrowOnRow = Math.abs(((await trackPieces(f, 'a6', 1))[0] as number) - base);
  const end = (await notesOf(ext, top))[0];
  r.endRef = JSON.stringify(refOf(end)) === JSON.stringify(refOf(wrote));
  r.endPieces = end?.strokes.length;
  console.log(`APPFRAME cut views ${JSON.stringify(r)}`);
  expect.soft(r.ref, 'written with what it is on in the app').toContain('Orchard row 6');
  expect.soft(r.notes, 'one note').toBe(1);
  expect.soft(r.pieces as number, 'cut into pieces').toBeGreaterThanOrEqual(2);
  expect.soft(r.keptRef, 'every piece keeps what it is on').toBe(true);
  expect.soft(r.keptAnchor, 'the anchor is the one written').toBe(true);
  expect.soft(Math.abs((r.gap as number) - 2 * (22 + 0.825)), `the cut: ${r.gap} px`).toBeLessThanOrEqual(2);
  expect.soft(r.heldPaths, 'the frame draws every piece').toBe(r.pieces);
  expect.soft(r.drawn, 'drawn once').toBe(1);
  expect.soft(r.onB, 'frames shown on view B').toBe(0);
  expect.soft(r.backOnA, 'back on view A, frames off its row').toBe(0);
  expect.soft(r.overHeader, 'red over the sticky header').toBe(0);
  expect.soft(r.belowHeader as number, 'red below the header').toBeGreaterThan(0);
  expect.soft(r.reloadPaths, 'after a reload, every piece').toBe(r.pieces);
  expect.soft(r.reloadOnRow as number, 'after a reload, on its row').toBeLessThanOrEqual(1);
  expect.soft(r.narrowPaths, 'narrower, every piece').toBe(r.pieces);
  expect.soft(r.narrowOnRow as number, 'narrower, on its row').toBeLessThanOrEqual(1);
  expect.soft(r.endRef, 'still what it is on').toBe(true);
  expect.soft(r.endPieces, 'still the pieces').toBe(r.pieces);
  await page.close();
});

test('app frame, the real shape, an app with a sticky header: wet ink at full width does not show over the header where the ink once dry does not', async ({
  context,
  ext,
}) => {
  // Known to fail: the frame paints wet ink on one canvas over its whole document, above the app's
  // bars, and which the dry ink is on (the content under a bar, or the bar) is only decided at the
  // lift, from where most of the stroke lies. So while the pen is down the part over the header shows.
  test.fail(true, 'wet ink in a frame is not cut by the app bars');
  test.setTimeout(150_000);
  const top = `${A}/shell.html?shape=real&app=bars`;
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  const f = await appFrame(page);
  await page.waitForTimeout(800);
  const tab = await tabId(ext, `${A}/shell.html*`);
  await pickOff(page, ext, tab, 'Pen', 'Red', 'Thick');
  const fb = (await (await f.frameElement()).boundingBox())!;
  const hdr = await f.evaluate(() => document.getElementById('hd')!.getBoundingClientRect().bottom);
  // Mostly along row 2 of the content, then up into the header: a note on the content.
  const r2 = await rowBox(f, 'r2');
  const y = r2.y + r2.h / 2;
  const x0 = fb.x + 60;
  const pts = [
    ...line({ x: x0, y }, { x: x0 + 260, y }, 3),
    ...line({ x: x0 + 260, y }, { x: x0 + 300, y: fb.y + hdr / 2 }, 3),
  ];
  const band = { x: fb.x + 14, y: fb.y + 1, w: fb.width - 28, h: hdr - 2 };
  const cdp = await page.context().newCDPSession(page);
  const base = { button: 'left', clickCount: 1, pointerType: 'pen', force: 0.5 };
  const send = (type: string, p: Pt, buttons: number) =>
    cdp.send('Input.dispatchMouseEvent', { ...base, type, x: p.x, y: p.y, buttons } as never);
  const n0 = (await notesOf(ext, top)).length;
  await send('mouseMoved', pts[0]!, 0);
  await send('mousePressed', pts[0]!, 1);
  for (const p of pts.slice(1)) await send('mouseMoved', p, 1);
  // The pen still down, its tip over the header.
  await page.waitForTimeout(150);
  const r: Record<string, unknown> = {
    wetOver: await redIn(page, band),
    wetRow: await redIn(page, { x: x0, y: y - 8, w: 240, h: 16 }),
  };
  await send('mouseReleased', pts[pts.length - 1]!, 0);
  await cdp.detach();
  await expect.poll(async () => (await notesOf(ext, top)).length, { timeout: 15_000 }).toBe(n0 + 1);
  await expect.poll(() => exposeHeld(page, f), { timeout: 15_000 }).toBe(1);
  await page.waitForTimeout(800);
  r.dryOver = await redIn(page, band);
  r.dryRow = await redIn(page, { x: x0, y: y - 8, w: 240, h: 16 });
  r.onBar = (boxOf((await notesOf(ext, top)).at(-1)) as { s?: { e?: string } } | undefined)?.s?.e ?? null;
  console.log(`APPFRAME wet ${JSON.stringify(r)}`);
  expect.soft(r.wetRow as number, 'wet ink shows on the row').toBeGreaterThan(0);
  expect.soft(r.dryRow as number, 'the dry ink shows on the row').toBeGreaterThan(0);
  expect.soft(r.onBar, 'a note on the content, not on the header').toBeNull();
  expect.soft(r.dryOver, 'the dry ink over the header').toBe(0);
  expect.soft(r.wetOver, 'the wet ink over the header').toBe(r.dryOver);
  await page.close();
});

test('app frame, the real shape, an app whose sticky header sticks after 300 px: the note passes under it in every frame of the scroll in which it sticks', async ({
  context,
  ext,
}) => {
  test.setTimeout(180_000);
  const top = `${A}/shell.html?shape=real&app=late`;
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  const f = await appFrame(page);
  await page.waitForTimeout(800);
  // Row 3 is below the header, which is 300 px down and not stuck.
  const row = await rowBox(f, 'r3');
  await lineRow(page, ext, top, f, 'r3');
  await expect.poll(() => exposeHeld(page, f), { timeout: 15_000 }).toBe(1);
  await expect.poll(() => shownTop(page)).toBe(0);
  await page.waitForTimeout(500);
  await exposeHeld(page, f);
  const fill = (await heldFills(f))[0] ?? '';
  const c = (fill.match(/\d+/g) ?? []).slice(0, 3).map(Number);
  const fb = (await (await f.frameElement()).boundingBox())!;
  const vw = page.viewportSize()!.width;
  const frames: string[] = [];
  await page.screencast.start({
    size: page.viewportSize()!,
    quality: 100,
    onFrame: (x) => {
      frames.push(x.data.toString('base64'));
    },
  });
  try {
    // The app's own script scrolls it 6 px in each of its animation frames, 100 frames: the header
    // sticks at 300 px and row 3 passes under it.
    await f.evaluate(
      () =>
        new Promise<void>((done) => {
          let i = 0;
          const tick = () => {
            scrollTo(0, ++i * 6);
            if (i < 100) requestAnimationFrame(tick);
            else done();
          };
          requestAnimationFrame(tick);
        }),
    );
    await page.waitForTimeout(300);
  } finally {
    await page.screencast.stop();
  }
  const moved = await f.evaluate(() => scrollY);
  // In each frame: the header's rows, by its grey at the frame's left edge, and the ink in them.
  const shots = await page.evaluate(
    async ([all, w, b, k, x0, x1]) => {
      const out: { band: number; over: number; top: number }[] = [];
      for (const b64 of all) {
        const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
        const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
        const cv = new OffscreenCanvas(bmp.width, bmp.height);
        const g = cv.getContext('2d', { willReadFrequently: true })!;
        g.drawImage(bmp, 0, 0);
        const s = bmp.width / w;
        const px = (x: number, y: number) =>
          g.getImageData(Math.round((b.x + x) * s), Math.round((b.y + y) * s), 1, 1).data;
        const grey = (d: Uint8ClampedArray) => d.every((v, i) => i > 2 || Math.abs(v - 230) <= 8);
        const isInk = (d: Uint8ClampedArray) =>
          d[0]! + d[1]! + d[2]! < 560 && d[2]! - d[0]! >= 10 && d[2]! - d[1]! >= 5 && d[2]! > k[2]! - 40;
        // The header: the first run of its grey down the frame's left edge. Ink in its rows, right
        // of its words, in the ink's columns.
        let top = -1;
        let band = 0;
        for (let y = 1; y < b.height - 1 && (top < 0 || grey(px(10, y))); y++)
          if (grey(px(10, y))) {
            if (top < 0) top = y;
            band++;
          }
        let over = 0;
        for (let y = top + 3; top >= 0 && y < top + band - 3; y++)
          for (let x = x0; x < x1; x += 2) if (isInk(px(x, y))) over++;
        out.push({ band, over, top });
      }
      return out;
    },
    [frames, vw, fb, c, Math.max(140, row.x - fb.x + 30), row.x - fb.x + row.w - 30] as const,
  );
  const r = {
    fill,
    moved,
    frames: shots.length,
    withHeader: shots.filter((x) => x.band >= 40).length,
    overHeader: shots.filter((x) => x.band >= 40 && x.over > 0).length,
    most: Math.max(0, ...shots.map((x) => x.over)),
    per: shots.map((x) => `${x.top}:${x.over}`).join(' '),
  };
  console.log(`APPFRAME late header ${JSON.stringify(r)}`);
  test.info().annotations.push({ type: 'late header per frame', description: JSON.stringify(r) });
  expect.soft(c.length, 'the ink colour is read').toBe(3);
  expect.soft(r.moved, 'scrolled').toBe(600);
  expect.soft(r.withHeader, 'frames that show the header').toBeGreaterThan(20);
  expect.soft(r.overHeader, 'frames with ink over the header').toBe(0);
  await page.close();
});
