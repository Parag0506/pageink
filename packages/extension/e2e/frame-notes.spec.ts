/**
 * Notes written inside frames, on a page whose frames changed since. Every note the action badge
 * counts is drawn in a frame, or is a moved note of the top page: a marker on its edge and an entry
 * in its tray. A note never goes to a frame of another origin.
 */
import type { Frame, Page } from '@playwright/test';
import { pageKeyOf } from 'pageink-core/hash';
import {
  centre,
  expect,
  type InkNote,
  inkState,
  inLayer,
  layerInfo,
  layerPoint,
  readStorage,
  ring,
  seedStorage,
  stroke,
  stubDone,
  tabId,
  test,
  textBox,
} from './fixtures';

// stubDone() reads the stub's mark, which only the bench build has. A pen put down in a frame
// before its stub listens would be lost.
test.use({ build: 'bench' });

type Plan = [id: string, src: string][];

/** The frames frames.html makes, kept in the page's own storage, then the page loaded or reloaded. */
async function open(page: Page, top: string, plan: Plan): Promise<void> {
  if (!page.url().startsWith(new URL(top).origin)) await page.goto(new URL('/blank.html', top).href);
  await page.evaluate((p) => localStorage.setItem('frames', JSON.stringify(p)), plan);
  await page.goto(top);
}

const frameIn = async (page: Page, id: string): Promise<Frame> => {
  const el = await page.waitForSelector(`#${id}`);
  const f = await el.contentFrame();
  if (!f) throw new Error(`no frame ${id}`);
  await f.waitForLoadState();
  return f;
};

/** Circle a word inside a frame, with page coordinates. */
async function circleIn(page: Page, id: string, word: string): Promise<void> {
  const f = await frameIn(page, id);
  await stubDone(f);
  const fb = (await page.locator(`#${id}`).boundingBox())!;
  await expect.poll(() => textBox(f, word)).not.toBeNull();
  const w = (await textBox(f, word))!;
  const c = centre(w);
  // Frame content starts inside the border.
  await stroke(page, ring({ x: fb.x + 1 + c.x, y: fb.y + 1 + c.y }, w.w / 2 + 8, w.h / 2 + 6));
}

/** Notes drawn in the layer of a page or a frame, and moved note markers on its edge. */
const shown = (target: Page | Frame) =>
  inLayer(target, (root) => {
    const ids = new Set<string>();
    for (const g of root.querySelectorAll<SVGGElement>('g[data-note]'))
      if (g.querySelector('path[data-stroke],[data-mark]')) ids.add(g.dataset.note ?? '');
    return { drawn: ids.size, moved: root.querySelectorAll('.mks .mk').length };
  }).then((s) => s ?? { drawn: 0, moved: 0 });

const notesOf = async (ext: Page, top: string): Promise<InkNote[]> => {
  const key = pageKeyOf(top);
  return (((await readStorage(ext, [key]))[key] as { notes: InkNote[] } | undefined)?.notes ?? []).slice();
};

const badgeOf = (ext: Page, tab: number) =>
  ext.evaluate((t) => chrome.action.getBadgeText({ tabId: t }), tab);

/** The frame id of each frame of the tab that has an element id in its parent, by that id. */
async function frameIds(ext: Page, tab: number): Promise<Record<string, number>> {
  return ext.evaluate(async (t) => {
    const all = await chrome.scripting.executeScript({
      target: { tabId: t, allFrames: true },
      func: () => {
        try {
          return window.frameElement?.id ?? '';
        } catch {
          return '';
        }
      },
    });
    const out: Record<string, number> = {};
    for (const r of all) if (r.frameId !== 0 && r.result) out[r.result as string] = r.frameId;
    return out;
  }, tab);
}

/** Open the top page's tray from its moved note marker. */
async function openTrayFromMarker(page: Page): Promise<void> {
  const p = (await layerPoint(page, '.mks .mk'))!;
  await page.mouse.click(p.x, p.y);
  await expect
    .poll(() => inLayer(page, (root) => root.querySelector<HTMLElement>('.iu .tray')?.hidden === false))
    .toBe(true);
}

test('a frame whose address changed in its query or hash still shows its note, and the top page no marker', async ({
  context,
  origin,
  ext,
}) => {
  const top = `${origin.a}/frames.html`;
  const page = await context.newPage();
  await open(page, top, [['same', '/child.html?session=old']]);
  await circleIn(page, 'same', 'Marginalia');
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  expect((await notesOf(ext, top))[0]!.anchor.frame?.url).toBe(`${origin.a}/child.html?session=old`);
  const tab = await tabId(ext, `${origin.a}/frames.html*`);

  for (const src of [
    '/child.html?session=new',
    '/child.html',
    '/child.html?session=new#part',
    '/child.html#part',
  ]) {
    await open(page, top, [['same', src]]);
    const f = await frameIn(page, 'same');
    await expect.poll(() => shown(f), { message: src }).toEqual({ drawn: 1, moved: 0 });
    await expect.poll(() => badgeOf(ext, tab)).toBe('1');
    // Past the top page's longest wait, it still shows no marker and no badge for the note.
    await expect.poll(async () => (await inkState(ext, tab))?.loaded).toBe(true);
    expect(await shown(page)).toEqual({ drawn: 0, moved: 0 });
    const w = (await textBox(f, 'Marginalia'))!;
    const n = (await layerInfo(f))!.notes[0]!.box;
    expect(Math.abs(n.x + n.w / 2 - (w.x + w.w / 2))).toBeLessThan(12);
  }
});

test('a note whose frame is gone shows on the top page as a moved note, and is deleted from its tray', async ({
  context,
  origin,
  ext,
}) => {
  const top = `${origin.a}/frames.html`;
  const page = await context.newPage();
  await open(page, top, [['same', '/child.html']]);
  await circleIn(page, 'same', 'Marginalia');
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  const tab = await tabId(ext, `${origin.a}/frames.html*`);

  await open(page, top, []);
  await expect.poll(() => shown(page)).toEqual({ drawn: 0, moved: 1 });
  await expect.poll(async () => (await layerInfo(page))?.badge).toEqual({ hidden: false, text: '1' });
  await expect.poll(() => badgeOf(ext, tab)).toBe('1');
  const title = await inLayer(page, (root) => root.querySelector<HTMLElement>('.mks .mk')?.title ?? '');
  expect(title).toContain('Marginalia');

  await openTrayFromMarker(page);
  expect(await inLayer(page, (root) => root.querySelector('.iu li[data-on]')?.textContent ?? '')).toContain(
    'Marginalia',
  );
  const del = (await layerPoint(page, '.iu li[data-on] button[aria-label="Delete this note"]'))!;
  await page.mouse.click(del.x, del.y);
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(0);
  await expect.poll(() => shown(page)).toEqual({ drawn: 0, moved: 0 });
  await expect.poll(() => badgeOf(ext, tab)).toBe('');
});

test('a frame taken off the page while it is open hands its note to the top page', async ({
  context,
  origin,
  ext,
}) => {
  const top = `${origin.a}/frames.html`;
  const page = await context.newPage();
  await open(page, top, [['same', '/child.html']]);
  await circleIn(page, 'same', 'Marginalia');
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  await page.reload();
  const f = await frameIn(page, 'same');
  await expect.poll(() => shown(f)).toEqual({ drawn: 1, moved: 0 });
  const tab = await tabId(ext, `${origin.a}/frames.html*`);
  await expect.poll(async () => (await inkState(ext, tab))?.loaded).toBe(true);
  expect(await shown(page)).toEqual({ drawn: 0, moved: 0 });

  await page.evaluate(() => document.getElementById('same')!.remove());
  await expect.poll(() => shown(page)).toEqual({ drawn: 0, moved: 1 });
  await expect.poll(() => badgeOf(ext, tab)).toBe('1');
});

test('of two frames with the same address, only the one it was written in shows the note', async ({
  context,
  origin,
  ext,
}) => {
  const top = `${origin.a}/frames.html`;
  const page = await context.newPage();
  // The hash is not part of a frame's address for notes. It lets the test find each frame's layer.
  const plan: Plan = [
    ['one', '/child.html#one'],
    ['two', '/child.html#two'],
  ];
  await open(page, top, plan);
  await circleIn(page, 'two', 'Marginalia');
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  // The place of the frame among the page's frames is kept, so the twin can be told apart.
  expect((await notesOf(ext, top))[0]!.anchor.frame).toMatchObject({
    path: { xpath: expect.stringMatching(/\[2\]$/) },
  });

  await open(page, top, plan);
  const two = await frameIn(page, 'two');
  await expect.poll(() => shown(two)).toEqual({ drawn: 1, moved: 0 });
  const tab = await tabId(ext, `${origin.a}/frames.html*`);
  const ids = await frameIds(ext, tab);
  // The stub's answer waits for the viewer it started, so this is the count the frame settled on.
  await expect.poll(async () => (await inkState(ext, tab, ids.one!))?.loaded).toBe(true);
  expect((await inkState(ext, tab, ids.one!))?.notes).toBe(0);
  expect((await inkState(ext, tab, ids.two!))?.notes).toBe(1);
  expect(await shown(await frameIn(page, 'one'))).toEqual({ drawn: 0, moved: 0 });
  expect(await shown(page)).toEqual({ drawn: 0, moved: 0 });
  await expect.poll(() => badgeOf(ext, tab)).toBe('1');
});

test('a note written in a frame of another origin never shows in a frame of this origin, and the top page draws it over that frame', async ({
  context,
  origin,
  ext,
}) => {
  const top = `${origin.a}/frames.html`;
  const page = await context.newPage();
  // Written in a frame of this origin, then stored as written in the same page of the other
  // origin, as if that frame had been there. The cross-origin write itself is in frames.spec.ts.
  await open(page, top, [['same', '/child.html']]);
  await circleIn(page, 'same', 'Marginalia');
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  const key = pageKeyOf(top);
  const rec = (await readStorage(ext, [key]))[key] as { notes: InkNote[] };
  const moved = rec.notes.map((n) => ({
    ...n,
    anchor: { ...n.anchor, frame: { ...n.anchor.frame!, url: `${origin.b}/child.html` } },
  }));
  await page.goto(`${origin.a}/blank.html`);
  await seedStorage(ext, { [key]: { ...rec, notes: moved } });

  await open(page, top, [['same', `${origin.a}/child.html`]]);
  const tab = await tabId(ext, `${origin.a}/frames.html*`);
  // The top page draws it over the frame element in its place, where it was written, and the
  // frame of the other origin shows nothing.
  await expect.poll(() => shown(page)).toEqual({ drawn: 1, moved: 0 });
  await expect.poll(() => badgeOf(ext, tab)).toBe('1');
  const ids = await frameIds(ext, tab);
  await expect.poll(async () => (await inkState(ext, tab, ids.same!))?.loaded).toBe(true);
  expect((await inkState(ext, tab, ids.same!))?.notes).toBe(0);
  expect(await shown(await frameIn(page, 'same'))).toEqual({ drawn: 0, moved: 0 });

  // Back in a frame of its own origin, it shows there and the marker goes.
  await open(page, top, [['same', `${origin.b}/child.html?session=new`]]);
  await expect.poll(async () => shown(await frameIn(page, 'same'))).toEqual({ drawn: 1, moved: 0 });
  await expect.poll(async () => (await inkState(ext, tab))?.loaded).toBe(true);
  expect(await shown(page)).toEqual({ drawn: 0, moved: 0 });
});

test('150 notes of a frame show in it after its address changed, and as 150 moved notes once it is gone', async ({
  context,
  origin,
  ext,
}) => {
  test.setTimeout(180_000);
  const top = `${origin.a}/frames.html`;
  const page = await context.newPage();
  await open(page, top, [['same', '/child.html?session=old']]);
  await circleIn(page, 'same', 'Marginalia');
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  // The one note written, copied to 150 with ids of their own.
  const key = pageKeyOf(top);
  const rec = (await readStorage(ext, [key]))[key] as { notes: (InkNote & { strokes: { id: string }[] })[] };
  const one = rec.notes[0]!;
  const notes = Array.from({ length: 150 }, (_, i) => ({
    ...one,
    id: `${one.id}-${i}`,
    strokes: one.strokes.map((s) => ({ ...s, id: `${s.id}-${i}` })),
  }));
  await page.goto(`${origin.a}/blank.html`);
  await seedStorage(ext, { [key]: { ...rec, notes } });
  const tab = await tabId(ext, `${origin.a}/*`);

  await open(page, top, [['same', '/child.html?session=new']]);
  const f = await frameIn(page, 'same');
  await expect.poll(() => shown(f), { timeout: 30_000 }).toEqual({ drawn: 150, moved: 0 });
  await expect.poll(() => badgeOf(ext, tab)).toBe('99+');
  await expect.poll(async () => (await inkState(ext, tab))?.loaded).toBe(true);
  expect(await shown(page)).toEqual({ drawn: 0, moved: 0 });

  await open(page, top, []);
  await expect.poll(() => shown(page), { timeout: 30_000 }).toEqual({ drawn: 0, moved: 150 });
  await expect.poll(async () => (await layerInfo(page))?.badge).toEqual({ hidden: false, text: '150' });
  await expect.poll(() => badgeOf(ext, tab)).toBe('99+');
  await openTrayFromMarker(page);
  expect(await inLayer(page, (root) => root.querySelectorAll('.iu .tray li').length)).toBe(150);
});
