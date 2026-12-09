/**
 * One bar per tab. A page with a same-origin frame, a cross-origin frame and two small ad frames
 * shows one bar and one hint, in the top page, however Draw was turned on. Frames show no PageInk
 * control. What the bar chooses works inside every frame: the pen and its colour, the eraser,
 * the finger button, Draw off, and Undo and Redo in the order the strokes were written.
 */
import type { CDPSession, Frame, Page } from '@playwright/test';
import { pageKeyOf } from 'pageink-core/hash';
import {
  type Box,
  barClick,
  centre,
  expect,
  type InkNote,
  inLayer,
  layerInfo,
  line,
  readStorage,
  ring,
  stroke,
  stubDone,
  tabId,
  test,
  textBox,
  touch,
} from './fixtures';

// stubDone() reads the stub's mark, which only the bench build has.
test.use({ build: 'bench' });

const frameOf = (page: Page, part: string): Frame => page.frames().find((f) => f.url().includes(part))!;

/** PageInk controls a frame or the page shows: bars, hints, trays, the corner count and markers. */
const controls = (target: Page | Frame) =>
  inLayer(target, (root) => {
    const shown = (sel: string) =>
      [...root.querySelectorAll<HTMLElement>(sel)].filter((e) => !e.hidden && e.getClientRects().length > 0)
        .length;
    return {
      bars: root.querySelectorAll('.iu').length,
      hints: shown('.iu .note'),
      trays: shown('.iu .tray'),
      badge: shown('.badge'),
      markers: shown('.mks .mk'),
    };
  }).then((c) => c ?? { bars: 0, hints: 0, trays: 0, badge: 0, markers: 0 });

/** The id of the box a note over a frame is held by, from its anchor. Ink over a frame is the page's. */
const onBox = (n: InkNote): string | undefined => (n.anchor as { path?: { id?: string } }).path?.id;

/** How many notes the top page draws over the frame element with this id. */
const over = async (page: Page, id: string): Promise<number> => {
  const b = (await page.locator(`#${id}`).boundingBox())!;
  const ns = (await layerInfo(page))?.notes ?? [];
  return ns.filter((n) => {
    const x = n.box.x + n.box.w / 2;
    const y = n.box.y + n.box.h / 2;
    return x >= b.x && x <= b.x + b.width && y >= b.y && y <= b.y + b.height;
  }).length;
};

/** Every frame of the page, the top page left out. */
const subframes = (page: Page): Frame[] => page.frames().filter((f) => f !== page.mainFrame());

/** No frame shows a control of its own. */
async function framesShowNothing(page: Page): Promise<void> {
  for (const f of subframes(page)) {
    const c = await controls(f);
    expect(c, f.url()).toEqual({ bars: 0, hints: 0, trays: 0, badge: 0, markers: 0 });
  }
}

/** Draw on or off from the popup or the keyboard: the background tells the top frame only. */
const setDraw = (ext: Page, tab: number, on: boolean) =>
  ext.evaluate(([t, o]) => chrome.tabs.sendMessage(t as number, { ink: 'draw', on: o }, { frameId: 0 }), [
    tab,
    on,
  ] as const);

/** The page box of a frame element. */
const boxOf = async (page: Page, sel: string): Promise<Box> => {
  const b = (await page.locator(sel).boundingBox())!;
  return { x: b.x, y: b.y, w: b.width, h: b.height };
};

/** A small scribble in the middle of a box, in page coordinates. */
const scribble = (b: Box, dx = 0) => {
  const c = { x: b.x + b.w / 2 + dx, y: b.y + b.h / 2 };
  return [...line({ x: c.x - 30, y: c.y - 12 }, { x: c.x + 20, y: c.y + 14 }), { x: c.x + 30, y: c.y - 10 }];
};

const notesOf = async (ext: Page, top: string): Promise<InkNote[]> => {
  const key = pageKeyOf(top);
  return ((await readStorage(ext, [key]))[key] as { notes: InkNote[] } | undefined)?.notes ?? [];
};

/** Every frame's stub has run, so a frame that would draw a bar has had the chance. */
async function framesReady(page: Page): Promise<void> {
  await stubDone(page);
  for (const f of subframes(page)) await stubDone(f);
}

test('one bar and one hint, in the top page only, whatever turns Draw on', async ({
  context,
  origin,
  ext,
}) => {
  const top = `${origin.a}/bar.html?ads=${encodeURIComponent(origin.b)}&cross=${encodeURIComponent(`${origin.b}/child.html`)}`;
  const page = await context.newPage();
  await page.goto(top);
  await framesReady(page);
  expect(subframes(page)).toHaveLength(4);
  const tab = await tabId(ext, `${origin.a}/bar.html*`);

  // The popup or the keyboard.
  await setDraw(ext, tab, true);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  // Every frame takes Draw from the bar, and loads nothing until a pointer goes down in it.
  await page.waitForTimeout(1500);
  let started = 0;
  for (const f of subframes(page))
    if (await f.evaluate(() => performance.getEntriesByName('ink:view-start').length > 0)) started++;
  expect(started).toBe(0);
  expect((await controls(page)).bars).toBe(1);
  await framesShowNothing(page);

  // Draw left on at the site comes back on after a reload, with its hint, in the top page only.
  await page.reload();
  await framesReady(page);
  await expect.poll(async () => (await controls(page)).hints).toBe(1);
  expect((await layerInfo(page))?.bar?.draw).toBe(true);
  await page.waitForTimeout(1500);
  expect(await controls(page)).toMatchObject({ bars: 1, hints: 1 });
  await framesShowNothing(page);

  // A pen in a frame on a fresh page, with Draw off: the bar comes up in the top page.
  await setDraw(ext, tab, false);
  await page.reload();
  await framesReady(page);
  expect((await controls(page)).bars).toBe(0);
  const cross = frameOf(page, `${origin.b}/child.html`);
  const w = (await textBox(cross, 'Marginalia'))!;
  const fb = await boxOf(page, '#cross');
  await stroke(
    page,
    ring({ x: fb.x + 1 + w.x + w.w / 2, y: fb.y + 1 + w.y + w.h / 2 }, w.w / 2 + 8, w.h / 2 + 6),
  );
  await expect.poll(async () => await over(page, 'cross')).toBe(1);
  await expect.poll(async () => (await controls(page)).bars).toBe(1);
  expect((await layerInfo(page))?.bar?.draw).toBe(false);
  await framesShowNothing(page);
  // The tiny ad frames too.
  for (const sel of ['#ad1', '#ad2']) {
    const b = await boxOf(page, sel);
    await stroke(page, scribble({ ...b, w: Math.min(b.w, 120) }));
  }
  await page.waitForTimeout(800);
  await framesShowNothing(page);
  expect((await controls(page)).bars).toBe(1);
});

test("the one bar's pen, eraser, Draw, Undo and Redo work inside every frame", async ({
  context,
  origin,
  ext,
}) => {
  const top = `${origin.a}/bar.html?ads=${encodeURIComponent(origin.b)}&cross=${encodeURIComponent(`${origin.b}/child.html`)}`;
  const page = await context.newPage();
  await page.goto(top);
  await framesReady(page);
  const tab = await tabId(ext, `${origin.a}/bar.html*`);
  await setDraw(ext, tab, true);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  const mouse = { kind: 'mouse' as const };

  // Red from the pen's options on the top bar, then a mouse stroke in the cross-origin frame: the
  // stroke is red.
  await barClick(page, 'Pen');
  await page.waitForTimeout(300);
  await barClick(page, 'Red');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);
  await stroke(page, scribble(await boxOf(page, '#cross')), mouse);
  await expect.poll(async () => await over(page, 'cross')).toBe(1);
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  const red = (await notesOf(ext, top))[0]!;
  // The page's note, held by the frame's box.
  expect(red.anchor.frame).toBeUndefined();
  expect(onBox(red)).toBe('cross');
  expect((red.strokes[0] as { color?: string }).color).toBe('ink-2');

  // The top eraser over it.
  await barClick(page, 'Eraser');
  await page.waitForTimeout(300);
  const cb = await boxOf(page, '#cross');
  await stroke(
    page,
    line({ x: cb.x + 40, y: cb.y + cb.h / 2 }, { x: cb.x + cb.w - 40, y: cb.y + cb.h / 2 }, 3),
    mouse,
  );
  await expect.poll(async () => await over(page, 'cross')).toBe(0);
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(0);

  // Strokes in the top page, the same-origin frame and the cross-origin frame, in that order.
  await barClick(page, 'Pen');
  await page.waitForTimeout(300);
  const out = (await textBox(page, 'Writing on this line'))!;
  await stroke(page, ring(centre(out), out.w / 2 + 6, out.h / 2 + 6), mouse);
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  await stroke(page, scribble(await boxOf(page, '#same')), mouse);
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(2);
  await stroke(page, scribble(await boxOf(page, '#cross'), 40), mouse);
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(3);
  const byWhere = async () => {
    const ns = await notesOf(ext, top);
    return {
      top: ns.filter((n) => !['same', 'cross'].includes(onBox(n) ?? '')).length,
      same: ns.filter((n) => onBox(n) === 'same').length,
      cross: ns.filter((n) => onBox(n) === 'cross').length,
    };
  };
  expect(await byWhere()).toEqual({ top: 1, same: 1, cross: 1 });

  // Undo goes back through them in the true order, across the page and its frames.
  await barClick(page, 'Undo');
  await expect.poll(byWhere).toEqual({ top: 1, same: 1, cross: 0 });
  await expect.poll(async () => await over(page, 'cross')).toBe(0);
  await barClick(page, 'Undo');
  await expect.poll(byWhere).toEqual({ top: 1, same: 0, cross: 0 });
  await expect.poll(async () => await over(page, 'same')).toBe(0);
  await barClick(page, 'Undo');
  await expect.poll(byWhere).toEqual({ top: 0, same: 0, cross: 0 });
  // One more takes the eraser back: the red note returns to its frame.
  await barClick(page, 'Undo');
  await expect.poll(byWhere).toEqual({ top: 0, same: 0, cross: 1 });
  await expect.poll(async () => await over(page, 'cross')).toBe(1);
  // Redo the eraser, then the three strokes, in order.
  await barClick(page, 'Redo');
  await expect.poll(byWhere).toEqual({ top: 0, same: 0, cross: 0 });
  await barClick(page, 'Redo');
  await expect.poll(byWhere).toEqual({ top: 1, same: 0, cross: 0 });
  await barClick(page, 'Redo');
  await expect.poll(byWhere).toEqual({ top: 1, same: 1, cross: 0 });
  await expect.poll(async () => await over(page, 'same')).toBe(1);

  // Draw off on the bar: a mouse in a frame writes nothing.
  await barClick(page, 'Draw');
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(false);
  await page.waitForTimeout(300);
  await stroke(page, scribble(await boxOf(page, '#ad1')), mouse);
  await page.waitForTimeout(800);
  expect(await byWhere()).toEqual({ top: 1, same: 1, cross: 0 });
  await framesShowNothing(page);
});

test('the finger button on the bar reaches a frame', async ({ context, origin, ext }) => {
  const top = `${origin.a}/bar.html?cross=${encodeURIComponent(`${origin.b}/child.html`)}`;
  const page = await context.newPage();
  const cdp: CDPSession = await context.newCDPSession(page);
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await page.goto(top);
  await framesReady(page);
  const tab = await tabId(ext, `${origin.a}/bar.html*`);
  await setDraw(ext, tab, true);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  await page.waitForTimeout(500);
  const cb = await boxOf(page, '#cross');
  const finger = () =>
    touch(page, [line({ x: cb.x + 60, y: cb.y + 60 }, { x: cb.x + 260, y: cb.y + 90 }, 8)]);
  // Fingers scroll: one finger in the frame writes nothing.
  await finger();
  await page.waitForTimeout(800);
  expect(await over(page, 'cross')).toBe(0);
  // The finger on the top bar: one finger writes, in the frame too.
  await barClick(page, 'One finger writes');
  await page.waitForTimeout(400);
  await finger();
  await expect.poll(async () => await over(page, 'cross')).toBe(1);
  await framesShowNothing(page);
});

test('in a frame of another site, the pointer writes nothing and the eraser that cuts takes just the ink under its circle', async ({
  context,
  origin,
  ext,
}) => {
  const top = `${origin.a}/bar.html?ads=${encodeURIComponent(origin.b)}&cross=${encodeURIComponent(`${origin.b}/child.html`)}`;
  const page = await context.newPage();
  await page.goto(top);
  await framesReady(page);
  const tab = await tabId(ext, `${origin.a}/bar.html*`);
  await setDraw(ext, tab, true);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  const mouse = { kind: 'mouse' as const };
  const cb = await boxOf(page, '#cross');
  const y = cb.y + cb.h / 2;
  const wave = Array.from({ length: 41 }, (_, i) => ({
    x: cb.x + 40 + i * ((cb.w - 80) / 40),
    y: y + 6 * Math.sin(i / 3),
  }));

  // The pointer over the frame: nothing is written or kept.
  const before = JSON.stringify(await readStorage(ext));
  await barClick(page, 'Pointer');
  await page.waitForTimeout(300);
  await stroke(page, wave, mouse);
  await page.waitForTimeout(1500);
  expect(await notesOf(ext, top)).toEqual([]);
  expect(JSON.stringify(await readStorage(ext))).toBe(before);

  // A pen line across the frame, then the eraser that cuts at Large down its middle.
  await barClick(page, 'Pen');
  await page.waitForTimeout(300);
  await stroke(page, wave, mouse);
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  await barClick(page, 'Eraser');
  await page.waitForTimeout(300);
  await barClick(page, 'Eraser');
  await expect
    .poll(() => inLayer(page, (root) => root.querySelector<HTMLElement>('.iu .opt')?.hidden === false))
    .toBe(true);
  for (const label of ['Part of a stroke', 'Large']) await barClick(page, label);
  // Escape would end Draw; the options close at the next stroke on the page.
  await page.waitForTimeout(300);
  const mid = cb.x + cb.w / 2;
  await stroke(page, line({ x: mid, y: y - 40 }, { x: mid, y: y + 40 }, 2), mouse);
  await expect.poll(async () => (await notesOf(ext, top))[0]?.strokes.length).toBe(2);
  const [a, b] = ((await notesOf(ext, top))[0]!.strokes as unknown as { pts: number[] }[]).map((s) => {
    const xs: number[] = [];
    let x = 0;
    for (let i = 0; i < s.pts.length; i += 3) {
      x += s.pts[i]!;
      xs.push(x / 10);
    }
    return xs;
  }) as [number[], number[]];
  const [l, r] = a[0]! < b[0]! ? [a, b] : [b, a];
  // Each piece's line ends the radius and the ink's reach from the pass: its round end touches the
  // circle. A mouse writes at pressure 0.5: the reach of a pen of width 2 there is 0.825.
  const gap = Math.min(...r) - Math.max(...l);
  expect(Math.abs(gap - 2 * (22 + 0.825))).toBeLessThanOrEqual(2);
});

/** The pen's barrel button pressed and let go with the tip off the screen, at a point of the top page. */
async function barrel(page: Page, p: { x: number; y: number }): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const base = { pointerType: 'pen', x: p.x, y: p.y, clickCount: 1 };
  const send = (o: object) => cdp.send('Input.dispatchMouseEvent', { ...base, ...o } as never);
  await send({ type: 'mouseMoved', button: 'none', buttons: 0 });
  await send({ type: 'mousePressed', button: 'right', buttons: 2, force: 0 });
  await send({ type: 'mouseReleased', button: 'right', buttons: 0 });
  await cdp.detach();
}

test("the pen's barrel button in a frame and in the top page: the one bar shows the tool it swapped to, and the next stroke does what the bar shows", async ({
  context,
  origin,
  ext,
}) => {
  const top = `${origin.a}/bar.html?cross=${encodeURIComponent(`${origin.b}/child.html`)}`;
  const page = await context.newPage();
  await page.goto(top);
  await framesReady(page);
  const tab = await tabId(ext, `${origin.a}/bar.html*`);
  await setDraw(ext, tab, true);
  await expect.poll(async () => (await layerInfo(page))?.bar?.tool).toBe('Pen');
  const tool = async () => (await layerInfo(page))?.bar?.tool;
  const count = async () => (await notesOf(ext, top)).length;
  const cb = await boxOf(page, '#cross');
  const across = (b: Box) =>
    line({ x: b.x + 30, y: b.y + b.h / 2 }, { x: b.x + b.w - 30, y: b.y + b.h / 2 }, 3);
  // A pen note in the frame: the frame's tools are in.
  await stroke(page, scribble(cb));
  await expect.poll(count).toBe(1);
  await page.waitForTimeout(500);
  const r: Record<string, unknown> = {};
  // In the frame, off the ink: the pen and the eraser swap.
  await barrel(page, { x: cb.x + 40, y: cb.y + 24 });
  await page.waitForTimeout(800);
  r.frame1 = await tool();
  // The frame's next stroke, across its note.
  await stroke(page, across(cb));
  await page.waitForTimeout(1500);
  r.frame1Notes = await count();
  r.frame1After = await tool();
  // Pressed again: back to the pen, and the next stroke in the frame writes.
  await barrel(page, { x: cb.x + 40, y: cb.y + 24 });
  await page.waitForTimeout(800);
  r.frame2 = await tool();
  await stroke(page, scribble(cb, 40));
  await page.waitForTimeout(1500);
  r.frame2Notes = await count();
  // In the top page: a note on its line, the barrel button, a stroke across that note.
  const out = (await textBox(page, 'Writing on this line'))!;
  await stroke(page, ring(centre(out), out.w / 2 + 6, out.h / 2 + 6));
  await expect.poll(count).toBe((r.frame2Notes as number) + 1);
  const n0 = await count();
  await barrel(page, { x: out.x + 20, y: out.y + out.h + 30 });
  await page.waitForTimeout(800);
  r.top1 = await tool();
  await stroke(
    page,
    line({ x: out.x - 10, y: out.y + out.h / 2 }, { x: out.x + out.w + 10, y: out.y + out.h / 2 }, 3),
  );
  await page.waitForTimeout(1500);
  r.top1Erased = n0 - (await count());
  await barrel(page, { x: out.x + 20, y: out.y + out.h + 30 });
  await page.waitForTimeout(800);
  r.top2 = await tool();
  console.log(`ONEBAR barrel ${JSON.stringify(r)}`);
  expect(r).toEqual({
    frame1: 'Eraser',
    frame1Notes: 0,
    frame1After: 'Eraser',
    frame2: 'Pen',
    frame2Notes: 1,
    top1: 'Eraser',
    top1Erased: 1,
    top2: 'Pen',
  });
  await framesShowNothing(page);
});
