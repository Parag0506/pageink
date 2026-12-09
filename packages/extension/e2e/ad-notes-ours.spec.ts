/**
 * Ad notes: PageInk's own boxes on the page. O01: a stroke over PageInk's own note (the dark note
 * that says what to allow, fixed at the top of the stack) is the page's: it is never tied to that
 * note, is drawn, and scrolls with the page after the note goes. The note is fixed and on top, so
 * without the rule that leaves PageInk's own elements out, the stroke is taken for a bar's and
 * hidden when the note goes.
 *
 * The rule lives in the viewer's test of what is PageInk's own (core/src/app/view.ts, isOurs),
 * which the frames work changes: this row runs on the joined code, with INK_JOINED=1.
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

/** PageInk's own note, as the background shows it (background/tell.ts noteIn). */
const ourNote = (p: Page) =>
  p.evaluate(() => {
    const host = document.createElement('ink-note');
    // The mark of everything of ours, as tell.ts sets it (OURS in pageink-core/brand).
    host.setAttribute('data-ink', '');
    host.style.cssText =
      'all:initial;position:fixed;z-index:2147483647;max-width:280px;right:64px;top:40%;display:block';
    const box = document.createElement('div');
    box.setAttribute('role', 'status');
    box.textContent =
      'PageInk is not allowed in the app on this page. What you write on the app stays on the page.';
    box.style.cssText =
      'display:block;padding:10px 12px;border-radius:8px;background:#222;color:#fff;font:14px/1.35 system-ui,sans-serif;width:256px';
    host.attachShadow({ mode: 'closed' }).append(box);
    document.documentElement.append(host);
    const r = host.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });

test('O01 a stroke over PageInk’s own note is the page’s: never tied to that note, drawn, and it scrolls with the page after the note goes', async ({
  context,
  origin,
}) => {
  test.skip(
    !process.env.INK_JOINED,
    'runs on the joined code (the frames work leaves PageInk’s own note out)',
  );
  test.setTimeout(budget(90_000));
  const ext = await extPage(context);
  const page = await openLab(context, origin, {});
  await page.setViewportSize({ width: 1000, height: 800 });
  await page.waitForTimeout(600);
  const url = labUrl(origin);
  const found: string[] = [];
  const ids = await writeProbes(page, ext, url, [
    {
      name: 'ours',
      lm: 'p2',
      strokes: async (p: Page) => {
        const b = await ourNote(p);
        return [scribble({ x: b.x + b.w / 2 - 40, y: b.y + b.h / 2 }, 80, 30)];
      },
    },
  ]);
  const id = ids.ours!;
  const n = (await notesOf(ext, url)).find((x) => x.id === id)! as unknown as {
    anchor: { path: { css: string }; refs?: { k?: number }[] };
  };
  if (/ink-note/i.test(n.anchor.path.css)) found.push(`anchor on our note: ${n.anchor.path.css}`);
  if (n.anchor.refs?.some((f) => f.k === 4)) found.push('kept a screen edge, as a note on a bar');
  // The note goes, as ours does after a while; the page scrolls: the stroke moves with the page.
  await page.evaluate(() => document.querySelector('ink-note')?.remove());
  await page.waitForTimeout(600);
  const at = async () => (await dump(page)).samples.at(-1)?.n[id];
  const a = await at();
  if (!a?.[4]) found.push('not drawn after our note went');
  await page.evaluate(() => scrollBy(0, 200));
  await page.waitForTimeout(600);
  const b = await at();
  if (a?.[4] && b?.[4] && Math.abs(a[1] - b[1] - 200) > 1)
    found.push(`moved ${Math.round(a[1] - b[1])} px for a 200 px scroll`);
  console.log(`ADNOTES ${JSON.stringify({ row: 'O01', findings: found })}`);
  expect(found).toEqual([]);
});
