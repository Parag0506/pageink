/**
 * Accessibility checks on the extension's own pages: what a keyboard, a screen reader or a
 * reader with low vision needs from each control.
 */
import type { Frame, Page } from '@playwright/test';
import { barClick, expect, inLayer, layerInfo, ring, stroke, tabId, test } from './fixtures';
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

test('in forced colours the pressed tools and the checked options show a border and the swatches keep their colours', async ({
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
    const sw = (label: string) => getComputedStyle(b(label).querySelector('.hib')!).backgroundColor;
    return {
      draw: edge(b('Draw')),
      pen: edge(b('Pen')),
      eraser: edge(b('Eraser')),
      swatches: new Set([sw('Pen'), sw('Marker')]).size,
    };
  });
  // Draw and the pen are pressed; the eraser is not.
  expect(look).toEqual({ draw: 'solid 2px', pen: 'solid 2px', eraser: 'none 0px', swatches: 2 });

  // Pressing the pen again opens its options. The checked ones are boxed, the swatches keep their colours.
  await barClick(page, 'Pen');
  await expect
    .poll(() => inLayer(page, (root) => root.querySelector<HTMLElement>('.iu .opt')!.hidden))
    .toBe(false);
  const opts = await inLayer(page, (root) => {
    const radios = [...root.querySelectorAll<HTMLElement>('.iu .opt [role=radio]')];
    const edge = (el: Element) => {
      const s = getComputedStyle(el);
      return `${s.borderTopStyle} ${s.borderTopWidth}`;
    };
    return {
      checked: radios.filter((r) => r.getAttribute('aria-checked') === 'true').map(edge),
      unchecked: [...new Set(radios.filter((r) => r.getAttribute('aria-checked') !== 'true').map(edge))],
      colours: new Set(
        [...root.querySelectorAll('.iu .opt .sw')].map((e) => getComputedStyle(e).backgroundColor),
      ).size,
    };
  });
  expect(opts?.checked).toEqual(['solid 2px', 'solid 2px']);
  expect(opts?.unchecked).toEqual(['none 0px']);
  expect(opts?.colours).toBe(8);

  // The eraser's options: its checked mode and size are boxed too, and the other options are not.
  await barClick(page, 'Eraser');
  await expect.poll(async () => (await layerInfo(page))?.bar?.tool).toBe('Eraser');
  await barClick(page, 'Eraser');
  await expect
    .poll(() =>
      inLayer(page, (root) => root.querySelector<HTMLElement>('.iu .opt')!.getAttribute('aria-label')),
    )
    .toBe('Eraser options');
  const eraser = await inLayer(page, (root) => {
    const radios = [...root.querySelectorAll<HTMLElement>('.iu .opt [role=radio]')];
    const edge = (el: Element) => {
      const s = getComputedStyle(el);
      return `${s.borderTopStyle} ${s.borderTopWidth}`;
    };
    return {
      checked: radios.filter((r) => r.getAttribute('aria-checked') === 'true').map(edge),
      unchecked: [...new Set(radios.filter((r) => r.getAttribute('aria-checked') !== 'true').map(edge))],
    };
  });
  expect(eraser?.checked).toEqual(['solid 2px', 'solid 2px']);
  expect(eraser?.unchecked).toEqual(['none 0px']);
});

/**
 * The options of each tool, open, in a light and a dark page. There is no axe in the repository and
 * none may be added, so this checks what axe would on this dialog: every radio has a name, every
 * group has a name and one checked radio, and the checked option stands out at 3:1.
 */
for (const [scheme, file] of [
  ['light', 'article.html'],
  ['dark', 'dark.html'],
] as const) {
  test(`${scheme}: the options of the pen, the marker and the eraser have names, one checked option in each group and enough contrast`, async ({
    context,
    origin,
    ext,
  }) => {
    const page = await context.newPage();
    await page.goto(`${origin.a}/${file}`);
    const tab = await tabId(ext, `${origin.a}/*`);
    await ext.evaluate((t) => chrome.tabs.sendMessage(t, { ink: 'draw', on: true }), tab);
    await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
    // The layer takes its theme from the page once it has ink to draw.
    await stroke(page, ring({ x: 300, y: 300 }, 40, 30));
    await expect.poll(async () => (await layerInfo(page))?.theme).toBe(scheme);
    const open = () => inLayer(page, (root) => root.querySelector<HTMLElement>('.iu .opt')?.hidden === false);
    for (const tool of ['Pen', 'Marker', 'Eraser']) {
      // A tool in use opens its options when pressed. Another tool is chosen by a press, then opened by a second.
      if ((await layerInfo(page))?.bar?.tool !== tool) {
        await barClick(page, tool);
        await expect.poll(async () => (await layerInfo(page))?.bar?.tool).toBe(tool);
      }
      await barClick(page, tool);
      await expect.poll(open).toBe(true);
      const dialog = await inLayer(page, (root) => {
        const opt = root.querySelector<HTMLElement>('.iu .opt')!;
        const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
        const lum = ([r = 0, g = 0, b = 0]: number[]) => {
          const f = (v: number) => {
            const x = v / 255;
            return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
        };
        const over = (top: number[], under: number[]) => {
          const a = top[3] ?? 1;
          return [0, 1, 2].map((i) => (top[i] ?? 0) * a + (under[i] ?? 0) * (1 - a));
        };
        /** What is behind an element, up to the dialog's own (opaque) surface. */
        const behind = (el: Element): number[] => {
          const stack: number[][] = [];
          for (let e: Element | null = el; e; e = e.parentElement) {
            stack.push(rgb(getComputedStyle(e).backgroundColor));
            if (e === opt) break;
          }
          return stack.reverse().reduce((under, c) => over(c, under), [255, 255, 255]);
        };
        const ratio = (a: number[], b: number[]) => {
          const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
          return (hi + 0.05) / (lo + 0.05);
        };
        const groups = [...opt.querySelectorAll<HTMLElement>('[role=radiogroup]')].map((g) => ({
          name: g.getAttribute('aria-label') ?? '',
          radios: g.querySelectorAll('[role=radio]').length,
          checked: g.querySelectorAll('[role=radio][aria-checked=true]').length,
        }));
        // The checked option's mark: the swatch ring or the box colour.
        const marks = [...opt.querySelectorAll<HTMLElement>('[role=radio][aria-checked=true]')].map((el) => {
          const s = getComputedStyle(el);
          const mark = el.classList.contains('c')
            ? getComputedStyle(el.querySelector('.sw')!)
                .boxShadow.match(/rgba?\([^)]*\)/g)
                ?.pop()
            : s.color;
          return ratio(over(rgb(mark ?? ''), behind(opt)), behind(opt));
        });
        const small = [...opt.querySelectorAll('[role=radio]')].filter((el) => {
          const r = el.getBoundingClientRect();
          return r.width < 24 || r.height < 24;
        }).length;
        const unnamed = [...opt.querySelectorAll('[role=radio]')].filter(
          (el) => !el.getAttribute('aria-label')?.trim(),
        ).length;
        return { name: opt.getAttribute('aria-label'), groups, marks, unnamed, small };
      });
      expect(dialog?.name).toBe(`${tool} options`);
      expect(dialog?.groups.map((g) => g.name)).toEqual([tool === 'Eraser' ? 'Mode' : 'Colour', 'Size']);
      for (const g of dialog?.groups ?? []) expect(g, g.name).toMatchObject({ checked: 1 });
      expect(dialog?.groups.map((g) => g.radios)).toEqual([{ Marker: 6, Eraser: 2 }[tool] ?? 8, 5]);
      expect(dialog?.marks.length).toBe(2);
      for (const r of dialog?.marks ?? []) expect(r).toBeGreaterThanOrEqual(3);
      expect(dialog?.unnamed).toBe(0);
      expect(dialog?.small).toBe(0);
    }
  });
}

const CONTROLS = new Set([
  'button',
  'checkbox',
  'combobox',
  'link',
  'menuitem',
  'menuitemradio',
  'radio',
  'spinbutton',
  'switch',
  'tab',
  'textbox',
]);

/** Controls in the accessibility tree of the page, closed shadow roots included, that have no name. */
async function unnamed(page: Page): Promise<string[]> {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { nodes } = (await cdp.send('Accessibility.getFullAXTree')) as {
      nodes: { ignored: boolean; role?: { value: string }; name?: { value: string } }[];
    };
    const controls = nodes.filter((n) => !n.ignored && CONTROLS.has(n.role?.value ?? ''));
    expect(controls.length).toBeGreaterThan(0);
    return controls.filter((n) => !n.name?.value.trim()).map((n) => n.role?.value ?? '');
  } finally {
    await cdp.detach();
  }
}

/** Tab through the page and list each stop that has no visible box, so focus cannot be seen there. */
async function unseenStops(page: Page, stops: number): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < stops; i++) {
    await page.keyboard.press('Tab');
    const r = await page.evaluate(() => {
      const a = document.activeElement as HTMLElement | null;
      if (!a || a === document.body) return null;
      const b = a.getBoundingClientRect();
      return b.width > 2 && b.height > 2 ? null : `${a.tagName.toLowerCase()}#${a.id}`;
    });
    if (r) out.push(r);
  }
  return out;
}

test('every control on the bar, its menu and the extension pages has a name, and each tab stop can be seen', async ({
  context,
  origin,
  ext,
  extId,
}) => {
  const page = await context.newPage();
  // A page with no controls of its own, so every control in the tree is the extension's.
  await page.goto(`${origin.a}/plain.html`);
  const tab = await tabId(ext, `${origin.a}/*`);
  await ext.evaluate((t) => chrome.tabs.sendMessage(t, { ink: 'draw', on: true }), tab);
  await expect.poll(async () => (await layerInfo(page))?.bar?.draw).toBe(true);
  await inLayer(page, (root) => root.querySelector<HTMLElement>('.iu button[aria-label="More"]')!.focus());
  await page.keyboard.press('Enter');
  await expect
    .poll(() => inLayer(page, (root) => root.querySelector<HTMLElement>('.iu .menu')!.hidden))
    .toBe(false);
  expect(await unnamed(page)).toEqual([]);
  // The options of the pen: every radio in them has a name too.
  await page.keyboard.press('Escape');
  await inLayer(page, (root) => root.querySelector<HTMLElement>('.iu button[aria-label="Pen"]')!.focus());
  await page.keyboard.press('Enter');
  await expect
    .poll(() => inLayer(page, (root) => root.querySelector<HTMLElement>('.iu .opt')!.hidden))
    .toBe(false);
  expect(await unnamed(page)).toEqual([]);
  // And the eraser's: the first Enter on its button picks it, the second opens the dialog.
  await page.keyboard.press('Escape');
  await inLayer(page, (root) => root.querySelector<HTMLElement>('.iu button[aria-label="Eraser"]')!.focus());
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect
    .poll(() =>
      inLayer(page, (root) => root.querySelector<HTMLElement>('.iu .opt')!.getAttribute('aria-label')),
    )
    .toBe('Eraser options');
  expect(await unnamed(page)).toEqual([]);

  const p = await context.newPage();
  await p.goto(`chrome-extension://${extId}/popup.html?tab=${tab}`);
  await expect(p.locator('#host')).toHaveText('localhost');
  expect(await unnamed(p)).toEqual([]);
  for (const h of ['welcome', 'library', 'settings']) {
    await p.goto(`chrome-extension://${extId}/options.html#${h}`);
    await expect(
      p.locator(`#${h === 'welcome' ? 'welcome-done' : h === 'library' ? 'import' : 'site-add'}`),
    ).toBeVisible();
    expect(await unnamed(p), h).toEqual([]);
    expect(await unseenStops(p, 30), h).toEqual([]);
  }
  await p.goto(`chrome-extension://${extId}/pdf.html`);
  await expect(p.locator('#empty')).toBeVisible();
  expect(await unnamed(p)).toEqual([]);
});
