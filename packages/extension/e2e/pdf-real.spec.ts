// The real arXiv PDF address in the Chrome build, as a reader opens it: the viewer takes it over,
// the ink bar is up, a ring round a word of the title stays on that word through zoom and reload,
// no page of the tab logs an error, and nothing in the tab asks a network host but the PDF's own.
// It visits arxiv.org, so it runs only when asked for: INK_E2E_REAL=1.
import { chromium, expect, test } from '@playwright/test';
import { centre, dropProfile, extDir, layerInfo, newProfile, ring, stroke } from './fixtures';
import { inkCount, notePoint, ready, showPage, viewerOf, wordBox, wordPoint } from './pdf-kit';

const URL_ = 'https://arxiv.org/pdf/1706.03762';

test.skip(process.env.INK_E2E_REAL !== '1', 'visits arxiv.org only when asked for (INK_E2E_REAL=1)');

test('the arXiv PDF address opens in the viewer, and a ring on the title holds through zoom and reload', async () => {
  test.setTimeout(180_000);
  const profile = newProfile();
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1000, height: 800 },
    args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`],
  });
  const hosts = new Set<string>();
  const errors: string[] = [];
  // Addresses on the network. The extension's own pages (the viewer at its per-session address)
  // and the browser's own PDF viewer and resources are not on the network.
  ctx.on('request', (r) => {
    const u = new URL(r.url());
    if (/^(https?|wss?|ftp):$/.test(u.protocol)) hosts.add(u.host);
  });
  try {
    const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
    expect(new URL(sw.url()).protocol).toBe('chrome-extension:');
    const page = await ctx.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(`${m.location().url}: ${m.text()}`);
    });
    page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
    await page.goto(URL_);
    const v = await viewerOf(page);
    await ready(v);
    // The ink bar of the viewer is up.
    expect((await layerInfo(v))?.bar).not.toBeNull();
    await expect(v.locator('#count')).toHaveText('of 15');

    await showPage(v, 1);
    const w = await wordBox(v, 1, 'Attention');
    await stroke(page, ring(centre(w), w.w / 2 + 10, w.h / 2 + 8));
    await expect.poll(async () => (await inkCount(v)).notes).toBe(1);
    const at = async (f = v) => {
      const n = await notePoint(f, 1);
      const t = await wordPoint(f, 1, 'Attention');
      return n && { dx: n.x - t.x, dy: n.y - t.y, w: n.w };
    };
    const first = (await at())!;
    expect(first).not.toBeNull();
    const same = async (f: typeof v, label: string) =>
      expect
        .poll(
          async () => {
            const a = await at(f);
            return a ? Math.abs(a.dx - first.dx) + Math.abs(a.dy - first.dy) + Math.abs(a.w - first.w) : 1;
          },
          { message: label },
        )
        .toBeLessThan(0.006);

    const zoom = () => v.locator('#zoom').textContent();
    const z0 = await zoom();
    await v.locator('#zoom-in').click();
    await v.locator('#zoom-in').click();
    await expect.poll(zoom).not.toBe(z0);
    const z1 = await zoom();
    await showPage(v, 1);
    await same(v, 'after zoom in');

    await page.reload();
    const v2 = await viewerOf(page);
    await ready(v2);
    await showPage(v2, 1);
    await expect.poll(async () => (await inkCount(v2)).notes).toBe(1);
    await same(v2, 'after reload');

    expect(errors).toEqual([]);
    // The PDF's own host and the extension, nothing else.
    expect([...hosts]).toEqual(['arxiv.org']);
    console.info(`arXiv check: hosts ${[...hosts].join(', ')}; zoom ${z0} to ${z1}`);
  } finally {
    await ctx.close();
    dropProfile(profile);
  }
});
