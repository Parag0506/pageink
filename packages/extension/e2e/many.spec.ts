/**
 * A page with more than a hundred notes. The action badge says 99+, and every note it counts
 * is on the page: drawn, or a moved note with its marker on the page edge.
 */
import type { Page } from '@playwright/test';
import { centre, expect, inLayer, line, records, stroke, tabId, test, textBox } from './fixtures';

/** Short strokes on a grid of the screen, each far enough from the others to be a note of its own. */
async function writeMany(page: Page, n: number) {
  for (let i = 0; i < n; i++) {
    const k = i % 150;
    if (i > 0 && k === 0) await page.evaluate(() => window.scrollBy(0, 760));
    const x = 60 + (k % 10) * 90;
    const y = 40 + Math.floor(k / 10) * 50;
    await stroke(page, line({ x, y }, { x: x + 20, y: y + 6 }));
  }
}

/** Notes drawn in the layer, as ink or as text marks, and moved note markers. */
const shown = (page: Page) =>
  inLayer(page, (root) => {
    const ids = new Set<string>();
    for (const g of root.querySelectorAll<SVGGElement>('g[data-note]'))
      if (g.querySelector('path[data-stroke],[data-mark]')) ids.add(g.dataset.note ?? '');
    return { drawn: ids.size, moved: root.querySelectorAll('.mks .mk').length };
  }).then((s) => s ?? { drawn: 0, moved: 0 });

/** Notes stored for the one page of the test. */
const stored = async (ext: Page) => Object.values(await records(ext))[0]?.notes.length ?? 0;

const badgeOf = (ext: Page, tab: number) =>
  ext.evaluate((t) => chrome.action.getBadgeText({ tabId: t }), tab);

for (const n of [150, 300]) {
  test(`${n} notes on a long page are all drawn, after a reload too, and the action badge says 99+`, async ({
    context,
    origin,
    ext,
  }) => {
    test.setTimeout(240_000);
    const page = await context.newPage();
    await page.goto(`${origin.a}/long.html`);
    await writeMany(page, n);
    await expect.poll(() => stored(ext), { timeout: 60_000 }).toBe(n);
    await expect.poll(() => shown(page)).toEqual({ drawn: n, moved: 0 });
    const tab = await tabId(ext, `${origin.a}/*`);
    await expect.poll(() => badgeOf(ext, tab)).toBe('99+');
    await page.reload();
    await expect.poll(() => shown(page), { timeout: 30_000 }).toEqual({ drawn: n, moved: 0 });
    await expect.poll(() => badgeOf(ext, tab)).toBe('99+');
  });
}

test('on a page that never goes quiet, a note whose words changed shows a marker, and the rest are drawn', async ({
  context,
  origin,
  ext,
}) => {
  test.setTimeout(240_000);
  const page = await context.newPage();
  // The clock on this page changes five times a second.
  await page.goto(`${origin.a}/long.html?tick=1`);
  const n = 150;
  await writeMany(page, n - 1);
  // One more note across the clock, whose words change at once.
  const clock = (await textBox(page, 'Time:'))!;
  const y = centre(clock).y;
  await stroke(page, line({ x: clock.x - 4, y }, { x: clock.x + clock.w + 30, y }));
  await expect.poll(() => stored(ext), { timeout: 60_000 }).toBe(n);
  const tab = await tabId(ext, `${origin.a}/*`);
  await expect.poll(() => badgeOf(ext, tab)).toBe('99+');
  for (const when of ['written', 'reloaded']) {
    if (when === 'reloaded') await page.reload();
    await expect
      .poll(
        async () => {
          const s = await shown(page);
          return s.drawn + s.moved === n && s.moved >= 1;
        },
        { timeout: 30_000, message: `every note drawn or marked, ${when}` },
      )
      .toBe(true);
  }
  await expect.poll(() => badgeOf(ext, tab)).toBe('99+');
});

test('single-page app: 150 notes leave with their route and all come back with it', async ({
  context,
  origin,
  ext,
}) => {
  test.setTimeout(240_000);
  const page = await context.newPage();
  await page.goto(`${origin.a}/app/one`);
  await writeMany(page, 150);
  await expect.poll(() => stored(ext), { timeout: 60_000 }).toBe(150);
  await expect.poll(() => shown(page)).toEqual({ drawn: 150, moved: 0 });
  const tab = await tabId(ext, `${origin.a}/*`);
  await expect.poll(() => badgeOf(ext, tab)).toBe('99+');
  await page.click('a[href="/app/two"]');
  await expect(page.locator('#a')).toContainText('Bees');
  await expect.poll(() => shown(page)).toEqual({ drawn: 0, moved: 0 });
  await expect.poll(() => badgeOf(ext, tab)).toBe('');
  await page.goBack();
  await expect(page.locator('#a')).toContainText('Owls');
  await expect.poll(() => shown(page)).toEqual({ drawn: 150, moved: 0 });
  await expect.poll(() => badgeOf(ext, tab)).toBe('99+');
  await page.reload();
  await expect.poll(() => shown(page), { timeout: 30_000 }).toEqual({ drawn: 150, moved: 0 });
  await expect.poll(() => badgeOf(ext, tab)).toBe('99+');
});
