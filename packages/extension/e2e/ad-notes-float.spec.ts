/**
 * Ad notes: a player that floats. On time.is and many news sites a video player pops out of its
 * slot when the slot scrolls out of view, floats in a corner of the screen, smaller, and goes back
 * when the slot shows again. The lab does it four ways (lab.js, float): the same element made
 * fixed (a), the player moved into a fixed box (b), a second player in a fixed box (c), and the
 * video frame made fixed (d), with and without a placeholder in the slot.
 *
 * V01 to V08: the standard set, written on the players in their slots, stays at the slots while
 * they float, with the page as it scrolls, and is over the players again when they come back: the
 * six outcomes on every note, on a load that scrolls past the slots and back, and on a reload
 * already scrolled past them. V09 to V13: a note written with a pen on the floating player keeps
 * its corner of the screen while it floats, is hidden while the player is in its slot, and never
 * goes to the tray. Cases: e2e/ad-notes/README.md.
 */
import type { Page } from '@playwright/test';
import {
  type Action,
  boxOf,
  budget,
  cycle,
  type Dump,
  dump,
  extPage,
  type FloatKind,
  labUrl,
  type NoteRef,
  Outcomes,
  openLab,
  placesFrom,
  scribble,
  scrollNear,
  seededLab,
  TOL_PX,
  test,
  trayShown,
  writeProbes,
} from './ad-notes-kit';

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
function corner(d: Dump, ref: NoteRef, log: { t: number; ev: string }[]) {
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
        continue;
      }
      out.floating++;
      if (!shown) continue;
      out.shownFloating++;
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

const OWN: [string, FloatKind][] = [
  ['V09', 'a'],
  ['V10', 'a-bare'],
  ['V11', 'b'],
  ['V12', 'c'],
  ['V13', 'd'],
];
for (const [row, kind] of OWN)
  test(`${row} a note written on the floating player (${kind}) keeps its corner of the screen while it floats and is hidden while the player is in its slot, never in the tray`, async ({
    context,
    origin,
  }) => {
    test.setTimeout(budget(150_000));
    const cfg = { float: { kind } };
    const ext = await extPage(context);
    const page = await openLab(context, origin, cfg);
    await page
      .locator(`${slotOf(kind)} ${kind[0] === 'd' ? 'iframe' : '> *'}`)
      .first()
      .waitFor();
    await page.waitForTimeout(600);
    const url = labUrl(origin);
    const probe = {
      name: 'floating',
      lm: 'corner',
      near: pastOf(kind),
      strokes: async (p: Page) => {
        const v = await boxOf(p, kind[0] === 'c' || kind[0] === 'b' ? '#dock > *' : '.afloat');
        return [scribble({ x: v.x + v.w / 2, y: v.y + v.h / 2 }, 60, 30)];
      },
    };
    const ids = await writeProbes(page, ext, url, [probe]);
    await scrollNear(page, pastOf(kind));
    await page.waitForTimeout(800);
    const [ref] = placesFrom(await dump(page), [
      { name: 'floating', id: ids.floating!, lm: 'corner', corner: 'tl', screen: false },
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
    for (const [label, o] of loads) {
      const d = await cycle(page, o);
      const log = await floats(page);
      const c = corner(d, ref!, log);
      console.log(`ADNOTES ${JSON.stringify({ row, load: label, kind, log, ...c })}`);
      const floated = log.some((l) => l.ev === 'float');
      if (label !== 'a load at the top' && !c.floating) out.add(label, 'the player did not float');
      if (c.shownFloating < c.floating)
        out.add(
          label,
          `not shown in ${c.floating - c.shownFloating} of ${c.floating} samples while the player floats`,
        );
      if (c.worst > TOL_PX) out.add(label, `${c.worst} px from its corner while the player floats`);
      if (c.shownBack)
        out.add(label, `shown in ${c.shownBack} of ${c.back} samples while the player is in its slot`);
      if (label === 'a load at the top' && floated) out.add(label, 'the player floated at the top');
      for (const t of trayShown(d)) out.add(label, `tray: ${t}`);
    }
    out.check();
  });
