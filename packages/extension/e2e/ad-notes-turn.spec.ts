/**
 * Ad notes: the screen turns. A tablet turned from landscape to portrait gives the page another
 * width; sites then size their players and ads with the screen (lab.js, turn: below 900 px the video
 * frame is 0.8 times as big). V26: a note written on the video frame in its slot keeps its place on
 * the video at the video's new size, and is back where it was when the screen turns back. V27: in
 * the turned layout, the page scrolled past the slot so the player floats at another size: the note
 * written on the video in its slot is drawn at its slot or not at all, never on or off the floating
 * player's corner, never in the tray, and is back on the video when the slot shows again.
 */
import type { Page } from '@playwright/test';
import {
  budget,
  dump,
  expect,
  extPage,
  labUrl,
  notesOf,
  openLab,
  scribble,
  test,
  trayShown,
  writeProbes,
} from './ad-notes-kit';

/** The video frame's box on the screen. */
const videoBox = (p: Page) =>
  p.evaluate(() => {
    const r = document.getElementById('video')!.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });

/** A note's drawn box against the video, in the video's own size: 0 to 1 across it. */
async function onVideo(p: Page, id: string) {
  const d = await dump(p);
  const n = d.samples.at(-1)?.n[id];
  if (!n?.[4]) return null;
  const v = await videoBox(p);
  return { x: (n[0] - v.x) / v.w, y: (n[1] - v.y) / v.h, w: n[2] / v.w, vw: v.w };
}

async function written(f: { context: Parameters<typeof extPage>[0]; origin: Parameters<typeof openLab>[1] }) {
  const cfg = { float: { kind: 'd' as const }, turn: true };
  const ext = await extPage(f.context);
  const page = await openLab(f.context, f.origin, cfg);
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.locator('#vidfig iframe').waitFor();
  await page.waitForTimeout(600);
  const url = labUrl(f.origin);
  const ids = await writeProbes(page, ext, url, [
    {
      name: 'video',
      lm: 'p2',
      near: '#vidfig',
      strokes: async (p: Page) => {
        const v = await videoBox(p);
        return [scribble({ x: v.x + v.w * 0.3, y: v.y + v.h * 0.6 }, 120, 60)];
      },
    },
  ]);
  return { page, ext, url, id: ids.video! };
}

const scrollToVideo = (p: Page) =>
  p.evaluate(() => {
    const r = document.getElementById('vidfig')!.getBoundingClientRect();
    scrollTo(0, r.top + scrollY - 200);
  });

test('V26 a note written on the video frame in its slot keeps its place on the video when the screen turns and the video takes another size, and is back where it was when it turns back', async ({
  context,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  const { page, id } = await written({ context, origin });
  const found: string[] = [];
  await scrollToVideo(page);
  await page.waitForTimeout(800);
  const a = await onVideo(page, id);
  for (const [w, h] of [
    [760, 1000],
    [1000, 800],
  ] as const) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(300);
    await scrollToVideo(page);
    await page.waitForTimeout(900);
    const b = await onVideo(page, id);
    if (!a || !b) {
      found.push(`${w} px: not drawn`);
      continue;
    }
    // In px of the video as it is drawn now.
    const off = Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) * b.vw;
    if (off > 1) found.push(`${w} px wide: ${Math.round(off)} px from its place on the video`);
    if (Math.abs(a.w - b.w) * b.vw > 2) found.push(`${w} px wide: not at the video's scale`);
  }
  console.log(`ADNOTES ${JSON.stringify({ row: 'V26', findings: found })}`);
  expect(found).toEqual([]);
});

test('V27 in the turned layout, a note written on the video frame in its slot is never drawn on or round the player while it floats at another size, only at its slot or not at all, never in the tray, and is on the video again when the slot shows', async ({
  context,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  const { page, ext, url, id } = await written({ context, origin });
  await page.setViewportSize({ width: 760, height: 1000 });
  await page.waitForTimeout(500);
  const found: string[] = [];
  // Past the slot: the player floats, 240 by 135, in the bottom right corner.
  await page.evaluate(() => {
    const r = document.getElementById('doc2head') ?? document.getElementById('dochead');
    scrollTo(0, r!.getBoundingClientRect().top + scrollY - 160);
  });
  for (const dy of [0, 120, 240]) {
    await page.evaluate((d) => scrollBy(0, d), dy);
    await page.waitForTimeout(500);
    const floats = await page.evaluate(() => document.getElementById('video')!.classList.contains('afloat'));
    if (!floats) found.push('the player did not float');
    const d = await dump(page);
    const n = d.samples.at(-1)?.n[id];
    if (n?.[4]) {
      // Drawn: only at the slot, never on or round the floating player.
      const v = await videoBox(page);
      const nearCopy =
        n[0] < v.x + v.w + 40 && n[0] + n[2] > v.x - 40 && n[1] < v.y + v.h + 40 && n[1] + n[3] > v.y - 40;
      const slot = await page.evaluate(() => {
        const r = document.getElementById('vidfig')!.getBoundingClientRect();
        return { x: r.left, y: r.top, w: r.width, h: r.height };
      });
      const atSlot = n[1] + n[3] > slot.y - 20 && n[1] < slot.y + slot.h + 20;
      console.log(
        `V27 ${dy}: note ${JSON.stringify(n)} copy ${JSON.stringify(v)} slot ${JSON.stringify(slot)}`,
      );
      if (nearCopy) found.push(`drawn on or round the floating player, scrolled ${dy}`);
      else if (!atSlot) found.push(`drawn away from its slot, scrolled ${dy}`);
    }
    for (const t of trayShown(d)) found.push(`tray: ${t}`);
  }
  await scrollToVideo(page);
  await page.waitForTimeout(900);
  if (!(await onVideo(page, id))) found.push('not drawn on the video back in its slot');
  if (!(await notesOf(ext, url)).some((n) => n.id === id)) found.push('the note is gone');
  console.log(`ADNOTES ${JSON.stringify({ row: 'V27', findings: found })}`);
  expect(found).toEqual([]);
});
