/**
 * Accessibility checks on the extension's own pages: what a keyboard, a screen reader or a
 * reader with low vision needs from each control.
 */
import type { Frame, Page } from '@playwright/test';
import { expect, inLayer, layerInfo, tabId, test } from './fixtures';
import { pdfServer, ready, viewerOf } from './pdf-kit';

/**
 * Contrast of each text field's and select's edge against what is behind the field, as WCAG
 * 1.4.11 counts it: the field's outline must stand out at 3:1 or more.
 */
function fieldEdges(target: Page | Frame, selector: string) {
  return target.evaluate((sel) => {
    const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
    const lum = ([r = 0, g = 0, b = 0]: number[]) => {
      const f = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const over = (top: number[], under: number[]) => {
      const a = top[3] ?? 1;
      return [0, 1, 2].map((i) => (top[i] ?? 0) * a + (under[i] ?? 0) * (1 - a));
    };
    /** The colour behind an element: its ancestors' backgrounds laid over each other. */
    const behind = (el: Element | null): number[] => {
      const stack: number[][] = [];
      for (let e = el; e; e = e.parentElement) stack.push(rgb(getComputedStyle(e).backgroundColor));
      return stack.reverse().reduce((under, c) => over(c, under), [255, 255, 255]);
    };
    return [...document.querySelectorAll<HTMLElement>(sel)]
      .filter((el) => el.getClientRects().length > 0)
      .map((el) => {
        const a = lum(over(rgb(getComputedStyle(el).borderTopColor), behind(el)));
        const b = lum(behind(el.parentElement));
        const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
        return `${el.id || el.tagName}: ${ratio >= 3 ? 'ok' : ratio.toFixed(2)}`;
      });
  }, selector);
}

const FIELDS = 'input[type=text],input[type=number],input[type=search],input[type=password],select';

for (const scheme of ['light', 'dark'] as const) {
  test(`${scheme}: the edges of text fields and selects stand out at 3:1`, async ({ context, extId }) => {
    const p = await context.newPage();
    await p.emulateMedia({ colorScheme: scheme });
    await p.goto(`chrome-extension://${extId}/options.html#settings`);
    await expect(p.locator('#site-add')).toBeVisible();
    const settings = await fieldEdges(p, FIELDS);
    expect(settings.length).toBeGreaterThanOrEqual(7);
    for (const f of settings) expect(f).toMatch(/: ok$/);

    const srv = await pdfServer();
    try {
      const page = await context.newPage();
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(`${srv.url}/doc.pdf`);
      const v = await viewerOf(page);
      await ready(v);
      expect(await fieldEdges(v, '#page')).toEqual(['page: ok']);
    } finally {
      srv.close();
    }
  });
}

test('in forced colours the pressed tools show a border and the pen swatches keep their colours', async ({
  context,
  origin,
  ext,
}) => {
  const page = await context.newPage();
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto(`${origin.a}/article.html`);
  const tab = await tabId(ext, `${origin.a}/*`);
  await ext.evaluate((t) => chrome.tabs.sendMessage(t, { ink: 'draw', on: true }), tab);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  const look = await inLayer(page, (root) => {
    const b = (label: string) => root.querySelector<HTMLElement>(`.iu .bar button[aria-label="${label}"]`)!;
    const edge = (el: HTMLElement) => {
      const s = getComputedStyle(el);
      return `${s.borderTopStyle} ${s.borderTopWidth}`;
    };
    const sw = (label: string) => getComputedStyle(b(label).querySelector('.sw')!).backgroundColor;
    return {
      draw: edge(b('Draw')),
      pen: edge(b('Pen, first colour')),
      eraser: edge(b('Eraser')),
      swatches: new Set([sw('Pen, first colour'), sw('Pen, second colour')]).size,
    };
  });
  // Draw and the first pen are pressed; the eraser is not.
  expect(look).toEqual({ draw: 'solid 2px', pen: 'solid 2px', eraser: 'none 0px', swatches: 2 });
});
