/**
 * Ad notes: writing and editing. A cold first pen stroke over an ad, a finger and a mouse with
 * Draw on, and a warm pen: each note shows at once, never blinks while it is written, and is back
 * in place after a reload. A lasso move, an erase, an undo and a redo of a note over an ad hold
 * after a reload. Clear page takes every note for good, also when the same ad comes back.
 * Cases: e2e/ad-notes/README.md.
 */
import type { Page } from '@playwright/test';
import {
  barClick,
  boxOf,
  budget,
  clearSamples,
  cycle,
  dump,
  expect,
  extPage,
  labReady,
  labUrl,
  type NoteRef,
  notesOf,
  Outcomes,
  openLab,
  type ProbeSpec,
  placesFrom,
  placesNow,
  STANDARD,
  scribble,
  seededLab,
  setDraw,
  test,
  wave,
  writeProbes,
} from './ad-notes-kit';
import { layerInfo, readStorage, ring, seedStorage, stroke, touch } from './fixtures';

/** The place of one note now, against a landmark. */
async function placeOf(page: Page, name: string, id: string, lm = 'pair'): Promise<NoteRef> {
  await page.evaluate(() => scrollTo(0, 0));
  await page.waitForTimeout(800);
  return placesFrom(await dump(page), [{ name, id, lm, corner: 'tl', screen: true }])[0]!;
}

test('W01 writing: a cold pen stroke over an ad, a finger and a mouse with Draw on, a warm pen', async ({
  context,
  origin,
}) => {
  test.setTimeout(budget(180_000));
  const ext = await extPage(context);
  const page = await openLab(context, origin);
  await labReady(page);
  const url = labUrl(origin);
  const out = new Outcomes('W01');
  const ids: Record<string, string> = {};
  /** Write one note with the given input, and judge the 3 s after the stroke against where it ends up. */
  const write = async (name: string, how: () => Promise<void>) => {
    const before = new Set((await notesOf(ext, url)).map((n) => n.id));
    await clearSamples(page);
    await how();
    let added = 0;
    for (let i = 0; i < 20 && added === 0; i++) {
      await page.waitForTimeout(250);
      added = (await notesOf(ext, url)).filter((n) => !before.has(n.id)).length;
    }
    if (added !== 1) {
      out.add(`while ${name} is written`, `${added} notes stored 5 s after the stroke, want 1`);
      await page.waitForTimeout(1600);
      return;
    }
    ids[name] = (await notesOf(ext, url)).find((n) => !before.has(n.id))!.id;
    await page.waitForTimeout(3000);
    const d = await dump(page);
    const ref = placesFrom(d, [{ name, id: ids[name]!, lm: 'pair', corner: 'tl', screen: true }]);
    out.load(`while ${name} is written`, d, ref, { noTiming: [name], tray: false });
    await page.waitForTimeout(400);
  };
  const a = await boxOf(page, '#sa iframe');
  const b = await boxOf(page, '#sb iframe');
  // Cold: nothing of PageInk has loaded in the page or the ad yet.
  await write('cold pen', () => stroke(page, scribble({ x: a.x + a.w / 2, y: a.y + a.h / 2 })));
  // A finger with Draw on, once one finger writes.
  const { cfg } = await readStorage(ext, ['cfg']);
  await seedStorage(ext, { cfg: { ...(cfg as object), touchDraw: 'finger' } });
  await setDraw(ext, page, origin, true);
  await page.waitForTimeout(400);
  await write('finger', () =>
    touch(page, [wave({ x: b.x + 60, y: b.y + 60 }, { x: b.x + 220, y: b.y + 90 }, 8)]),
  );
  await write('mouse', () =>
    stroke(page, scribble({ x: b.x + b.w / 2, y: b.y + b.h - 50 }), { kind: 'mouse' }),
  );
  await setDraw(ext, page, origin, false);
  await write('warm pen', () => stroke(page, scribble({ x: a.x + 80, y: a.y + 200 }, 60, 30)));
  // Back in place after reloads, against where each was written.
  const refs: NoteRef[] = [];
  for (const [name, id] of Object.entries(ids)) refs.push(await placeOf(page, name, id));
  for (const label of ['reload 1', 'reload 2', 'slots late 2 s'])
    out.load(
      label,
      await cycle(page, {
        cfg: label.includes('late') ? { slots: { sa: { at: 2000 }, sb: { at: 2000 } } } : {},
        ms: 5000,
      }),
      refs,
      {
        noTiming: refs.map((r) => r.name),
      },
    );
  out.check();
});

/**
 * A pen or a mouse stroke that crosses the edge of an ad frame, into it or out of it, is one note
 * with all its ink, with Draw off and on. Measured with Chromium's synthetic pen and mouse, where
 * the part of the stroke past the edge goes to the other document.
 */
test('W02 pen and mouse strokes across the edge of an ad frame are stored whole', async ({
  context,
  origin,
}) => {
  test.setTimeout(budget(180_000));
  const ext = await extPage(context);
  const page = await openLab(context, origin);
  await labReady(page);
  const url = labUrl(origin);
  const a = await boxOf(page, '#sa iframe');
  const b = await boxOf(page, '#sb iframe');
  const out = new Outcomes('W02');
  // Something on the page first, so no case is the cold first stroke.
  await stroke(page, scribble({ x: a.x + 150, y: a.y + 120 }));
  await page.waitForTimeout(1800);
  const cases: [string, 'pen' | 'mouse', boolean, { x: number; y: number }, { x: number; y: number }][] = [
    ['pen into the ad, Draw off', 'pen', false, { x: a.x + 60, y: a.y - 40 }, { x: a.x + 70, y: a.y + 60 }],
    [
      'pen out of the ad, Draw off',
      'pen',
      false,
      { x: b.x + 200, y: b.y + 150 },
      { x: b.x + b.w + 60, y: b.y + 160 },
    ],
    ['pen into the ad, Draw on', 'pen', true, { x: a.x - 15, y: a.y + 180 }, { x: a.x + 60, y: a.y + 190 }],
    [
      'pen out of the ad, Draw on',
      'pen',
      true,
      { x: b.x + 60, y: b.y + 200 },
      { x: b.x + 70, y: b.y + b.h + 40 },
    ],
    [
      'mouse out of the ad, Draw on',
      'mouse',
      true,
      { x: a.x + 220, y: a.y + 60 },
      { x: a.x + a.w + 30, y: a.y + 70 },
    ],
  ];
  for (const [label, kind, draw, from, to] of cases) {
    if (!!(await layerInfo(page))?.bar?.draw !== draw) await setDraw(ext, page, origin, draw);
    const before = new Set((await notesOf(ext, url)).map((n) => n.id));
    await stroke(page, wave(from, to, 4), { kind });
    await page.waitForTimeout(2500);
    const added = (await notesOf(ext, url)).filter((n) => !before.has(n.id));
    if (added.length !== 1) {
      out.add(label, `${added.length} notes stored, want 1`);
      continue;
    }
    const drawn = (await layerInfo(page))?.notes.find((n) => n.id === added[0]!.id);
    if (!drawn) {
      out.add(label, 'stored but not drawn');
      continue;
    }
    // All its ink: the drawn box reaches both ends of the stroke.
    const x0 = Math.min(from.x, to.x);
    const x1 = Math.max(from.x, to.x);
    const y0 = Math.min(from.y, to.y);
    const y1 = Math.max(from.y, to.y);
    const g = drawn.box;
    if (g.x > x0 + 6 || g.x + g.w < x1 - 6 || g.y > y0 + 6 || g.y + g.h < y1 - 6)
      out.add(label, `drawn box ${JSON.stringify(g)} does not reach both ends of the stroke`);
  }
  out.check();
});

/** The first stroke on the page starts inside a cross-origin ad and leaves it: kept whole. */
test('W03 a cold pen stroke that starts in a cross-origin ad and leaves it is stored whole', async ({
  context,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  const ext = await extPage(context);
  const page = await openLab(context, origin);
  await labReady(page);
  const url = labUrl(origin);
  const a = await boxOf(page, '#sa iframe');
  const out = new Outcomes('W03');
  const from = { x: a.x + 200, y: a.y + 120 };
  const to = { x: a.x + a.w + 30, y: a.y + 130 };
  await stroke(page, wave(from, to, 4));
  await page.waitForTimeout(3000);
  const ns = await notesOf(ext, url);
  if (ns.length !== 1) out.add('cold pen out of the ad', `${ns.length} notes stored, want 1`);
  const drawn = (await layerInfo(page))?.notes ?? [];
  const g = drawn[0]?.box;
  if (!g) out.add('cold pen out of the ad', 'nothing drawn');
  else if (g.x > from.x + 6 || g.x + g.w < to.x - 6)
    out.add(
      'cold pen out of the ad',
      `drawn from x ${Math.round(g.x)} to ${Math.round(g.x + g.w)}, the stroke ran from ${Math.round(from.x)} to ${Math.round(to.x)} (the ad ends at ${Math.round(a.x + a.w)})`,
    );
  out.check();
});

test('E01 lasso move of a note over an ad, then reload', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  const { page, ext, refs } = await seededLab(context, written, origin);
  await labReady(page);
  const url = labUrl(origin);
  const inside = refs.find((r) => r.name === 'inside')!;
  await setDraw(ext, page, origin, true);
  await barClick(page, 'Lasso');
  await page.waitForTimeout(300);
  const d0 = await dump(page);
  const v = d0.samples.at(-1)!.n[inside.id]!;
  const c = { x: v[0] + v[2] / 2, y: v[1] + v[3] / 2 };
  const before = new Set((await notesOf(ext, url)).map((n) => n.id));
  await stroke(page, ring(c, v[2] / 2 + 20, v[3] / 2 + 20, 32), { kind: 'mouse' });
  await page.waitForTimeout(400);
  await stroke(page, [c, { x: c.x + 20, y: c.y + 30 }, { x: c.x + 40, y: c.y + 60 }], { kind: 'mouse' });
  await expect
    .poll(async () => (await notesOf(ext, url)).filter((n) => !before.has(n.id)).length, {
      message: 'moved copy',
    })
    .toBe(1);
  const moved = (await notesOf(ext, url)).find((n) => !before.has(n.id))!;
  await barClick(page, 'Done');
  await setDraw(ext, page, origin, false);
  const after = [...refs.filter((r) => r.name !== 'inside'), await placeOf(page, 'inside moved', moved.id)];
  // It went where it was dragged.
  const m = after.at(-1)!;
  expect(Math.abs(m.rel[0] - inside.rel[0] - 40), 'moved 40 px right').toBeLessThan(4);
  expect(Math.abs(m.rel[1] - inside.rel[1] - 60), 'moved 60 px down').toBeLessThan(4);
  const out = new Outcomes('E01');
  for (const [label, cfg] of [
    ['reload 1', {}],
    ['slots late 2 s', { slots: { sa: { at: 2000 as const }, sb: { at: 2000 as const } } }],
    ['another ad', { slots: { sa: { creative: 'random' as const } } }],
  ] as const)
    out.load(label, await cycle(page, { cfg, ms: 5000 }), after, { mayClip: ['scroller'] });
  out.check();
});

test('E02 erase part of a joined note, then reload', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  const { page, ext, refs } = await seededLab(context, written, origin);
  await labReady(page);
  const url = labUrl(origin);
  const joined = refs.find((r) => r.name === 'joined')!;
  const count = (await notesOf(ext, url)).length;
  const strokes = (await notesOf(ext, url)).find((n) => n.id === joined.id)!.strokes.length;
  await setDraw(ext, page, origin, true);
  await barClick(page, 'Eraser');
  const a = await boxOf(page, '#sa iframe');
  // Across the middle stroke of the three, the one over the ad.
  await stroke(page, [
    { x: a.x + 160, y: a.y + 4 },
    { x: a.x + 161, y: a.y + 14 },
    { x: a.x + 162, y: a.y + 24 },
  ]);
  await expect
    .poll(async () => {
      const ns = await notesOf(ext, url);
      return ns.reduce((k, n) => k + n.strokes.length, 0);
    })
    .toBeLessThan((await notesOf(ext, url)).reduce((k, n) => k + n.strokes.length, 0) + 0.5);
  await page.waitForTimeout(800);
  await barClick(page, 'Pen, first colour');
  await setDraw(ext, page, origin, false);
  const ns = await notesOf(ext, url);
  expect(ns.length, 'no other note erased').toBe(count);
  const left = ns.find((n) => n.id === joined.id) ?? ns.find((n) => !refs.some((r) => r.id === n.id));
  expect(left, 'the joined note keeps its other strokes').toBeTruthy();
  expect(left!.strokes.length, 'one stroke erased').toBe(strokes - 1);
  const after = [...refs.filter((r) => r.name !== 'joined'), await placeOf(page, 'joined erased', left!.id)];
  const out = new Outcomes('E02');
  for (const label of ['reload 1', 'reload 2'])
    out.load(label, await cycle(page, { cfg: {}, ms: 5000 }), after, { mayClip: ['scroller'] });
  out.check();
});

test('E03 undo and redo, then reload', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  const { page, ext, refs } = await seededLab(context, written, origin);
  await labReady(page);
  const url = labUrl(origin);
  const b = await boxOf(page, '#sb iframe');
  const probe: ProbeSpec = {
    name: 'undone',
    lm: 'pair',
    strokes: async () => [wave({ x: b.x + b.w - 60, y: b.y + 40 }, { x: b.x + b.w + 20, y: b.y + 60 }, 6)],
  };
  const ids = await writeProbes(page, ext, url, [probe]);
  const ref = (await placesNow(page, [probe], ids))[0]!;
  await barClick(page, 'Undo');
  await expect.poll(async () => (await notesOf(ext, url)).some((n) => n.id === ids.undone)).toBe(false);
  await barClick(page, 'Redo');
  await expect.poll(async () => (await notesOf(ext, url)).length).toBe(refs.length + 1);
  const back = (await notesOf(ext, url)).find((n) => !refs.some((r) => r.id === n.id))!;
  const all = [...refs, { ...ref, id: back.id }];
  const out = new Outcomes('E03');
  for (const label of ['reload 1', 'reload 2'])
    out.load(label, await cycle(page, { cfg: {}, ms: 5000 }), all, { mayClip: ['scroller'] });
  out.check();
});

test('E04 Clear page, then reload: nothing comes back, also when the same creative returns', async ({
  context,
  written,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  const { page, ext } = await seededLab(context, written, origin);
  await labReady(page);
  const url = labUrl(origin);
  await setDraw(ext, page, origin, true);
  await barClick(page, 'More');
  await barClick(page, 'Clear page');
  await barClick(page, 'Remove');
  await expect.poll(async () => (await notesOf(ext, url)).length).toBe(0);
  const out = new Outcomes('E04');
  for (const [label, cfg] of [
    ['same ads, load 1', {}],
    ['same ads, load 2', {}],
    ['same ads late 2 s', { slots: { sa: { at: 2000 as const }, sb: { at: 2000 as const } } }],
  ] as const) {
    const d = await cycle(page, { cfg, ms: 5000 });
    for (const s of d.samples)
      for (const [id, v] of Object.entries(s.n))
        if (v[4]) {
          out.add(label, `note ${id} shown at ${Math.round(s.t)} ms after Clear page`);
          break;
        }
    out.load(label, d, [], {});
  }
  expect(await notesOf(ext, url)).toHaveLength(0);
  out.check();
});

// Keeps the import list honest for the one helper only some tests use.
void STANDARD;
