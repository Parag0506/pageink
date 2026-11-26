// The whole loop against the real agent build, with a scripted stand-in for the agent and no
// model. The person draws with pen input in the server's own window: a ring round the main
// button with the word "blue" written beside it, and a cross over the testimonials. The agent
// reads the brief, changes a copy of the demo page to match it, reloads, sees the page changed,
// and clears the marks; Undo in the page brings them back. The scripted agent follows fixed
// rules: a ring with handwriting beside it means "make it blue", a cross means "remove it".
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { InkBrief } from 'pageink-core/brief';
import type { Page } from 'playwright-core';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { serve } from '../scripts/demo.mjs';
import { inkBrief } from '../src/brief-schema';
import { PAGE_CROP_PAD, pngSize } from '../src/png';
import { decodePng } from './brief-sample';
import { type InProcess, startInProcess } from './inproc';
import { barClick, blue, boxOf, centre, inLayer, line, ring, setStorage, stroke, strokes } from './pen';
import { briefOf, demoDir, pics, texts } from './server-kit';

const BLUE = '#1d4ed8';
let site: { url: string; close: () => Promise<void> };
let srv: InProcess;
let dir: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'pageink-mcp-loop-'));
  cpSync(demoDir, dir, { recursive: true });
  site = await serve(dir);
  srv = await startInProcess();
});

afterAll(async () => {
  await srv?.close();
  await site?.close();
  rmSync(dir, { recursive: true, force: true });
});

/** The count of moved notes on the bar, or '' when it shows none. */
const trayCount = (page: Page) =>
  inLayer<string>(
    page,
    `(root) => { const c = root.querySelector('.iu .cnt'); return c && !c.hidden ? c.textContent : ''; }`,
  );

/** The scripted agent: turn the brief into edits of index.html and style.css. Returns the marks it handled. */
function apply(brief: InkBrief): string[] {
  const handled: string[] = [];
  let html = readFileSync(join(dir, 'index.html'), 'utf8');
  let css = readFileSync(join(dir, 'style.css'), 'utf8');
  for (const intent of brief.intents) {
    const main = brief.marks.find((m) => m.id === intent.main)!;
    const t = main.targets[0];
    if (!t) continue;
    if (main.gesture.kind === 'ring' && intent.labels.length > 0) {
      css += `\n${t.selector} {\n  background: ${BLUE};\n}\n`;
      handled.push(...intent.marks);
    } else if (main.gesture.kind === 'cross') {
      // Find the element's opening tag by its id or first class, then cut to its closing tag.
      const attr = t.hints.id ? `id="${t.hints.id}"` : `class="${t.hints.classes![0]}"`;
      const start = html.lastIndexOf(`<${t.tag}`, html.indexOf(attr));
      const end = html.indexOf(`</${t.tag}>`, start) + `</${t.tag}>`.length;
      expect(start).toBeGreaterThan(0);
      html = html.slice(0, start) + html.slice(end);
      handled.push(...intent.marks);
    }
  }
  writeFileSync(join(dir, 'index.html'), html);
  writeFileSync(join(dir, 'style.css'), css);
  return handled;
}

/** The colour of the view picture just inside the left edge of a box, viewport px. */
function colourAt(png: string, box: { x: number; y: number; h: number }): number[] {
  return decodePng(png).at(Math.round(box.x + 6), Math.round(box.y + box.h / 2));
}

const isBlue = ([r, g, b]: number[]) => b! > 180 && r! < 80 && g! < 120;

/** The person rings the main button. */
async function drawRing(page: Page): Promise<void> {
  const cta = await boxOf(page, '#cta');
  await stroke(page, ring(centre(cta), cta.w / 2 + 14, cta.h / 2 + 12));
}

/** Then writes "blue" beside it, and crosses out the testimonials. */
async function drawRest(page: Page): Promise<void> {
  const cta = await boxOf(page, '#cta');
  // The word starts more than 40 px from the ring, so it is a note of its own.
  await strokes(page, blue({ x: cta.x + cta.w + 64, y: cta.y + cta.h / 2 - 13 }));
  await page.waitForTimeout(300);
  await page.evaluate(() => document.getElementById('voices')!.scrollIntoView({ block: 'center' }));
  await page.waitForTimeout(300);
  const v = await boxOf(page, '#voices');
  const pad = 16;
  await strokes(page, [
    line({ x: v.x + pad, y: v.y + pad }, { x: v.x + v.w - pad, y: v.y + v.h - pad }, 8),
    line({ x: v.x + v.w - pad, y: v.y + pad }, { x: v.x + pad, y: v.y + v.h - pad }, 8),
  ]);
  await page.waitForTimeout(400);
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(300);
}

test('draw, brief, edit, reload, check, clear, undo', async () => {
  // 1. Open the page. The person draws while the agent waits for them to finish.
  const opened = await srv.call('open_page', { url: site.url });
  expect(texts(opened)[0]).toContain('The agent link is on');
  const page = await srv.pen.page(site.url);
  // The agent waits for the person to draw, and gets the brief once they stop.
  const waiting = srv.call('get_ink_brief', { wait: 40, quiet: 2, images: false });
  await page.waitForTimeout(500);
  await drawRing(page);
  const early = briefOf(await waiting);
  expect(early.marks.map((m) => m.gesture.kind)).toEqual(['ring']);
  await drawRest(page);
  const first = await srv.call('get_ink_brief', {});
  expect(first.isError).toBeUndefined();

  // 2. The brief names the right elements and gestures.
  const brief = briefOf(first);
  expect(inkBrief.safeParse(brief).success).toBe(true);
  const kinds = brief.marks.map((m) => m.gesture.kind);
  expect(kinds.sort(), JSON.stringify(brief.marks.map((m) => m.gesture))).toEqual(
    ['cross', 'handwriting', 'ring'].sort(),
  );
  const ringMark = brief.marks.find((m) => m.gesture.kind === 'ring')!;
  const word = brief.marks.find((m) => m.gesture.kind === 'handwriting')!;
  const cross = brief.marks.find((m) => m.gesture.kind === 'cross')!;
  expect(ringMark.targets[0]!.selector).toBe('#cta');
  expect(cross.targets[0]!.selector).toBe('#voices');
  // The word labels the ring: one request.
  const asked = brief.intents.find((i) => i.main === ringMark.id)!;
  expect(asked).toMatchObject({ labels: [word.id], rule: 'label:near+time' });
  expect(brief.intents).toHaveLength(2);
  // The pictures: the real view of the 1280 x 800 window, the page round the cross, which is out
  // of view now, and the word's ink alone. The text says which picture shows which mark.
  const images = pics(first);
  expect(images.map((i) => i.mimeType)).toEqual(['image/png', 'image/png', 'image/png']);
  expect(pngSize(images[0]!.data)).toEqual({ w: 1280, h: 800 });
  expect(cross.in_view).toBe(false);
  const crossCrop = pngSize(images[1]!.data)!;
  expect(crossCrop.w).toBe(cross.box.page.w + 2 * PAGE_CROP_PAD);
  expect(Math.max(...Object.values(pngSize(images[2]!.data)!))).toBeLessThanOrEqual(512);
  const said = texts(first).join('\n');
  expect(said).toContain(`Off screen, so not in the view: ${cross.id}.`);
  expect(said).toContain(`"page-crop-${cross.id}"`);
  // The page crop is the real page there, painted without scrolling it: it shows the sage edge of
  // the quotes, a colour of the page and not of the ink, and the page stayed at the top.
  const px = decodePng(images[1]!.data);
  let sage = 0;
  for (let y = 0; y < px.h; y += 3)
    for (let x = 0; x < px.w; x += 3) {
      const [r, g, b] = px.at(x, y);
      if (Math.abs(r! - 0x7d) < 14 && Math.abs(g! - 0x9a) < 14 && Math.abs(b! - 0x82) < 14) sage++;
    }
  expect(sage).toBeGreaterThan(20);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  const cta = ringMark.targets[0]!;
  expect(isBlue(colourAt(images[0]!.data, cta.box.viewport!))).toBe(false);
  const crop = await srv.call('get_ink_image', { mark: word.id, kind: 'ink-crop' });
  expect(crop.isError).toBeUndefined();
  expect(pics(crop)).toHaveLength(1);

  // 3. Change the source to match the brief: #cta blue, the testimonials gone.
  const handled = apply(brief);
  expect(handled.sort()).toEqual(brief.marks.map((m) => m.id).sort());
  expect(readFileSync(join(dir, 'index.html'), 'utf8')).not.toContain('id="voices"');

  // 4. Reload, and see the change in the browser.
  const reloaded = await srv.call('reload_page');
  expect(reloaded.isError).toBeUndefined();
  // The cross's element is gone, so its note waits in the tray: two marks show now. The status
  // right after the reload waits for the viewer, so it counts them at once.
  expect(texts(reloaded)[0]).toContain('2 marks on this page');
  expect(texts(await srv.call('ink_status'))[0]).toContain('2 marks on this page');
  await expect.poll(() => trayCount(page), { timeout: 10_000 }).toBe('1');
  const view = await srv.call('get_ink_image', {});
  expect(isBlue(colourAt(pics(view)[0]!.data, cta.box.viewport!))).toBe(true);
  // A mark id of the brief before the reload still names its note: the ring, round the blue button.
  const near = await srv.call('get_ink_image', { mark: ringMark.id });
  expect(near.isError).toBeUndefined();
  // The cross's note is in the tray, so it has no picture, and the agent is told why.
  const away = await srv.call('get_ink_image', { mark: cross.id });
  expect(away.isError).toBe(true);
  expect(texts(away)[0]).toMatch(/not on the page now/);

  // 5. Clear the handled marks, by the ids of the brief that was read. The page clears them by
  // note id, the cross's note in the tray too.
  const done = await srv.call('resolve_marks', { ids: handled });
  expect(done.isError).toBeUndefined();
  expect(texts(done)[0]).toMatch(/^Cleared m1, m2, m3 \(3 notes\)/);
  // The cross's note was in the tray. It is gone from there too, not only from the record.
  await expect.poll(() => trayCount(page), { timeout: 3_000 }).toBe('');

  // 6. Nothing is left: no marks, and no notes left out.
  const last = briefOf(await srv.call('get_ink_brief', { images: false }));
  expect(last.marks).toEqual([]);
  expect(last.scope.left_out).toBe(0);

  // 7. Undo in the page brings them back: the ring and the word on the page, the cross in the tray.
  await barClick(page, 'Undo');
  let back = briefOf(await srv.call('get_ink_brief', { images: false }));
  // The notes are back in the record at once, and placed on the page a moment later.
  for (let i = 0; i < 40 && back.marks.length < 2; i++) {
    await page.waitForTimeout(200);
    back = briefOf(await srv.call('get_ink_brief', { images: false }));
  }
  expect(back.marks.map((m) => m.gesture.kind).sort()).toEqual(['handwriting', 'ring']);
  expect(back.scope.left_out).toBe(1);

  // 8. The person turns the link off in the window: the agent is told to ask them to turn it on.
  const since = Date.now();
  await setStorage(srv.pen, { 'agent:link': { since, off: true } });
  let off = await srv.call('get_ink_brief', { images: false });
  for (let i = 0; i < 20 && !/turned the agent link off/.test(texts(off)[0] ?? ''); i++) {
    await page.waitForTimeout(200);
    off = await srv.call('get_ink_brief', { images: false });
  }
  expect(off.isError).toBeUndefined();
  expect(texts(off)[0]).toMatch(/turned the agent link off/);
  expect(texts(off)[0]).toMatch(/turn it on in that window/);
});
