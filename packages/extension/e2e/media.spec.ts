/**
 * Wherever the pen writes on the page, it writes over a video and its controls, an audio player, a
 * canvas game that takes the pointer, a map and a page shown in an object. A slider is a control the reader moves: the pen moves it, and writes nothing.
 * A mouse and a finger use them all as without PageInk.
 */
import type { Page } from '@playwright/test';
import { pageKeyOf } from 'pageink-core/hash';
import { expect, type InkNote, type Pt, readStorage, stroke, stubDone, test } from './fixtures';

test.use({ build: 'bench' });

const notesOf = async (ext: Page, top: string): Promise<InkNote[]> => {
  const key = pageKeyOf(top);
  return ((await readStorage(ext, [key]))[key] as { notes: InkNote[] } | undefined)?.notes ?? [];
};

/** A pen that hovers over a point, its tip off the screen. */
async function hover(page: Page, p: Pt): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseMoved',
    x: p.x,
    y: p.y,
    pointerType: 'pen',
    buttons: 0,
  });
  await cdp.detach();
}

/** A zigzag across the middle of a box. */
const zig = (b: { x: number; y: number; width: number; height: number }) =>
  Array.from({ length: 24 }, (_, i) => ({
    x: b.x + 20 + ((b.width - 40) * i) / 23,
    y: b.y + b.height / 2 + (i % 2 ? 12 : -12),
  }));

test('the pen writes over players, controls, a game, a map and an object; a slider it moves', async ({
  context,
  origin,
  ext,
}) => {
  const page = await context.newPage();
  const url = `${origin.a}/media.html`;
  await page.goto(url);
  await stubDone(page);
  await page.waitForTimeout(600);
  let n = 0;
  for (const id of ['video', 'audio', 'canvas', 'map', 'obj']) {
    const b = (await page.locator(`#${id}`).boundingBox())!;
    // The video's own control bar too: its bottom 30 px.
    const box = id === 'video' ? { ...b, y: b.y + b.height - 30, height: 30 } : b;
    await stroke(page, zig(box));
    // The pen hovers on: Chrome's controls keep its lift to themselves.
    await hover(page, { x: b.x + b.width / 2, y: b.y - 12 });
    n++;
    await expect
      .poll(async () => (await notesOf(ext, url)).length, { message: `the pen wrote over #${id}` })
      .toBe(n);
    await page.waitForTimeout(3200);
  }
  // Nothing of it reached the game or the map.
  expect(await page.evaluate(() => (window as unknown as { game: string[] }).game)).toEqual([]);
  expect(await page.evaluate(() => (window as unknown as { panned(): number[] }).panned())).toEqual([0, 0]);

  // A pen drag on the slider moves it and writes nothing.
  const r = (await page.locator('#range').boundingBox())!;
  await stroke(page, [
    { x: r.x + 150, y: r.y + r.height / 2 },
    { x: r.x + 200, y: r.y + r.height / 2 },
    { x: r.x + 250, y: r.y + r.height / 2 },
  ]);
  await expect.poll(() => page.locator('#range').inputValue()).not.toBe('10');
  await page.waitForTimeout(800);
  expect(await notesOf(ext, url)).toHaveLength(n);

  // A mouse click plays the video and another pauses it.
  const v = (await page.locator('#video').boundingBox())!;
  const paused = () => page.evaluate(() => (document.getElementById('video') as HTMLVideoElement).paused);
  expect(await paused()).toBe(true);
  await page.mouse.click(v.x + 160, v.y + 70);
  await expect.poll(paused).toBe(false);
  await page.mouse.click(v.x + 160, v.y + 70);
  await expect.poll(paused).toBe(true);

  // A mouse plays the game and pans the map.
  const cv = (await page.locator('#canvas').boundingBox())!;
  await page.mouse.move(cv.x + 50, cv.y + 50);
  await page.mouse.down();
  await page.mouse.move(cv.x + 120, cv.y + 90, { steps: 4 });
  await page.mouse.up();
  expect(await page.evaluate(() => (window as unknown as { game: string[] }).game[0])).toBe('down');
  const m = (await page.locator('#map').boundingBox())!;
  await page.mouse.move(m.x + 100, m.y + 100);
  await page.mouse.down();
  await page.mouse.move(m.x + 160, m.y + 130, { steps: 4 });
  await page.mouse.up();
  expect(await page.evaluate(() => (window as unknown as { panned(): number[] }).panned())).toEqual([60, 30]);
  expect(await notesOf(ext, url)).toHaveLength(n);
});
