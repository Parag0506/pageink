/**
 * Ad notes: a player that floats. On time.is and many news sites a video player pops out of its
 * slot when the slot scrolls out of view, floats in a corner of the screen, smaller, and goes back
 * when the slot shows again. The lab does it four ways (lab.js, float): the same element made
 * fixed (a), the player moved into a fixed box (b), a second player in a fixed box (c), and the
 * video frame made fixed (d), with and without a placeholder in the slot.
 *
 * The lab also floats the player flush across the top of the screen (e), as a sticky player on a
 * phone, beside a real bar: the sticky bar at the bottom, whose notes keep showing.
 *
 * V01 to V08, V14 and V15: the standard set, written on the players in their slots, stays at the slots while
 * they float, with the page as it scrolls, and is over the players again when they come back: the
 * six outcomes on every note, on a load that scrolls past the slots and back, and on a reload
 * already scrolled past them. V09 to V13 and V16 to V18: a note written with a pen on the floating
 * player keeps its place on the screen while it floats, is hidden while the player is in its slot,
 * and never goes to the tray. V19: a note written on the sticky bar while the player floats keeps
 * showing throughout. V20 and V21: one stroke from the floating player over the gap into the
 * sticky bar under it goes with the one that holds more of it. V24 and V25: a blue note on the
 * floating player and on the sticky bar, cut by the eraser that takes part of a stroke, is still
 * one note with the same owner, kept as V09 and V19. Cases: e2e/ad-notes/README.md.
 */
import type { Page } from '@playwright/test';
import { pageKeyOf } from 'pageink-core/hash';
import {
  type Action,
  barClick,
  boxOf,
  budget,
  cycle,
  type Dump,
  dump,
  expect,
  extPage,
  type FloatKind,
  labUrl,
  type NoteRef,
  notesOf,
  Outcomes,
  openLab,
  placesFrom,
  scribble,
  scrollNear,
  seededLab,
  setDraw,
  TOL_PX,
  test,
  trayShown,
  writeProbes,
} from './ad-notes-kit';
import { type InkNote, layerInfo, layerPoint, line, readStorage, seedStorage, stroke } from './fixtures';

/** The slot the lab floats a player from, for each kind. */
const slotOf = (k: FloatKind) => (k[0] === 'd' ? '#vidfig' : '#sp');
/** An element below the slot: scrolled near it, the slot is out of view. */
const pastOf = (k: FloatKind) => (k[0] === 'd' ? '#doc2head' : '#dochead');

/** Scroll by steps, as a reader does, so the page sees scroll events on the way. */
const scrollSteps = (to: (p: Page) => Promise<number>) => async (p: Page) => {
  const end = await to(p);
  const start = await p.evaluate(() => scrollY);
  for (let i = 1; i <= 4; i++) {
    await p.evaluate((y) => scrollTo(0, y), start + ((end - start) * i) / 4);
    await p.waitForTimeout(40);
  }
};
const yNear = (sel: string) => (p: Page) =>
  p.evaluate((s) => document.querySelector(s)!.getBoundingClientRect().top + scrollY - 160, sel);

/** Past the slot, further on, and back at the top, in one load. */
const there = (k: FloatKind): Action[] => [
  { at: 1500, run: scrollSteps(yNear(pastOf(k))) },
  { at: 3000, run: scrollSteps(async (p) => (await p.evaluate(() => scrollY)) + 300) },
  { at: 4500, run: scrollSteps(async () => 0) },
];

/** What the lab did and when: float and back, by its log. */
const floats = (p: Page) =>
  p.evaluate(() =>
    (window as unknown as { adlab: { log: { t: number; ev: string }[] } }).adlab.log.filter((l) =>
      /^(float|back)$/.test(l.ev),
    ),
  );

/** The standard set through a load that scrolls past the slot and back, and a reload while past it. */
async function slotRow(
  row: string,
  kind: FloatKind,
  f: {
    context: Parameters<typeof seededLab>[0];
    written: Parameters<typeof seededLab>[1];
    origin: Parameters<typeof seededLab>[2];
  },
) {
  const cfg = { float: { kind } };
  const { page, refs } = await seededLab(f.context, f.written, f.origin, cfg);
  const out = new Outcomes(row);
  const d = await cycle(page, { cfg, ms: 6000, actions: there(kind) });
  out.load('past the slot and back', d, refs, { mayClip: ['scroller'] });
  const ev = (await floats(page)).map((l) => l.ev).join(' ');
  if (ev !== 'float back') out.add('past the slot and back', `the lab did not float and come back: "${ev}"`);
  // A reload scrolled past the slot: the browser keeps the place, and the player floats at once.
  const r = await cycle(page, {
    cfg,
    ms: 4000,
    nav: async (p) => {
      await p.evaluate((y) => scrollTo(0, y), await yNear(pastOf(kind))(p));
      await p.waitForTimeout(200);
      await p.reload({ waitUntil: 'commit' });
    },
  });
  out.load('reload past the slot', r, refs, { mayClip: ['scroller'] });
  const ev2 = (await floats(page)).map((l) => l.ev).join(' ');
  if (ev2 !== 'float') out.add('reload past the slot', `the lab did not float at once: "${ev2}"`);
  out.check();
}

const SLOT: [string, FloatKind, string][] = [
  ['V01', 'a', 'the same element made fixed, a placeholder left in the slot'],
  ['V02', 'a-bare', 'the same element made fixed, no placeholder: the page below moves up'],
  ['V03', 'b', 'the player moved into a fixed box, a placeholder left in the slot'],
  ['V04', 'b-bare', 'the player moved into a fixed box, no placeholder'],
  ['V05', 'c', 'a second player in a fixed box while the first is hidden'],
  ['V06', 'c-paused', 'a second player in a fixed box while the first stays'],
  ['V07', 'd', 'the video frame made fixed, a placeholder left in the slot'],
  ['V08', 'd-bare', 'the video frame made fixed, no placeholder'],
  [
    'V14',
    'e',
    'the same element made fixed flush across the top of the screen, a placeholder left in the slot',
  ],
  ['V15', 'e-bare', 'the same element made fixed flush across the top of the screen, no placeholder'],
];
for (const [row, kind, what] of SLOT)
  test(`${row} a player floats: ${what}; the notes on it stay at the slot and are over it again when it comes back`, async ({
    context,
    written,
    origin,
  }) => {
    test.setTimeout(budget(150_000));
    await slotRow(row, kind, { context, written, origin });
  });

/**
 * The probe keeps a sample when something it reads changed, so a state holds until the next
 * sample. Per phase of the load (the player in its slot, or floating, by the lab's log), from
 * 300 ms after the switch, when the player and the note have switched, to the next switch: every
 * state the note was in, shown or not, and how far from its corner.
 */
function corner(d: Dump, ref: NoteRef, log: { t: number; ev: string }[], always?: boolean) {
  const out = { shownFloating: 0, floating: 0, shownBack: 0, back: 0, worst: 0 };
  const phases: { from: number; to: number; on: boolean }[] = [];
  let from = 0;
  let on = false;
  for (const l of log) {
    phases.push({ from, to: l.t, on });
    from = l.t;
    on = l.ev === 'float';
  }
  phases.push({ from, to: Number.POSITIVE_INFINITY, on });
  for (const ph of phases) {
    const t0 = ph.from + 300;
    if (t0 >= ph.to) continue;
    const before = d.samples.filter((s) => s.t <= t0).at(-1);
    const states = [...(before ? [before] : []), ...d.samples.filter((s) => s.t > t0 && s.t < ph.to)];
    for (const s of states) {
      const n = s.n[ref.id];
      const shown = !!n?.[4];
      if (!ph.on) {
        out.back++;
        if (shown) out.shownBack++;
        if (!always || !shown) continue;
      } else {
        out.floating++;
        if (!shown) continue;
        out.shownFloating++;
      }
      const lm = s.lm[ref.lm];
      if (lm)
        out.worst = Math.max(
          out.worst,
          Math.abs(n![0] - lm[0] - ref.rel[0]),
          Math.abs(n![1] - lm[1] - ref.rel[1]),
          Math.abs(n![2] - ref.size[0]),
          Math.abs(n![3] - ref.size[1]),
        );
    }
  }
  out.worst = Math.round(out.worst * 10) / 10;
  return out;
}

/**
 * A note written with a pen on the floating player (or, with `bar`, on the sticky bar's ad while
 * the player floats), then a load past the slot and back, a load at the top and a reload past the
 * slot. `cold`: written on a load already scrolled past the slot, where the player floated before
 * PageInk came in, so its tools never saw it in its slot.
 */
async function ownRow(
  row: string,
  kind: FloatKind,
  f: { context: Parameters<typeof extPage>[0]; origin: Parameters<typeof openLab>[1] },
  o: {
    bar?: boolean;
    cold?: boolean;
    across?: [number, number];
    before?: boolean;
    swap?: number;
    cut?: boolean;
  } = {},
) {
  const cfg = { float: { kind, ...(o.swap !== undefined && { swap: o.swap }) } };
  const ext = await extPage(f.context);
  // The load the note is written in has no swap: a frame swapped under the pen would end the stroke.
  const page = await openLab(f.context, f.origin, { float: { kind } });
  await page
    .locator(`${slotOf(kind)} ${kind[0] === 'd' ? 'iframe' : '> *'}`)
    .first()
    .waitFor();
  await page.waitForTimeout(600);
  const url = labUrl(f.origin);
  const target = o.bar
    ? '#se iframe'
    : kind[0] === 'c' || kind[0] === 'b'
      ? '#dock > *'
      : kind[0] === 'e'
        ? '.aedge'
        : '.afloat';
  const pts = async (p: Page) => {
    const v = await boxOf(p, target);
    if (o.across) {
      // From `across[0]` px above the floating player's bottom edge, over the gap, to `across[1]`
      // px into the sticky bar under it.
      const bar = await boxOf(p, '#sticky');
      const top = v.y + v.h - o.across[0];
      const bottom = bar.y + o.across[1];
      return [scribble({ x: v.x + v.w / 2, y: (top + bottom) / 2 }, 60, bottom - top)];
    }
    return [scribble({ x: v.x + v.w / 2, y: v.y + v.h / 2 }, 60, 30)];
  };
  /** Opens a tool's options from the bar and picks one of them, with Draw on. */
  const pick = async (tool: string, option: string) => {
    if ((await layerInfo(page))?.bar?.tool !== tool) {
      await barClick(page, tool);
      await expect.poll(async () => (await layerInfo(page))?.bar?.tool).toBe(tool);
    }
    await barClick(page, tool);
    // The options come with a chunk of their own, the first time: their button is there once it is in.
    await expect
      .poll(async () => !!(await layerPoint(page, `.iu button[aria-label="${option}"]`)), { timeout: 5000 })
      .toBe(true);
    await barClick(page, option);
    await page.keyboard.press('Escape');
  };
  if (o.cut) {
    // The first pen writes in blue, a colour of the tool options.
    await setDraw(ext, page, f.origin, true);
    await pick('Pen', 'Blue');
    await setDraw(ext, page, f.origin, false);
  }
  let id: string;
  if (o.cold) {
    // Past the slot, then a reload there: the player floats at once, before PageInk is in.
    await page.evaluate((y) => scrollTo(0, y), await yNear(pastOf(kind))(page));
    await page.waitForTimeout(200);
    await page.reload();
    await page.waitForFunction(() =>
      (window as unknown as { adlab: { log: { ev: string }[] } }).adlab.log.some((l) => l.ev === 'float'),
    );
    await page.waitForTimeout(600);
    const before = new Set((await notesOf(ext, url)).map((n) => n.id));
    for (const s of await pts(page)) await stroke(page, s);
    await expect.poll(async () => (await notesOf(ext, url)).filter((n) => !before.has(n.id)).length).toBe(1);
    id = (await notesOf(ext, url)).find((n) => !before.has(n.id))!.id;
    await page.waitForTimeout(800);
  } else {
    const ids = await writeProbes(page, ext, url, [
      { name: 'floating', lm: 'corner', near: pastOf(kind), strokes: pts },
    ]);
    id = ids.floating!;
    await scrollNear(page, pastOf(kind));
    await page.waitForTimeout(800);
  }
  if (o.cut) {
    // The eraser set to part of a stroke cuts the note once, down through its middle, while the
    // player floats. The pieces stay one note, in blue, with the same owner.
    const was = (await notesOf(ext, url)).find((n) => n.id === id)!;
    const count = (await notesOf(ext, url)).length;
    await setDraw(ext, page, f.origin, true);
    await pick('Eraser', 'Part of a stroke');
    const v = await boxOf(page, target);
    const c = o.across
      ? { x: v.x + v.w / 2, y: v.y + v.h - o.across[0] }
      : { x: v.x + v.w / 2, y: v.y + v.h / 2 };
    await stroke(page, line({ x: c.x, y: c.y - 30 }, { x: c.x, y: c.y + 30 }, 4));
    await expect
      .poll(async () => (await notesOf(ext, url)).find((n) => n.id === id)?.strokes.length ?? 0)
      .toBeGreaterThan(was.strokes.length);
    const now = await notesOf(ext, url);
    const cut = now.find((n) => n.id === id)!;
    const colours = [...new Set(cut.strokes.map((x) => (x as { color?: string }).color))];
    console.log(
      `ADNOTES ${JSON.stringify({ row, cut: { pieces: cut.strokes.length, colours, notes: now.length } })}`,
    );
    expect(colours, 'the pieces keep the colour').toEqual(['ink-3']);
    expect(now.length, 'still one note, no new one').toBe(count);
    expect(JSON.stringify(cut.anchor), 'the same owner').toBe(JSON.stringify(was.anchor));
    await pick('Pen', 'Navy');
    await setDraw(ext, page, f.origin, false);
    await scrollNear(page, pastOf(kind));
    await page.waitForTimeout(800);
  }
  if (o.before) {
    // As an earlier version saved it: no references. The page is loaded again from storage.
    const key = pageKeyOf(url);
    const rec = (await readStorage(ext, [key]))[key] as { notes: InkNote[] };
    for (const n of rec.notes) if (n.id === id) delete (n.anchor as { refs?: unknown }).refs;
    await seedStorage(ext, { [key]: rec });
    // Loaded again further down, so the place the page's levels give is not on the boxes now.
    await page.evaluate(() => scrollBy(0, 400));
    await page.waitForTimeout(300);
    await page.reload();
    await page.waitForTimeout(1500);
  }
  if (process.env.ADNOTES_DEBUG)
    console.log(`anchor ${JSON.stringify((await notesOf(ext, url)).find((n) => n.id === id)?.anchor)}`);
  const [ref] = placesFrom(await dump(page), [
    { name: 'floating', id, lm: 'corner', corner: 'tl', screen: false },
  ]);
  const out = new Outcomes(row);
  const loads: [string, Parameters<typeof cycle>[1]][] = [
    ['past the slot and back', { cfg, ms: 6000, actions: there(kind) }],
    ['a load at the top', { cfg, ms: 3000 }],
    [
      'a reload past the slot',
      {
        cfg,
        ms: 4000,
        nav: async (p: Page) => {
          await p.evaluate((y) => scrollTo(0, y), await yNear(pastOf(kind))(p));
          await p.waitForTimeout(200);
          await p.reload({ waitUntil: 'commit' });
        },
      },
    ],
  ];
  for (const [label, l] of loads) {
    const d = await cycle(page, l);
    const log = await floats(page);
    const c = corner(d, ref!, log, o.bar);
    console.log(`ADNOTES ${JSON.stringify({ row, load: label, kind, log, ...c })}`);
    const floated = log.some((x) => x.ev === 'float');
    if (label !== 'a load at the top' && !c.floating) out.add(label, 'the player did not float');
    if (c.shownFloating < c.floating)
      out.add(
        label,
        `not shown in ${c.floating - c.shownFloating} of ${c.floating} samples while the player floats`,
      );
    if (c.worst > TOL_PX) out.add(label, `${c.worst} px from its place on the screen`);
    if (o.bar && c.shownBack < c.back)
      out.add(
        label,
        `not shown in ${c.back - c.shownBack} of ${c.back} samples while the player is in its slot`,
      );
    if (!o.bar && c.shownBack)
      out.add(label, `shown in ${c.shownBack} of ${c.back} samples while the player is in its slot`);
    if (label === 'a load at the top' && floated) out.add(label, 'the player floated at the top');
    for (const t of trayShown(d)) out.add(label, `tray: ${t}`);
  }
  if (o.before) {
    const a = (await notesOf(ext, url)).find((n) => n.id === id)?.anchor as { refs?: { k?: number }[] };
    if (!a?.refs?.some((g) => g.k === 4))
      out.add('renewed', 'saved with no references, it got no screen edge');
  }
  out.check();
}

const OWN: [string, FloatKind, string, { bar?: boolean; cold?: boolean }][] = [
  ['V09', 'a', 'the same element made fixed', {}],
  ['V10', 'a-bare', 'the same element made fixed, no placeholder', {}],
  ['V11', 'b', 'moved into a fixed box', {}],
  ['V12', 'c', 'a second player in a fixed box', {}],
  ['V13', 'd', 'the video frame made fixed', {}],
  ['V16', 'e', 'flush across the top of the screen, a placeholder in the slot', {}],
  ['V17', 'e-bare', 'flush across the top of the screen, no placeholder', {}],
  [
    'V18',
    'e-bare',
    'flush across the top, no placeholder, on a load already scrolled past the slot',
    { cold: true },
  ],
];
for (const [row, kind, what, o] of OWN)
  test(`${row} a note written on the floating player (${what}) keeps its place on the screen while it floats and is hidden while the player is in its slot, never in the tray`, async ({
    context,
    origin,
  }) => {
    test.setTimeout(budget(150_000));
    await ownRow(row, kind, { context, origin }, o);
  });

test("V19 a note written on the sticky bar's ad while a player floats flush across the top keeps showing at its place, with the player floating or in its slot", async ({
  context,
  origin,
}) => {
  test.setTimeout(budget(150_000));
  await ownRow('V19', 'e-bare', { context, origin }, { bar: true });
});

/**
 * A stroke across the floating player in the bottom right corner and the sticky bar right under
 * it, as on time.is: the two hold most of it together, with a gap of the page between them. It
 * stays on the screen and goes with the one that holds more of it.
 */
test('V20 a stroke mostly over the floating player and partly over the sticky bar under it, across the gap, goes with the player: on its place on the screen while it floats, hidden while it is in its slot, never in the tray', async ({
  context,
  origin,
}) => {
  test.setTimeout(budget(150_000));
  await ownRow('V20', 'a', { context, origin }, { across: [36, 14] });
});

test('V21 a stroke more over the sticky bar than over the floating player above it, less than half on either, across the gap, goes with the bar: on its place on the screen, shown with the player floating or in its slot', async ({
  context,
  origin,
}) => {
  test.setTimeout(budget(150_000));
  await ownRow('V21', 'a', { context, origin }, { across: [22, 28], bar: true });
});

/**
 * A note in a colour of the tool options on the floating player, cut by the eraser that takes part
 * of a stroke while the player floats: the pieces are one note, in that colour, with the same
 * owner, and they keep the note's place on the screen as V09 does.
 */
test('V24 a blue note written on the floating player and cut by the eraser that takes part of a stroke keeps its place on the screen while it floats, is hidden while the player is in its slot, never in the tray', async ({
  context,
  origin,
}) => {
  test.setTimeout(budget(180_000));
  await ownRow('V24', 'a', { context, origin }, { cut: true });
});

/** The same on the sticky bar's ad, as V19: the cut note keeps showing at its place. */
test("V25 a blue note on the sticky bar's ad cut by the eraser that takes part of a stroke keeps showing at its place, with the player floating or in its slot", async ({
  context,
  origin,
}) => {
  test.setTimeout(budget(180_000));
  await ownRow('V25', 'e-bare', { context, origin }, { bar: true, cut: true });
});

/**
 * The same stroke as V20, saved as versions before 0.2.3 saved it, with no references: it was
 * written on the player while it floated, away from its slot. It is given the references of new
 * ink on the next load and keeps its place on the screen while the player floats.
 */
test('V22 a stroke over the floating player and the sticky bar under it, saved with no references by an earlier version, keeps its place on the screen while the player floats, is hidden while it is in its slot, gets the screen edge, never in the tray', async ({
  context,
  origin,
}) => {
  test.setTimeout(budget(150_000));
  await ownRow('V22', 'd', { context, origin }, { across: [36, 14], before: true });
});

/**
 * A note on the floating video frame, whose frame the page swaps for a video element while it
 * floats, as a player swaps an ad break for the video: it stays on the player, never hidden
 * while the player floats.
 */
test('V23 a note written on the floating video frame stays at its place on the screen when the page swaps that frame for a video element while it floats, hidden while the player is in its slot, never in the tray', async ({
  context,
  origin,
}) => {
  test.setTimeout(budget(150_000));
  await ownRow('V23', 'd', { context, origin }, { swap: 600 });
});
