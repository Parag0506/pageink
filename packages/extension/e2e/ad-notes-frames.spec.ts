/**
 * Ad notes: every kind of frame. For each kind of ad frame (same origin, blank and written by a
 * script, sandboxed, nested two and three deep, and one the extension cannot enter) notes are
 * written with a real pen over, across and beside the side by side slots, and the six outcomes
 * are checked on loads where the slots come at once, late, or with another ad. Then the video-like
 * frame that comes late, and the same-origin document frame. Cases: e2e/ad-notes/README.md.
 */
import {
  budget,
  cycle,
  extPage,
  type LabCfg,
  labReady,
  labUrl,
  Outcomes,
  openLab,
  placesNow,
  type SlotCfg,
  STANDARD,
  seededLab,
  setDraw,
  test,
  writeProbes,
} from './ad-notes-kit';

const NAMES = ['inside', 'plain', 'dot', 'edgeRight', 'inOut', 'across', 'beside'];

async function kind(
  row: string,
  f: { context: Parameters<typeof openLab>[0]; origin: Parameters<typeof openLab>[1] },
  frame: NonNullable<SlotCfg['frame']>,
) {
  const ext = await extPage(f.context);
  const silent = frame === 'silent' ? await ext.evaluate(() => chrome.runtime.getURL('pdf.html')) : undefined;
  const base: LabCfg = { slots: { sa: { frame }, sb: { frame } }, silent };
  const page = await openLab(f.context, f.origin, base);
  await labReady(page);
  // A frame no extension gets into is covered while Draw is on, so a pen there writes.
  if (frame === 'silent') await setDraw(ext, page, f.origin, true);
  const probes = STANDARD.filter((p) => NAMES.includes(p.name));
  const ids = await writeProbes(page, ext, labUrl(f.origin), probes);
  if (frame === 'silent') await setDraw(ext, page, f.origin, false);
  const refs = await placesNow(page, probes, ids);
  const out = new Outcomes(row);
  const loads: [string, LabCfg][] = [
    ['present, load 1', base],
    ['present, load 2', base],
    ['late 2 s', { ...base, slots: { sa: { frame, at: 2000 }, sb: { frame, at: 2000 } } }],
    [
      'another ad',
      { ...base, slots: { sa: { frame, creative: 'random' }, sb: { frame, creative: 'random' } } },
    ],
  ];
  for (const [label, cfg] of loads) out.load(label, await cycle(page, { cfg, ms: 5000 }), refs);
  out.check();
}

test('F01 same-origin ad frames', async ({ context, origin }) => {
  test.setTimeout(budget(180_000));
  await kind('F01', { context, origin }, 'same');
});

test('F02 blank ad frames a script writes', async ({ context, origin }) => {
  test.setTimeout(budget(180_000));
  await kind('F02', { context, origin }, 'blank');
});

test('F03 sandboxed ad frames', async ({ context, origin }) => {
  test.setTimeout(budget(180_000));
  await kind('F03', { context, origin }, 'sandbox');
});

test('F04 ad frames nested two deep', async ({ context, origin }) => {
  test.setTimeout(budget(180_000));
  await kind('F04', { context, origin }, 'nest2');
});

test('F05 ad frames nested three deep', async ({ context, origin }) => {
  test.setTimeout(budget(180_000));
  await kind('F05', { context, origin }, 'nest3');
});

test('F06 a frame the extension cannot enter, written with Draw on', async ({ context, origin }) => {
  test.setTimeout(budget(180_000));
  await kind('F06', { context, origin }, 'silent');
});

test('F09 ad slots that are elements a script puts into the page, not frames', async ({
  context,
  origin,
}) => {
  test.setTimeout(budget(180_000));
  await kind('F09', { context, origin }, 'div');
});

test('F07 the video-like frame arrives late', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  const { page, refs } = await seededLab(context, written, origin);
  const out = new Outcomes('F07');
  for (const label of ['clip late 2 s, load 1', 'clip late 2 s, load 2'])
    out.load(label, await cycle(page, { cfg: { video: { at: 2000 } }, ms: 5000 }), refs, {
      mayClip: ['scroller'],
    });
  out.check();
});

/**
 * A note follows a frame's own words only when the frame's document can be read: same site, not
 * an ad, with stable words. The note written round words in the same-origin document frame is
 * measured from those words, so when a line is added above them inside the document, the note
 * moves down with them.
 */
test('F08 the same-origin document frame: the note follows its words when a line is added above them', async ({
  context,
  written,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  const { page, refs } = await seededLab(context, written, origin);
  const out = new Outcomes('F08');
  out.load('document, load 1', await cycle(page, { cfg: {}, ms: 5000 }), refs, { mayClip: ['scroller'] });
  out.load(
    'a line added above the words after 1 s',
    await cycle(page, { cfg: { doc: { change: 1000 } }, ms: 5000 }),
    refs,
    {
      mayClip: ['scroller'],
    },
  );
  out.load('the line there at load', await cycle(page, { cfg: { doc: { change: 0 } }, ms: 5000 }), refs, {
    mayClip: ['scroller'],
  });
  out.check();
});

/** The other side of the rule: a document frame of another origin. The note follows the page round it. */
test('F10 a document frame of another origin: the note follows the page round the frame', async ({
  context,
  written,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  const { page, refs } = await seededLab(context, written, origin);
  const out = new Outcomes('F10');
  out.load('document, load 1', await cycle(page, { cfg: {}, ms: 5000 }), refs, { mayClip: ['scroller'] });
  out.load(
    'a line added in it after 1 s',
    await cycle(page, { cfg: { doc2: { change: 1000 } }, ms: 5000 }),
    refs,
    {
      mayClip: ['scroller'],
    },
  );
  out.check();
});

/**
 * The same-origin frame's words are gone on reload: the note stays over the frame's place in the
 * page, shown, and does not go to the tray for that reason alone.
 */
test('F11 the same-origin document frame’s words are gone: the note stays over the frame and out of the tray', async ({
  context,
  written,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  const { page } = await seededLab(context, written, origin);
  const refs = [
    ...written.refs.filter((r) => !r.name.includes('@') && r.name !== 'doc'),
    ...written.refs.filter((r) => r.name === 'doc@frame'),
  ];
  const out = new Outcomes('F11');
  for (const label of ['words gone, load 1', 'words gone, load 2'])
    out.load(label, await cycle(page, { cfg: { doc: { gone: true } }, ms: 5000 }), refs, {
      mayClip: ['scroller'],
    });
  out.check();
});
