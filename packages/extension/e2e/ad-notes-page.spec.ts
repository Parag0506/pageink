/**
 * Ad notes: the page itself changes. Content above the notes grows or shrinks, words near them
 * change, the window changes size, turns or zooms, the page is right to left, a section is built
 * again, a page app changes route and comes back, and the browser goes back and forward. Through
 * all of it every note keeps its place against the page's own landmark, shows without a gap and
 * keeps the tray empty. Only when the section that held the notes is removed do they go to the
 * tray, with their markers (G01). Cases: e2e/ad-notes/README.md.
 */
import type { Page } from '@playwright/test';
import {
  type Action,
  budget,
  cycle,
  type Dump,
  dump,
  extPage,
  type LabCfg,
  labReady,
  labUrl,
  MARGIN_MS,
  type NoteRef,
  Outcomes,
  openLab,
  PAIR,
  placesNow,
  STANDARD,
  seededLab,
  test,
  trayNumber,
  writeProbes,
} from './ad-notes-kit';

/** Seeded lab, then each load with its setup and actions. */
async function rows(
  row: string,
  f: {
    context: Parameters<typeof seededLab>[0];
    written: Parameters<typeof seededLab>[1];
    origin: Parameters<typeof seededLab>[2];
  },
  loads: { label: string; cfg?: LabCfg; ms?: number; actions?: Action[] }[],
  o: { noDrift?: string[]; noSize?: string[] } = {},
) {
  const { page, refs } = await seededLab(f.context, f.written, f.origin, loads[0]!.cfg ?? {});
  const out = new Outcomes(row);
  for (const l of loads) {
    const d = await cycle(page, { cfg: l.cfg ?? {}, ms: l.ms ?? 5000, actions: l.actions });
    out.load(l.label, d, refs, { mayClip: ['scroller'], noDrift: o.noDrift, noSize: o.noSize });
  }
  out.check();
  return page;
}

const viewport = (w: number, h: number) => (p: Page) => p.setViewportSize({ width: w, height: h });

/** Zoom as the browser does it: fewer CSS pixels across the same window, each drawn larger. */
const zoom = (z: number) => async (p: Page) => {
  const cdp = await p.context().newCDPSession(p);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: Math.round(1000 / z),
    height: Math.round(800 / z),
    deviceScaleFactor: z,
    mobile: false,
  });
  await cdp.detach();
};

/** The first time a note shows at or after a moment of the load, in ms. */
function firstAfter(d: Dump, id: string, t: number): number | null {
  for (const s of d.samples) if (s.t >= t && s.n[id]?.[4]) return s.t;
  return null;
}

/** Notes that come back later than the plain note after a moment, by more than the margin. */
function lateAfter(d: Dump, refs: NoteRef[], t: number): string[] {
  const plain = refs.find((r) => r.name === 'plain')!;
  const p = firstAfter(d, plain.id, t);
  if (p === null) return ['plain: not back'];
  const out: string[] = [];
  for (const r of refs) {
    if (r.name === 'plain' || !r.screen) continue;
    const f = firstAfter(d, r.id, t);
    if (f === null) out.push(`${r.name}: not back`);
    else if (f - p > MARGIN_MS) out.push(`${r.name}: back ${Math.round(f - p)} ms after the plain note`);
  }
  return out;
}

test('P01 a cookie banner comes above everything, then goes', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  const cfg: LabCfg = { banner: { at: 1000, h: 90, off: 3500 } };
  await rows('P01', { context, written, origin }, [
    { label: 'banner, load 1', cfg },
    { label: 'banner, load 2', cfg },
  ]);
});

test('P02 a notice bar there at load goes', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  const cfg: LabCfg = { notice: { h: 60, off: 1500 } };
  await rows('P02', { context, written, origin }, [
    { label: 'notice, load 1', cfg },
    { label: 'notice, load 2', cfg },
  ]);
});

test('P03 a picture with no set size loads late above the slots', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  const cfg: LabCfg = { image: 1000 };
  await rows('P03', { context, written, origin }, [
    { label: 'image, load 1', cfg },
    { label: 'image, load 2', cfg },
  ]);
});

test('P04 a font swap', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  const cfg: LabCfg = { font: 1000 };
  await rows(
    'P04',
    { context, written, origin },
    [
      { label: 'font, load 1', cfg },
      { label: 'font, load 2', cfg },
    ],
    // A note on words follows its words exactly: plain, clock and beside are measured from their
    // own words. Ink on words grows with the font, so their size may change.
    { noSize: ['plain', 'clock', 'beside'] },
  );
});

test('P05 clocks, a counter and a price next to the notes change every second', async ({
  context,
  written,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  const cfg: LabCfg = { tick: true };
  await rows('P05', { context, written, origin }, [
    { label: 'tick, load 1', cfg, ms: 6000 },
    { label: 'tick, load 2', cfg, ms: 6000 },
  ]);
});

test('P06 the window gets narrower, then wide again', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  const page = await rows('P06', { context, written, origin }, [
    {
      label: 'resize, load 1',
      ms: 6000,
      actions: [
        { at: 2000, run: viewport(800, 800) },
        { at: 4000, run: viewport(1000, 800) },
      ],
    },
  ]);
  await page.setViewportSize({ width: 1000, height: 800 });
});

test('P07 width and height swap, as when a tablet turns', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  await rows('P07', { context, written, origin }, [
    {
      label: 'turn, load 1',
      ms: 6000,
      actions: [
        { at: 2000, run: viewport(800, 1000) },
        { at: 4000, run: viewport(1000, 800) },
      ],
    },
  ]);
});

test('P08 zoom to 125% and 150%', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  await rows('P08', { context, written, origin }, [
    {
      label: 'zoom, load 1',
      ms: 6500,
      actions: [
        { at: 2000, run: zoom(1.25) },
        { at: 3500, run: zoom(1.5) },
        { at: 5000, run: zoom(1) },
      ],
    },
  ]);
});

test('P09 a right-to-left page: written there, back in place on each load', async ({ context, origin }) => {
  test.setTimeout(budget(180_000));
  const ext = await extPage(context);
  const page = await openLab(context, origin, { rtl: true });
  await labReady(page);
  const probes = STANDARD.filter((p) =>
    ['inside', 'plain', 'dot', 'edgeLeft', 'edgeBottom', 'across'].includes(p.name),
  );
  const ids = await writeProbes(page, ext, labUrl(origin), probes);
  // The slots sit at the right edge of the window here, so the notes are the ones whose strokes stay
  // inside it. The judge measures from the landmark's left corner; the window keeps its width.
  const refs = await placesNow(page, probes, ids);
  const out = new Outcomes('P09');
  for (const [label, cfg] of [
    ['rtl, load 1', { rtl: true }],
    ['rtl, load 2', { rtl: true }],
    ['rtl, slots late 2 s', { rtl: true, slots: { sa: { at: 2000 }, sb: { at: 2000 } } }],
  ] as const) {
    const d = await cycle(page, { cfg, ms: 5000 });
    out.load(label, d, refs);
  }
  out.check();
});

test('P10 the slots’ section is built again by script with the same content', async ({
  context,
  written,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  const cfg: LabCfg = { rerender: 1500 };
  await rows('P10', { context, written, origin }, [
    { label: 'rebuilt, load 1', cfg },
    { label: 'rebuilt, load 2', cfg },
  ]);
});

test('P11 a page app route change and return', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  const { page, refs } = await seededLab(context, written, origin);
  const out = new Outcomes('P11');
  const d = await cycle(page, {
    ms: 7000,
    actions: [
      {
        at: 2000,
        run: (p) =>
          p.evaluate(() => (window as unknown as { adlab: { route(n: string): void } }).adlab.route('other')),
      },
      {
        at: 3500,
        run: (p) => p.evaluate(() => (window as unknown as { adlab: { home(): void } }).adlab.home()),
      },
    ],
  });
  out.load('before the route change', d, refs, { to: 2000, mayClip: ['scroller'] });
  // Back on the article: the page is built again; a short moment for it.
  const back = d.samples.find((s) => s.t >= 3500)?.t ?? 3500;
  out.load('after the return', d, refs, {
    from: back + 300,
    mayClip: ['scroller'],
    noTiming: refs.map((r) => r.name),
  });
  for (const l of lateAfter(d, refs, back)) out.add('after the return', l);
  out.check();
});

test('P12 back and forward', async ({ context, written, origin }) => {
  test.setTimeout(budget(120_000));
  const { page, refs } = await seededLab(context, written, origin);
  const out = new Outcomes('P12');
  await cycle(page, { ms: 3000 });
  for (const label of ['back 1', 'back 2']) {
    await page.goto(`${origin.a}/plain.html`);
    await page.waitForTimeout(800);
    await page.goBack({ waitUntil: 'commit' });
    const t = await page.evaluate(() => performance.now()).catch(() => 0);
    await page.waitForTimeout(5000);
    const d = await dump(page);
    out.load(label, d, refs, { from: Math.max(0, t - 100), mayClip: ['scroller'] });
    await page.goForward();
    await page.waitForTimeout(500);
    await page.goBack({ waitUntil: 'commit' });
    await page.waitForTimeout(3000);
    const d2 = await dump(page);
    out.load(`${label}, after forward and back`, d2, refs, { mayClip: ['scroller'] });
  }
  out.check();
});

test('P13 city clocks: two show the same time, and the row is reordered', async ({
  context,
  written,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  await rows('P13', { context, written, origin }, [
    { label: 'same digits', cfg: { tick: true, same: true }, ms: 6000 },
    { label: 'Tokyo moves to the front', cfg: { tick: true, reorder: 1500 }, ms: 6000 },
    { label: 'same digits, then reordered', cfg: { tick: true, same: true, reorder: 1500 }, ms: 6000 },
  ]);
});

/** From a documentation page with a map: a block comes above the map, inside its own section, after notes show. */
test('P14 a block comes inside the slots’ section, right above them, after the notes first show', async ({
  context,
  written,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  const cfg: LabCfg = { inner: { at: 300, h: 81 } };
  await rows('P14', { context, written, origin }, [
    { label: 'block at 0.3 s, load 1', cfg },
    { label: 'block at 0.3 s, load 2', cfg },
  ]);
});

/** The wheel turned in steps, a frame or two apart, as a finger or a trackpad scrolls the page. */
const wheel = (dy: number) => async (p: Page) => {
  await p.mouse.move(500, 300);
  for (let i = 0; i < 12; i++) {
    await p.mouse.wheel(0, dy / 12);
    await p.waitForTimeout(25);
  }
};

test('P15 the page scrolls down and back while a note sits on the bar fixed to the bottom of the screen', async ({
  context,
  written,
  origin,
}) => {
  // The probe reads during the scroll: the note on the bottom bar stays on its slot, and every
  // other note on its own landmark, in each read.
  test.setTimeout(budget(120_000));
  await rows('P15', { context, written, origin }, [
    {
      label: 'scroll, load 1',
      ms: 7000,
      actions: [
        { at: 2000, run: wheel(900) },
        { at: 3500, run: wheel(-400) },
        { at: 5000, run: wheel(-600) },
      ],
    },
  ]);
});

test('P16 a note on a city clock saved before its words were known as live, alone on the page with the plain note, while the clocks tick', async ({
  context,
  written,
  origin,
}) => {
  // As a build before this one saved a note on a clock whose words never changed while it was
  // open: no live part. No other note of the page needs the live text chunk, so nothing loaded it
  // at the start, and the note left the page for a frame when the minute changed past what the
  // words alone match. Two loads, each past a change of both digits of the minutes.
  test.setTimeout(budget(120_000));
  const keep = written.refs.filter((r) => r.name === 'clock' || r.name === 'plain');
  const ids = new Set(keep.map((r) => r.id));
  const items: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(written.items)) {
    const rec = v as { notes?: { id: string; anchor: Record<string, unknown> }[] };
    items[k] = Array.isArray(rec?.notes)
      ? {
          ...rec,
          notes: rec.notes
            .filter((n) => ids.has(n.id))
            .map((n) => {
              const { live: _, ...anchor } = n.anchor;
              return { ...n, anchor };
            }),
        }
      : v;
  }
  const { page } = await seededLab(context, { ...written, items }, origin, { tick: true });
  const out = new Outcomes('P16');
  for (const label of ['tick, load 1', 'tick, load 2']) {
    const d = await cycle(page, { cfg: { tick: true }, ms: 12_000 });
    out.load(label, d, keep);
  }
  out.check();
});

test('P17 the clocks tick past minute changes while the ad row changes: ads swap places, a banner comes and goes, a block comes above the slots and their section is built again', async ({
  context,
  written,
  origin,
}) => {
  // The owner saw notes on the city clocks blink once when the page's ad row changed. Every frame
  // of three loads, each through several minute changes of the clocks and every change of the
  // row, at the same time and apart.
  test.setTimeout(budget(180_000));
  const all: LabCfg = {
    tick: true,
    swap: 2500,
    banner: { at: 1200, h: 90, off: 6000 },
    inner: { at: 3500, h: 81 },
    rerender: 8000,
  };
  await rows('P17', { context, written, origin }, [
    { label: 'all changes apart, load 1', cfg: all, ms: 12_000 },
    { label: 'all changes apart, load 2', cfg: all, ms: 12_000 },
    {
      label: 'row built again on a minute change',
      cfg: { tick: true, swap: 2000, rerender: 2000, banner: { at: 2000, h: 90 } },
      ms: 8000,
    },
  ]);
});

test('G01 the section that held the notes is removed: only then they go to the tray, with markers', async ({
  context,
  written,
  origin,
}) => {
  test.setTimeout(budget(120_000));
  const { page, refs } = await seededLab(context, written, origin);
  const out = new Outcomes('G01');
  const pair = refs.filter((r) => PAIR.includes(r.name));
  const rest = refs.filter((r) => !PAIR.includes(r.name) && r.name !== 'textslot');
  const gone = async (label: string, d: Dump, at: number) => {
    const last = d.samples.at(-1)!;
    for (const r of pair) {
      if (last.n[r.id]?.[4]) out.add(label, `${r.name}: still drawn after its section is gone`);
      if (!last.tr[2].includes(r.id)) out.add(label, `${r.name}: no moved note marker`);
    }
    const cnt = trayNumber(last.tr);
    if (cnt < pair.length) out.add(label, `tray count ${cnt}, want at least ${pair.length}`);
    out.load(`${label}, the rest of the page`, d, rest, { tray: false, mayClip: ['scroller'] });
    if (at > 0) out.load(`${label}, before the section goes`, d, pair, { to: at, tray: false });
  };
  await gone('gone after 1.5 s', await cycle(page, { cfg: { gone: 1500 }, ms: 6000 }), 1500);
  await gone('gone at load', await cycle(page, { cfg: { gone: 0 }, ms: 6000 }), 0);
  // The section back: every note is back in place and the tray empties.
  const d = await cycle(page, { cfg: {}, ms: 5000 });
  out.load('section back', d, refs, { mayClip: ['scroller'] });
  out.check();
});
