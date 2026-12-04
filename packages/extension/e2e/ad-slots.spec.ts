/**
 * Ink over an ad is the page's, and it stays put. A clock page has an ad slot under its row of
 * city clocks. The slot serves a 300 by 250 box, then a 728 by 90 banner, then two by two product
 * cards, then nothing. A note written over the ad, even as the very first stroke on the page, is
 * a note of the page: it is drawn at once and stays drawn, it is back on every load at the same
 * place and the same size whatever the slot serves, it never shows on another page that serves
 * the same ad, it never blinks while the slot swaps its ads, and Clear page takes it.
 */
import type { Page } from '@playwright/test';
import { pageKeyOf } from 'pageink-core/hash';
import {
  type Box,
  barClick,
  expect,
  type InkNote,
  inLayer,
  layerInfo,
  line,
  readStorage,
  stroke,
  stubDone,
  tabId,
  test,
} from './fixtures';

test.use({ build: 'bench' });

const slotUrl = (o: { a: string; b: string }) => `${o.a}/slot.html?ads=${encodeURIComponent(o.b)}`;

/** Loads the page again with the slot set up so: what it serves, how late, whether it swaps. */
async function again(page: Page, o: Record<string, string>): Promise<void> {
  await page.evaluate((x) => {
    localStorage.clear();
    for (const [k, v] of Object.entries(x)) localStorage.setItem(k, v);
  }, o);
  await page.reload();
  await stubDone(page);
}

const notesOf = async (ext: Page, url: string): Promise<InkNote[]> => {
  const key = pageKeyOf(url);
  return ((await readStorage(ext, [key]))[key] as { notes: InkNote[] } | undefined)?.notes ?? [];
};

/** The one note the top page draws, in page coordinates, or null. */
const drawnBox = async (page: Page): Promise<Box | null> => {
  const n = (await layerInfo(page))?.notes ?? [];
  return n.length === 1 ? n[0]!.box : null;
};

const near = (a: Box, b: Box, px = 2): boolean =>
  Math.abs(a.x - b.x) <= px &&
  Math.abs(a.y - b.y) <= px &&
  Math.abs(a.w - b.w) <= px &&
  Math.abs(a.h - b.h) <= px;

/** A heart-sized scribble over the slot's ad, in page coordinates. */
async function overAd(page: Page) {
  const f = (await page.locator('#slot iframe').boundingBox())!;
  const c = { x: f.x + 200, y: f.y + 120 };
  return [
    ...line({ x: c.x - 40, y: c.y - 30 }, { x: c.x, y: c.y + 30 }),
    ...line({ x: c.x, y: c.y + 30 }, { x: c.x + 40, y: c.y - 30 }),
  ];
}

test('the first stroke on the page, over an ad, is the page’s, and is back in place and size whatever the slot serves', async ({
  context,
  origin,
  ext,
}) => {
  test.setTimeout(120_000);
  const page = await context.newPage();
  const url = slotUrl(origin);
  await page.goto(url);
  await stubDone(page);
  await page.locator('#slot iframe').waitFor();
  await page.waitForTimeout(300);
  // Cold: nothing of PageInk is loaded anywhere yet. The pen goes to the ad's frame first.
  await stroke(page, await overAd(page));
  // Drawn at once, and still there a while later: it never goes blank.
  await expect.poll(() => drawnBox(page), { timeout: 5000 }).not.toBeNull();
  const b0 = (await drawnBox(page))!;
  for (let i = 0; i < 10; i++) {
    await page.waitForTimeout(200);
    expect(await drawnBox(page), `still drawn after ${(i + 1) * 200} ms`).not.toBeNull();
  }
  const [n] = await notesOf(ext, url);
  expect(n, 'a note of the page').toBeTruthy();
  expect(n!.anchor.frame).toBeUndefined();
  expect((n!.anchor as { box?: unknown }).box).toBeTruthy();
  expect(await notesOf(ext, `${origin.b}/ad.html`)).toHaveLength(0);

  for (const serve of ['wide', 'cards', 'none', 'box']) {
    await again(page, { serve });
    await page.waitForTimeout(800);
    await expect.poll(() => drawnBox(page), { message: serve }).not.toBeNull();
    const b = (await drawnBox(page))!;
    expect(near(b, b0), `${serve}: ${JSON.stringify(b)} against ${JSON.stringify(b0)}`).toBe(true);
  }

  // Another page that serves the same ads shows nothing of it.
  const other = await context.newPage();
  await other.goto(`${origin.a}/bar.html?ads=${encodeURIComponent(origin.b)}`);
  await stubDone(other);
  await other.waitForTimeout(1200);
  expect((await layerInfo(other))?.notes.length ?? 0).toBe(0);
  for (const f of other.frames()) expect((await layerInfo(f).catch(() => null))?.notes.length ?? 0).toBe(0);
  await other.close();

  // Clear page takes it.
  await page.bringToFront();
  await again(page, {});
  await expect.poll(() => drawnBox(page)).not.toBeNull();
  const tab = await tabId(ext, `${origin.a}/slot.html*`);
  await ext.evaluate(
    ([t]) => chrome.tabs.sendMessage(t as number, { ink: 'draw', on: true }, { frameId: 0 }),
    [tab],
  );
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  await barClick(page, 'More');
  await barClick(page, 'Clear page');
  await barClick(page, 'Remove');
  await expect.poll(async () => (await notesOf(ext, url)).length).toBe(0);
  await expect.poll(async () => (await layerInfo(page))?.notes.length ?? 0).toBe(0);
});

test('a note over an ad never blinks while the slot swaps its ads, folds or empties, nor waits for the ad to load', async ({
  context,
  origin,
}) => {
  test.setTimeout(90_000);
  const page = await context.newPage();
  await page.goto(slotUrl(origin));
  await stubDone(page);
  await page.locator('#slot iframe').waitFor();
  await page.waitForTimeout(300);
  await stroke(page, await overAd(page));
  await expect.poll(() => drawnBox(page)).not.toBeNull();
  await page.waitForTimeout(1500);
  const b0 = (await drawnBox(page))!;

  // The ad fills late: the note is there before it, at its place.
  await again(page, { late: '2500' });
  await expect.poll(() => drawnBox(page), { timeout: 2000 }).not.toBeNull();
  expect(await page.locator('#slot iframe').count(), 'drawn before the ad came').toBe(0);
  expect(near((await drawnBox(page))!, b0)).toBe(true);

  // The slot swaps every 250 ms, empty and folded in between. Sampled every 50 ms for 4 s.
  await again(page, { swap: '1' });
  await expect.poll(() => drawnBox(page)).not.toBeNull();
  const gaps: string[] = [];
  const t0 = Date.now();
  while (Date.now() - t0 < 4000) {
    const s = await inLayer(page, (root) => {
      const out: { x: number; y: number; w: number; h: number; shown: boolean }[] = [];
      for (const g of root.querySelectorAll<SVGGElement>('g[data-note]')) {
        if (!g.querySelector('path[data-stroke]')) continue;
        const r = g.getBoundingClientRect();
        const cs = getComputedStyle(g);
        let shown = cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0;
        for (let e: Element | null = g; e && shown; e = e.parentElement)
          if (getComputedStyle(e).display === 'none') shown = false;
        out.push({ x: r.left, y: r.top, w: r.width, h: r.height, shown });
      }
      return out;
    });
    const t = Date.now() - t0;
    const one = s?.filter((x) => x.shown) ?? [];
    if (one.length !== 1) gaps.push(`${t} ms: ${one.length} shown`);
    else if (!near(one[0]!, b0)) gaps.push(`${t} ms: moved to ${JSON.stringify(one[0])}`);
    await page.waitForTimeout(50);
  }
  expect(gaps).toEqual([]);
});
