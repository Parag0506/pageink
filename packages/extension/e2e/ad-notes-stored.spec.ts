/**
 * Ad notes: records saved by earlier builds. The shapes come from docs/FORMAT.md ("Boxes" and
 * "Frames") and the existing tests of them (frame-kinds.spec.ts, packages/core/src/store/box.test.ts):
 *
 * - 0.2.2 kept a note written inside a frame with `frame: { url, path }` and the frame's own words
 *   as its quote, and could keep a record under the ad's own address. FORMAT: such a note without
 *   `frame.box` waits in the top page's tray, and a record under an ad's address shows in no page.
 * - f4e6da7 added `frame.box`, the frame element in the top page in the shape of `box`. FORMAT: the
 *   top page draws it over the frame element at that place.
 * - 226fe77 writes a note of the top page, `media` with `box`. That is the standard set itself.
 *
 * Each old note is made from a note of the standard set, so its strokes are real ink.
 */
import { seed } from '../src/testing/records';
import {
  budget,
  cycle,
  dump,
  expect,
  extPage,
  type LabCfg,
  labUrl,
  mainRefs,
  moveItems,
  type NoteRef,
  notesOf,
  Outcomes,
  openLab,
  seededLab,
  setRanges,
  test,
  trayNumber,
  type Written,
} from './ad-notes-kit';
import { layerInfo, seedStorage } from './fixtures';

type Rec = { key: string; notes: Note[]; deleted: { id: string; t: number }[] } & Record<string, unknown>;
type Note = { id: string; anchor: Record<string, unknown>; strokes: { id: string }[] } & Record<
  string,
  unknown
>;

/** The standard set's record, moved to this test's origins. */
function recordOf(w: Written, origin: { a: string; b: string }): Rec {
  const items = moveItems(w.items, w.origin, origin);
  return Object.values(items).find((v) => (v as Rec)?.notes) as Rec;
}

/** A copy of a note under a new id, with its strokes under new ids too. */
const copy = (n: Note, id: string, anchor: Record<string, unknown>): Note => ({
  ...n,
  id,
  strokes: n.strokes.map((s, i) => ({ ...s, id: `${id}-s${i}` })),
  anchor,
});

/** The anchor 0.2.2 wrote for ink on the ad's title inside the frame of slot sa. */
function anchor022(b: string): Record<string, unknown> {
  return {
    type: 'text',
    quote: { exact: 'Offer 100: coffee beans', prefix: '', suffix: 'Save 10% on garden tools this' },
    path: { css: '#title', xpath: '/html[1]/body[1]/b[1]' },
    pos: { start: 0, end: 23 },
    hash: 'h',
    place: 'on',
    frame: {
      url: `${b}/adlab/creative.html?n=100&w=300&h=250`,
      path: { css: '', xpath: '(//iframe|//frame)[1]' },
    },
  };
}

test('D01 records saved by 0.2.2: a note kept inside a frame without its box waits in the tray, and a record under an ad’s address shows nowhere', async ({
  context,
  written,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  const rec = recordOf(written, origin);
  const plain = rec.notes.find((n) => n.id === written.refs.find((r) => r.name === 'plain')!.id)!;
  const inside = rec.notes.find((n) => n.id === written.refs.find((r) => r.name === 'inside')!.id)!;
  const old = copy(inside, 'old-022', anchor022(origin.b));
  const adUrl = `${origin.b}/adlab/creative.html?h=250&n=100&w=300`;
  const adRec = {
    ...rec,
    key: adUrl,
    urls: [adUrl],
    notes: [copy(inside, 'old-022-own', anchor022(origin.b))],
  };
  const ext = await extPage(context);
  await seedStorage(ext, { ...seed({ ...rec, notes: [plain, old] } as never), ...seed(adRec as never) });
  const page = await openLab(context, origin);
  const refs: NoteRef[] = written.refs.filter((r) => r.name === 'plain');
  const out = new Outcomes('D01');
  for (const [label, cfg] of [
    ['load 1', {}],
    ['another ad', { slots: { sa: { creative: 'random' } } }],
  ] as [string, LabCfg][]) {
    const d = await cycle(page, { cfg, ms: 6000 });
    out.load(label, d, refs, { tray: false });
    for (const s of d.samples)
      if (s.n['old-022']?.[4] || s.n['old-022-own']?.[4]) {
        out.add(label, `an old note is drawn at ${Math.round(s.t)} ms`);
        break;
      }
    const last = d.samples.at(-1)!;
    if (trayNumber(last.tr) !== 1)
      out.add(label, `tray count ${trayNumber(last.tr)}, FORMAT says the old note waits there`);
  }
  // The ad's frame shows nothing of its own.
  for (const f of page.frames())
    if (f !== page.mainFrame())
      expect((await layerInfo(f).catch(() => null))?.notes.length ?? 0, `frame ${f.url()}`).toBe(0);
  out.check();
});

test('D02 records saved by f4e6da7: a note kept inside a frame with the frame’s box is drawn over the frame at its place', async ({
  context,
  written,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  const rec = recordOf(written, origin);
  const insideRef = written.refs.find((r) => r.name === 'inside')!;
  const inside = rec.notes.find((n) => n.id === insideRef.id)!;
  const box = (inside.anchor as { box?: unknown }).box;
  expect(box, 'the standard set wrote a box part').toBeTruthy();
  const a = anchor022(origin.b);
  const old = copy(inside, 'old-f4e', { ...a, frame: { ...(a.frame as object), box } });
  const ext = await extPage(context);
  await seedStorage(
    ext,
    seed({ ...rec, notes: [...rec.notes.filter((n) => n.id !== inside.id), old] } as never),
  );
  const page = await openLab(context, origin);
  await setRanges(page, written.ranges);
  const refs = mainRefs(written.refs).map((r) =>
    r.name === 'inside' ? { ...r, name: 'inside (f4e6da7)', id: 'old-f4e' } : r,
  );
  const out = new Outcomes('D02');
  for (const [label, cfg] of [
    ['load 1', {}],
    ['slots late 2 s', { slots: { sa: { at: 2000 } } }],
    ['another ad', { slots: { sa: { creative: 'random' } } }],
    ['another size', { slots: { sa: { size: 'random' } } }],
  ] as [string, LabCfg][])
    out.load(label, await cycle(page, { cfg, ms: 5000 }), refs, { mayClip: ['scroller'] });
  out.check();
});

test('D03 records saved by 226fe77: notes of the page on a box, with slots that never come and other ads', async ({
  context,
  written,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  const { page, ext, refs } = await seededLab(context, written, origin);
  expect((await notesOf(ext, labUrl(origin))).length).toBe(refs.length);
  const out = new Outcomes('D03');
  for (const [label, cfg] of [
    ['slots never come', { slots: { sa: { at: 'never' }, sb: { at: 'never' }, sc: { at: 'never' } } }],
    [
      'other ads of other sizes',
      { slots: { sa: { creative: 'random', size: 'random' }, sb: { creative: 'random', size: 'random' } } },
    ],
  ] as [string, LabCfg][])
    out.load(label, await cycle(page, { cfg, ms: 5000 }), refs, { mayClip: ['scroller'] });
  out.check();
  void dump;
});
