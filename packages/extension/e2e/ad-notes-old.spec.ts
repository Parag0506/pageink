/**
 * Ad notes: notes written by an earlier build, placed by this one. The owner's iPad holds notes
 * written by 034891d, so each such note must show where it was written, within the outcomes'
 * margins, out of the tray, on load, after a reload and while the page scrolls.
 *
 * The notes are the standard set plus a note on a sticky banner (lab option `band`) and one across
 * the top edge of the bar fixed to the bottom of the screen, written with real input by the
 * 034891d bench build. Its record and the places it drew them at are kept in
 * e2e/ad-notes/old-034891d.json, so the test needs no old build.
 *
 * To write them again: build the bench variant at 034891d and give its folder as INK_OLD_BENCH.
 * Then the test writes the notes with that build in a profile, keeps the record in the file, puts
 * this build in the old build's folder, as an update does, and opens the same profile with it for
 * the checks. The folder decides the extension's id and so its storage.
 */
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { BrowserContext, Page } from '@playwright/test';
import { pageKeyOf } from 'pageink-core/hash';
import { seed } from '../src/testing/records';
import {
  type Action,
  budget,
  cycle,
  expect,
  extPage,
  type LabCfg,
  labReady,
  labUrl,
  mainRefs,
  moveItems,
  Outcomes,
  openLab,
  type ProbeSpec,
  placesNow,
  probeExtDir,
  rangesOf,
  STANDARD,
  scribble,
  setRanges,
  test,
  type Written,
  writeProbes,
} from './ad-notes-kit';
import { benchDir, dropProfile, launch, newProfile, readStorage, seedStorage } from './fixtures';

const FILE = resolve(import.meta.dirname, 'ad-notes/old-034891d.json');
const CFG: LabCfg = { band: true };

/** The notes 034891d wrote: the standard set, the sticky banner and the bottom bar's top edge. */
const PROBES: ProbeSpec[] = [
  ...STANDARD,
  {
    name: 'band',
    lm: 'band',
    strokes: async (p) => {
      const b = (await p.locator('#bandad').boundingBox())!;
      return [scribble({ x: b.x + b.width / 2, y: b.y + b.height / 2 }, 60, 26)];
    },
  },
  {
    name: 'barEdge',
    lm: 'se',
    strokes: async (p) => {
      const e = (await p.locator('#se iframe').boundingBox())!;
      return [scribble({ x: e.x + 300, y: e.y - 6 }, 50, 40)];
    },
  },
];

/** The wheel turned in steps, a frame or two apart, as a finger or a trackpad scrolls the page. */
const wheel = (dy: number) => async (p: Page) => {
  await p.mouse.move(500, 300);
  for (let i = 0; i < 12; i++) {
    await p.mouse.wheel(0, dy / 12);
    await p.waitForTimeout(25);
  }
};

/** Writes the notes with the old build in this profile and keeps them in the file. */
async function writeOld(dir: string, profile: string, origin: Written['origin']): Promise<Written> {
  const ctx = await launch(profile, [probeExtDir], dir);
  try {
    const ext = await extPage(ctx);
    const page = await openLab(ctx, origin, CFG, { fast: true });
    await labReady(page);
    const url = labUrl(origin);
    const ids = await writeProbes(page, ext, url, PROBES);
    const refs = await placesNow(page, PROBES, ids);
    const key = pageKeyOf(url);
    const rec = (await readStorage(ext, [key]))[key];
    const w: Written = { origin, items: seed(rec as never), refs, ranges: await rangesOf(page) };
    writeFileSync(FILE, `${JSON.stringify(w, null, 1)}\n`);
    return w;
  } finally {
    await ctx.close();
  }
}

test('O01 notes written by 034891d: each in place and out of the tray on load, after a reload and while the page scrolls', async ({
  origin,
}) => {
  test.setTimeout(budget(300_000));
  const old = process.env.INK_OLD_BENCH;
  const profile = newProfile();
  // One folder for both builds, so the extension keeps its id and its storage across the update.
  const slot = join(mkdtempSync(join(process.env.INK_E2E_PROFILES ?? tmpdir(), 'ink-ext-')), 'ext');
  let ctx: BrowserContext | undefined;
  try {
    let w: Written;
    if (old) {
      cpSync(old, slot, { recursive: true });
      w = await writeOld(slot, profile, origin);
      rmSync(slot, { recursive: true, force: true });
    } else {
      expect(existsSync(FILE), 'the stored records of 034891d').toBe(true);
      w = JSON.parse(readFileSync(FILE, 'utf8')) as Written;
    }
    // This build, in the same profile when the old build wrote in it, else in a fresh one with the
    // old build's record seeded as stored.
    cpSync(benchDir, slot, { recursive: true });
    ctx = await launch(profile, [probeExtDir], slot);
    const ext = await extPage(ctx);
    if (!old) await seedStorage(ext, moveItems(w.items, w.origin, origin));
    const page = await openLab(ctx, origin, CFG);
    await setRanges(page, w.ranges);
    const refs = mainRefs(w.refs);
    const out = new Outcomes('O01');
    const loads: { label: string; ms?: number; actions?: Action[] }[] = [
      { label: 'load' },
      { label: 'reload' },
      {
        label: 'scroll',
        ms: 7000,
        actions: [
          { at: 2000, run: wheel(900) },
          { at: 3500, run: wheel(-400) },
          { at: 5000, run: wheel(-600) },
        ],
      },
    ];
    for (const l of loads) {
      const d = await cycle(page, { cfg: CFG, ms: l.ms ?? 5000, actions: l.actions });
      out.load(l.label, d, refs, { mayClip: ['scroller'], tray: false });
    }
    out.check();
  } finally {
    await ctx?.close();
    dropProfile(profile);
    rmSync(resolve(slot, '..'), { recursive: true, force: true });
  }
});
