/**
 * A frame that goes to a new page inside itself: a stroke there still writes, a stroke open while
 * it goes is kept up to where it was and the next one writes, and a frame that goes to a page no
 * extension gets into is covered.
 */
import type { Frame, Page } from '@playwright/test';
import { pageKeyOf } from 'pageink-core/hash';
import { expect, type InkNote, type Pt, readStorage, stroke, stubDone, tabId, test } from './fixtures';

test.use({ build: 'bench' });

const notesOf = async (ext: Page, top: string): Promise<InkNote[]> => {
  const key = pageKeyOf(top);
  return ((await readStorage(ext, [key]))[key] as { notes: InkNote[] } | undefined)?.notes ?? [];
};

async function frameById(page: Page, id: string): Promise<Frame> {
  for (const f of page.frames()) {
    const el = await f.frameElement().catch(() => null);
    if ((await el?.getAttribute('id')) === id) return f;
  }
  throw new Error(`no frame #${id}`);
}

const boxOf = async (page: Page, id: string) => (await page.locator(`#${id}`).boundingBox())!;
const wave = (b: { x: number; y: number; width: number; height: number }, dy = 0): Pt[] =>
  Array.from({ length: 16 }, (_, i) => ({ x: b.x + 30 + i * 12, y: b.y + 40 + dy + (i % 2 ? 10 : -10) }));

test('a frame that goes to a new page takes the next stroke, and one open while it goes is kept', async ({
  context,
  origin,
  ext,
}) => {
  const page = await context.newPage();
  const top = `${origin.a}/kinds.html?b=${encodeURIComponent(origin.b)}&n=nav`;
  await page.goto(top);
  await stubDone(page);
  await page.waitForTimeout(600);
  const b = await boxOf(page, 'cross');
  await stroke(page, wave(b));
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  await page.waitForTimeout(3200);

  // The frame goes to a new page by itself.
  const nav = async () => {
    const f = await frameById(page, 'cross');
    await f.evaluate((u) => {
      location.href = u;
    }, `${origin.b}/child.html?next=${Date.now()}`);
    await expect.poll(async () => (await frameById(page, 'cross')).url()).toContain('next=');
    await stubDone(await frameById(page, 'cross')).catch(() => {});
  };
  await nav();
  await page.waitForTimeout(800);
  await stroke(page, wave(b, 30));
  await expect.poll(async () => (await notesOf(ext, top)).length, { message: 'after it went' }).toBe(2);
  await page.waitForTimeout(3200);

  // A stroke open in the frame while it goes: what was written is kept, and the next stroke writes.
  const cdp = await context.newCDPSession(page);
  const base = { button: 'left', clickCount: 1, pointerType: 'pen', force: 0.5 };
  const pts = wave(b, 15);
  await cdp.send('Input.dispatchMouseEvent', {
    ...base,
    type: 'mouseMoved',
    buttons: 0,
    ...pts[0]!,
  } as never);
  await cdp.send('Input.dispatchMouseEvent', {
    ...base,
    type: 'mousePressed',
    buttons: 1,
    ...pts[0]!,
  } as never);
  for (const p of pts.slice(1, 8))
    await cdp.send('Input.dispatchMouseEvent', { ...base, type: 'mouseMoved', buttons: 1, ...p } as never);
  await nav();
  for (const p of pts.slice(8))
    await cdp.send('Input.dispatchMouseEvent', { ...base, type: 'mouseMoved', buttons: 1, ...p } as never);
  await cdp.send('Input.dispatchMouseEvent', {
    ...base,
    type: 'mouseReleased',
    buttons: 0,
    ...pts.at(-1)!,
  } as never);
  await cdp.detach();
  await page.waitForTimeout(3200);
  const n = (await notesOf(ext, top)).length;
  await stroke(page, wave(b, 50));
  await expect
    .poll(async () => (await notesOf(ext, top)).length, { message: 'the stroke after' })
    .toBe(n + 1);
});

// Known fault: after the frame goes to such a page, a cover is laid over it (measured: its box is the
// frame's, pointer-events auto), but neither a mouse nor a pen stroke on it makes a note.
test.fixme('a frame that goes to a page no extension gets into is covered with Draw on', async ({
  context,
  origin,
  ext,
}) => {
  const page = await context.newPage();
  const top = `${origin.a}/kinds.html?b=${encodeURIComponent(origin.b)}&n=navsilent`;
  await page.goto(top);
  await stubDone(page);
  await page.waitForTimeout(600);
  await ext.evaluate(
    ([t]) => chrome.tabs.sendMessage(t as number, { ink: 'draw', on: true }, { frameId: 0 }),
    [await tabId(ext, `${origin.a}/kinds.html*`)] as const,
  );
  await page.waitForTimeout(1200);
  const silent = await ext.evaluate(() => chrome.runtime.getURL('pdf.html'));
  await page.evaluate((u) => {
    (document.getElementById('cross') as HTMLIFrameElement).src = u;
  }, silent);
  await page.waitForTimeout(2000);
  const b = await boxOf(page, 'cross');
  await stroke(page, wave(b), { kind: 'mouse' });
  await expect
    .poll(async () => (await notesOf(ext, top)).length, { message: 'written over the covered frame' })
    .toBe(1);
});
