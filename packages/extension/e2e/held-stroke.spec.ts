/**
 * A stroke stays one stroke for as long as the pen or the mouse is held, however long it is held
 * still, on the page and in a frame. It ends at its lift, or where the pointer went on into another
 * document, and a stroke that crossed a frame's edge is one note and one undo step.
 */
import type { Page } from '@playwright/test';
import { pageKeyOf } from 'pageink-core/hash';
import {
  barClick,
  centre,
  expect,
  type InkNote,
  layerInfo,
  line,
  type Pt,
  readStorage,
  ring,
  stroke,
  stubDone,
  tabId,
  test,
  textBox,
} from './fixtures';

test.use({ build: 'bench' });

const notesOf = async (ext: Page, top: string): Promise<InkNote[]> => {
  const key = pageKeyOf(top);
  return ((await readStorage(ext, [key]))[key] as { notes: InkNote[] } | undefined)?.notes ?? [];
};

/** A pen or mouse stroke along `pts`, held still for `holdMs` after point `at`, with real time between. */
async function heldStroke(page: Page, pts: Pt[], at: number, holdMs: number, kind: 'pen' | 'mouse' = 'pen') {
  const cdp = await page.context().newCDPSession(page);
  const base = { button: 'left', clickCount: 1, pointerType: kind, force: 0.5 };
  const send = (type: string, p: Pt, buttons: number) =>
    cdp.send('Input.dispatchMouseEvent', { ...base, type, x: p.x, y: p.y, buttons } as never);
  await send('mouseMoved', pts[0]!, 0);
  await send('mousePressed', pts[0]!, 1);
  for (let i = 1; i < pts.length; i++) {
    await send('mouseMoved', pts[i]!, 1);
    if (i === at) await page.waitForTimeout(holdMs);
  }
  await send('mouseReleased', pts[pts.length - 1]!, 0);
  await cdp.detach();
}

const setDraw = (ext: Page, tab: number, on: boolean) =>
  ext.evaluate(([t, o]) => chrome.tabs.sendMessage(t as number, { ink: 'draw', on: o }, { frameId: 0 }), [
    tab,
    on,
  ] as const);

for (const kind of ['pen', 'mouse'] as const)
  test(`a ${kind} held still for 3 s in the middle of a stroke writes one stroke`, async ({
    context,
    origin,
    ext,
  }) => {
    const page = await context.newPage();
    const url = `${origin.a}/article.html`;
    await page.goto(url);
    await stubDone(page);
    if (kind === 'mouse') {
      await setDraw(ext, await tabId(ext, `${url}*`), true);
      await page.waitForTimeout(800);
    }
    const w = (await textBox(page, 'pomegranate'))!;
    // A loop round a word: a straight line under it would be a text mark, which has no strokes.
    const pts = ring(centre(w), w.w / 2 + 8, w.h / 2 + 6, 40);
    await heldStroke(page, pts, Math.floor(pts.length / 2), 3000, kind);
    await expect.poll(async () => (await notesOf(ext, url)).length).toBe(1);
    await page.waitForTimeout(500);
    const notes = await notesOf(ext, url);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.strokes).toHaveLength(1);
  });

test('a lasso held still for 3 s halfway round selects everything the whole loop goes round', async ({
  context,
  origin,
  ext,
}) => {
  const page = await context.newPage();
  const url = `${origin.a}/article.html`;
  await page.goto(url);
  await stubDone(page);
  const a = (await textBox(page, 'pomegranate'))!;
  await stroke(page, ring(centre(a), a.w / 2 + 6, a.h / 2 + 4));
  await page.waitForTimeout(1800);
  const far = { x: a.x + 260, y: a.y + 4, w: 40, h: 16 };
  await stroke(page, ring(centre(far), 24, 12));
  await expect.poll(async () => (await notesOf(ext, url)).length).toBe(2);
  const before = (await layerInfo(page))!.notes.map((n) => n.box);
  await barClick(page, 'Lasso');
  // One loop round both notes, held still for 3 s halfway, past the first.
  const all = { x: a.x - 30, y: a.y - 30, w: far.x + far.w - a.x + 60, h: 80 };
  const loop = ring(centre(all), all.w / 2, all.h / 2, 40);
  await heldStroke(page, loop, 20, 3000);
  // A drag from inside the first note moves both.
  const from = centre(before[0]!);
  await stroke(page, line(from, { x: from.x, y: from.y + 120 }, 8));
  await expect
    .poll(async () => (await layerInfo(page))!.notes.map((n) => Math.round(n.box.y - before[0]!.y)))
    .toEqual([120, 120].map((d, i) => d + Math.round(before[i]!.y - before[0]!.y)));
});

test('a pen held still for 3 s in a frame of another site, then out of it, is one note and one undo step', async ({
  context,
  origin,
  ext,
}) => {
  const page = await context.newPage();
  const top = `${origin.a}/kinds.html?b=${encodeURIComponent(origin.b)}&n=held`;
  await page.goto(top);
  await stubDone(page);
  await page.waitForTimeout(600);
  let b: { x: number; y: number; w: number; h: number } | undefined;
  for (const f of page.frames()) {
    const el = await f.frameElement().catch(() => null);
    if ((await el?.getAttribute('id')) === 'cross') {
      const r = (await el!.boundingBox())!;
      b = { x: r.x, y: r.y, w: r.width, h: r.height };
    }
  }
  const inside = { x: b!.x + 60, y: b!.y + b!.h - 40 };
  const pts = line(inside, { x: inside.x + 40, y: b!.y + b!.h + 60 });
  await heldStroke(page, pts, 4, 3000);
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  await page.waitForTimeout(800);
  expect(await notesOf(ext, top)).toHaveLength(1);
  await barClick(page, 'Undo');
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(0);
});
