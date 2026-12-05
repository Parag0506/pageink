/**
 * Ad notes: cases found on live pages, played on the lab (e2e/ad-notes/README.md, "Cases from live
 * pages").
 *
 * - L01, from an encyclopedia article: a video inside a link that is part of a line of text. The
 *   link is an inline element, so its own box is one line high, at the bottom of the video (the
 *   video sits on the line's baseline). A note written in the middle of the video sits more than
 *   ten of those heights above it, and the store's own check takes such a box part for damaged.
 * - L02, from a news article: a "most viewed" list a script builds after load, in another order on
 *   each load. A note on the words of one item.
 * - L03, from the runner on several pages: a pen stroke runs into an ad, and the page never sees it
 *   end (Chromium's synthetic pen sends the rest of the stroke to the ad's frame). The next stroke.
 */

import {
  boxOf,
  budget,
  cycle,
  dump,
  expect,
  extPage,
  labReady,
  labUrl,
  notesOf,
  Outcomes,
  openLab,
  placesFrom,
  scribble,
  scrollNear,
  test,
  wave,
} from './ad-notes-kit';
import { inLayer, layerInfo, ring, stroke, textBox } from './fixtures';

/** The warning the bar shows, such as a save that failed, or "" for none. */
const barWarning = (page: Parameters<typeof layerInfo>[0]) =>
  inLayer(page, (root) => {
    const w = root.querySelector<HTMLElement>('.wn');
    return w && !w.hidden ? (w.getAttribute('aria-label') ?? w.title ?? '!') : '';
  });

test('L01 a note on a video inside an inline link is stored and shown, and the page keeps saving', async ({
  context,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  const ext = await extPage(context);
  const page = await openLab(context, origin);
  await labReady(page);
  const url = labUrl(origin);
  const out = new Outcomes('L01');
  await scrollNear(page, '#wikihead', 120);
  await page.waitForTimeout(300);
  const v = await boxOf(page, '#wv');
  // In the middle of the video, as the reader on the encyclopedia page wrote.
  await stroke(page, scribble({ x: v.x + v.w / 2, y: v.y + v.h / 2 }, 80, 30));
  await page.waitForTimeout(2500);
  const first = await notesOf(ext, url);
  if (first.length !== 1) out.add('note on the video', `${first.length} notes stored, want 1`);
  // Then words on the same page, written a moment later.
  const t = (await textBox(page, 'and the line goes on'))!;
  await stroke(page, ring({ x: t.x + t.w / 2, y: t.y + t.h / 2 }, t.w / 2 + 8, t.h / 2 + 6));
  await page.waitForTimeout(2500);
  const both = await notesOf(ext, url);
  if (both.length !== 2) out.add('note on the words after it', `${both.length} notes stored, want 2`);
  const warn = await barWarning(page);
  if (warn) out.add('the bar', `says: ${warn}`);
  const drawn = (await layerInfo(page))?.notes.length ?? 0;
  if (drawn !== 2) out.add('drawn', `${drawn} notes drawn, want 2`);
  // Back after a reload.
  const ids = both.map((n) => n.id);
  await page.evaluate(() => scrollTo(0, 0));
  const d = await cycle(page, { ms: 4000 });
  for (const id of ids) if (d.first[id] === undefined) out.add('reload', `note ${id} never shown`);
  out.check();
});

test('L02 a note on an item of a list a script builds after load, in another order each load, follows its item', async ({
  context,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  const ext = await extPage(context);
  const page = await openLab(context, origin);
  await labReady(page);
  await page.locator('#rail li').first().waitFor();
  const url = labUrl(origin);
  // The item is found again by how its words start, wherever the list puts it.
  await page.evaluate(() =>
    sessionStorage.setItem('adprobe-lmtext', JSON.stringify({ harbour: 'Harbour lights that kept' })),
  );
  await scrollNear(page, '#railhead', 120);
  await page.waitForTimeout(300);
  const t = (await textBox(page, 'Harbour lights'))!;
  await stroke(page, ring({ x: t.x + t.w / 2, y: t.y + t.h / 2 }, t.w / 2 + 8, t.h / 2 + 6));
  await expect.poll(async () => (await notesOf(ext, url)).length).toBe(1);
  const id = (await notesOf(ext, url))[0]!.id;
  await page.waitForTimeout(1200);
  const refs = placesFrom(await dump(page), [
    { name: 'item', id, lm: 'harbour', corner: 'tl', screen: false },
  ]);
  const out = new Outcomes('L02');
  for (const label of ['load 1', 'load 2', 'load 3']) {
    const d = await cycle(page, { ms: 5000 });
    // The item comes 0.8 s after the load starts; the note is judged from then on.
    out.load(label, d, refs, { from: 1000, noTiming: ['item'] });
  }
  // The item is gone for good: then, and only then, the tray.
  const d = await cycle(page, { cfg: { rail: { drop: true } }, ms: 5000 });
  const last = d.samples.at(-1)!;
  if (last.n[id]?.[4]) out.add('item gone', 'the note is still drawn');
  if (!last.tr[2].includes(id)) out.add('item gone', 'no moved note marker');
  out.check();
});

test('L03 after a pen stroke whose end the page never sees, the next stroke is a note of its own', async ({
  context,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  const ext = await extPage(context);
  const page = await openLab(context, origin);
  await labReady(page);
  const url = labUrl(origin);
  const a = await boxOf(page, '#sa > *');
  const out = new Outcomes('L03');
  await stroke(page, scribble({ x: a.x + 150, y: a.y + 125 }));
  await page.waitForTimeout(1800);
  // Into the ad from the page: the rest of the stroke goes to the ad's frame.
  await stroke(page, wave({ x: a.x - 50, y: a.y + 83 }, { x: a.x + 50, y: a.y + 93 }, 6));
  await page.waitForTimeout(1800);
  const before = new Set((await notesOf(ext, url)).map((n) => n.id));
  const t = (await textBox(page, 'plain words'))!;
  const c = { x: t.x + t.w / 2, y: t.y + t.h / 2 };
  await stroke(page, ring(c, t.w / 2 + 8, t.h / 2 + 6));
  await page.waitForTimeout(2500);
  const added = (await notesOf(ext, url)).filter((n) => !before.has(n.id));
  const withInk = added.filter((n) => n.strokes.length > 0);
  if (withInk.length !== 1) out.add('next stroke', `${withInk.length} new notes with ink, want 1`);
  const empty = (await notesOf(ext, url)).filter((n) => n.strokes.length === 0);
  if (empty.length) out.add('next stroke', `${empty.length} stored notes with no strokes`);
  // The ring is drawn round the words, not as a line from the ad's edge.
  const box = (await layerInfo(page))?.notes.find(
    (n) => n.box.x <= c.x && n.box.x + n.box.w >= c.x && n.box.y <= c.y && n.box.y + n.box.h >= c.y,
  )?.box;
  if (!box) out.add('next stroke', 'nothing drawn round the words');
  else if (box.w > t.w + 60 || box.h > t.h + 60)
    out.add(
      'next stroke',
      `drawn ${Math.round(box.w)} by ${Math.round(box.h)} px round words ${Math.round(t.w)} by ${Math.round(t.h)}`,
    );
  out.check();
});
