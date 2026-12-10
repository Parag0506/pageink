/**
 * Ad notes: the bar fixed to the bottom of the screen is empty for a moment while its ad is put in
 * again, as on a clock site. R01: the bar collapses to nothing while the loop is written over it and
 * comes back 1 s later. R02: the bar is taken out and a new one made in its place 1.5 s later.
 * Either way the loop is the bar's: it keeps the screen edge the bar is pinned to, and after a
 * reload it stays on the screen while the page scrolls. R03: the bar is closed for good 2 s before
 * the loop: the page is under it, and it scrolls with the page.
 */
import type { Page } from '@playwright/test';
import {
  budget,
  dump,
  expect,
  extPage,
  labUrl,
  notesOf,
  openLab,
  scribble,
  test,
  writeProbes,
} from './ad-notes-kit';

type Act = 'collapse' | 'remake' | 'closed';

/** Empties the bar as the row says, right before the loop, and puts it back after 1 s. */
const empty = (p: Page, act: Act) =>
  p.evaluate(async (a) => {
    const bar = document.getElementById('sticky')!;
    if (a === 'collapse') {
      const was = bar.getAttribute('style');
      bar.style.cssText += ';height:0;overflow:hidden';
      setTimeout(() => (was === null ? bar.removeAttribute('style') : bar.setAttribute('style', was)), 1000);
    } else {
      const copy = bar.cloneNode(true) as HTMLElement;
      bar.remove();
      if (a === 'remake') setTimeout(() => document.body.append(copy), 1500);
      else await new Promise((r) => setTimeout(r, 2000));
    }
  }, act);

async function row(
  f: { context: Parameters<typeof extPage>[0]; origin: Parameters<typeof openLab>[1] },
  act: Act,
) {
  const ext = await extPage(f.context);
  const page = await openLab(f.context, f.origin, {});
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.locator('#se iframe').waitFor();
  await page.waitForTimeout(800);
  const url = labUrl(f.origin);
  // A loop on the page's words first: PageInk has its chunks in, as on a page written on before.
  const ids = await writeProbes(page, ext, url, [
    {
      name: 'first',
      lm: 'p2',
      strokes: async (p: Page) => {
        const r = await p.evaluate(() => {
          const b = document.querySelector('p')!.getBoundingClientRect();
          return { x: b.left, y: b.top };
        });
        return [scribble({ x: r.x + 80, y: r.y + 10 }, 50, 16)];
      },
    },
    {
      name: 'bar',
      lm: 'se',
      strokes: async (p: Page) => {
        const r = await p.evaluate(() => {
          const b = document.querySelector('#se iframe')!.getBoundingClientRect();
          return { x: b.left, y: b.top, h: b.height };
        });
        await empty(p, act);
        return [scribble({ x: r.x + 120, y: r.y + r.h / 2 }, 60, 30)];
      },
    },
  ]);
  const id = ids.bar!;
  const n = (await notesOf(ext, url)).find((x) => x.id === id)! as unknown as {
    anchor: { refs?: { k?: number }[] };
  };
  const edge = !!n.anchor.refs?.some((r) => r.k === 4);
  await page.reload();
  await page.locator('#se iframe').waitFor();
  await page.waitForTimeout(1500);
  const at = async () => (await dump(page)).samples.at(-1)?.n[id];
  const a = await at();
  await page.evaluate(() => scrollBy(0, 300));
  await page.waitForTimeout(700);
  const b = await at();
  const moved = a?.[4] && b?.[4] ? Math.round(a[1] - b[1]) || 0 : 'not drawn';
  return { edge, moved };
}

for (const [name, act, want] of [
  [
    'R01 the bar collapses to nothing while the loop is written over it, back 1 s later: the loop is the bar’s',
    'collapse',
    { edge: true, moved: 0 },
  ],
  [
    'R02 the bar is taken out and made again 1.5 s later: a loop written in between is the bar’s',
    'remake',
    { edge: true, moved: 0 },
  ],
  [
    'R03 the bar closed for good 2 s before: a loop written there is the page’s and scrolls with it',
    'closed',
    { edge: false, moved: 300 },
  ],
] as const)
  test(name, async ({ context, origin }) => {
    test.setTimeout(budget(90_000));
    const got = await row({ context, origin }, act);
    const found =
      JSON.stringify(got) === JSON.stringify(want)
        ? []
        : [`${JSON.stringify(got)}, want ${JSON.stringify(want)}`];
    console.log(`ADNOTES ${JSON.stringify({ row: name.slice(0, 3), findings: found })}`);
    expect(found).toEqual([]);
  });
