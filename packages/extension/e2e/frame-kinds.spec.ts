/**
 * Every kind of frame takes ink. A blank frame a script fills, a frame with its page written
 * inline, a sandboxed frame with no scripts, a blob frame, a data frame, a frame of another origin
 * and a blank frame inside it: a pen stroke over each one writes, and the note is back over the
 * same frame after three reloads. A frame no extension gets into is covered while Draw is on, so a
 * stroke there writes too, as a note on the frame's box. There is one bar all along.
 */
import type { Frame, Page } from '@playwright/test';
import { pageKeyOf } from 'pageink-core/hash';
import {
  barClick,
  expect,
  type InkNote,
  inLayer,
  layerInfo,
  line,
  type Pt,
  readStorage,
  ring,
  stroke,
  stubDone,
  tabId,
  test,
  touch,
} from './fixtures';

test.use({ build: 'bench' });

/**
 * A frame no content script runs in: an extension's own page. Its PDF page is the one a site may
 * show in a frame. It stands for any frame the browser keeps extensions out of.
 */
const silentUrl = (ext: Page): Promise<string> => ext.evaluate(() => chrome.runtime.getURL('pdf.html'));

const kindsUrl = (o: { a: string; b: string }, silent?: string) =>
  `${o.a}/kinds.html?b=${encodeURIComponent(o.b)}${silent ? `&silent=${encodeURIComponent(silent)}` : ''}`;

const notesOf = async (ext: Page, top: string): Promise<InkNote[]> => {
  const key = pageKeyOf(top);
  return ((await readStorage(ext, [key]))[key] as { notes: InkNote[] } | undefined)?.notes ?? [];
};

/** The frame whose element has this id, at any depth. */
async function frameById(page: Page, id: string): Promise<Frame> {
  for (const f of page.frames()) {
    if (f === page.mainFrame()) continue;
    const el = await f.frameElement().catch(() => null);
    if ((await el?.getAttribute('id')) === id) return f;
  }
  throw new Error(`no frame #${id}`);
}

/** The page box of a frame, at any depth. */
async function boxOfFrame(page: Page, id: string): Promise<{ x: number; y: number; w: number; h: number }> {
  const b = (await (await (await frameById(page, id)).frameElement()).boundingBox())!;
  return { x: b.x, y: b.y, w: b.width, h: b.height };
}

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

/** A small scribble around a point. */
const scribble = (c: Pt): Pt[] => [
  ...line({ x: c.x - 40, y: c.y - 10 }, { x: c.x + 30, y: c.y + 12 }),
  { x: c.x + 40, y: c.y - 8 },
];

/** Centres of every note drawn now, by the top page or by any frame, in page coordinates. */
async function drawn(page: Page): Promise<Pt[]> {
  const out: Pt[] = [];
  for (const f of page.frames()) {
    // The top page by its page, and a frame of the top page by its element: a blank frame a script
    // wrote has the top page's address too.
    const id = f === page.mainFrame() ? '' : await (await f.frameElement()).getAttribute('id');
    const info = await layerInfo(
      f === page.mainFrame() ? page : id === 'blank' ? { page, iframe: id } : f,
    ).catch(() => null);
    if (!info) continue;
    let dx = 0;
    let dy = 0;
    if (f !== page.mainFrame()) {
      const b = (await (await f.frameElement()).boundingBox())!;
      // The frames on these pages have a 1 px border.
      dx = b.x + 1;
      dy = b.y + 1;
    }
    for (const n of info.notes) out.push({ x: n.box.x + n.box.w / 2 + dx, y: n.box.y + n.box.h / 2 + dy });
  }
  return out;
}

/** The note drawn over a box, if one is. */
const over = (pts: Pt[], b: { x: number; y: number; w: number; h: number }): Pt | undefined =>
  pts.find((p) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h);

/** How many notes the top page draws over a frame, at any depth. */
async function overFrame(page: Page, id: string): Promise<number> {
  const b = await boxOfFrame(page, id);
  return (await drawn(page)).filter((p) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h)
    .length;
}

/** Notes held by the box of the frame element with this id: ink over a frame is the page's. */
const onBox = (n: InkNote, id: string): boolean => (n.anchor as { path?: { id?: string } }).path?.id === id;

/** Every frame's stub has run. */
async function ready(page: Page): Promise<void> {
  await stubDone(page);
  await page.waitForTimeout(600);
}

const bars = (page: Page) => inLayer(page, (r) => r.querySelectorAll('.iu').length).then((n) => n ?? 0);

const setDraw = (ext: Page, tab: number, on: boolean) =>
  ext.evaluate(([t, o]) => chrome.tabs.sendMessage(t as number, { ink: 'draw', on: o }, { frameId: 0 }), [
    tab,
    on,
  ] as const);

/** The frames of kinds.html that run PageInk, and the frame inside the other origin's frame. */
const LIVE = ['blank', 'srcdoc', 'sandbox', 'sandboxsrc', 'blob', 'data', 'cross', 'inner'];

test('a pen stroke over every kind of frame writes, and is back in place after three reloads', async ({
  context,
  origin,
  ext,
}) => {
  test.setTimeout(180_000);
  const top = kindsUrl(origin, await silentUrl(ext));
  const page = await context.newPage();
  await page.goto(top);
  await ready(page);
  const tab = await tabId(ext, `${origin.a}/kinds.html*`);

  // A pen, with Draw off, in every frame that runs PageInk.
  for (const [i, id] of LIVE.entries()) {
    const b = await boxOfFrame(page, id);
    await stroke(page, scribble({ x: b.x + b.w / 2, y: b.y + b.h / 2 }));
    await expect.poll(async () => (await notesOf(ext, top)).length, { message: id }).toBe(i + 1);
  }
  // The frame no extension gets into: covered once Draw is on, so a pen and a mouse write there.
  await setDraw(ext, tab, true);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  const sb = await boxOfFrame(page, 'silent');
  await expect
    .poll(async () => {
      const n = (await notesOf(ext, top)).length;
      await stroke(page, scribble({ x: sb.x + sb.w / 2, y: sb.y + sb.h / 2 }));
      await page.waitForTimeout(400);
      return (await notesOf(ext, top)).length > n;
    })
    .toBe(true);
  const silentNote = (await notesOf(ext, top)).at(-1)!;
  // A note of the top page, held by the frame's box.
  expect(silentNote.anchor.frame).toBeUndefined();
  expect((silentNote.anchor as { box?: unknown }).box).toBeTruthy();
  await setDraw(ext, tab, false);
  const total = (await notesOf(ext, top)).length;
  expect(total).toBe(LIVE.length + 1);

  const where = async () => {
    const pts = await drawn(page);
    const out: Record<string, Pt | undefined> = {};
    for (const id of [...LIVE, 'silent']) out[id] = over(pts, await boxOfFrame(page, id));
    return out;
  };
  await expect
    .poll(async () => {
      const w = await where();
      return Object.keys(w).filter((k) => !w[k]);
    })
    .toEqual([]);
  const first = await where();

  for (let r = 0; r < 3; r++) {
    await page.reload();
    await ready(page);
    await expect
      .poll(
        async () => {
          const w = await where();
          return Object.keys(w).filter((k) => !w[k]);
        },
        { message: `reload ${r + 1}` },
      )
      .toEqual([]);
    const now = await where();
    for (const id of [...LIVE, 'silent']) {
      const a = first[id]!;
      const b = now[id]!;
      expect(Math.hypot(a.x - b.x, a.y - b.y), `${id} after reload ${r + 1}`).toBeLessThan(8);
    }
    expect(await bars(page)).toBeLessThanOrEqual(1);
  }
  expect((await notesOf(ext, top)).length).toBe(total);
});

test('the first pen stroke on a picture in a link writes, in a frame and on the top page, and drags nothing', async ({
  context,
  origin,
  ext,
}) => {
  for (const where of ['pic', 'toppic']) {
    // A new tab each time, so the stroke is the first: nothing of PageInk is loaded yet.
    const top = `${kindsUrl(origin)}&pic=1&w=${where}`;
    const page = await context.newPage();
    await page.addInitScript(() => {
      (window as { drags?: number }).drags = 0;
      // Last on the way, so a drag something stopped is not counted.
      addEventListener('dragstart', (e) => {
        if (!e.defaultPrevented) (window as { drags?: number }).drags!++;
      });
    });
    await page.goto(top);
    await ready(page);
    const b =
      where === 'pic'
        ? await boxOfFrame(page, 'pic')
        : await page
            .locator('#toppic')
            .boundingBox()
            .then((r) => ({ x: r!.x, y: r!.y, w: r!.width, h: r!.height }));
    // A slow machine: the stroke moves on while PageInk is still loading, as on a busy ad page.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 20 });
    await stroke(page, scribble({ x: b.x + b.w / 2, y: b.y + b.h / 2 }));
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    await expect.poll(async () => (await notesOf(ext, top)).length, { message: where }).toBe(1);
    // The page heard of no drag, in the frame or round it.
    for (const f of page.frames())
      expect(await f.evaluate(() => (window as { drags?: number }).drags ?? 0)).toBe(0);
    await page.close();
  }
});

test('a frame no extension gets into: a pen writes there with Draw off and Draw on, and a mouse, a wheel and a finger still reach it', async ({
  context,
  origin,
  ext,
}) => {
  const top = kindsUrl(origin, await silentUrl(ext));
  const page = await context.newPage();
  // The page's own count of the pointers it sees, in its own world.
  await page.addInitScript(() => {
    (window as { downs?: number }).downs = 0;
    addEventListener('pointerdown', () => (window as { downs?: number }).downs!++, true);
  });
  await page.goto(top);
  await ready(page);
  const tab = await tabId(ext, `${origin.a}/kinds.html*`);
  const sb = await boxOfFrame(page, 'silent');
  const c = { x: sb.x + sb.w / 2, y: sb.y + sb.h / 2 };
  const silent = await frameById(page, 'silent');
  // What reaches the page in the frame, counted in its own world.
  await silent.evaluate(() => {
    const w = window as unknown as { seen: Record<string, number> };
    w.seen = {};
    for (const t of ['mousemove', 'click', 'wheel', 'pointerdown'])
      addEventListener(
        t,
        (e) => {
          const k = e.type === 'pointerdown' ? `down-${(e as PointerEvent).pointerType}` : e.type;
          w.seen[k] = (w.seen[k] ?? 0) + 1;
        },
        true,
      );
  });
  const seen = () =>
    silent.evaluate(() => ({ ...(window as unknown as { seen: Record<string, number> }).seen }));

  // Draw off. A pen on the page's own words: a pen is seen, and the frame gets a light cover.
  const intro = (await page.locator('#intro').boundingBox())!;
  await stroke(page, scribble({ x: intro.x + 200, y: intro.y + intro.height / 2 }));
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  // A pen over the frame is the page's: it writes there too. The light cover is up for a pen seen in
  // the last second: here a pen that hovers over the page on its way.
  await expect
    .poll(async () => {
      await hover(page, { x: intro.x + 200, y: intro.y + intro.height / 2 });
      await stroke(page, scribble(c));
      await page.waitForTimeout(300);
      return (await notesOf(ext, top)).length;
    })
    .toBe(2);
  expect((await seen())['down-pen'] ?? 0).toBe(0);

  // A mouse: the cover steps aside at its first move, and the click and the wheel reach the frame.
  const downs = await page.evaluate(() => (window as { downs?: number }).downs!);
  await page.mouse.move(c.x - 30, c.y);
  await page.mouse.move(c.x, c.y, { steps: 3 });
  await page.mouse.click(c.x, c.y);
  await page.mouse.wheel(0, 40);
  await expect.poll(async () => (await seen()).click ?? 0).toBe(1);
  await expect.poll(async () => (await seen()).wheel ?? 0).toBeGreaterThan(0);
  expect(await page.evaluate(() => (window as { downs?: number }).downs)).toBe(downs);
  // A finger tap reaches the frame too while the cover is aside.
  await touch(page, [[c]]);
  await expect.poll(async () => (await seen())['down-touch'] ?? 0).toBe(1);
  // Its click too.
  await expect.poll(async () => (await seen()).click ?? 0).toBe(2);
  expect((await notesOf(ext, top)).length).toBe(2);

  // Draw on: the cover takes the mouse too.
  await setDraw(ext, tab, true);
  await expect
    .poll(async () => {
      await stroke(page, scribble({ x: c.x, y: c.y + 20 }), { kind: 'mouse' });
      await page.waitForTimeout(300);
      return (await notesOf(ext, top)).length;
    })
    .toBe(3);
  // Draw off: back to a light cover, down until a pen is seen on the page again.
  await setDraw(ext, tab, false);
  // A mouse that moves steps the cover aside at once.
  await page.mouse.move(c.x - 10, c.y, { steps: 2 });
  await page.mouse.click(c.x, c.y);
  await expect.poll(async () => (await seen()).click ?? 0).toBe(3);
  await stroke(page, scribble({ x: intro.x + 300, y: intro.y + intro.height / 2 }));
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(4);
  await expect
    .poll(async () => {
      await hover(page, { x: intro.x + 200, y: intro.y + intro.height / 2 });
      await stroke(page, scribble({ x: c.x, y: c.y - 20 }));
      await page.waitForTimeout(300);
      return (await notesOf(ext, top)).length;
    })
    .toBe(5);
});

test('a frame no extension gets into, Draw off: a pen long unseen loses at most its first stroke there, and a finger its first tap never', async ({
  context,
  origin,
  ext,
}) => {
  const top = kindsUrl(origin, await silentUrl(ext));
  const page = await context.newPage();
  await page.goto(top);
  await ready(page);
  const sb = await boxOfFrame(page, 'silent');
  const c = { x: sb.x + sb.w / 2, y: sb.y + sb.h / 2 };
  const silent = await frameById(page, 'silent');
  await silent.evaluate(() => {
    const w = window as unknown as { downs: Record<string, number> };
    w.downs = {};
    addEventListener('pointerdown', (e) => {
      w.downs[e.pointerType] = (w.downs[e.pointerType] ?? 0) + 1;
    });
  });
  const downs = () =>
    silent.evaluate(() => ({ ...(window as unknown as { downs: Record<string, number> }).downs }));
  const up = () =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('ink-layer')].some((e) => e.style.pointerEvents === 'auto'),
    );
  const count = async () => (await notesOf(ext, top)).length;
  const cdp = await context.newCDPSession(page);
  const pen = (type: string, p: Pt, buttons: number) =>
    cdp.send('Input.dispatchMouseEvent', {
      type,
      ...p,
      pointerType: 'pen',
      button: buttons || type !== 'mouseMoved' ? 'left' : 'none',
      buttons,
      clickCount: 1,
      force: buttons ? 0.5 : 0,
    } as never);
  // Down, moves and up, with no hover before.
  const cold = async (at: Pt) => {
    const pts = scribble(at);
    await pen('mousePressed', pts[0]!, 1);
    for (const p of pts.slice(1)) await pen('mouseMoved', p, 1);
    await pen('mouseReleased', pts.at(-1)!, 0);
  };
  // The pen goes away over the page's corner and is not heard for more than a second.
  const away = async () => {
    await pen('mouseMoved', { x: 5, y: 5 }, 0);
    await page.waitForTimeout(1500);
    expect(await up()).toBe(false);
  };
  const onWords = async (dx: number) => {
    const intro = (await page.locator('#intro').boundingBox())!;
    const n = await count();
    await stroke(page, scribble({ x: intro.x + dx, y: intro.y + intro.height / 2 }));
    await expect.poll(count).toBe(n + 1);
  };

  // Draw off. A pen on the page's words: the frame gets a light cover, up for that pen.
  await onWords(200);
  await away();

  // A pen that lands on the frame with no hover, long after it was last heard: Chrome gives that
  // stroke to the frame and tells the page only that the frame took the focus. The cover comes up and
  // stays up, so every stroke after it is the page's, however long the pen waits.
  await cold({ x: c.x, y: c.y + 20 });
  await expect.poll(async () => (await downs()).pen ?? 0).toBe(1);
  await expect.poll(up, { message: 'up after the first cold stroke' }).toBe(true);
  await page.waitForTimeout(1500);
  expect(await up()).toBe(true);
  let n = await count();
  await cold({ x: c.x, y: c.y - 20 });
  await expect.poll(count, { message: 'the stroke after' }).toBe(n + 1);
  await page.waitForTimeout(3200);
  await cold({ x: c.x, y: c.y });
  await expect.poll(count, { message: 'a stroke long after' }).toBe(n + 2);
  expect((await downs()).pen ?? 0).toBe(1);

  // A finger: the cover takes its first tap and steps aside, and the next tap reaches the frame.
  await touch(page, [[c]]);
  await expect.poll(up).toBe(false);
  await touch(page, [[c]]);
  await expect.poll(async () => (await downs()).touch ?? 0).toBe(1);

  // A finger a second after the pen: its first tap reaches the frame. The frame took the focus while
  // the pen was the last pointer heard, so the cover comes up as for a pen and takes the next tap.
  await onWords(300);
  await away();
  await touch(page, [[c]]);
  await expect.poll(async () => (await downs()).touch ?? 0).toBe(2);
  await expect.poll(up).toBe(true);
  n = await count();
  await touch(page, [[c]]);
  await expect.poll(up).toBe(false);
  expect((await downs()).touch).toBe(2);
  expect(await count()).toBe(n);
  await cdp.detach();
});

test('Draw on loads nothing in frames; the first stroke in a frame loads that frame only', async ({
  context,
  origin,
  ext,
}) => {
  const top = kindsUrl(origin);
  const page = await context.newPage();
  await page.goto(top);
  await ready(page);
  const tab = await tabId(ext, `${origin.a}/kinds.html*`);
  const started = async () => {
    const out: string[] = [];
    for (const f of page.frames()) {
      if (f === page.mainFrame()) continue;
      const on = await f
        .evaluate(() => performance.getEntriesByName('ink:view-start').length > 0)
        .catch(() => false);
      if (on) out.push((await (await f.frameElement()).getAttribute('id')) ?? '?');
    }
    return out.sort();
  };
  await setDraw(ext, tab, true);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  await page.waitForTimeout(1500);
  expect(await started()).toEqual([]);
  // A mouse in a frame that never loaded: the stroke is kept while the frame loads, and drawn.
  // The frame of the other origin: no other frame has its address.
  const b = await boxOfFrame(page, 'cross');
  await stroke(page, scribble({ x: b.x + b.w / 2, y: b.y + b.h / 2 }), { kind: 'mouse' });
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  await expect.poll(() => overFrame(page, 'cross')).toBe(1);
  expect(await started()).toEqual(['cross']);
  // The note is the page's, drawn by the top page: on a new load no frame loads anything for it.
  await page.reload();
  await ready(page);
  await expect.poll(() => overFrame(page, 'cross')).toBe(1);
  await page.waitForTimeout(800);
  expect(await started()).toEqual([]);
});

test('the first pen strokes in frames before the top page has its bar are kept, drawn and undone in order', async ({
  context,
  origin,
  ext,
}) => {
  const top = kindsUrl(origin);
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  // At once, before anything of PageInk loaded anywhere: two strokes in two frames, close together.
  const a = await boxOfFrame(page, 'cross');
  const b = await boxOfFrame(page, 'blob');
  await stroke(page, scribble({ x: a.x + a.w / 2, y: a.y + a.h / 2 }));
  await stroke(page, scribble({ x: b.x + b.w / 2, y: b.y + b.h / 2 }));
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(2);
  await expect.poll(() => overFrame(page, 'cross')).toBe(1);
  await expect.poll(() => overFrame(page, 'blob')).toBe(1);
  // The bar came up in the top page, and Undo takes them back last first.
  await expect.poll(() => bars(page)).toBe(1);
  await barClick(page, 'Undo');
  await expect.poll(() => overFrame(page, 'blob')).toBe(0);
  expect(await overFrame(page, 'cross')).toBe(1);
  await barClick(page, 'Undo');
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(0);
});

test('Join, Split, Delete and Done on the bar act on a selection in a frame, and undo in order', async ({
  context,
  origin,
  ext,
}) => {
  const top = kindsUrl(origin);
  const page = await context.newPage();
  await page.goto(top);
  await ready(page);
  const tab = await tabId(ext, `${origin.a}/kinds.html*`);
  await setDraw(ext, tab, true);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  const fb = await boxOfFrame(page, 'cross');
  const mouse = { kind: 'mouse' as const };
  // Two notes over the frame, written apart in time.
  await stroke(page, line({ x: fb.x + 40, y: fb.y + 40 }, { x: fb.x + 110, y: fb.y + 60 }), mouse);
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  await page.waitForTimeout(1700);
  await stroke(page, line({ x: fb.x + 160, y: fb.y + 90 }, { x: fb.x + 240, y: fb.y + 110 }), mouse);
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(2);
  // A note in the top page, last of all.
  const t = (await page.locator('#outro').boundingBox())!;
  await stroke(page, ring({ x: t.x + 120, y: t.y + t.height / 2 }, 60, 14), mouse);
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(3);

  // Lasso round both frame notes: the bar offers Join.
  await barClick(page, 'Lasso');
  await page.waitForTimeout(300);
  await stroke(page, ring({ x: fb.x + 140, y: fb.y + 75 }, 130, 65, 40), mouse);
  const selShown = () =>
    inLayer(page, (r) => {
      const s = r.querySelector<HTMLElement>('.iu .sel');
      return !!s && !s.hidden;
    });
  await expect.poll(selShown).toBe(true);
  await barClick(page, 'Join');
  await expect.poll(async () => (await notesOf(ext, top)).filter((n) => onBox(n, 'cross')).length).toBe(1);
  await expect.poll(() => overFrame(page, 'cross')).toBe(1);
  // Undo takes the join back first, as the last change.
  await barClick(page, 'Undo');
  await expect.poll(async () => (await notesOf(ext, top)).filter((n) => onBox(n, 'cross')).length).toBe(2);
  expect((await notesOf(ext, top)).filter((n) => !onBox(n, 'cross'))).toHaveLength(1);
  // Select again and Delete.
  await stroke(page, ring({ x: fb.x + 140, y: fb.y + 75 }, 130, 65, 40), mouse);
  await expect.poll(selShown).toBe(true);
  await barClick(page, 'Delete');
  await expect.poll(async () => (await notesOf(ext, top)).filter((n) => onBox(n, 'cross')).length).toBe(0);
  await expect.poll(selShown).toBe(false);
  await barClick(page, 'Undo');
  await expect.poll(async () => (await notesOf(ext, top)).filter((n) => onBox(n, 'cross')).length).toBe(2);
  // Select one stroke of a joined note and Split it out.
  await stroke(page, ring({ x: fb.x + 140, y: fb.y + 75 }, 130, 65, 40), mouse);
  await expect.poll(selShown).toBe(true);
  await barClick(page, 'Join');
  await expect.poll(async () => (await notesOf(ext, top)).filter((n) => onBox(n, 'cross')).length).toBe(1);
  await stroke(page, ring({ x: fb.x + 200, y: fb.y + 100 }, 55, 25, 40), mouse);
  await expect.poll(selShown).toBe(true);
  await barClick(page, 'Split');
  await expect.poll(async () => (await notesOf(ext, top)).filter((n) => onBox(n, 'cross')).length).toBe(2);
  // Done ends it, in the frame too.
  await barClick(page, 'Done');
  await expect.poll(selShown).toBe(false);
  // A selection in the top page ends the frame's.
  await stroke(page, ring({ x: fb.x + 140, y: fb.y + 75 }, 130, 65, 40), mouse);
  await expect.poll(selShown).toBe(true);
  await stroke(page, ring({ x: t.x + 120, y: t.y + t.height / 2 }, 90, 30, 40), mouse);
  await expect.poll(selShown).toBe(true);
  await barClick(page, 'Delete');
  await expect.poll(async () => (await notesOf(ext, top)).filter((n) => !onBox(n, 'cross')).length).toBe(0);
  expect((await notesOf(ext, top)).filter((n) => onBox(n, 'cross'))).toHaveLength(2);
});

test('Undo, Redo, Escape and the tool keys work with the focus in a frame, and not in its text fields', async ({
  context,
  origin,
  ext,
}) => {
  const top = kindsUrl(origin);
  const page = await context.newPage();
  await page.goto(top);
  await ready(page);
  const tab = await tabId(ext, `${origin.a}/kinds.html*`);
  await setDraw(ext, tab, true);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  const fb = await boxOfFrame(page, 'cross');
  const cross = await frameById(page, 'cross');
  await stroke(page, line({ x: fb.x + 40, y: fb.y + 40 }, { x: fb.x + 140, y: fb.y + 70 }), {
    kind: 'mouse',
  });
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  // The focus in the frame.
  await cross.evaluate(() => {
    const i = document.createElement('input');
    i.id = 'field';
    document.body.append(i);
    document.body.tabIndex = -1;
    document.body.focus();
  });
  await expect.poll(() => cross.evaluate(() => document.hasFocus())).toBe(true);
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  await page.keyboard.press(`${mod}+z`);
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(0);
  await page.keyboard.press(`${mod}+Shift+z`);
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  // A tool's letter.
  await page.keyboard.press('h');
  await expect.poll(async () => (await layerInfo(page))?.bar?.tool).toBe('Highlighter');
  // In the frame's own text field the keys are the field's.
  await cross.focus('#field');
  await page.keyboard.press('e');
  await page.keyboard.press(`${mod}+z`);
  await page.waitForTimeout(500);
  expect(await cross.inputValue('#field')).toBe('');
  expect((await layerInfo(page))?.bar?.tool).toBe('Highlighter');
  expect((await notesOf(ext, top)).length).toBe(1);
  await cross.evaluate(() => document.body.focus());
  // Escape turns Draw off.
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(false);
});

test('strokes that start in a frame and leave it, or start outside and enter it, or cross two frames, are whole notes of the page, with Draw off and on', async ({
  context,
  origin,
  ext,
}) => {
  test.setTimeout(120_000);
  const top = kindsUrl(origin, await silentUrl(ext));
  const page = await context.newPage();
  await page.goto(top);
  await ready(page);
  const tab = await tabId(ext, `${origin.a}/kinds.html*`);
  // A pen on the page's words first: the frame no extension gets into is covered for a pen.
  const intro = (await page.locator('#intro').boundingBox())!;
  await stroke(page, scribble({ x: intro.x + 200, y: intro.y + intro.height / 2 }));
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  // A stroke in each frame first, so each has its tools. Strokes that cross an edge with nothing
  // loaded yet are in frame-reach.spec.ts.
  for (const id of ['cross', 'blank']) {
    const fb = await boxOfFrame(page, id);
    const was = (await notesOf(ext, top)).length;
    await stroke(page, scribble({ x: fb.x + 100, y: fb.y + 40 }));
    await expect.poll(async () => (await notesOf(ext, top)).length).toBe(was + 1);
  }
  await page.waitForTimeout(1600);
  const cases: { id: string; down: boolean }[] = [];
  for (const id of ['cross', 'blank', 'silent']) for (const down of [true, false]) cases.push({ id, down });
  for (const [draw, kind] of [
    [false, 'pen'],
    [true, 'mouse'],
  ] as const) {
    await setDraw(ext, tab, draw);
    await expect.poll(async () => !!(await layerInfo(page))?.bar?.draw).toBe(draw);
    for (const [i, { id, down }] of cases.entries()) {
      const b = await boxOfFrame(page, id);
      // Across the frame's bottom edge: from inside out, or from below in, each at its own place.
      // Under "blank" is the next frame, so that stroke crosses two frames.
      const x = b.x + 30 + (i + (draw ? cases.length : 0)) * 20;
      const a = { x, y: b.y + b.h - 50 };
      const z = { x, y: b.y + b.h + 50 };
      const n = (await notesOf(ext, top)).length;
      // A light cover is up for a pen seen in the last second: one that hovers on its way.
      if (kind === 'pen') await hover(page, { x: intro.x + 200, y: intro.y + intro.height / 2 });
      await stroke(page, down ? line(a, z) : line(z, a), { kind });
      const covers = (y0: number, y1: number) => async () =>
        (await layerInfo(page))?.notes.some(
          (o) =>
            o.box.x <= x + 4 &&
            o.box.x + o.box.w >= x - 4 &&
            o.box.y <= y0 + 8 &&
            o.box.y + o.box.h >= y1 - 8,
        ) ?? false;
      const edge = b.y + b.h;
      // Kept: as a note of its own, or joined to the note of the stroke before it.
      await expect.poll(async () => (await notesOf(ext, top)).length).toBeGreaterThanOrEqual(n);
      // Drawn whole: as one note, or as two strokes that meet at the frame's edge.
      await expect
        .poll(async () => (await covers(a.y, edge - 2)()) && (await covers(edge + 2, z.y)()), {
          message: `${id} ${down ? 'out of' : 'into'} the frame, ${kind}: drawn whole`,
        })
        .toBe(true);
    }
  }
  // Back after a reload, whole, with no note in the tray.
  const total = (await notesOf(ext, top)).length;
  await page.reload();
  await ready(page);
  await expect.poll(async () => (await layerInfo(page))?.notes.length ?? 0).toBe(total);
  const bar = (await layerInfo(page))?.bar;
  expect(!bar || bar.trayHidden || bar.tray === '' || bar.tray === '0').toBe(true);
});

test('the tool keys and Escape work in a frame the focus reached by Tab alone, which loads nothing else', async ({
  context,
  origin,
  ext,
}) => {
  const top = kindsUrl(origin);
  const page = await context.newPage();
  await page.goto(top);
  await ready(page);
  const tab = await tabId(ext, `${origin.a}/kinds.html*`);
  await setDraw(ext, tab, true);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  const cross = await frameById(page, 'cross');
  // A button in the frame, reached with Tab only: no click and no stroke there.
  await cross.evaluate(() => {
    const b = document.createElement('button');
    b.id = 'go';
    b.textContent = 'Go';
    document.body.append(b);
  });
  await page.locator('body').focus();
  let there = false;
  for (let i = 0; i < 40 && !there; i++) {
    await page.keyboard.press('Tab');
    there = await cross.evaluate(() => document.activeElement?.id === 'go').catch(() => false);
  }
  expect(there).toBe(true);
  // The keys load as the focus comes in: a letter pressed before they are there goes to the frame.
  await expect
    .poll(async () => {
      await page.keyboard.press('e');
      return (await layerInfo(page))?.bar?.tool;
    })
    .toBe('Eraser');
  await page.keyboard.press('p');
  await expect.poll(async () => (await layerInfo(page))?.bar?.tool).toBe('Pen, first colour');
  // The frame loaded no viewer: only the keys.
  expect(await cross.evaluate(() => performance.getEntriesByName('ink:view-start').length)).toBe(0);
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(false);
  // With Draw off a letter is the frame's again.
  await page.keyboard.press('e');
  await page.waitForTimeout(300);
  expect((await layerInfo(page))?.bar?.tool).toBe('Pen, first colour');
});

test('the tool keys work in a frame the focus reached by Tab before Draw turned on', async ({
  context,
  origin,
  ext,
}) => {
  const top = kindsUrl(origin);
  const page = await context.newPage();
  await page.goto(top);
  await ready(page);
  const tab = await tabId(ext, `${origin.a}/kinds.html*`);
  const cross = await frameById(page, 'cross');
  await cross.evaluate(() => {
    const b = document.createElement('button');
    b.id = 'go';
    b.textContent = 'Go';
    document.body.append(b);
  });
  await page.locator('body').focus();
  let there = false;
  for (let i = 0; i < 40 && !there; i++) {
    await page.keyboard.press('Tab');
    there = await cross.evaluate(() => document.activeElement?.id === 'go').catch(() => false);
  }
  expect(there).toBe(true);
  // Draw on with the focus still in the frame, as the keyboard shortcut turns it on.
  await setDraw(ext, tab, true);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  expect(await cross.evaluate(() => document.activeElement?.id)).toBe('go');
  await expect
    .poll(async () => {
      await page.keyboard.press('e');
      return (await layerInfo(page))?.bar?.tool;
    })
    .toBe('Eraser');
  expect(await cross.evaluate(() => performance.getEntriesByName('ink:view-start').length)).toBe(0);
});

test('notes an earlier version kept inside a frame: drawn by the top page over the frame or in its tray, never by the frame, and Clear page takes them', async ({
  context,
  origin,
  ext,
}) => {
  const top = kindsUrl(origin);
  const page = await context.newPage();
  await page.goto(top);
  await ready(page);
  const tab = await tabId(ext, `${origin.a}/kinds.html*`);
  await setDraw(ext, tab, true);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  // A real ink note to copy from: a ring, not a line, which would be a text mark.
  const t = (await page.locator('#outro').boundingBox())!;
  await stroke(page, ring({ x: t.x + 80, y: t.y + t.height / 2 }, 50, 14), { kind: 'mouse' });
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  await setDraw(ext, tab, false);
  const key = pageKeyOf(top);
  const rec = (await readStorage(ext, [key]))[key] as { notes: InkNote[] };
  const real = rec.notes[0]!;
  const fb = await boxOfFrame(page, 'cross');
  const at = { url: `${origin.b}/child.html`, path: { css: '', xpath: '(//iframe|//frame)[7]' } };
  const old = (id: string, box: boolean): InkNote => ({
    ...real,
    id,
    strokes: real.strokes.map((s, i) => ({ ...s, id: `${id}-s${i}` })),
    anchor: {
      ...real.anchor,
      frame: {
        ...at,
        ...(box
          ? {
              box: {
                n: 1,
                pre: '',
                post: '',
                path: { css: '#cross', id: 'cross', xpath: '/html[1]/body[1]/div[1]/iframe[7]' },
                up: [{ tag: 'iframe', id: 'cross', x: 0.3, y: 0.4, w: fb.w - 2, h: fb.h - 2 }],
              },
            }
          : {}),
      },
    },
  });
  // The real note goes (its tombstone), the two old ones come.
  await ext.evaluate(([k, r]) => chrome.storage.local.set({ [k as string]: r }), [
    key,
    {
      ...rec,
      notes: [old('old-box', true), old('old-nobox', false)],
      deleted: [...((rec as { deleted?: unknown[] }).deleted ?? []), { id: real.id, t: Date.now() }],
    },
  ] as const);
  await page.reload();
  await ready(page);
  // The one with the frame's box is drawn by the top page over the frame; the other waits in the
  // tray. The frame itself shows neither.
  await expect.poll(() => overFrame(page, 'cross')).toBe(1);
  await expect.poll(async () => (await layerInfo(page))?.badge?.text).toBe('1');
  expect((await layerInfo(await frameById(page, 'cross')))?.notes.length ?? 0).toBe(0);
  await setDraw(ext, tab, true);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  await barClick(page, 'More');
  await barClick(page, 'Clear page');
  await barClick(page, 'Remove');
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(0);
  await expect.poll(() => overFrame(page, 'cross')).toBe(0);
});
