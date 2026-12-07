/**
 * Notes written over live text: a clock that ticks digit by digit. The note stays on the clock
 * while it ticks, and after a reload it is drawn on the clock by itself: no moved note marker, no
 * tray entry, and the action badge counts it. The same inside a frame.
 */
import type { Frame, Page } from '@playwright/test';
import { pageKeyOf } from 'pageink-core/hash';
import {
  type Box,
  centre,
  expect,
  type InkNote,
  inkState,
  inLayer,
  layerInfo,
  readStorage,
  ring,
  stroke,
  stubDone,
  tabId,
  test,
} from './fixtures';

// stubDone() reads the stub's mark, which only the bench build has.
test.use({ build: 'bench' });

/** Longer than the viewer waits before a missing note shows as moved (SETTLE_MAX_MS) on a page that never goes quiet. */
const PAST_SETTLE_MS = 4_500;

type LiveNote = InkNote & { anchor: InkNote['anchor'] & { live?: { pre: string } } };

const notesOf = async (ext: Page, top: string): Promise<LiveNote[]> => {
  const key = pageKeyOf(top);
  return (((await readStorage(ext, [key]))[key] as { notes: LiveNote[] } | undefined)?.notes ?? []).slice();
};

const badgeOf = (ext: Page, tab: number) =>
  ext.evaluate((t) => chrome.action.getBadgeText({ tabId: t }), tab);

/** Notes drawn in a layer, moved note markers on its edge, and its moved notes badge. */
const shown = (target: Page | Frame) =>
  inLayer(target, (root) => {
    const ids = new Set<string>();
    for (const g of root.querySelectorAll<SVGGElement>('g[data-note]'))
      if (g.querySelector('path[data-stroke]')) ids.add(g.dataset.note ?? '');
    const b = root.querySelector<HTMLElement>('.badge');
    const badge = !!b && !b.hidden && getComputedStyle(b).display !== 'none';
    return { drawn: ids.size, moved: root.querySelectorAll('.mks .mk').length, badge };
  }).then((s) => s ?? { drawn: 0, moved: 0, badge: false });

const clockBox = async (target: Page | Frame): Promise<Box> =>
  target.evaluate(() => {
    const b = document.getElementById('clock')!.getBoundingClientRect();
    return { x: b.x, y: b.y, w: b.width, h: b.height };
  });

/** The note's ink lies on the clock: its centre inside the clock's box, give or take the ring. */
async function onClock(target: Page | Frame): Promise<boolean> {
  const n = (await layerInfo(target))?.notes[0]?.box;
  if (!n) return false;
  const c = await clockBox(target);
  const p = centre(n);
  return p.x > c.x - 12 && p.x < c.x + c.w + 12 && p.y > c.y - 12 && p.y < c.y + c.h + 12;
}

test('a note on a ticking clock is on the clock after a reload, with no marker and no tray entry', async ({
  context,
  origin,
  ext,
}) => {
  const top = `${origin.a}/clock.html`;
  const page = await context.newPage();
  await page.goto(top);
  await stubDone(page);
  const c = await clockBox(page);
  await stroke(page, ring(centre(c), c.w / 2 + 10, c.h / 2 + 6));
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  expect((await notesOf(ext, top))[0]!.anchor.type).toBe('text');
  // The clock ticks under the note: the note stays on it, and its words are saved as live.
  await expect.poll(async () => !!(await notesOf(ext, top))[0]!.anchor.live, { timeout: 10_000 }).toBe(true);
  expect((await notesOf(ext, top))[0]!.anchor.live!.pre).toContain('United States now:');
  expect(await onClock(page)).toBe(true);
  expect((await shown(page)).moved).toBe(0);
  const tab = await tabId(ext, `${origin.a}/clock.html*`);

  await page.reload();
  await expect.poll(async () => (await inkState(ext, tab))?.loaded).toBe(true);
  await expect.poll(() => onClock(page)).toBe(true);
  await expect.poll(() => badgeOf(ext, tab)).toBe('1');
  // Past the longest wait for a page that never goes quiet, it is still on the clock.
  await page.waitForTimeout(PAST_SETTLE_MS);
  expect(await shown(page)).toEqual({ drawn: 1, moved: 0, badge: false });
  expect(await onClock(page)).toBe(true);
  expect(await badgeOf(ext, tab)).toBe('1');
  expect((await inkState(ext, tab))?.notes).toBe(1);
});

test("ink over a ticking clock inside a frame is the page's, and is on the clock after a reload", async ({
  context,
  origin,
  ext,
}) => {
  const top = `${origin.a}/frames.html`;
  const page = await context.newPage();
  await page.goto(`${origin.a}/blank.html`);
  await page.evaluate(() => localStorage.setItem('frames', JSON.stringify([['clock', '/clock.html']])));
  await page.goto(top);
  const frameOf = async (): Promise<Frame> => {
    const f = await (await page.waitForSelector('#clock')).contentFrame();
    if (!f) throw new Error('no frame');
    await f.waitForLoadState();
    return f;
  };
  let f = await frameOf();
  await stubDone(f);
  const fb = (await page.locator('#clock').boundingBox())!;
  const c = await clockBox(f);
  // Frame content starts inside the border.
  await stroke(
    page,
    ring({ x: fb.x + 1 + c.x + c.w / 2, y: fb.y + 1 + c.y + c.h / 2 }, c.w / 2 + 10, c.h / 2 + 6),
  );
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  // A note of the page, on the frame's box: the frame's words are not the page's.
  expect((await notesOf(ext, top))[0]!.anchor.frame).toBeUndefined();
  const tab = await tabId(ext, `${origin.a}/frames.html*`);
  /** The top page's note is over the clock inside the frame. */
  const overClock = async (): Promise<boolean> => {
    const n = (await layerInfo(page))?.notes[0]?.box;
    if (!n) return false;
    const k = await clockBox(f);
    const p = centre(n);
    const x = p.x - fb.x - 1;
    const y = p.y - fb.y - 1;
    return x > k.x - 12 && x < k.x + k.w + 12 && y > k.y - 12 && y < k.y + k.h + 12;
  };
  await expect.poll(overClock).toBe(true);

  await page.reload();
  f = await frameOf();
  await expect.poll(overClock).toBe(true);
  await expect.poll(() => badgeOf(ext, tab)).toBe('1');
  await page.waitForTimeout(PAST_SETTLE_MS);
  expect(await shown(page)).toEqual({ drawn: 1, moved: 0, badge: false });
  expect(await shown(f)).toEqual({ drawn: 0, moved: 0, badge: false });
  expect(await overClock()).toBe(true);
  expect(await badgeOf(ext, tab)).toBe('1');
});

test('a note on a clock saved before its words were known as live keeps its place and shows in every read as the minute changes', async ({
  context,
  origin,
  ext,
}) => {
  // A build before this one saved it with no live part: a note written and left before the minute
  // changed. Its next load found it by its words, and by the live step once the minute changed:
  // the note jumped by a few pixels then. Now its words say a time of day, so the live step
  // places it from its first pass.
  const top = `${origin.a}/cityclock.html`;
  const page = await context.newPage();
  // The page's clock can be put forward, as the minutes pass.
  await page.addInitScript(() => {
    const D = Date;
    const w = window as unknown as { inkShift: number; Date: unknown };
    w.inkShift = Number(sessionStorage.getItem('shift') || 0);
    w.Date = class extends D {
      constructor(...a: []) {
        if (a.length) super(...a);
        else super(D.now() + w.inkShift);
      }
      static override now() {
        return D.now() + w.inkShift;
      }
    };
  });
  await page.goto(top);
  await stubDone(page);
  // A ring round the clock's words, not its block, which is as wide as the page.
  const c = await page.evaluate(() => {
    const r = document.createRange();
    r.selectNodeContents(document.getElementById('clock')!);
    const b = r.getBoundingClientRect();
    return { x: b.x, y: b.y, w: b.width, h: b.height };
  });
  await stroke(page, ring(centre(c), c.w / 2 + 10, c.h / 2 + 6));
  await expect.poll(async () => (await notesOf(ext, top)).length).toBe(1);
  await expect.poll(async () => !!(await notesOf(ext, top))[0]!.anchor.live, { timeout: 10_000 }).toBe(true);
  // Stored as the earlier build stored it. Three loads, the minute changing on each soon after the
  // note shows: an hour and a minute on, so both digits of the minutes change.
  const key = pageKeyOf(top);
  const rec = (await readStorage(ext, [key]))[key] as { notes: LiveNote[] };
  for (const n of rec.notes) delete n.anchor.live;
  // Each read: the note's box against the clock's block, which stays put while its words change.
  const reads: ({ x: number; y: number } | null)[] = [];
  const read = async () => {
    const n = (await layerInfo(page))?.notes[0]?.box;
    const k = await page.evaluate(() => {
      const b = document.getElementById('clock')!.getBoundingClientRect();
      return { x: b.x, y: b.y };
    });
    reads.push(n ? { x: n.x - k.x, y: n.y - k.y } : null);
    return !!n;
  };
  for (let load = 0; load < 3; load++) {
    await page.goto(`${origin.a}/blank.html`);
    await ext.evaluate((items) => chrome.storage.local.set(items), { [key]: rec });
    reads.length = 0;
    await page.goto(top, { waitUntil: 'commit' });
    const t0 = Date.now();
    while (!(await read().catch(() => false)) && Date.now() - t0 < 10_000);
    await page.evaluate(() => {
      (window as unknown as { inkShift: number }).inkShift += 61 * 60_000;
    });
    const end = Date.now() + 1500;
    while (Date.now() < end) await read();
    const i = reads.findIndex(Boolean);
    expect(i).toBeGreaterThanOrEqual(0);
    const shown = reads.slice(i);
    const at = shown.filter((r): r is { x: number; y: number } => !!r);
    const spread = (v: number[]) => Math.max(...v) - Math.min(...v);
    const got = {
      load,
      hidden: shown.length - at.length,
      dx: spread(at.map((r) => r.x)),
      dy: spread(at.map((r) => r.y)),
    };
    console.log(`clock note: ${JSON.stringify(got)} in ${shown.length} reads`);
    expect(got.hidden, JSON.stringify(got)).toBe(0);
    expect(Math.max(got.dx, got.dy), JSON.stringify(got)).toBeLessThanOrEqual(2);
  }
});
