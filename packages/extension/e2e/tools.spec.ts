import type { Page } from '@playwright/test';
import {
  allNotes,
  barClick,
  centre,
  expect,
  inLayer,
  layerInfo,
  line,
  readStorage,
  ring,
  shotPath,
  stroke,
  tabId,
  tap,
  test,
  textBox,
} from './fixtures';

const PHRASE = 'Graphite from Borrowdale was so pure that it could';

/** How many lines PHRASE takes on the page. */
function phraseLines(page: Page): Promise<number> {
  return page.evaluate((t) => {
    const p = [...document.querySelectorAll('p')].find((e) => e.textContent?.includes(t))!;
    const node = p.firstChild!;
    const i = node.textContent!.indexOf(t);
    const r = document.createRange();
    r.setStart(node, i);
    r.setEnd(node, i + t.length);
    return new Set([...r.getClientRects()].map((c) => Math.round(c.top))).size;
  }, PHRASE);
}

test('a marker line becomes a text mark that rewraps with the text', async ({ context, origin, ext }) => {
  const page = await context.newPage();
  // Wide enough, whatever the font, that the phrase sits on the first line of its paragraph.
  await page.setViewportSize({ width: 1600, height: 800 });
  await page.goto(`${origin.a}/article.html`);
  await page.addStyleTag({ content: 'main{max-width:none}' });
  expect(await phraseLines(page)).toBe(1);
  const b = (await textBox(page, PHRASE))!;
  // A first pen touch loads the tools (a tap on a control leaves no ink); then pick the marker.
  const btn = (await page.locator('#btn').boundingBox())!;
  await tap(page, { x: btn.x + 10, y: btn.y + 10 });
  await expect.poll(async () => !!(await layerInfo(page))?.bar).toBe(true);
  await barClick(page, 'Marker');
  await expect.poll(async () => (await layerInfo(page))?.bar?.tool).toBe('Marker');
  const y = b.y + b.h / 2;
  await stroke(page, line({ x: b.x + 2, y }, { x: b.x + b.w - 2, y }, 6));

  await expect.poll(async () => (await allNotes(ext)).map((n) => n.kind)).toEqual(['textmark']);
  const n = (await allNotes(ext))[0]!;
  expect(n.mark?.style).toBe('highlight');
  expect(n.anchor.quote.exact).toContain('Borrowdale');
  expect(n.strokes).toHaveLength(0);
  const wide = (await layerInfo(page))!.marks[0]!.box;
  expect(wide.h).toBeLessThan(b.h * 1.6);
  await page.screenshot({ path: shotPath('mark-wide') });

  // A column narrower than the phrase cannot hold it on one line: the mark covers two lines now.
  // The body has 40 px of padding on each side.
  await page.setViewportSize({ width: 80 + Math.floor(b.w * 0.6), height: 800 });
  expect(await phraseLines(page)).toBeGreaterThan(1);
  await expect.poll(async () => (await layerInfo(page))?.marks[0]?.box.h ?? 0).toBeGreaterThan(wide.h * 1.6);
  await page.screenshot({ path: shotPath('mark-narrow') });
});

test('the options of a tool set the next stroke, and a stroke on the page closes them', async ({
  context,
  origin,
  ext,
}) => {
  const page = await context.newPage();
  await page.goto(`${origin.a}/article.html`);
  const tab = await tabId(ext, `${origin.a}/*`);
  await ext.evaluate((t) => chrome.tabs.sendMessage(t, { ink: 'draw', on: true }), tab);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  const open = () => inLayer(page, (root) => root.querySelector<HTMLElement>('.iu .opt')?.hidden === false);
  // The pen is in use, so pressing it opens its options.
  await expect.poll(async () => (await layerInfo(page))?.bar?.tool).toBe('Pen');
  await barClick(page, 'Pen');
  await expect.poll(open).toBe(true);
  for (const label of ['Blue', 'Size 4 of 5']) await barClick(page, label);
  // Escape closes them and leaves draw mode on.
  await page.keyboard.press('Escape');
  await expect.poll(open).toBe(false);
  expect((await layerInfo(page))?.bar?.draw).toBe(true);
  // Open again: a stroke on the page closes them, and it is written with the choices.
  await barClick(page, 'Pen');
  await expect.poll(open).toBe(true);
  const w = (await textBox(page, 'Borrowdale'))!;
  await stroke(page, ring(centre(w), w.w / 2 + 8, w.h / 2 + 6));
  await expect.poll(open).toBe(false);
  await expect
    .poll(async () => (await allNotes(ext))[0]?.strokes[0])
    .toMatchObject({
      tool: 'pen',
      w: 3,
      color: 'ink-3',
    });
  expect(Object.keys((await allNotes(ext))[0]!.strokes[0]!).sort()).toEqual([
    'color',
    'd',
    'id',
    'pts',
    't',
    'tool',
    'w',
  ]);
});

test('a pink marker stroke of size 2 survives a reload, the eraser and an undo', async ({
  context,
  origin,
  ext,
}) => {
  const page = await context.newPage();
  await page.goto(`${origin.a}/article.html`);
  const tab = await tabId(ext, `${origin.a}/*`);
  await ext.evaluate((t) => chrome.tabs.sendMessage(t, { ink: 'draw', on: true }), tab);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  const open = () => inLayer(page, (root) => root.querySelector<HTMLElement>('.iu .opt')?.hidden === false);
  // H picks the marker. Pressed again, it opens its options.
  await page.keyboard.press('h');
  await expect.poll(async () => (await layerInfo(page))?.bar?.tool).toBe('Marker');
  await barClick(page, 'Marker');
  await expect.poll(open).toBe(true);
  for (const label of ['Pink', 'Size 2 of 5']) await barClick(page, label);
  await page.keyboard.press('Escape');
  await expect.poll(open).toBe(false);

  const w = (await textBox(page, 'Borrowdale'))!;
  await stroke(page, ring(centre(w), w.w / 2 + 8, w.h / 2 + 6));
  await expect.poll(async () => (await allNotes(ext)).length).toBe(1);
  const wrote = (await allNotes(ext))[0]!.strokes[0] as unknown as { id: string; t: number };
  expect(wrote).toMatchObject({ tool: 'hi', w: 11, color: 'hi-3' });

  // Reload: the same stroke is stored, and the page paints it again.
  await page.reload();
  await expect.poll(async () => (await layerInfo(page))?.notes.length).toBe(1);
  expect((await allNotes(ext))[0]!.strokes[0]).toEqual(wrote);

  // The eraser cuts it where it passes: the pieces left are the same marker. Undo brings back the
  // same stroke.
  await ext.evaluate((t) => chrome.tabs.sendMessage(t, { ink: 'draw', on: true }), tab);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  await barClick(page, 'Eraser');
  const box = (await layerInfo(page))!.notes[0]!.box;
  await stroke(
    page,
    line({ x: box.x - 20, y: box.y - 6 }, { x: box.x + box.w + 20, y: box.y + box.h + 6 }, 4),
  );
  await expect.poll(async () => (await allNotes(ext))[0]?.strokes.some((s) => s.id === wrote.id)).toBe(false);
  const pieces = (await allNotes(ext))[0]!.strokes;
  expect(pieces.length).toBeGreaterThanOrEqual(2);
  for (const s of pieces) expect(s).toMatchObject({ tool: 'hi', w: 11, color: 'hi-3', t: wrote.t });
  await expect.poll(async () => (await layerInfo(page))?.notes[0]?.strokes).toBe(pieces.length);
  await barClick(page, 'Undo');
  await expect.poll(async () => (await layerInfo(page))?.notes[0]?.strokes).toBe(1);
  await expect.poll(async () => (await allNotes(ext))[0]?.strokes.length).toBe(1);
  // Undo writes the stroke again under a new id: everything else is the same.
  const { id: _was, ...same } = wrote;
  expect((await allNotes(ext))[0]!.strokes[0]).toMatchObject(same);
});

test('the eraser options: Whole stroke takes the circle in one touch, and mode and size stay after a reload', async ({
  context,
  origin,
  ext,
}) => {
  const page = await context.newPage();
  await page.goto(`${origin.a}/article.html`);
  const tab = await tabId(ext, `${origin.a}/*`);
  await ext.evaluate((t) => chrome.tabs.sendMessage(t, { ink: 'draw', on: true }), tab);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  const open = () => inLayer(page, (root) => root.querySelector<HTMLElement>('.iu .opt')?.hidden === false);
  const checked = () =>
    inLayer(page, (root) =>
      [...root.querySelectorAll('.iu .opt [role=radio][aria-checked=true]')].map((r) =>
        r.getAttribute('aria-label'),
      ),
    );
  const w = (await textBox(page, 'Borrowdale'))!;
  await stroke(page, ring(centre(w), w.w / 2 + 8, w.h / 2 + 6));
  await expect.poll(async () => (await allNotes(ext)).length).toBe(1);

  // The first press picks the eraser, the second opens its options: Partial and a middle size.
  await barClick(page, 'Eraser');
  await expect.poll(async () => (await layerInfo(page))?.bar?.tool).toBe('Eraser');
  await barClick(page, 'Eraser');
  await expect.poll(open).toBe(true);
  expect(await checked()).toEqual(['Partial', 'Size 2 of 5']);
  for (const label of ['Whole stroke', 'Size 3 of 5']) await barClick(page, label);
  await page.keyboard.press('Escape');
  await expect.poll(open).toBe(false);
  // The choices are saved with the other settings.
  await expect
    .poll(async () => (await readStorage(ext, ['cfg'])).cfg)
    .toMatchObject({ eraserMode: 'whole', eraserR: 14 });

  // Reload: the options show the same choices.
  await page.reload();
  await expect.poll(async () => (await layerInfo(page))?.notes.length).toBe(1);
  await ext.evaluate((t) => chrome.tabs.sendMessage(t, { ink: 'draw', on: true }), tab);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  await barClick(page, 'Eraser');
  await expect.poll(async () => (await layerInfo(page))?.bar?.tool).toBe('Eraser');
  await barClick(page, 'Eraser');
  await expect.poll(open).toBe(true);
  expect(await checked()).toEqual(['Whole stroke', 'Size 3 of 5']);
  await page.keyboard.press('Escape');

  // One short touch on the circle takes all of it, and its note with it.
  const box = (await layerInfo(page))!.notes[0]!.box;
  const top = { x: box.x + box.w / 2, y: box.y };
  await stroke(page, line({ x: top.x, y: top.y - 14 }, { x: top.x, y: top.y + 14 }, 4));
  await expect.poll(async () => (await layerInfo(page))?.notes.length).toBe(0);
  await expect.poll(async () => (await allNotes(ext)).length).toBe(0);
  // One undo puts the whole circle back.
  await barClick(page, 'Undo');
  await expect.poll(async () => (await layerInfo(page))?.notes[0]?.strokes).toBe(1);
  await expect.poll(async () => (await allNotes(ext))[0]?.strokes.length).toBe(1);
});

test('eraser, undo, redo and lasso move', async ({ context, origin, ext }) => {
  const page = await context.newPage();
  await page.goto(`${origin.a}/article.html`);
  const w = (await textBox(page, 'Borrowdale'))!;
  await stroke(page, ring(centre(w), w.w / 2 + 8, w.h / 2 + 6));
  await expect.poll(async () => (await allNotes(ext)).length).toBe(1);
  const first = (await allNotes(ext))[0]!;

  // The eraser across the circle cuts it where it passes. What is left either side stays, in the
  // same note, as strokes of their own.
  const was = first.strokes[0]!.id;
  await barClick(page, 'Eraser');
  await stroke(page, line({ x: w.x - 20, y: w.y - 6 }, { x: w.x + w.w + 20, y: w.y + w.h + 6 }, 4));
  await expect.poll(async () => (await allNotes(ext))[0]?.strokes.some((s) => s.id === was)).toBe(false);
  const cut = (await allNotes(ext))[0]!;
  expect(cut.id).toBe(first.id);
  expect(cut.strokes.length).toBeGreaterThanOrEqual(2);
  await expect.poll(async () => (await layerInfo(page))?.notes[0]?.strokes).toBe(cut.strokes.length);

  // One undo puts the whole circle back, one redo cuts it again.
  await barClick(page, 'Undo');
  await expect.poll(async () => (await layerInfo(page))?.notes[0]?.strokes).toBe(1);
  await expect.poll(async () => (await allNotes(ext))[0]?.strokes.length).toBe(1);
  await barClick(page, 'Redo');
  await expect.poll(async () => (await layerInfo(page))?.notes[0]?.strokes).toBe(cut.strokes.length);
  await barClick(page, 'Undo');
  await expect.poll(async () => (await layerInfo(page))?.notes[0]?.strokes).toBe(1);
  await expect.poll(async () => (await allNotes(ext))[0]?.strokes.length).toBe(1);
  const back = (await allNotes(ext))[0]!;
  expect(back.strokes).toHaveLength(first.strokes.length);

  // Lasso around the note, then drag it onto another paragraph.
  await barClick(page, 'Lasso');
  const box = (await layerInfo(page))!.notes[0]!.box;
  await stroke(page, ring(centre(box), box.w / 2 + 24, box.h / 2 + 24, 32));
  const target = (await textBox(page, 'centuries'))!;
  const from = centre(box);
  const to = centre(target);
  await stroke(page, line(from, to, 8));
  await expect
    .poll(async () => {
      const b = (await layerInfo(page))?.notes[0]?.box;
      return b ? Math.hypot(centre(b).x - to.x, centre(b).y - to.y) : 999;
    })
    .toBeLessThan(6);
  await expect
    .poll(async () => (await allNotes(ext)).map((n) => n.anchor.quote.exact).join('|'))
    .toContain('centuries');
  // The move wrote a copy under a new id and dropped the old one.
  const moved = await allNotes(ext);
  expect(moved).toHaveLength(1);
  expect(moved[0]!.id).not.toBe(back.id);

  await page.reload();
  await expect
    .poll(async () => {
      const b = (await layerInfo(page))?.notes[0]?.box;
      const t = await textBox(page, 'centuries');
      return b && t ? Math.hypot(centre(b).x - centre(t).x, centre(b).y - centre(t).y) : 999;
    })
    .toBeLessThan(6);
});

test('a pen tap still works the page controls', async ({ context, origin }) => {
  const page = await context.newPage();
  await page.goto(`${origin.a}/article.html`);
  // Write once so the tools own pen input, as they would on a page in use.
  const w = (await textBox(page, 'Pencils came later'))!;
  await stroke(page, ring(centre(w), w.w / 2 + 6, w.h / 2 + 6));
  await expect.poll(async () => (await layerInfo(page))?.notes.length).toBe(1);

  const at = async (sel: string) => {
    const b = (await page.locator(sel).boundingBox())!;
    return { x: b.x + Math.min(20, b.width / 2), y: b.y + b.height / 2 };
  };
  await tap(page, await at('#btn'));
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { hits: { btn: number } }).hits.btn))
    .toBe(1);
  await tap(page, await at('#link'));
  await expect.poll(() => page.evaluate(() => location.hash)).toBe('#linked');
  await tap(page, await at('#txt'));
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('txt');
  await page.keyboard.type('pen');
  await expect(page.locator('#txt')).toHaveValue('pen');
  await tap(page, await at('#ce'));
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('ce');
  await tap(page, await at('#sel'));
  await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('sel');
  await page.keyboard.press('Escape');
  // No ink was left by any of the taps.
  expect((await layerInfo(page))?.notes.length).toBe(1);
});
