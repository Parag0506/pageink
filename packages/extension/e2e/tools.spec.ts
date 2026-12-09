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

test('a highlighter line becomes a text mark that rewraps with the text', async ({
  context,
  origin,
  ext,
}) => {
  const page = await context.newPage();
  // Wide enough, whatever the font, that the phrase sits on the first line of its paragraph.
  await page.setViewportSize({ width: 1600, height: 800 });
  await page.goto(`${origin.a}/article.html`);
  await page.addStyleTag({ content: 'main{max-width:none}' });
  expect(await phraseLines(page)).toBe(1);
  const b = (await textBox(page, PHRASE))!;
  // A first pen touch loads the tools (a tap on a control leaves no ink); then pick the highlighter.
  const btn = (await page.locator('#btn').boundingBox())!;
  await tap(page, { x: btn.x + 10, y: btn.y + 10 });
  await expect.poll(async () => !!(await layerInfo(page))?.bar).toBe(true);
  await barClick(page, 'Highlighter');
  await expect.poll(async () => (await layerInfo(page))?.bar?.tool).toBe('Highlighter');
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

test('eraser, undo, redo and lasso move', async ({ context, origin, ext }) => {
  const page = await context.newPage();
  await page.goto(`${origin.a}/article.html`);
  const w = (await textBox(page, 'Borrowdale'))!;
  await stroke(page, ring(centre(w), w.w / 2 + 8, w.h / 2 + 6));
  await expect.poll(async () => (await allNotes(ext)).length).toBe(1);
  const first = (await allNotes(ext))[0]!;

  // Eraser across the circle removes the stroke and its note.
  await barClick(page, 'Eraser');
  await stroke(page, line({ x: w.x - 20, y: w.y - 6 }, { x: w.x + w.w + 20, y: w.y + w.h + 6 }, 4));
  await expect.poll(async () => (await layerInfo(page))?.notes.length).toBe(0);
  await expect.poll(async () => (await allNotes(ext)).length).toBe(0);

  await barClick(page, 'Undo');
  await expect.poll(async () => (await layerInfo(page))?.notes.length).toBe(1);
  await expect.poll(async () => (await allNotes(ext)).length).toBe(1);
  await barClick(page, 'Redo');
  await expect.poll(async () => (await layerInfo(page))?.notes.length).toBe(0);
  await barClick(page, 'Undo');
  await expect.poll(async () => (await layerInfo(page))?.notes.length).toBe(1);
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

/** Draw on in the tab, by the toolbar button's message. */
async function drawOn(page: Page, ext: Parameters<typeof tabId>[0], origin: string): Promise<void> {
  const tab = await tabId(ext, `${origin}/*`);
  await ext.evaluate((t) => chrome.tabs.sendMessage(t, { ink: 'draw', on: true }), tab);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
}
const optsOpen = (page: Page) =>
  inLayer(page, (root) => root.querySelector<HTMLElement>('.iu .opt')?.hidden === false);
const checkedOpts = (page: Page) =>
  inLayer(page, (root) =>
    [...root.querySelectorAll('.iu .opt [role=radio][aria-checked=true]')].map((r) =>
      r.getAttribute('aria-label'),
    ),
  );

test('the options of a pen button set its colour and the pen size for the next stroke, and a stroke closes them', async ({
  context,
  origin,
  ext,
}) => {
  const page = await context.newPage();
  await page.goto(`${origin.a}/article.html`);
  await drawOn(page, ext, origin.a);
  // The first pen is in use, so pressing it again opens its options.
  await expect.poll(async () => (await layerInfo(page))?.bar?.tool).toBe('Pen');
  await barClick(page, 'Pen');
  await expect.poll(() => optsOpen(page)).toBe(true);
  expect(await checkedOpts(page)).toEqual(['Navy', 'Medium']);
  for (const label of ['Blue', 'Thick']) await barClick(page, label);
  await expect.poll(() => checkedOpts(page)).toEqual(['Blue', 'Thick']);
  // Escape closes them and leaves Draw on.
  await page.keyboard.press('Escape');
  await expect.poll(() => optsOpen(page)).toBe(false);
  expect((await layerInfo(page))?.bar?.draw).toBe(true);
  // The choices are kept for every site: the button's colour and the pen's width.
  await expect
    .poll(async () => (await readStorage(ext, ['cfg'])).cfg)
    .toMatchObject({ inks: ['ink-3', 'ink-2', 'hi-1'], penW: 3 });
  // Open again: a stroke on the page closes them, and it is written with the choices.
  await barClick(page, 'Pen');
  await expect.poll(() => optsOpen(page)).toBe(true);
  const w = (await textBox(page, 'Borrowdale'))!;
  await stroke(page, ring(centre(w), w.w / 2 + 8, w.h / 2 + 6));
  await expect.poll(() => optsOpen(page)).toBe(false);
  await expect
    .poll(async () => (await allNotes(ext))[0]?.strokes[0])
    .toMatchObject({ tool: 'pen', w: 3, color: 'ink-3' });
  // A stroke stores the fields it always did, and nothing new.
  expect(Object.keys((await allNotes(ext))[0]!.strokes[0]!).sort()).toEqual([
    'color',
    'd',
    'id',
    'pts',
    't',
    'tool',
    'w',
  ]);
  // The second pen keeps its red; after a reload the first pen is still blue.
  await page.reload();
  await expect.poll(async () => (await layerInfo(page))?.notes.length).toBe(1);
  await drawOn(page, ext, origin.a);
  await barClick(page, 'Pen');
  await expect.poll(() => optsOpen(page)).toBe(true);
  expect(await checkedOpts(page)).toEqual(['Blue', 'Thick']);
});

test('a pink highlighter stroke survives a reload, the eraser that cuts and an undo', async ({
  context,
  origin,
  ext,
}) => {
  const page = await context.newPage();
  await page.goto(`${origin.a}/article.html`);
  await drawOn(page, ext, origin.a);
  // H picks the highlighter. Its button, pressed again, opens its options.
  await page.keyboard.press('h');
  await expect.poll(async () => (await layerInfo(page))?.bar?.tool).toBe('Highlighter');
  await barClick(page, 'Highlighter');
  await expect.poll(() => optsOpen(page)).toBe(true);
  for (const label of ['Pink', 'Thin']) await barClick(page, label);
  await page.keyboard.press('Escape');
  await expect.poll(() => optsOpen(page)).toBe(false);

  const w = (await textBox(page, 'Borrowdale'))!;
  await stroke(page, ring(centre(w), w.w / 2 + 8, w.h / 2 + 6));
  await expect.poll(async () => (await allNotes(ext)).length).toBe(1);
  const wrote = (await allNotes(ext))[0]!.strokes[0] as unknown as { id: string; t: number };
  expect(wrote).toMatchObject({ tool: 'hi', w: 11, color: 'hi-3' });

  await page.reload();
  await expect.poll(async () => (await layerInfo(page))?.notes.length).toBe(1);
  expect((await allNotes(ext))[0]!.strokes[0]).toEqual(wrote);

  // The eraser, set to cut, takes only where it passes: the pieces left are the same highlighter.
  await drawOn(page, ext, origin.a);
  await barClick(page, 'Eraser');
  await expect.poll(async () => (await layerInfo(page))?.bar?.tool).toBe('Eraser');
  await barClick(page, 'Eraser');
  await expect.poll(() => optsOpen(page)).toBe(true);
  expect(await checkedOpts(page)).toEqual(['Whole stroke', 'Small']);
  await barClick(page, 'Part of a stroke');
  await page.keyboard.press('Escape');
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
  // The mode is kept with the other settings.
  await expect
    .poll(async () => (await readStorage(ext, ['cfg'])).cfg)
    .toMatchObject({ eraserMode: 'partial' });
});

test('the options of a tool show within 100 ms of the press once loaded', async ({
  context,
  origin,
  ext,
}) => {
  const page = await context.newPage();
  await page.goto(`${origin.a}/article.html`);
  await drawOn(page, ext, origin.a);
  /** Time from the press on a bar button to the options showing, read in the page's clock. */
  const timed = async (label: string): Promise<number> => {
    await inLayer(page, (root) => {
      const w = window as unknown as { optAt?: number; optShown?: number; optWatch?: MutationObserver };
      w.optAt = undefined;
      w.optShown = undefined;
      root.addEventListener('pointerdown', (e) => (w.optAt ??= e.timeStamp), { capture: true, once: true });
      w.optWatch?.disconnect();
      w.optWatch = new MutationObserver(() => {
        const d = root.querySelector<HTMLElement>('.iu .opt');
        if (d && !d.hidden) w.optShown ??= performance.now();
      });
      w.optWatch.observe(root, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['hidden'],
      });
    });
    await barClick(page, label);
    await expect.poll(() => optsOpen(page)).toBe(true);
    const ms = await page.evaluate(() => {
      const w = window as unknown as { optAt?: number; optShown?: number };
      return (w.optShown ?? Number.NaN) - (w.optAt ?? Number.NaN);
    });
    expect(Number.isFinite(ms)).toBe(true);
    return ms;
  };
  // The first time, the chunk of the options comes from the background.
  const first = await timed('Pen');
  const w = (await textBox(page, 'Borrowdale'))!;
  await page.keyboard.press('Escape');
  await stroke(page, ring(centre(w), w.w / 2 + 8, w.h / 2 + 6));
  await expect.poll(async () => (await allNotes(ext)).length).toBe(1);
  const warm: number[] = [];
  for (let i = 0; i < 5; i++) {
    warm.push(await timed('Pen'));
    await page.keyboard.press('Escape');
    await expect.poll(() => optsOpen(page)).toBe(false);
  }
  warm.sort((a, b) => a - b);
  console.log(
    `options shown after the press: first ${first.toFixed(1)} ms, then ${warm.map((x) => x.toFixed(1)).join(', ')} ms`,
  );
  expect(warm[2]!).toBeLessThan(100);
});

test('the pointer shows where it goes and writes nothing: no note, no undo, nothing stored', async ({
  context,
  origin,
  ext,
}) => {
  const page = await context.newPage();
  await page.goto(`${origin.a}/article.html`);
  await drawOn(page, ext, origin.a);
  await barClick(page, 'Pointer');
  await expect.poll(async () => (await layerInfo(page))?.bar?.tool).toBe('Pointer');
  const before = JSON.stringify(await readStorage(ext));
  const w = (await textBox(page, 'Borrowdale'))!;
  await stroke(page, ring(centre(w), w.w / 2 + 8, w.h / 2 + 6));
  await page.waitForTimeout(1500);
  expect((await layerInfo(page))?.notes).toEqual([]);
  expect(await allNotes(ext)).toEqual([]);
  expect(JSON.stringify(await readStorage(ext))).toBe(before);
  expect(
    await inLayer(page, (root) =>
      root.querySelector<HTMLElement>('.iu button[aria-label="Undo"]')?.getAttribute('aria-disabled'),
    ),
  ).toBe('true');
  // Pressed again, it opens no options.
  await barClick(page, 'Pointer');
  await page.waitForTimeout(400);
  expect(await optsOpen(page)).not.toBe(true);
});
