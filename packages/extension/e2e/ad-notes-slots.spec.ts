/**
 * Ad notes: what the slots do. Each test seeds the standard set (notes written with a real pen
 * over, across and beside the slots of the ad lab, see e2e/ad-notes/README.md), sets the slots
 * up, reloads, and checks the six outcomes on every note for every load: shown as early as the
 * plain note, never waiting for a frame, no gap, no move against the page's own landmark, never
 * split, and an empty tray.
 */
import { budget, cycle, type LabCfg, Outcomes, type SlotCfg, seededLab, test } from './ad-notes-kit';

/** Load the seeded lab with each setup in turn and judge every load. */
async function rows(
  row: string,
  ctx: Parameters<typeof seededLab>[0],
  w: Parameters<typeof seededLab>[1],
  origin: Parameters<typeof seededLab>[2],
  loads: { label: string; cfg: LabCfg; ms?: number; mayClip?: string[] }[],
) {
  const { page, refs } = await seededLab(ctx, w, origin, loads[0]!.cfg);
  const out = new Outcomes(row);
  for (const l of loads) {
    const d = await cycle(page, { cfg: l.cfg, ms: l.ms ?? 5000 });
    out.load(l.label, d, refs, { mayClip: ['scroller', ...(l.mayClip ?? [])] });
  }
  out.check();
}

/** The same setup for every slot. */
const all = (o: SlotCfg): LabCfg['slots'] => ({ sa: o, sb: o, sc: o, sd: o, se: o, sp: o });

test('S01 slots present at load: every note is back in place on each of three loads', async ({
  context,
  written,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  await rows('S01', context, written, origin, [
    { label: 'load 1', cfg: {} },
    { label: 'load 2', cfg: {} },
    { label: 'load 3', cfg: {} },
  ]);
});

test('S02 slots arrive after 2 s: notes show at once, before the ads', async ({
  context,
  written,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  await rows('S02', context, written, origin, [
    { label: 'late 2 s, load 1', cfg: { slots: all({ at: 2000 }) } },
    { label: 'late 2 s, load 2', cfg: { slots: all({ at: 2000 }) } },
  ]);
});

test('S03 slots arrive after 5 s: notes show at once and stay while the ads come', async ({
  context,
  written,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  await rows('S03', context, written, origin, [
    { label: 'late 5 s, load 1', cfg: { slots: all({ at: 5000 }) }, ms: 7000 },
    { label: 'late 5 s, load 2', cfg: { slots: all({ at: 5000 }) }, ms: 7000 },
  ]);
});

test('S04 slots never arrive: notes show as on any load', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  await rows('S04', context, written, origin, [
    { label: 'never, load 1', cfg: { slots: all({ at: 'never' }) } },
    { label: 'never, load 2', cfg: { slots: all({ at: 'never' }) } },
  ]);
});

test('S05 another creative on each load', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  const cfg: LabCfg = { slots: all({ creative: 'random' }) };
  await rows('S05', context, written, origin, [
    { label: 'creative, load 1', cfg },
    { label: 'creative, load 2', cfg },
    { label: 'creative, load 3', cfg },
  ]);
});

test('S06 another size on each load', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  const cfg: LabCfg = { slots: all({ size: 'random', creative: 'random' }) };
  await rows('S06', context, written, origin, [
    { label: 'size, load 1', cfg },
    { label: 'size, load 2', cfg },
    { label: 'size, load 3', cfg },
  ]);
});

test('S07 slots collapse to zero after 1 s', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  const cfg: LabCfg = { slots: all({ collapse: 1000 }) };
  await rows('S07', context, written, origin, [
    { label: 'collapse, load 1', cfg },
    { label: 'collapse, load 2', cfg },
  ]);
});

test('S08 slots expand after 1 s', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  const cfg: LabCfg = { slots: all({ expand: 1000 }) };
  await rows('S08', context, written, origin, [
    { label: 'expand, load 1', cfg },
    { label: 'expand, load 2', cfg },
  ]);
});

test('S09 slots replaced every 250 ms while watched', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  const cfg: LabCfg = { slots: all({ replace: 250, creative: 'random' }) };
  await rows('S09', context, written, origin, [
    { label: 'every 250 ms, load 1', cfg, ms: 6000 },
    { label: 'every 250 ms, load 2', cfg, ms: 6000 },
  ]);
});

test('S10 slots replaced every 3 s while watched', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  const cfg: LabCfg = { slots: all({ replace: 3000, creative: 'random' }) };
  await rows('S10', context, written, origin, [
    { label: 'every 3 s, load 1', cfg, ms: 8000 },
    { label: 'every 3 s, load 2', cfg, ms: 8000 },
  ]);
});

test('S11 slots move to another place in the page', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  const cfg: LabCfg = {
    slots: { sa: { move: 1000 }, sb: { move: 1500 }, sc: { move: 1000 }, sp: { move: 1200 } },
  };
  await rows('S11', context, written, origin, [
    { label: 'move, load 1', cfg },
    { label: 'move, load 2', cfg },
  ]);
});

test('S12 slots removed', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  const cfg: LabCfg = { slots: all({ remove: 1000 }) };
  await rows('S12', context, written, origin, [
    { label: 'remove, load 1', cfg },
    { label: 'remove, load 2', cfg },
  ]);
});

test('S13 the two side by side slots swap places', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  const cfg: LabCfg = { swap: 1000, slots: { sa: { creative: 7 }, sb: { creative: 8 } } };
  await rows('S13', context, written, origin, [
    { label: 'swap, load 1', cfg },
    { label: 'swap, load 2', cfg },
  ]);
});

test('S14 the in-text slot sits between another pair of paragraphs on each load', async ({
  context,
  written,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  const cfg: LabCfg = { slots: { sc: { insert: 'random' } } };
  await rows('S14', context, written, origin, [
    { label: 'insert, load 1', cfg },
    { label: 'insert, load 2', cfg },
    { label: 'insert, load 3', cfg },
  ]);
});

test('S15 slots appear only on scroll', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  const { page, refs } = await seededLab(context, written, origin);
  const out = new Outcomes('S15');
  for (const label of ['scroll, load 1', 'scroll, load 2']) {
    const d = await cycle(page, {
      cfg: { slots: all({ at: 'scroll' }) },
      ms: 6000,
      actions: [
        { at: 2500, run: (p) => p.mouse.wheel(0, 40) },
        { at: 3500, run: (p) => p.mouse.wheel(0, -40) },
      ],
    });
    out.load(label, d, refs, { mayClip: ['scroller'] });
  }
  out.check();
});

test('S16 slots keep no room and arrive after 2 s: the content below moves, and its notes with it', async ({
  context,
  written,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  const cfg: LabCfg = { reserve: false, slots: all({ at: 2000 }) };
  await rows('S16', context, written, origin, [
    { label: 'no room, load 1', cfg },
    { label: 'no room, load 2', cfg },
  ]);
});

/** From react.dev: the code sandbox's preview frame starts 15 px high and grows to its size later. */
test('S17 a frame that starts 15 px high and grows to its size after 1.2 s, in a slot that keeps its room', async ({
  context,
  written,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  const cfg: LabCfg = { slots: { sa: { boot: 1200 }, sb: { boot: 1200 }, sc: { boot: 1200 } } };
  await rows('S17', context, written, origin, [
    { label: 'boots, load 1', cfg },
    { label: 'boots, load 2', cfg },
  ]);
});
