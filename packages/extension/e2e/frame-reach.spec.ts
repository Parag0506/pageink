/**
 * A stroke writes over every frame, every time, and the reader can still use the frames. A stroke
 * that crosses a frame's edge arrives on the top page whole, at the points the pen went through,
 * the very first time, with nothing of PageInk loaded yet. A finger tap right after the pen reaches
 * a frame no extension gets into. A reader who is not writing drags links, pictures, text and
 * sliders as before.
 */
import type { Frame, Page } from '@playwright/test';
import { pageKeyOf } from 'pageink-core/hash';
import {
  expect,
  type InkNote,
  inLayer,
  line,
  type Pt,
  readStorage,
  stroke,
  stubDone,
  tabId,
  test,
  touch,
} from './fixtures';

test.use({ build: 'bench' });

const silentUrl = (ext: Page): Promise<string> => ext.evaluate(() => chrome.runtime.getURL('pdf.html'));

const kindsUrl = (o: { a: string; b: string }, more = '') =>
  `${o.a}/kinds.html?b=${encodeURIComponent(o.b)}${more}`;

const notesOf = async (ext: Page, top: string): Promise<InkNote[]> => {
  const key = pageKeyOf(top);
  return ((await readStorage(ext, [key]))[key] as { notes: InkNote[] } | undefined)?.notes ?? [];
};

async function frameById(page: Page, id: string): Promise<Frame> {
  for (const f of page.frames()) {
    if (f === page.mainFrame()) continue;
    const el = await f.frameElement().catch(() => null);
    if ((await el?.getAttribute('id')) === id) return f;
  }
  throw new Error(`no frame #${id}`);
}

async function boxOfFrame(page: Page, id: string): Promise<{ x: number; y: number; w: number; h: number }> {
  const b = (await (await (await frameById(page, id)).frameElement()).boundingBox())!;
  return { x: b.x, y: b.y, w: b.width, h: b.height };
}

async function ready(page: Page): Promise<void> {
  await stubDone(page);
  await page.waitForTimeout(600);
}

/** Every point the top page draws, in its window's coordinates, a sample each 2 px along each stroke. */
const drawnPoints = async (page: Page): Promise<Pt[]> =>
  (await inLayer(page, (root) => {
    const out: { x: number; y: number }[] = [];
    for (const p of root.querySelectorAll<SVGPathElement>('path[data-stroke]')) {
      const m = p.getScreenCTM();
      if (!m) continue;
      const len = p.getTotalLength();
      for (let s = 0; s <= len; s += 2) {
        const q = p.getPointAtLength(s);
        out.push({ x: m.a * q.x + m.c * q.y + m.e, y: m.b * q.x + m.d * q.y + m.f });
      }
    }
    return out;
  })) ?? [];

/** The points sent that the top page draws nothing within `px` of. */
const missed = (sent: Pt[], drawn: Pt[], px = 6): Pt[] =>
  sent.filter((s) => !drawn.some((d) => Math.hypot(d.x - s.x, d.y - s.y) <= px));

const setDraw = (ext: Page, tab: number, on: boolean) =>
  ext.evaluate(([t, o]) => chrome.tabs.sendMessage(t as number, { ink: 'draw', on: o }, { frameId: 0 }), [
    tab,
    on,
  ] as const);

/**
 * How the page is when the stroke is made. cold: a fresh tab, nothing of PageInk loaded anywhere.
 * warm: the frame and the page have written once. draw: Draw on, with a mouse.
 */
type Mode = 'cold' | 'warm' | 'draw';

for (const mode of ['cold', 'warm', 'draw'] as Mode[])
  test(`a stroke that crosses a frame’s edge arrives whole at the points the pen went through (${mode})`, async ({
    context,
    origin,
    ext,
  }) => {
    test.setTimeout(240_000);
    // cross: a frame of another process. blank: a blank frame a script wrote, under which is the next
    // frame, so its stroke crosses two frames. inner: a blank frame inside a frame of another origin,
    // whose stroke leaves into that frame and on into the page. silent: a frame no extension gets
    // into, under its cover.
    const ids = ['cross', 'blank', 'inner', ...(mode === 'cold' ? [] : ['silent'])];
    const silent = await silentUrl(ext);
    const kind = mode === 'draw' ? 'mouse' : 'pen';
    let i = 0;
    for (const id of ids)
      for (const out of [true, false]) {
        // Each case in a tab of its own, so a cold stroke is the first.
        const top = kindsUrl(origin, `&n=${i++}&silent=${encodeURIComponent(silent)}`);
        const page = await context.newPage();
        await page.goto(top);
        await ready(page);
        const b = await boxOfFrame(page, id);
        const intro = (await page.locator('#intro').boundingBox())!;
        if (mode !== 'cold') {
          // A stroke on the page and one in the frame first.
          await stroke(
            page,
            line({ x: intro.x + 100, y: intro.y + 10 }, { x: intro.x + 200, y: intro.y + 14 }),
          );
          await stroke(page, line({ x: b.x + 150, y: b.y + 20 }, { x: b.x + 200, y: b.y + 30 }));
          await page.waitForTimeout(2500);
          if (mode === 'draw') {
            await setDraw(ext, await tabId(ext, `${origin.a}/kinds.html*`), true);
            await page.waitForTimeout(1200);
          }
        }
        const n0 = (await notesOf(ext, top)).length;
        const x = b.x + 60;
        const inside = { x, y: b.y + b.h - 40 };
        // Out through the bottom of the frame, and for "inner" on through the bottom of its outer frame.
        const outside = {
          x: x + 40,
          y: id === 'inner' ? (await boxOfFrame(page, 'nest')).y + 190 : b.y + b.h + 60,
        };
        const pts = out ? line(inside, outside) : line(outside, inside);
        // A light cover takes a pen seen on the page in the last second: the pen comes from the page.
        if (id === 'silent' && kind === 'pen')
          await stroke(
            page,
            line({ x: intro.x + 300, y: intro.y + 10 }, { x: intro.x + 360, y: intro.y + 14 }),
          );
        await stroke(page, pts, { kind });
        const where = `${mode} ${kind}: ${id}, ${out ? 'out of' : 'into'} the frame`;
        await expect
          .poll(async () => missed(pts, await drawnPoints(page)).length, { message: `${where}: drawn whole` })
          .toBe(0);
        await expect
          .poll(async () => (await notesOf(ext, top)).length, { message: where })
          .toBeGreaterThan(n0);
        // Back whole after a reload.
        await page.waitForTimeout(1500);
        await page.reload();
        await ready(page);
        await expect
          .poll(async () => missed(pts, await drawnPoints(page)).length, { message: `${where}: back whole` })
          .toBe(0);
        await page.close();
      }
  });

test('a finger tap right after the pen reaches a frame no extension gets into, the first time', async ({
  context,
  origin,
  ext,
}) => {
  const top = kindsUrl(origin, `&silent=${encodeURIComponent(await silentUrl(ext))}`);
  const page = await context.newPage();
  await page.goto(top);
  await ready(page);
  const sb = await boxOfFrame(page, 'silent');
  const c = { x: sb.x + sb.w / 2, y: sb.y + sb.h / 2 };
  const silent = await frameById(page, 'silent');
  await silent.evaluate(() => {
    const w = window as unknown as { seen: Record<string, number> };
    w.seen = {};
    for (const t of ['click', 'pointerdown'])
      addEventListener(
        t,
        (e) => {
          const k = `${e.type}-${(e as PointerEvent).pointerType ?? ''}`;
          w.seen[k] = (w.seen[k] ?? 0) + 1;
        },
        true,
      );
  });
  const seen = () =>
    silent.evaluate(() => ({ ...(window as unknown as { seen: Record<string, number> }).seen }));
  // A pen writes on the page, then over the frame: its light cover takes the pen.
  const intro = (await page.locator('#intro').boundingBox())!;
  await stroke(page, line({ x: intro.x + 100, y: intro.y + 10 }, { x: intro.x + 220, y: intro.y + 14 }));
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  await expect
    .poll(async () => {
      await stroke(page, line({ x: sb.x - 30, y: c.y }, { x: c.x, y: c.y + 10 }));
      await page.waitForTimeout(300);
      return (await notesOf(ext, top)).length;
    })
    .toBeGreaterThan(1);
  expect((await seen())['pointerdown-pen'] ?? 0).toBe(0);
  // The reader puts the pen down and taps the frame with a finger: the first tap reaches it.
  await page.waitForTimeout(1100);
  await touch(page, [[c]]);
  await expect.poll(async () => (await seen())['pointerdown-touch'] ?? 0).toBe(1);
  await expect.poll(async () => (await seen())['click-touch'] ?? (await seen())['click-'] ?? 0).toBe(1);
});

test('a reader who is not writing drags links, pictures, text and sliders, on the page and in a frame, before and after the pen wrote', async ({
  context,
  origin,
  ext,
}) => {
  // Its query in sorted order, as the page's record is kept under.
  const top = kindsUrl(origin, '&ctl=1&pic=1');
  const page = await context.newPage();
  await page.addInitScript(() => {
    (window as { drags?: number }).drags = 0;
    addEventListener('dragstart', (e) => {
      if (!e.defaultPrevented) (window as { drags?: number }).drags!++;
    });
  });
  await page.goto(top);
  await ready(page);
  const pic = await frameById(page, 'pic');
  // The frame's script wrote its page with document.open(), which took its listeners off.
  await pic.evaluate(() => {
    (window as { drags?: number }).drags = 0;
    addEventListener('dragstart', (e) => {
      if (!e.defaultPrevented) (window as { drags?: number }).drags!++;
    });
  });
  const drags = async () =>
    [
      await page.evaluate(() => (window as { drags?: number }).drags ?? 0),
      await pic.evaluate(() => (window as { drags?: number }).drags ?? 0),
    ] as const;
  const mouseDrag = async (a: Pt, z: Pt) => {
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(z.x, z.y, { steps: 8 });
    await page.mouse.up();
  };
  const tp = (await page.locator('#toppic').boundingBox())!;
  const fb = await boxOfFrame(page, 'pic');
  const rng = page.locator('#rng');
  const rb = (await rng.boundingBox())!;
  const intro = (await page.locator('#intro').boundingBox())!;
  for (const when of ['before', 'after'] as const) {
    const [p0, f0] = await drags();
    // A link's picture on the page and in a frame: the browser starts its drag.
    await mouseDrag({ x: tp.x + 50, y: tp.y + 50 }, { x: tp.x + 150, y: tp.y + 80 });
    await expect
      .poll(async () => (await drags())[0], { message: `${when}: the page's picture` })
      .toBe(p0 + 1);
    await page.keyboard.press('Escape');
    await mouseDrag({ x: fb.x + 50, y: fb.y + 50 }, { x: fb.x + 150, y: fb.y + 80 });
    await expect
      .poll(async () => (await drags())[1], { message: `${when}: the frame's picture` })
      .toBe(f0 + 1);
    await page.keyboard.press('Escape');
    // Text: a mouse drag selects it.
    await page.evaluate(() => getSelection()?.removeAllRanges());
    await mouseDrag(
      { x: intro.x + 4, y: intro.y + intro.height / 2 },
      { x: intro.x + 200, y: intro.y + intro.height / 2 },
    );
    expect(
      (await page.evaluate(() => getSelection()?.toString() ?? '')).length,
      `${when}: text`,
    ).toBeGreaterThan(10);
    // A slider: a mouse moves it, and a finger too.
    await rng.evaluate((r: HTMLInputElement) => {
      r.value = '0';
    });
    await mouseDrag(
      { x: rb.x + 4, y: rb.y + rb.height / 2 },
      { x: rb.x + rb.width * 0.7, y: rb.y + rb.height / 2 },
    );
    expect(Number(await rng.inputValue()), `${when}: slider by mouse`).toBeGreaterThan(40);
    await rng.evaluate((r: HTMLInputElement) => {
      r.value = '0';
    });
    await touch(page, [
      line({ x: rb.x + 4, y: rb.y + rb.height / 2 }, { x: rb.x + rb.width * 0.7, y: rb.y + rb.height / 2 }),
    ]);
    expect(Number(await rng.inputValue()), `${when}: slider by finger`).toBeGreaterThan(40);
    if (when === 'before') {
      // Nothing of PageInk loaded for any of it.
      expect(await page.evaluate(() => performance.getEntriesByName('ink:inject').length)).toBe(0);
      // The pen writes once, so the tools are in.
      await page.evaluate(() => getSelection()?.removeAllRanges());
      await stroke(page, [
        ...line({ x: intro.x + 300, y: intro.y + 4 }, { x: intro.x + 340, y: intro.y + 30 }),
        ...line({ x: intro.x + 340, y: intro.y + 30 }, { x: intro.x + 380, y: intro.y + 4 }),
      ]);
      await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
      await page.waitForTimeout(1200);
    }
  }
  // None of it wrote.
  expect((await notesOf(ext, top)).length).toBe(1);
});

const edgesUrl = (o: { a: string; b: string }, more = '') =>
  `${o.a}/edges.html?b=${encodeURIComponent(o.b)}${more}`;

/** A zigzag inside a box, kept `inset` px from its sides. */
const zigzag = (b: { x: number; y: number; w: number; h: number }, inset = 8): Pt[] => {
  const x0 = b.x + inset;
  const x1 = b.x + b.w - inset;
  const y0 = b.y + inset;
  const y1 = b.y + b.h - inset;
  const xm = (x0 + x1) / 2;
  return [...line({ x: x0, y: y0 }, { x: xm, y: y1 }, 3), ...line({ x: xm, y: y1 }, { x: x1, y: y0 }, 3)];
};

/** The part of a frame's box that is on the screen (1000 by 800, as the fixtures open it). */
const visible = (b: { x: number; y: number; w: number; h: number }) => {
  const x = Math.max(b.x, 0);
  const y = Math.max(b.y, 0);
  return { x, y, w: Math.min(b.x + b.w, 1000) - x, h: Math.min(b.y + b.h, 800) - y };
};

test('the first stroke over a frame in an awkward place writes at the points the pen went through', async ({
  context,
  origin,
  ext,
}) => {
  test.setTimeout(240_000);
  // sticky: in a pinned bar, with the page scrolled under it. inscroll: in a box that scrolls, scrolled.
  // xf and zoomed: under a CSS transform and under zoom. under and over: two frames, one over the
  // other. rtl: in right-to-left words. off: partly off the left of the screen. small: 88 by 31.
  // deepest: three frames deep. player: a player and a map. late: added after the page loaded.
  for (const id of [
    'sticky',
    'inscroll',
    'xf',
    'zoomed',
    'under',
    'over',
    'rtl',
    'off',
    'small',
    'deepest',
    'player',
    'late',
  ]) {
    const top = edgesUrl(origin, `${id === 'late' ? '&late=400' : ''}&n=${id}`);
    const page = await context.newPage();
    await page.goto(top);
    await ready(page);
    if (id === 'late') await page.locator('#late').waitFor();
    if (id === 'sticky') await page.evaluate(() => scrollTo(0, 300));
    if (id === 'inscroll') await page.evaluate(() => document.getElementById('scroller')!.scrollTo(0, 125));
    await page.waitForTimeout(300);
    let b = visible(await boxOfFrame(page, id));
    // Of the frame under another, the part the other leaves free: its left strip.
    if (id === 'under') b = { ...b, w: 55 };
    const pts = zigzag(b, id === 'small' ? 4 : 8);
    await stroke(page, pts);
    await expect
      .poll(async () => missed(pts, await drawnPoints(page)).length, {
        message: `${id}: drawn where the pen went`,
      })
      .toBe(0);
    await expect.poll(async () => (await notesOf(ext, top)).length, { message: `${id}: kept` }).toBe(1);
    await page.close();
  }
});

test('a tracking pixel is never touched: no cover, nothing loaded, with Draw off or on', async ({
  context,
  origin,
  ext,
}) => {
  const top = edgesUrl(origin);
  const page = await context.newPage();
  await page.goto(top);
  await ready(page);
  const words = (await page.locator('#words').boundingBox())!;
  await stroke(page, zigzag({ x: words.x, y: words.y - 10, w: 200, h: 40 }));
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  await setDraw(ext, await tabId(ext, `${origin.a}/edges.html*`), true);
  await page.waitForTimeout(1500);
  const pixel = await frameById(page, 'pixel');
  expect(await pixel.evaluate(() => performance.getEntriesByName('ink:inject').length)).toBe(0);
  // No cover over it: only the layer is PageInk's on the page.
  const covers = await page.evaluate(
    () =>
      [...document.querySelectorAll<HTMLElement>('ink-layer')].filter((c) => c.style.position === 'fixed')
        .length,
  );
  expect(covers).toBe(0);
});

test('a player and a map in a frame: a mouse and a finger play, pause, pan and hover as without PageInk, before and after the pen wrote', async ({
  context,
  origin,
  ext,
}) => {
  const top = edgesUrl(origin);
  const page = await context.newPage();
  await page.goto(top);
  await ready(page);
  const player = await frameById(page, 'player');
  const seen = () =>
    player.evaluate(() => ({ ...(window as unknown as { seen: Record<string, number> }).seen }));
  for (const when of ['before', 'after'] as const) {
    // Looked up each time: the page may have moved when the bar came up.
    const fb = await boxOfFrame(page, 'player');
    const play = { x: fb.x + 50, y: fb.y + 30 };
    const hov = { x: fb.x + 50, y: fb.y + 80 };
    const map = { x: fb.x + 200, y: fb.y + 75 };
    const words = (await page.locator('#words').boundingBox())!;
    const s0 = await seen();
    await page.mouse.move(hov.x, hov.y, { steps: 3 });
    await page.mouse.click(play.x, play.y);
    await expect
      .poll(async () => (await seen()).plays, { message: `${when}: mouse plays` })
      .toBe(s0.plays! + 1);
    expect((await seen()).hovers, `${when}: mouse hovers`).toBeGreaterThan(s0.hovers!);
    await touch(page, [[play]]);
    await expect
      .poll(async () => (await seen()).plays, { message: `${when}: finger pauses` })
      .toBe(s0.plays! + 2);
    await page.mouse.move(map.x, map.y);
    await page.mouse.down();
    await page.mouse.move(map.x - 60, map.y - 30, { steps: 6 });
    await page.mouse.up();
    const p1 = (await seen()).pan!;
    expect(p1, `${when}: mouse pans`).toBeGreaterThan(s0.pan! + 40);
    await touch(page, [line(map, { x: map.x + 50, y: map.y + 30 })]);
    await expect
      .poll(async () => (await seen()).pan!, { message: `${when}: finger pans` })
      .toBeGreaterThan(p1 + 30);
    if (when === 'before') {
      await stroke(page, zigzag({ x: words.x, y: words.y - 10, w: 200, h: 40 }));
      await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
    }
  }
  // None of it wrote.
  expect((await notesOf(ext, top)).length).toBe(1);
});
test('with Draw on, frames added, rewritten, moved and resized afterwards take a stroke where the pen goes', async ({
  context,
  origin,
  ext,
}) => {
  test.setTimeout(120_000);
  const silent = await silentUrl(ext);
  const top = edgesUrl(origin, `&late=2500&silent=${encodeURIComponent(silent)}&silentlate=2500`);
  const page = await context.newPage();
  await page.goto(top);
  await ready(page);
  const words = (await page.locator('#words').boundingBox())!;
  await stroke(page, zigzag({ x: words.x, y: words.y - 10, w: 200, h: 40 }));
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  await setDraw(ext, await tabId(ext, `${origin.a}/edges.html*`), true);
  // Both frames come after Draw is on: one PageInk enters, and one it cannot, which gets a cover.
  await page.locator('#late').waitFor();
  await page.locator('#silent').waitFor();
  await page.waitForTimeout(1500);
  let n = 1;
  const write = async (id: string, what: string) => {
    const pts = zigzag(visible(await boxOfFrame(page, id)));
    await stroke(page, pts, { kind: 'mouse' });
    n++;
    await expect
      .poll(async () => missed(pts, await drawnPoints(page)).length, {
        message: `${what}: drawn where the mouse went`,
      })
      .toBe(0);
    await expect
      .poll(async () => (await notesOf(ext, top)).length, { message: `${what}: kept` })
      .toBeGreaterThanOrEqual(n - 1);
  };
  await write('late', 'a frame added after Draw on');
  await write('silent', 'a frame no extension gets into, added after Draw on');
  // The silent frame moves and grows: its cover follows.
  await page.evaluate(() => {
    const w = document.getElementById('silentwrap')!;
    w.style.left = '150px';
    w.style.top = '600px';
    const f = document.getElementById('silent')!;
    f.style.width = '260px';
    f.style.height = '90px';
  });
  await page.waitForTimeout(800);
  await write('silent', 'a covered frame that moved and grew');
  // The blank frame in the scrolling box is written again with document.open().
  await page.evaluate(() => {
    const d = (document.getElementById('inscroll') as HTMLIFrameElement).contentDocument!;
    d.open();
    d.write('<!doctype html><body style="margin:6px;background:#eef"><p>Written again.</p></body>');
    d.close();
  });
  await page.waitForTimeout(300);
  await write('inscroll', 'a blank frame written again after Draw on');
});

// A blank frame in a box scrolled by 100 px, the stroke leaving through the box's bottom edge. While
// PageInk loaded, the text selection the stroke started dragged on and scrolled the box under the pen.
test('a first stroke that leaves a frame through the edge of the scrolling box that cuts it off arrives whole', async ({
  context,
  origin,
  ext,
}) => {
  const top = edgesUrl(origin, '&n=clip');
  const page = await context.newPage();
  await page.goto(top);
  await ready(page);
  // The box shows the frame's top 85 px; the rest is cut off below the box's edge.
  await page.evaluate(() => document.getElementById('scroller')!.scrollTo(0, 100));
  await page.waitForTimeout(300);
  const f = await boxOfFrame(page, 'inscroll');
  const box = (await page.locator('#scroller').boundingBox())!;
  const pts = line({ x: f.x + 40, y: f.y + 20 }, { x: f.x + 90, y: box.y + box.height + 40 });
  await stroke(page, pts);
  await expect
    .poll(async () => missed(pts, await drawnPoints(page)).length, { message: 'drawn whole' })
    .toBe(0);
  await expect.poll(async () => (await notesOf(ext, top)).length).toBeGreaterThan(0);
});
