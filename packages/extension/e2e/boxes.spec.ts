/**
 * Notes over an ad frame and over a video player stay with their box. The ad frame gets a new
 * address and new words on every load and its slot fills late; the player's timer runs, its title
 * changes on every load, and it replaces itself while the page is open. After three reloads each
 * note is drawn on its box: no moved note marker, no tray entry, one bar in the top page and none in
 * the frames.
 */
import type { Frame, Page } from '@playwright/test';
import { pageKeyOf } from 'pageink-core/hash';
import {
  type Box,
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

// stubDone() reads the stub's mark, which only the bench build has.
test.use({ build: 'bench' });

/** Longer than the viewer waits before a missing note shows as moved on a page that never goes quiet. */
const PAST_SETTLE_MS = 4_500;

const subframes = (page: Page): Frame[] => page.frames().filter((f) => f !== page.mainFrame());

const controls = (target: Page | Frame) =>
  inLayer(target, (root) => {
    const shown = (sel: string) =>
      [...root.querySelectorAll<HTMLElement>(sel)].filter((e) => !e.hidden && e.getClientRects().length > 0)
        .length;
    return {
      bars: root.querySelectorAll('.iu').length,
      badge: shown('.badge'),
      markers: shown('.mks .mk'),
      tray: (root.querySelector('.iu [aria-controls="iu-tray"] .cnt')?.textContent ?? '').trim(),
    };
  }).then((c) => c ?? { bars: 0, badge: 0, markers: 0, tray: '' });

const boxOf = async (page: Page, sel: string): Promise<Box> => {
  const b = (await page.locator(sel).boundingBox())!;
  return { x: b.x, y: b.y, w: b.width, h: b.height };
};

const scribble = (b: Box) => {
  const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  return [...line({ x: c.x - 50, y: c.y - 20 }, { x: c.x + 30, y: c.y + 30 }), { x: c.x + 50, y: c.y - 25 }];
};

/** The centre of a box lies inside another, give or take a little. */
const inside = (a: Box, b: Box, slack = 6): boolean => {
  const cx = a.x + a.w / 2;
  const cy = a.y + a.h / 2;
  return cx > b.x - slack && cx < b.x + b.w + slack && cy > b.y - slack && cy < b.y + b.h + slack;
};

/** Every drawn note of the page and its frames, in page coordinates. */
async function drawn(page: Page): Promise<Box[]> {
  const out: Box[] = [...((await layerInfo(page))?.notes.map((n) => n.box) ?? [])];
  for (const f of subframes(page)) {
    try {
      const fb = await (await f.frameElement()).boundingBox();
      if (!fb) continue;
      for (const n of (await layerInfo(f))?.notes ?? [])
        out.push({ x: fb.x + n.box.x, y: fb.y + n.box.y, w: n.box.w, h: n.box.h });
    } catch {
      // A frame that navigated meanwhile has nothing to read.
    }
  }
  return out;
}

test('notes over an ad frame and a video player come back on their boxes through three reloads', async ({
  context,
  origin,
  ext,
}) => {
  test.setTimeout(150_000);
  const top = `${origin.a}/adbox.html?ads=${encodeURIComponent(origin.b)}`;
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  await expect.poll(() => page.locator('#slot-a iframe').count()).toBe(1);
  const tab = await tabId(ext, `${origin.a}/adbox.html*`);
  await ext.evaluate((t) => chrome.tabs.sendMessage(t, { ink: 'draw', on: true }, { frameId: 0 }), tab);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  await page.waitForTimeout(1500);
  const mouse = { kind: 'mouse' as const };
  // Over the ad: the stroke lands in the ad's frame, which hands it to the top page.
  await stroke(page, scribble(await boxOf(page, '#slot-a iframe')), mouse);
  // Over the player, its title and its timer, in the top page.
  await page.locator('.player').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await stroke(page, scribble(await boxOf(page, '.player')), mouse);
  const key = pageKeyOf(top);
  const notes = async () =>
    ((await readStorage(ext, [key]))[key] as { notes: InkNote[] } | undefined)?.notes ?? [];
  await expect.poll(async () => (await notes()).length).toBe(2);
  // Both are notes of the page. The ad note is on the ad's frame element, the player note on the
  // video, with no words of the player.
  const onTag = (n: InkNote, tag: string) =>
    (n.anchor as { box?: { up: { tag: string }[] } }).box?.up[0]?.tag === tag && !n.anchor.frame;
  await expect.poll(async () => (await notes()).some((n) => onTag(n, 'iframe'))).toBe(true);
  const player = (await notes()).find((n) => onTag(n, 'video'))!;
  expect(player.anchor.type).toBe('media');
  expect(player.anchor.quote.exact).toBe('');
  expect(JSON.stringify(player.anchor)).not.toMatch(/0:\d\d|Weihe|bridges|Lighthouses|glass/);

  for (let i = 1; i <= 3; i++) {
    await page.reload();
    await stubDone(page);
    await expect.poll(() => page.locator('#slot-a iframe').count()).toBe(1);
    await page.waitForTimeout(PAST_SETTLE_MS);
    await expect
      .poll(
        async () => {
          const ad = await boxOf(page, '#slot-a iframe');
          const video = await boxOf(page, '.player video');
          const d = await drawn(page);
          return { ad: d.some((x) => inside(x, ad)), video: d.some((x) => inside(x, video)) };
        },
        { message: `load ${i}` },
      )
      .toEqual({ ad: true, video: true });
    // Nothing moved: no marker, no tray count, no corner count. One bar, in the top page.
    const c = await controls(page);
    expect(c, `load ${i}`).toMatchObject({ bars: 1, badge: 0, markers: 0 });
    expect(['', '0']).toContain(c.tray);
    for (const f of subframes(page)) expect((await controls(f)).bars, f.url()).toBe(0);
    // Nothing was stored as moved either: both notes are still there.
    expect((await notes()).length).toBe(2);
  }
});
