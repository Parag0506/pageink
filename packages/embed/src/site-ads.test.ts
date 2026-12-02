/**
 * The built web site in Chromium, served at the same path as the real one. It proves what the
 * privacy policy says under "This website and our ads": an ordinary visit asks nothing of Google,
 * a visit from an ad loads the Google tag and counts a store button click, and in a European time
 * zone nothing goes to Google before Allow. Every request that leaves the test server is caught
 * here and answered by the test, so nothing reaches Google or a store. The Google tag is a small
 * stand-in that sends what the real tag sends for a conversion: a request with the label in it.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { type Browser, type BrowserContext, chromium, firefox, type Page, webkit } from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

const repo = resolve(import.meta.dirname, '../../..');
const tmp = mkdtempSync(join(tmpdir(), 'site-ads-'));
const out = join(tmp, 'out');
const LABEL = 'K1amCLjnr8MdENH7-p9F';
const GOOGLE =
  /(^|\.)(google|googletagmanager|googleadservices|googlesyndication|doubleclick|gstatic)\.[a-z.]+$/;

/** Stands in for gtag.js: it reads the queue and sends a conversion the way the real tag does. */
const FAKE_TAG = `(() => {
  const handle = (args) => {
    if (args[0] === 'event' && args[1] === 'conversion') {
      const [id, label] = String(args[2].send_to).replace(/^AW-/, '').split('/');
      navigator.sendBeacon('https://www.googleadservices.com/pagead/conversion/' + id + '/?label=' + label);
    }
  };
  for (const a of window.dataLayer) handle(a);
  window.dataLayer.push = (a) => { handle(a); return 0; };
})();`;

const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.xml': 'text/xml',
};

let server: Server;
let origin = '';
let browser: Browser;

beforeAll(async () => {
  const r = spawnSync(process.execPath, [join(repo, 'site/build.mjs'), out], { encoding: 'utf8' });
  expect(r.stderr).toBe('');
  server = createServer((req, res) => {
    // The site lives under /pageink/, as on GitHub Pages.
    const path = decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname);
    let file = path.startsWith('/pageink/') ? join(out, path.slice('/pageink/'.length)) : '';
    if (file && existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!file || !existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    // Media is not needed here, so nothing waits on a large file.
    if (extname(file) === '.mp4') {
      res.writeHead(204).end();
      return;
    }
    res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' });
    res.end(readFileSync(file));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const at = server.address();
  origin = `http://127.0.0.1:${typeof at === 'object' && at ? at.port : 0}`;
  browser = await chromium.launch();
}, 60_000);

afterAll(async () => {
  await browser?.close();
  await new Promise((done) => server?.close(done));
  rmSync(tmp, { recursive: true, force: true });
});

/** A browser context in a time zone. Every request away from the test server is recorded and answered here. */
async function visitor(timezoneId: string, options: Parameters<Browser['newContext']>[0] = {}) {
  const context = await browser.newContext({ timezoneId, ...options });
  const away: string[] = [];
  const violations: string[] = [];
  await context.route('**/*', async (route) => {
    const url = route.request().url();
    if (url.startsWith(origin)) return route.continue();
    away.push(url);
    if (url.startsWith('https://www.googletagmanager.com/gtag/js'))
      return route.fulfill({ body: FAKE_TAG, contentType: 'text/javascript' });
    if (route.request().resourceType() === 'document')
      return route.fulfill({ body: '<!doctype html><title>Store</title>', contentType: 'text/html' });
    return route.fulfill({ status: 204, body: '' });
  });
  await context.exposeFunction('reportViolation', (v: string) => violations.push(v));
  await context.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) =>
      (window as unknown as { reportViolation(v: string): void }).reportViolation(
        `${e.violatedDirective} ${e.blockedURI}`,
      ),
    );
  });
  const google = () => away.filter((u) => GOOGLE.test(new URL(u).hostname));
  const tags = () =>
    away.filter((u) => u.startsWith('https://www.googletagmanager.com/gtag/js?id=AW-18589072849'));
  const conversions = () => away.filter((u) => u.includes(LABEL));
  return { context, away, google, tags, conversions, violations };
}

async function open(context: BrowserContext, path: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`${origin}/pageink/${path}`);
  await page.waitForLoadState('load');
  return page;
}

/** Waits until a list reaches a length. */
/** Every link to a store. */
const STORE_LINKS = [
  'chromewebstore.google.com',
  'apps.apple.com',
  'addons.mozilla.org',
  'microsoftedge.microsoft.com',
]
  .map((host) => `a[href^="https://${host}/"]`)
  .join(', ');

const reaches = (list: () => unknown[], n: number) =>
  expect.poll(() => list().length, { timeout: 5000 }).toBe(n);

describe('an ordinary visit', () => {
  test('makes no request to any Google address, sets no cookie, stores nothing and shows no bar', async () => {
    for (const tz of ['America/New_York', 'Europe/Berlin']) {
      const v = await visitor(tz);
      for (const path of ['', 'apple-pencil-safari/', 'privacy/', '404.html']) {
        const page = await open(v.context, path);
        expect(await page.evaluate(() => typeof (window as { gtag?: unknown }).gtag)).toBe('undefined');
        expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
        expect(await page.locator('.ad-ask').count()).toBe(0);
        // A store link opens in a new tab like any link, and nothing else goes out.
        const store = page.locator('a[href^="https://apps.apple.com/"]');
        if (await store.count()) {
          await store.first().click({ modifiers: ['ControlOrMeta'] });
          await reaches(() => v.away.filter((u) => u.startsWith('https://apps.apple.com/')), 1);
          v.away.length = 0;
        }
        await page.close();
      }
      expect(v.google()).toEqual([]);
      expect(await v.context.cookies()).toEqual([]);
      expect(v.violations).toEqual([]);
      await v.context.close();
    }
  });
});

describe('a visit from an ad outside Europe', () => {
  test('loads the Google tag, and a store button click sends the conversion', async () => {
    const v = await visitor('America/New_York');
    const page = await open(v.context, '?gclid=test');
    await reaches(v.tags, 1);
    expect(await page.locator('.ad-ask').count()).toBe(0);
    expect(v.conversions()).toEqual([]);
    await page.locator('ul.stores a[href^="https://chromewebstore.google.com/"]').click();
    await reaches(v.conversions, 1);
    expect(v.conversions()[0]).toMatch(
      /^https:\/\/www\.googleadservices\.com\/pagead\/conversion\/18589072849\//,
    );
    await page.waitForURL(/chromewebstore\.google\.com/);
    expect(v.violations).toEqual([]);
    await v.context.close();
  });

  test('counts a middle click and a key press, once per link, and later pages of the visit too', async () => {
    const v = await visitor('America/New_York');
    const page = await open(v.context, 'apple-pencil-safari/?utm_source=google&utm_medium=cpc');
    await reaches(v.tags, 1);
    const apple = page.locator('p.get a[href^="https://apps.apple.com/"]');
    await apple.click({ button: 'middle' });
    await reaches(v.conversions, 1);
    await apple.click({ button: 'middle' });
    // A link to another part of the site is not a store, and the page goes on to the next page.
    await page.locator('footer a[href="../privacy/"]').focus();
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/privacy\/$/);
    await reaches(v.tags, 2);
    expect(v.conversions()).toHaveLength(1);
    // The address no longer says gclid or cpc, and the visit still counts.
    await page.goto(`${origin}/pageink/`);
    await reaches(v.tags, 3);
    await page.locator('ul.stores a[href^="https://addons.mozilla.org/"]').focus();
    await page.keyboard.press('Enter');
    await reaches(v.conversions, 2);
    expect(v.violations).toEqual([]);
    await v.context.close();
  });
});

describe('a visit from an ad in a European time zone', () => {
  test('shows the bar and sends nothing to Google before Allow; after Allow a click counts', async () => {
    const v = await visitor('Europe/Berlin');
    const page = await open(v.context, '?gclid=test');
    const bar = page.getByRole('region', { name: 'Google Ads' });
    await expect.poll(() => bar.isVisible()).toBe(true);
    expect(await bar.textContent()).toContain('May we tell Google Ads if you click a store button?');
    // The keyboard reaches the bar first, and its two buttons.
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('Allow');
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('No thanks');
    // A store click before an answer counts nothing.
    await page
      .locator('ul.stores a[href^="https://apps.apple.com/"]')
      .click({ modifiers: ['ControlOrMeta'] });
    await reaches(() => v.away.filter((u) => u.startsWith('https://apps.apple.com/')), 1);
    expect(v.google()).toEqual([]);
    expect(await v.context.cookies()).toEqual([]);

    await page.getByRole('button', { name: 'Allow' }).click();
    expect(await bar.count()).toBe(0);
    await reaches(v.tags, 1);
    await page.locator('ul.stores a[href^="https://chromewebstore.google.com/"]').click();
    await reaches(v.conversions, 1);
    expect(v.violations).toEqual([]);
    await v.context.close();
  });

  test('after No thanks sends nothing to Google, and the bar does not come back', async () => {
    const v = await visitor('Europe/Lisbon');
    const page = await open(v.context, 'write-on-web-pages/?gclid=test');
    await page.getByRole('button', { name: 'No thanks' }).click();
    expect(await page.locator('.ad-ask').count()).toBe(0);
    await page.locator('p.get a[href^="https://chromewebstore.google.com/"]').click();
    await page.waitForURL(/chromewebstore\.google\.com/);
    await page.goto(`${origin}/pageink/?gclid=test`);
    expect(await page.locator('.ad-ask').count()).toBe(0);
    expect(v.google()).toEqual([
      'https://chromewebstore.google.com/detail/pageink/okegfngejejaddeaobgpamojcdddlmgf',
    ]);
    expect(v.tags()).toEqual([]);
    await v.context.close();
  });

  test.each([
    [390, 844],
    [820, 1180],
    [1180, 820],
    [1280, 800],
    [1440, 900],
  ])(
    'at %ix%i the bar covers no store button, in light and dark, with or without motion',
    async (width, height) => {
      for (const colorScheme of ['light', 'dark'] as const) {
        const v = await visitor('Europe/Berlin', {
          viewport: { width, height },
          colorScheme,
          reducedMotion: colorScheme === 'dark' ? 'reduce' : 'no-preference',
        });
        for (const path of ['?gclid=test', 'apple-pencil-safari/?gclid=test']) {
          const page = await open(v.context, path);
          await page.evaluate(() => sessionStorage.clear());
          await page.reload();
          const bar = page.locator('.ad-ask');
          await expect.poll(() => bar.isVisible()).toBe(true);
          const style = await bar.evaluate((el) => {
            const s = getComputedStyle(el);
            return {
              bg: s.backgroundColor,
              page: getComputedStyle(document.body).backgroundColor,
              motion: s.animationName,
            };
          });
          expect(style.bg).toBe(style.page);
          expect(style.motion).toBe(colorScheme === 'dark' ? 'none' : 'ad-ask-in');
          const links = await page.locator(STORE_LINKS).all();
          expect(links.length).toBeGreaterThan(0);
          const clear = async (link: (typeof links)[number], when: string) => {
            const box = await bar.boundingBox();
            const at = await link.boundingBox();
            const height = await page.evaluate(() => innerHeight);
            if (!box || !at || at.y + at.height <= 0 || at.y >= height) return;
            const apart = at.y + at.height <= box.y + 1 || at.y >= box.y + box.height - 1;
            expect(apart, `${path} ${when}: ${await link.textContent()}`).toBe(true);
          };
          // Where the page opens.
          for (const link of links) await clear(link, 'as the page opens');
          // With each store button reached by the Tab key from the top of the page.
          await page.evaluate(() => window.scrollTo(0, 0));
          let reached = 0;
          for (let tab = 0; tab < 200 && reached < links.length; tab++) {
            await page.keyboard.press('Tab');
            const focused = page.locator(':focus');
            if (!(await focused.evaluate((el, sel) => el.matches(sel), STORE_LINKS))) continue;
            await clear(focused, 'reached by Tab');
            reached++;
          }
          expect(reached).toBe(links.length);
          // With each store button scrolled to the bottom edge of the window: it stops above the bar.
          for (const link of links) {
            await link.evaluate((el) => el.scrollIntoView({ block: 'end' }));
            await clear(link, 'scrolled to the bottom');
          }
          await page.close();
        }
        expect(v.google()).toEqual([]);
        expect(await v.context.cookies()).toEqual([]);
        expect(v.violations).toEqual([]);
        await v.context.close();
      }
    },
  );
});

describe.each([
  ['chromium', chromium],
  ['webkit', webkit],
  ['firefox', firefox],
])('the bar in %s', (_name, engine) => {
  test('raises no policy error or console error, from the first look to either answer', async () => {
    const b = await engine.launch();
    try {
      for (const answer of ['Allow', 'No thanks']) {
        const context = await b.newContext({ timezoneId: 'Europe/Berlin' });
        const problems: string[] = [];
        await context.route('**/*', (route) => {
          const url = route.request().url();
          if (url.startsWith(origin)) return route.continue();
          if (url.startsWith('https://www.googletagmanager.com/gtag/js'))
            return route.fulfill({ body: FAKE_TAG, contentType: 'text/javascript' });
          return route.fulfill({ status: 204, body: '' });
        });
        const page = await context.newPage();
        page.on('console', (m) => {
          // WebKit's own video controls log this when requests go through a test route.
          if (m.text().startsWith('Button failed to load, iconName')) return;
          if (m.type() === 'error' || /Content-Security-Policy|Refused to/i.test(m.text()))
            problems.push(`${m.type()}: ${m.text()}`);
        });
        page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
        await page.addInitScript(() => {
          document.addEventListener('securitypolicyviolation', (e) =>
            console.error(`Content-Security-Policy: ${e.violatedDirective} ${e.blockedURI}`),
          );
        });
        await page.goto(`${origin}/pageink/?gclid=test`);
        const bar = page.locator('.ad-ask');
        await expect.poll(() => bar.isVisible()).toBe(true);
        // Real buttons that the keyboard can reach: no negative tabindex. (Safari skips buttons
        // on Tab unless its own preference is on.)
        const buttons = await bar
          .locator('button')
          .evaluateAll((all) =>
            all.map((el) => [el.tagName, (el as HTMLElement).tabIndex, el.getAttribute('tabindex')]),
          );
        expect(buttons).toEqual([
          ['BUTTON', 0, null],
          ['BUTTON', 0, null],
        ]);
        await page.setViewportSize({ width: 600, height: 700 });
        await page.getByRole('button', { name: answer }).click();
        await expect.poll(() => bar.count()).toBe(0);
        await page.waitForTimeout(300);
        expect(problems).toEqual([]);
        await context.close();
      }
    } finally {
      await b.close();
    }
  });
});

test('the page lets scripts come only from the site and the Google tag', () => {
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)?.[1] ?? '';
  const rules = Object.fromEntries(csp.split('; ').map((r) => [r.split(' ')[0], r.split(' ').slice(1)]));
  expect(rules['default-src']).toEqual(["'none'"]);
  expect(rules['script-src']).toEqual(["'self'", 'https://www.googletagmanager.com']);
  for (const k of ['connect-src', 'img-src'])
    for (const host of rules[k] ?? [])
      expect(host).toMatch(
        /^('self'|https:\/\/[a-z0-9.]+\.(google|googletagmanager|googleadservices|googlesyndication|doubleclick)\.(com|net))$/,
      );
  expect(rules['frame-src']).toBeUndefined();
});
