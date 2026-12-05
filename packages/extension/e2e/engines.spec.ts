/**
 * The viewer page with the PDF.js build the Firefox and Safari targets ship,
 * in Gecko and WebKit. The built page is served from a local static server
 * and the extension API is a small stand-in, so no extension loading is
 * needed. A page of a generated PDF must render.
 * Every file is served with the build's own extension page policy from its
 * manifest, so each engine enforces what the extension asks for: scripts and
 * data from the package only, and WebAssembly only where the target allows it.
 * A second page needs every kind of data file the viewer reads from its package:
 * the JPEG 2000 and JBIG2 decoders, a standard font and a character map.
 * The engines are Playwright's current ones, not the oldest supported
 * versions. test/builtins.test.ts covers the versions. Each engine runs the
 * page a second time with the newer built-ins PDF.js uses taken away, as on
 * Safari 17 or Chrome 119, so the page's own stand-ins (src/pdf/compat.ts)
 * must carry it. The worker is a separate realm and keeps its built-ins.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type BrowserType, chromium, expect, type Frame, firefox, test, webkit } from '@playwright/test';
import { FIREFOX_ID } from '../src/brand';
import { CJK_TEXT, DATA_DOC, DATA_PARTS, makePdf, paperPages } from './pdfs';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm',
};

/** The build's extension page policy, as its manifest asks for it. */
const policyOf = (dir: string): string =>
  (
    JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8')) as {
      content_security_policy: { extension_pages: string };
    }
  ).content_security_policy.extension_pages;

function serve(dir: string): Promise<Server> {
  const policy = policyOf(dir);
  const server = createServer((req, res) => {
    const path = normalize(decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname));
    const file = join(dir, path);
    if (!file.startsWith(dir) || !existsSync(file)) {
      res.writeHead(404).end('not found');
      return;
    }
    res
      .writeHead(200, {
        'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
        // Pages and workers alike: a worker takes the policy of its own script's response.
        'content-security-policy': policy,
      })
      .end(readFileSync(file));
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server)));
}

/** What the viewer page asks of the extension API. Storage starts empty. */
function stubApi(): void {
  const store: Record<string, unknown> = {};
  const listeners = { addListener() {}, removeListener() {} };
  (globalThis as unknown as { browser: unknown }).browser = {
    runtime: {
      id: 'engine-test',
      getURL: (p: string) => p,
      sendMessage: async () => undefined,
      onMessage: listeners,
    },
    storage: {
      local: {
        get: async (keys: string[] | null) =>
          Object.fromEntries(Object.entries(store).filter(([k]) => !keys || keys.includes(k))),
        set: async (items: Record<string, unknown>) => void Object.assign(store, items),
        remove: async (keys: string[]) => {
          for (const k of keys) delete store[k];
        },
        getKeys: async () => Object.keys(store),
      },
      onChanged: listeners,
    },
  };
}

const DOC = makePdf({ pages: paperPages(2, 'engine'), title: 'Engine paper' });

/** Takes away the built-ins that the oldest supported browsers lack, before any page script runs. */
function oldBrowser(): void {
  const iterProto = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()));
  const slots: [object, string][] = [
    [Promise, 'withResolvers'],
    [Promise, 'try'],
    [AbortSignal, 'any'],
    [ArrayBuffer.prototype, 'transferToFixedLength'],
    [Math, 'sumPrecise'],
    [URL, 'parse'],
    [Map.prototype, 'getOrInsert'],
    [Map.prototype, 'getOrInsertComputed'],
    [WeakMap.prototype, 'getOrInsert'],
    [WeakMap.prototype, 'getOrInsertComputed'],
    [Set.prototype, 'intersection'],
    [Blob.prototype, 'bytes'],
    [Response.prototype, 'bytes'],
    [Uint8Array, 'fromBase64'],
    [Uint8Array.prototype, 'toBase64'],
    [Uint8Array.prototype, 'toHex'],
    [globalThis, 'Iterator'],
    ...[
      'map',
      'filter',
      'take',
      'drop',
      'flatMap',
      'reduce',
      'toArray',
      'forEach',
      'some',
      'every',
      'find',
    ].map((h) => [iterProto, h] as [object, string]),
  ];
  for (const [o, k] of slots) delete (o as Record<string, unknown>)[k];
}

const engines: [string, BrowserType, string][] = [
  ['chromium', chromium, 'chrome-mv3'],
  ['firefox', firefox, 'firefox-mv3'],
  ['webkit', webkit, 'safari-mv3'],
];

for (const [name, type, build] of engines)
  for (const old of [false, true])
    test(`${name}: the shipped viewer renders a page of a PDF${old ? ', with the newer built-ins taken away' : ''}`, async () => {
      const dir = resolve(import.meta.dirname, '../.output', build);
      test.skip(!existsSync(join(dir, 'pdf.html')), `run wxt build for ${build} first`);
      test.skip(!existsSync(type.executablePath()), `Playwright has no ${name} installed`);
      const server = await serve(dir);
      const browser = await type.launch();
      try {
        const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        await page.addInitScript(stubApi);
        if (old) await page.addInitScript(oldBrowser);
        await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/pdf.html`);
        // The viewer chunk starts after load; a file set before it starts is never opened.
        await page.waitForFunction(() => !!document.getElementById('bar')?.matches(':popover-open'));
        await page
          .locator('#file')
          .setInputFiles({ name: 'engine.pdf', mimeType: 'application/pdf', buffer: DOC });
        await page.waitForFunction(
          () =>
            document.documentElement.classList.contains('has-doc') &&
            !!document.querySelector('.page canvas'),
          undefined,
          { timeout: 20_000 },
        );
        await expect(page.locator('#count')).toHaveText('of 2');
        await expect(page.locator('#too-old')).toHaveCount(0);
        // The page was drawn: the canvas holds dark text pixels on white paper.
        const dark = await page.evaluate(() => {
          const c = document.querySelector<HTMLCanvasElement>('.page canvas')!;
          const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
          let n = 0;
          for (let i = 0; i < d.length; i += 4) if (d[i]! < 100 && d[i + 3]! > 0) n++;
          return n;
        });
        expect(dark).toBeGreaterThan(100);
        if (old) {
          // The page drew with the stand-ins, not the engine's own built-ins.
          const own = await page.evaluate(() =>
            [
              (Map.prototype as unknown as Record<string, unknown>).getOrInsertComputed,
              (globalThis as unknown as { Iterator: { prototype: Record<string, unknown> } }).Iterator
                .prototype.filter,
              (Math as unknown as Record<string, unknown>).sumPrecise,
            ].map((f) => String(f).includes('[native code]')),
          );
          expect(own).toEqual([false, false, false]);
        }
        // No polyfill library ran in the page.
        expect(await page.evaluate(() => '__core-js_shared__' in globalThis)).toBe(false);
        expect(errors).toEqual([]);
      } finally {
        await browser.close();
        server.close();
      }
    });

/** Share of a part's box, on the canvas of the 612 by 792 data page, that is blue or dark. */
const share = (v: Frame, part: readonly number[], kind: 'blue' | 'dark') =>
  v.evaluate(
    ([[x, y, w, h], k]) => {
      const c = document.querySelector<HTMLCanvasElement>('.page canvas')!;
      const sx = c.width / 612;
      const sy = c.height / 792;
      const box = [x! * sx, (792 - y! - h!) * sy, w! * sx, h! * sy].map(Math.round) as number[];
      const d = c.getContext('2d')!.getImageData(box[0]!, box[1]!, box[2]!, box[3]!).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) {
        const [r, g, b] = [d[i]!, d[i + 1]!, d[i + 2]!];
        if (k === 'blue' ? b > 200 && r < 60 && g < 60 : r < 100 && g < 100 && b < 100) n++;
      }
      return n / (d.length / 4);
    },
    [part, kind] as const,
  );

for (const [name, type, build] of engines)
  test(`${name}: images, a standard font and a character map are read from the package`, async () => {
    const dir = resolve(import.meta.dirname, '../.output', build);
    test.skip(!existsSync(join(dir, 'pdf.html')), `run wxt build for ${build} first`);
    test.skip(!existsSync(type.executablePath()), `Playwright has no ${name} installed`);
    const wasm = build !== 'safari-mv3';
    const server = await serve(dir);
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const browser = await type.launch();
    try {
      const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
      const errors: string[] = [];
      const said: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => said.push(m.text()));
      // What the page reads with fetch: only the package's data folders.
      const reads: string[] = [];
      page.on('request', (r) => {
        if (r.resourceType() === 'fetch') reads.push(r.url().replace(origin, ''));
      });
      await page.addInitScript(stubApi);
      await page.goto(`${origin}/pdf.html`);
      await page.waitForFunction(() => !!document.getElementById('bar')?.matches(':popover-open'));
      await page
        .locator('#file')
        .setInputFiles({ name: 'data.pdf', mimeType: 'application/pdf', buffer: DATA_DOC });
      await page.waitForFunction(() => !!document.querySelector('.page canvas'), undefined, {
        timeout: 20_000,
      });
      await expect(page.locator('#count')).toHaveText('of 1');
      // The Japanese words reach the text layer through the character map.
      await expect(page.locator('.textLayer')).toContainText(CJK_TEXT, { timeout: 20_000 });

      // Each part is drawn.
      await expect
        .poll(() => share(page.mainFrame(), DATA_PARTS.jpx, 'blue'), { timeout: 20_000 })
        .toBeGreaterThan(0.4);
      await expect
        .poll(() => share(page.mainFrame(), DATA_PARTS.jbig2, 'dark'), { timeout: 20_000 })
        .toBeGreaterThan(0.2);
      await expect
        .poll(() => share(page.mainFrame(), DATA_PARTS.dingbats, 'dark'), { timeout: 20_000 })
        .toBeGreaterThan(0.1);

      const want = [
        '/pdf/cmaps/UniJIS-UCS2-H.bcmap',
        '/pdf/standard_fonts/FoxitDingbats.pfb',
        ...(wasm ? ['/pdf/wasm/openjpeg.wasm', '/pdf/wasm/jbig2.wasm'] : []),
      ];
      for (const w of want) expect(reads, w).toContain(w);
      for (const r of reads)
        expect(r).toMatch(
          /^\/pdf\/(?:cmaps\/[\w-]+\.bcmap|standard_fonts\/Foxit\w+\.pfb|wasm\/(?:openjpeg|jbig2)\.wasm)$/,
        );
      // The WebAssembly decoders ran; the plain script ones are not in this package at all.
      expect(existsSync(join(dir, 'pdf/wasm/openjpeg_nowasm_fallback.js'))).toBe(!wasm);
      expect(
        said.filter((t) =>
          /#getWasmInstance|#getJsInstance|Content Security Policy|Content-Security-Policy|Refused/i.test(t),
        ),
      ).toEqual([]);
      expect(errors).toEqual([]);
    } finally {
      await browser.close();
      server.close();
    }
  });

/**
 * The Firefox build installed as a temporary add-on in Playwright's Firefox, through Firefox's
 * own remote debugging protocol as web-ext does (scripts/firefox-smoke.mjs), so the manifest's
 * own policy applies: the viewer page in a frame decodes both images with WebAssembly.
 */
test('firefox: the installed add-on decodes the images with WebAssembly under its own policy', async () => {
  const dir = resolve(import.meta.dirname, '../.output/firefox-mv3');
  test.skip(!existsSync(join(dir, 'pdf.html')), 'run wxt build for firefox-mv3 first');
  test.skip(!existsSync(firefox.executablePath()), 'Playwright has no firefox installed');
  const webExt = resolve(import.meta.dirname, '../node_modules/web-ext/lib/firefox/remote.js');
  const { connectWithMaxRetries, findFreeTcpPort } = await import(pathToFileURL(webExt).href);
  const port: number = await findFreeTcpPort();
  // A fixed internal address for the add-on, so the test page can frame its viewer.
  const uuid = '0f1e2d3c-4b5a-4968-8776-a5b4c3d2e1f0';
  const browser = await firefox.launch({
    headless: true,
    args: ['--start-debugger-server', String(port)],
    firefoxUserPrefs: {
      'devtools.debugger.remote-enabled': true,
      'devtools.debugger.prompt-connection': false,
      'devtools.chrome.enabled': true,
      'xpinstall.signatures.required': false,
      'extensions.webextensions.uuids': JSON.stringify({ [FIREFOX_ID]: uuid }),
    },
  });
  const viewer = `moz-extension://${uuid}/pdf.html`;
  const server = createServer((_q, r) =>
    r
      .writeHead(200, { 'content-type': 'text/html' })
      .end(`<!doctype html><iframe src="${viewer}" style="width:1000px;height:780px;border:0"></iframe>`),
  );
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
  try {
    const remote = await connectWithMaxRetries({ port });
    await remote.installTemporaryAddon(dir);
    const page = await (await browser.newContext({ viewport: { width: 1000, height: 800 } })).newPage();
    const said: string[] = [];
    page.on('console', (m) => said.push(m.text()));
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    await expect.poll(() => page.frames().some((f) => f.url() === viewer)).toBe(true);
    const v = page.frames().find((f) => f.url() === viewer)!;
    await v.waitForFunction(() => !!document.getElementById('bar')?.matches(':popover-open'));
    await v
      .locator('#file')
      .setInputFiles({ name: 'data.pdf', mimeType: 'application/pdf', buffer: DATA_DOC });
    await v.waitForFunction(() => !!document.querySelector('.page canvas'), undefined, { timeout: 20_000 });
    await expect(v.locator('.textLayer')).toContainText(CJK_TEXT, { timeout: 20_000 });
    await expect.poll(() => share(v, DATA_PARTS.jpx, 'blue'), { timeout: 20_000 }).toBeGreaterThan(0.4);
    await expect.poll(() => share(v, DATA_PARTS.jbig2, 'dark'), { timeout: 20_000 }).toBeGreaterThan(0.2);
    await expect.poll(() => share(v, DATA_PARTS.dingbats, 'dark'), { timeout: 20_000 }).toBeGreaterThan(0.1);
    expect(said.filter((t) => /#getWasmInstance|#getJsInstance|blocked by CSP|Unable to/i.test(t))).toEqual(
      [],
    );
  } finally {
    await browser.close();
    server.close();
  }
});

test('a browser that cannot run PDF.js gets the message, not a blank page', async () => {
  const dir = resolve(import.meta.dirname, '../.output/firefox-mv3');
  test.skip(!existsSync(join(dir, 'pdf.html')), 'run wxt build for firefox-mv3 first');
  test.skip(!existsSync(firefox.executablePath()), 'Playwright has no firefox installed');
  const server = await serve(dir);
  const browser = await firefox.launch();
  try {
    const page = await browser.newPage();
    await page.addInitScript(stubApi);
    // An engine with no Iterator global that polyfills cannot add one either.
    await page.addInitScript(() => {
      Object.defineProperty(globalThis, 'Iterator', {
        value: undefined,
        writable: false,
        configurable: false,
      });
    });
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/pdf.html`);
    await expect(page.locator('#too-old')).toHaveText(/^This browser is too old to open PDFs with /);
    await expect(page.locator('#empty [data-open]')).toHaveCount(0);
    await expect(page.locator('#bar')).toBeHidden();
  } finally {
    await browser.close();
    server.close();
  }
});
