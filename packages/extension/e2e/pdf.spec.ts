import { readFileSync, writeFileSync } from 'node:fs';
import { hashKey, idxKey, pageKeyOf } from 'pageink-core/hash';
import { NAME } from '../src/brand';
import {
  allNotes,
  barClick,
  centre,
  expect,
  inkCentroid,
  inLayer,
  layerInfo,
  line,
  type Pt,
  readStorage,
  records,
  ring,
  seedStorage,
  shotPath,
  stroke,
  tabId,
  test,
} from './fixtures';
import { extensionRequests, forbidden, packageReads } from './netlog';
import {
  DOC,
  frameBarClick,
  inkCount,
  notePoint,
  pageBox,
  pdfServer,
  pickPdf,
  ready,
  showPage,
  viewerOf,
  wordBox,
  wordPoint,
} from './pdf-kit';
import { CJK_TEXT, DATA_PARTS } from './pdfs';

let srv: Awaited<ReturnType<typeof pdfServer>>;
test.beforeAll(async () => {
  srv = await pdfServer();
});
test.afterAll(() => srv.close());

const near = (a: number, b: number, tol: number) => expect(Math.abs(a - b)).toBeLessThan(tol);

test('a PDF address opens in the ink viewer; ink on page 2 stays on the same PDF point through reload, zoom and resize', async ({
  context,
  ext,
}) => {
  const url = `${srv.url}/doc.pdf`;
  // The server is shared by the file, so only this test's reads are counted.
  const hits0 = srv.hits('/doc.pdf');
  const page = await context.newPage();
  await page.goto(url);
  const v = await viewerOf(page);
  await ready(v);
  // The address bar keeps the PDF address and the tab shows the PDF's title.
  expect(page.url()).toBe(url);
  await expect(page).toHaveTitle('PageInk test paper');
  expect(await v.locator('.page').count()).toBe(12);
  await expect(v.locator('#count')).toHaveText('of 12');

  await showPage(v, 2);
  await expect(v.locator('#page')).toHaveValue('2');
  const w = await wordBox(v, 2, 'quokka2');
  await stroke(page, ring(centre(w), w.w / 2 + 10, w.h / 2 + 8));
  await expect.poll(async () => (await allNotes(ext)).length).toBe(1);

  // The record is keyed by the PDF's own address, and the site index lists it.
  const recs = await records(ext);
  const rec = Object.values(recs)[0]!;
  expect(rec.key).toBe(url);
  expect(Object.keys(recs)).toEqual([pageKeyOf(url)]);
  expect((rec as unknown as { urls: string[] }).urls).toContain(url);
  const idx = (await readStorage(ext, [idxKey('127.0.0.1')]))[idxKey('127.0.0.1')] as {
    m: Record<string, string>;
  };
  expect(idx.m[hashKey(url)]).toBe(hashKey(url));
  const note = rec.notes[0]!;
  expect(note.anchor.type).toBe('media');
  expect((note.anchor as unknown as { media: { src: string } }).media.src).toBe('ink-pdf-page-2');
  expect(note.anchor.quote.exact).toBe('Page 2');

  const at = async () => {
    const n = await notePoint(v, 2);
    const t = await wordPoint(v, 2, 'quokka2');
    return n && { dx: n.x - t.x, dy: n.y - t.y, w: n.w };
  };
  const first = (await at())!;
  expect(first).not.toBeNull();

  // Reload: the same address, the same ink, on the same point of the page.
  await page.reload();
  const v2 = await viewerOf(page);
  await ready(v2);
  await showPage(v2, 2);
  await expect.poll(async () => (await inkCount(v2)).notes).toBe(1);
  const again = async () => {
    const n = await notePoint(v2, 2);
    const t = await wordPoint(v2, 2, 'quokka2');
    return n && { dx: n.x - t.x, dy: n.y - t.y, w: n.w };
  };
  const check = async (label: string) => {
    await expect
      .poll(
        async () => {
          const a = await again();
          return a ? Math.abs(a.dx - first.dx) + Math.abs(a.dy - first.dy) + Math.abs(a.w - first.w) : 1;
        },
        { message: label },
      )
      .toBeLessThan(0.006);
  };
  await check('after reload');

  // Zoom in twice, out three times, then fit: the ink stays on the word.
  const zoomOf = () => v2.locator('#zoom').textContent();
  const z0 = await zoomOf();
  await v2.locator('#zoom-in').click();
  await v2.locator('#zoom-in').click();
  await expect.poll(zoomOf).not.toBe(z0);
  await showPage(v2, 2);
  await check('after zoom in');
  for (let i = 0; i < 3; i++) await v2.locator('#zoom-out').click();
  await showPage(v2, 2);
  await check('after zoom out');
  // Keyboard zoom.
  await v2
    .locator('main')
    .click({ position: { x: 4, y: 4 } })
    .catch(() => {});
  await page.keyboard.press('Control+=');
  await showPage(v2, 2);
  await check('after keyboard zoom');

  // Resize the window. Fit width follows it.
  await v2.locator('#fit').click();
  await page.setViewportSize({ width: 700, height: 800 });
  await showPage(v2, 2);
  // Fit width: the page fills the narrower window without spilling over.
  await expect.poll(async () => (await pageBox(v2, 2)).w).toBeLessThanOrEqual(700 - 32);
  expect((await pageBox(v2, 2)).w).toBeGreaterThan(600);
  await showPage(v2, 2);
  await check('after resize');
  await page.screenshot({ path: shotPath('pdf-ink-light') });
  await page.emulateMedia({ colorScheme: 'dark' });
  await check('in dark mode');
  await page.screenshot({ path: shotPath('pdf-ink-dark') });
  // One read of the address for the viewer, besides the browser's own load. Both may come from the cache.
  expect(srv.hits('/doc.pdf') - hits0).toBeLessThanOrEqual(4);
});

test('at the top of its tab, as in Safari, the viewer shows the PDF address, finds the notes written on that address, and a restored tab of its own address opens it with them', async ({
  context,
  ext,
  extId,
}) => {
  const url = `${srv.url}/doc.pdf`;
  // A note written on the PDF the way Chrome shows it, the viewer in a frame under the PDF address.
  const page = await context.newPage();
  await page.goto(url);
  const framed = await viewerOf(page);
  await ready(framed);
  await expect(framed.locator('#source')).toBeHidden();
  await showPage(framed, 2);
  const w = await wordBox(framed, 2, 'quokka2');
  await stroke(page, ring(centre(w), w.w / 2 + 10, w.h / 2 + 8));
  await expect.poll(async () => (await allNotes(ext)).length).toBe(1);

  // As Safari does: the PDF chunk of this tab hands the bytes to the background, and the viewer
  // page takes the tab's place, with the PDF address after #src=.
  const tab = await tabId(ext, url);
  // The bytes the PDF chunk would have read again, sent from a content script of that tab.
  const keep = (t: number) =>
    ext.evaluate(
      async ([t, u, d]) => {
        const [r] = await chrome.scripting.executeScript({
          target: { tabId: t as number },
          args: [u as string, d as string],
          func: (a: string, data: string) => chrome.runtime.sendMessage({ ink: 'pdfKeep', url: a, data }),
        });
        return r?.result;
      },
      [t, url, Buffer.from(DOC).toString('base64')] as const,
    );
  const kept = await keep(tab);
  expect(kept).toBe(true);
  const viewerUrl = `chrome-extension://${extId}/pdf.html#src=${encodeURIComponent(url)}`;
  await page.goto(viewerUrl);
  const top = page.mainFrame();
  await ready(top);
  // The address bar shows the viewer's address, so the bar shows the PDF's own, as a link to it.
  const source = top.locator('#source');
  await expect(source).toBeVisible();
  await expect(source).toHaveAttribute('href', url);
  await expect(source).toHaveText(url.replace(/^https?:\/\//, ''));
  // The note written on Chrome's path is there: the record is the PDF address's.
  await showPage(top, 2);
  await expect.poll(async () => (await inkCount(top)).notes).toBe(1);
  // One more note here joins the same record, under the PDF's own address.
  const w2 = await wordBox(top, 2, 'quokka2');
  await page.waitForTimeout(1700);
  await stroke(page, ring({ x: centre(w2).x, y: centre(w2).y + 60 }, 20, 12));
  await expect.poll(async () => (await allNotes(ext)).length).toBe(2);
  const recs = await records(ext);
  expect(Object.keys(recs)).toEqual([pageKeyOf(url)]);
  expect(Object.values(recs)[0]!.key).toBe(url);

  // A restored tab of the viewer's address, the PDF handed over again for that tab: it opens with
  // both notes. (With no bytes, the viewer loads the PDF address in the tab again; the simulator
  // covers that path in Safari, and the next test in Chromium.)
  const later = await context.newPage();
  await later.goto(url);
  await ready(await viewerOf(later));
  expect(await keep(await tabId(ext, url))).toBe(true);
  await later.goto(viewerUrl);
  const v = later.mainFrame();
  await ready(v);
  await expect(v.locator('#source')).toHaveAttribute('href', url);
  await showPage(v, 2);
  await expect.poll(async () => (await inkCount(v)).notes).toBe(2);
});

test('a bookmark or a restored tab of the viewer address with no bytes kept loads the PDF address in its tab, and the viewer takes it over with its notes on the same words', async ({
  context,
  ext,
  extId,
}) => {
  const url = `${srv.url}/doc.pdf`;
  const page = await context.newPage();
  await page.goto(url);
  const framed = await viewerOf(page);
  await ready(framed);
  await showPage(framed, 2);
  const w = await wordBox(framed, 2, 'quokka2');
  await stroke(page, ring(centre(w), w.w / 2 + 10, w.h / 2 + 8));
  await expect.poll(async () => (await allNotes(ext)).length).toBe(1);
  const place = async (v: Awaited<ReturnType<typeof viewerOf>>) => {
    const n = await notePoint(v, 2);
    const t = await wordPoint(v, 2, 'quokka2');
    return n && { dx: n.x - t.x, dy: n.y - t.y, w: n.w };
  };
  const first = (await place(framed))!;
  expect(first).not.toBeNull();

  // A new tab opens the viewer's own address, as a bookmark or a restored tab does. No bytes are
  // kept for it, so the viewer loads the PDF address in the same tab.
  const later = await context.newPage();
  const loads: string[] = [];
  later.on('framenavigated', (f) => {
    if (f === later.mainFrame()) loads.push(f.url());
  });
  await later.goto(`chrome-extension://${extId}/pdf.html#src=${encodeURIComponent(url)}`);
  await expect.poll(() => later.url()).toBe(url);
  const v = await viewerOf(later);
  await ready(v);
  await showPage(v, 2);
  await expect.poll(async () => (await inkCount(v)).notes).toBe(1);
  await expect
    .poll(async () => {
      const a = await place(v);
      return a ? Math.abs(a.dx - first.dx) + Math.abs(a.dy - first.dy) + Math.abs(a.w - first.w) : 1;
    })
    .toBeLessThan(0.006);
  // One load of the PDF address after the viewer's: no loop.
  expect(loads.filter((u) => u === url)).toHaveLength(1);
  // The extension's one navigation is recorded, and allowed: the address its own address names.
  expect(
    extensionRequests(context)
      .filter((r) => r.type === 'Document')
      .map((r) => [r.url, r.at?.split('#')[1]]),
  ).toEqual([[url, `src=${encodeURIComponent(url)}`]]);
  expect(forbidden(context)).toEqual([]);
});

test('the allowance for the viewer loading its PDF address is exact: another address, a scheme that is not the web, or another page is refused', async ({
  context,
  extId,
}) => {
  const page = await context.newPage();
  await page.goto('about:blank');
  const viewer = (src: string) => `chrome-extension://${extId}/pdf.html#src=${encodeURIComponent(src)}`;
  const from = `chrome-extension://${extId}/chunks/pdf-x.js`;
  const url = `${srv.url}/doc.pdf`;
  const made = [
    // Another address than the one the viewer's own address names.
    { url: `${srv.url}/other.pdf`, at: viewer(url) },
    // A viewer address that names an address that is not on the web.
    { url: 'file:///etc/hosts', at: viewer('file:///etc/hosts') },
    { url, at: `chrome-extension://${extId}/pdf.html#src=data%3Aapplication%2Fpdf%2CJVBERi0=` },
    // Another page of the extension, and a script of another extension.
    { url, at: `chrome-extension://${extId}/options.html#src=${encodeURIComponent(url)}` },
    { url, at: viewer(url), from: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/x.js' },
    // Not a navigation: a read of the same address from the viewer page.
    { url, at: viewer(url), type: 'Fetch' },
  ].map((m) => ({ from, doc: m.url, type: 'Document', ...m }));
  const log = extensionRequests(context);
  log.push(...made);
  try {
    expect(forbidden(context)).toHaveLength(made.length);
    // The one it allows.
    log.push({ url, from, doc: url, type: 'Document', at: viewer(url) });
    expect(forbidden(context)).toHaveLength(made.length);
  } finally {
    log.splice(0);
  }
});

test('the viewer never loads an address after #src= that is not on the web', async ({ context, extId }) => {
  const page = await context.newPage();
  const bad = [
    'javascript:alert(1)',
    'data:application/pdf;base64,JVBERi0=',
    'file:///etc/hosts',
    `chrome-extension://${extId}/options.html`,
    'about:blank',
    'https://',
  ];
  for (const src of bad) {
    const at = `chrome-extension://${extId}/pdf.html#src=${encodeURIComponent(src)}`;
    await page.goto('about:blank');
    await page.goto(at);
    await page.waitForTimeout(600);
    expect(page.url(), src).toBe(at);
    await expect(page.locator('#empty'), src).toBeVisible();
  }
  expect(forbidden(context)).toEqual([]);
});

/**
 * Each note is drawn once: no more drawn paths for its id over all surfaces of the layer than it
 * has strokes. And the capture layer holds no wet ink once the pen is up and the note is drawn.
 */
async function drawnOnce(
  v: Awaited<ReturnType<typeof viewerOf>>,
  ext: Parameters<typeof allNotes>[0],
  label: string,
) {
  const want = new Map((await allNotes(ext)).map((n) => [n.id, n.strokes.length]));
  const info = await layerInfo(v);
  for (const n of info?.notes ?? [])
    expect(n.strokes, `${label}: note ${n.id}`).toBeLessThanOrEqual(want.get(n.id) ?? 0);
  const wet = await inLayer(v, (root) =>
    [...root.querySelectorAll('canvas')].some((c) => {
      const d = c.width && c.height ? c.getContext('2d')?.getImageData(0, 0, c.width, c.height).data : null;
      for (let i = 3; d && i < d.length; i += 4) if (d[i]) return true;
      return false;
    }),
  );
  expect(wet, `${label}: wet ink on the capture layer`).toBe(false);
}

for (const zoom of [1, 1.22, 1.5])
  test(`at ${Math.round(zoom * 100)}%, each note is drawn once through writes, scrolls, zooms and a reload, and no wet ink stays`, async ({
    context,
    ext,
  }) => {
    const url = `${srv.url}/doc.pdf`;
    const page = await context.newPage();
    await page.goto(url);
    let v = await viewerOf(page);
    await ready(v);
    // A pinch on a trackpad: a wheel with Control, from the zoom now to the one wanted.
    const zoomTo = async (f: typeof v, z: number) => {
      const now = Number.parseInt((await f.locator('#zoom').textContent()) ?? '100', 10) / 100;
      await f.evaluate(
        (d) => window.dispatchEvent(new WheelEvent('wheel', { deltaY: d, ctrlKey: true, cancelable: true })),
        -300 * Math.log(z / now),
      );
      await expect
        .poll(async () =>
          Math.abs(Number.parseInt((await f.locator('#zoom').textContent()) ?? '0', 10) - z * 100),
        )
        .toBeLessThanOrEqual(1);
    };
    await zoomTo(v, zoom);
    await showPage(v, 2);
    const w = await wordBox(v, 2, 'quokka2');
    // A circle round the word, and a second stroke right after, which joins it.
    await stroke(page, ring(centre(w), w.w / 2 + 10, w.h / 2 + 8));
    await stroke(page, ring({ x: centre(w).x + w.w, y: centre(w).y }, 14, 10));
    await expect.poll(async () => (await allNotes(ext)).reduce((k, n) => k + n.strokes.length, 0)).toBe(2);
    await page.waitForTimeout(300);
    await drawnOnce(v, ext, 'written');
    // Scrolled by steps, as a reader does.
    for (let i = 0; i < 6; i++) {
      await v.evaluate(() => window.scrollBy(0, 90));
      await page.waitForTimeout(40);
      await drawnOnce(v, ext, `scroll ${i}`);
    }
    await showPage(v, 2);
    await zoomTo(v, zoom * 1.1);
    await page.waitForTimeout(300);
    await drawnOnce(v, ext, 'zoomed');
    await zoomTo(v, zoom);
    await page.reload();
    v = await viewerOf(page);
    await ready(v);
    await zoomTo(v, zoom);
    await showPage(v, 2);
    await expect.poll(async () => (await inkCount(v)).notes).toBeGreaterThan(0);
    await page.waitForTimeout(300);
    await drawnOnce(v, ext, 'reloaded');
  });

test('a far page has its ink when it is scrolled to', async ({ context, ext }) => {
  const url = `${srv.url}/doc.pdf`;
  const page = await context.newPage();
  await page.goto(url);
  const v = await viewerOf(page);
  await ready(v);
  await showPage(v, 11);
  const w = await wordBox(v, 11, 'zebra11');
  await stroke(page, line({ x: w.x, y: w.y + w.h + 4 }, { x: w.x + w.w, y: w.y + w.h + 30 }));
  await expect.poll(async () => (await allNotes(ext)).length).toBe(1);
  const first = await notePoint(v, 11);
  const t1 = await wordPoint(v, 11, 'zebra11');

  await page.reload();
  const v2 = await viewerOf(page);
  await ready(v2);
  // Page 11 is far away and not drawn yet. Its container has its size, and the ink waits on it.
  expect(await v2.locator('#ink-pdf-page-11 canvas').count()).toBe(0);
  await showPage(v2, 11);
  await expect.poll(async () => (await inkCount(v2)).notes).toBe(1);
  const n = (await notePoint(v2, 11))!;
  const t2 = await wordPoint(v2, 11, 'zebra11');
  near(n.x - t2.x, first!.x - t1.x, 0.006);
  near(n.y - t2.y, first!.y - t1.y, 0.006);
  // Far canvases are let go; the containers keep their size.
  await showPage(v2, 1);
  await expect.poll(() => v2.locator('#ink-pdf-page-11 canvas').count()).toBe(0);
  const box = await pageBox(v2, 11);
  expect(box.h).toBeGreaterThan(500);
});

test('an arXiv PDF address joins the family record and offers the HTML version', async ({ context, ext }) => {
  await context.route('https://arxiv.org/pdf/**', (r) =>
    r.fulfill({
      status: 200,
      contentType: 'application/pdf',
      body: DOC,
      headers: { 'cache-control': 'max-age=600' },
    }),
  );
  const url = 'https://arxiv.org/pdf/2401.12345v2';
  const page = await context.newPage();
  await page.goto(url);
  const v = await viewerOf(page);
  await ready(v);
  const link = v.locator('#html-version');
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', 'https://arxiv.org/html/2401.12345v2');
  await expect(link).toHaveAttribute('target', '_top');
  await showPage(v, 1);
  const w = await wordBox(v, 1, 'quokka1');
  await stroke(page, ring(centre(w), w.w / 2 + 10, w.h / 2 + 8));
  await expect.poll(async () => (await allNotes(ext)).length).toBe(1);
  const recs = await records(ext);
  expect(Object.keys(recs)).toEqual([pageKeyOf('arxiv:2401.12345')]);
  // The abs page of the same paper finds the record through the index.
  const idx = (await readStorage(ext, [idxKey('arxiv.org')]))[idxKey('arxiv.org')] as {
    m: Record<string, string>;
  };
  expect(idx.m[hashKey('arxiv:2401.12345')]).toBe(hashKey('arxiv:2401.12345'));
  expect(idx.m[hashKey(url)]).toBe(hashKey('arxiv:2401.12345'));
});

test('with "Open PDFs with ink" off, the built-in viewer stays and a button opens the ink viewer', async ({
  context,
  ext,
}) => {
  await seedStorage(ext, { cfg: { v: 1, device: 'test', pdf: false } });
  const page = await context.newPage();
  await page.goto(`${srv.url}/doc.pdf`);
  const button = page.locator('ink-pdf-offer').locator('button');
  await expect(button).toHaveText(`Open with ${NAME}`);
  expect(page.frames().some((f) => f.url().includes('pdf.html'))).toBe(false);
  await button.click();
  const v = await viewerOf(page);
  await ready(v);
  await expect(page.locator('ink-pdf-offer')).toHaveCount(0);
});

test('the popup says where a PDF is shown, and its button opens one from the built-in viewer', async ({
  context,
  ext,
  extId,
}) => {
  await seedStorage(ext, { cfg: { v: 1, device: 'test', pdf: false } });
  const page = await context.newPage();
  await page.goto(`${srv.url}/doc.pdf`);
  await expect(page.locator('ink-pdf-offer').locator('button')).toHaveText(`Open with ${NAME}`);
  const tab = await tabId(ext, `${srv.url}/doc.pdf`);
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extId}/popup.html?tab=${tab}`);
  await expect(popup.locator('#pdf-text')).toHaveText(
    `This PDF is in the browser's own viewer, where you cannot write. Open it in ${NAME} to write on it.`,
  );
  await expect(popup.locator('#draw')).toBeHidden();
  await expect(popup.locator('#count')).toBeHidden();
  await popup.locator('#pdf-go').click();
  const v = await viewerOf(page);
  await ready(v);
  await expect(page.locator('ink-pdf-offer')).toHaveCount(0);

  // On the viewer, the popup says how to write.
  const again = await context.newPage();
  await again.goto(`chrome-extension://${extId}/popup.html?tab=${tab}`);
  await expect(again.locator('#pdf-text')).toHaveText(
    new RegExp(`^This PDF is open in ${NAME}\\. Write on its pages with a pen\\.`),
  );
  await expect(again.locator('#pdf-go')).toBeHidden();

  // An ordinary page has no PDF line.
  await page.goto(`${srv.url}/none.html`).catch(() => {});
  const plain = await context.newPage();
  await plain.goto(`chrome-extension://${extId}/popup.html?tab=${tab}`);
  await expect(plain.locator('#count')).toBeVisible();
  await expect(plain.locator('#pdf')).toBeHidden();
});

test('the settings page switches PDFs off and links to the viewer page', async ({ context, extId, ext }) => {
  const opt = await context.newPage();
  await opt.goto(`chrome-extension://${extId}/options.html#settings`);
  const box = opt.locator('#pdf-open');
  await expect(box).toBeChecked();
  await box.uncheck();
  await expect.poll(async () => ((await readStorage(ext, ['cfg'])).cfg as { pdf?: boolean }).pdf).toBe(false);
  await expect(opt.locator('a#open-pdf')).toHaveAttribute('href', '/pdf.html');
});

test('a local file keeps its notes under another name; Markdown names the page; the reader can print', async ({
  context,
  ext,
  extId,
}) => {
  const page = await context.newPage();
  await page.addInitScript(() => {
    (window as unknown as { __printed: number }).__printed = 0;
    window.print = () => {
      (window as unknown as { __printed: number }).__printed++;
    };
  });
  await page.goto(`chrome-extension://${extId}/pdf.html`);
  await expect(page.locator('#empty')).toBeVisible();
  await page.screenshot({ path: shotPath('pdf-empty') });
  await pickPdf(page, 'paper-one.pdf', DOC);
  const v = await viewerOf(page);
  await ready(v);
  await showPage(v, 2);
  const w = await wordBox(v, 2, 'quokka2');
  await stroke(page, ring(centre(w), w.w / 2 + 10, w.h / 2 + 8));
  await expect.poll(async () => (await allNotes(ext)).length).toBe(1);
  const recs = await records(ext);
  const rec = Object.values(recs)[0]!;
  expect(rec.key).toMatch(/^pdf:[0-9a-f]{32}$/);
  const where = (await notePoint(v, 2))!;

  // Another file name, the same document: the same notes, on the same point.
  await page.reload();
  await pickPdf(page, 'renamed copy.pdf', DOC);
  await ready(v);
  await showPage(v, 2);
  await expect.poll(async () => (await inkCount(v)).notes).toBe(1);
  const back = (await notePoint(v, 2))!;
  near(back.x, where.x, 0.006);
  near(back.y, where.y, 0.006);
  expect(Object.keys(await records(ext))).toHaveLength(1);

  // Markdown export: the page number stands in for a quote.
  await barClick(page, 'More');
  const [dl] = await Promise.all([page.waitForEvent('download'), barClick(page, 'Save notes as Markdown')]);
  const md = readFileSync((await dl.path())!, 'utf8');
  expect(md).toContain('> Page 2');

  // Image of the view with its ink.
  await barClick(page, 'More');
  const [img] = await Promise.all([page.waitForEvent('download'), barClick(page, 'Save as image')]);
  expect(
    readFileSync((await img.path())!)
      .subarray(1, 4)
      .toString(),
  ).toBe('PNG');

  // Print: every page is drawn as an image in its container and the ink lines up with the pages.
  await barClick(page, 'More');
  await barClick(page, 'Print');
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __printed: number }).__printed))
    .toBe(1);
  expect(await page.locator('img.print-page').count()).toBe(12);
  await page.emulateMedia({ media: 'print' });
  const p2 = await pageBox(v, 2);
  const ink = (await layerInfo(v))!.notes[0]!.box;
  near((ink.x - p2.x) / p2.w, where.x, 0.01);
  near((ink.y - p2.y) / p2.w, where.y, 0.01);
  const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true });
  expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  const out = shotPath('pdf-printed');
  if (out) writeFileSync(out.replace(/\.png$/, '.pdf'), pdf);
  await page.emulateMedia({ media: 'screen' });
  await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
  await expect(page.locator('img.print-page')).toHaveCount(0);
  await expect(page.locator('html')).not.toHaveClass(/printing/);
});

test('a highlighter line over PDF text becomes a text mark that stays on its words at any zoom and after reload', async ({
  context,
  ext,
}) => {
  const page = await context.newPage();
  await page.goto(`${srv.url}/doc.pdf`);
  const v = await viewerOf(page);
  await ready(v);
  await showPage(v, 2);
  await frameBarClick(page, v, 'Highlighter');
  const a = await wordBox(v, 2, 'quick');
  const b = await wordBox(v, 2, 'jumps');
  const y = a.y + a.h / 2;
  await stroke(page, line({ x: a.x + 2, y }, { x: b.x + b.w - 2, y }));
  await expect.poll(async () => (await allNotes(ext)).length).toBe(1);
  const note = (await allNotes(ext))[0]!;
  expect(note.kind).toBe('textmark');
  expect(note.anchor.quote.exact).toBe('quick brown fox jumps');

  // The mark covers the words at each zoom: its left edge on "quick", its right edge on "jumps".
  const covers = async (vv: typeof v) => {
    const m = (await layerInfo(vv))?.marks[0]?.box;
    if (!m) return 99;
    const q = await wordBox(vv, 2, 'quick');
    const j = await wordBox(vv, 2, 'jumps');
    return (
      Math.abs(m.x - q.x) / q.h +
      Math.abs(m.x + m.w - (j.x + j.w)) / q.h +
      Math.abs(m.y + m.h / 2 - (q.y + q.h / 2)) / q.h
    );
  };
  await expect.poll(() => covers(v)).toBeLessThan(0.8);
  for (const id of ['zoom-in', 'zoom-in', 'zoom-in']) await v.locator(`#${id}`).click();
  await showPage(v, 2);
  await expect.poll(() => covers(v)).toBeLessThan(0.8);
  for (const id of ['zoom-out', 'zoom-out', 'zoom-out', 'zoom-out', 'zoom-out'])
    await v.locator(`#${id}`).click();
  await showPage(v, 2);
  await expect.poll(() => covers(v)).toBeLessThan(0.8);

  // After a reload the mark's page gets its text layer before the ink is placed, so it never waits in the tray.
  await page.reload();
  const v2 = await viewerOf(page);
  await ready(v2);
  await expect.poll(async () => (await layerInfo(v2))?.marks.length).toBe(1);
  await showPage(v2, 2);
  await expect.poll(() => covers(v2)).toBeLessThan(0.8);
  expect((await layerInfo(v2))?.bar?.tray ?? '').not.toMatch(/[1-9]/);
});

test('in the PDF viewer, Escape closes the tool options after a click and after the keyboard, and returns focus to the tool', async ({
  context,
}) => {
  const page = await context.newPage();
  await page.goto(`${srv.url}/doc.pdf`);
  const v = await viewerOf(page);
  await ready(v);
  await showPage(v, 2);
  await frameBarClick(page, v, 'Draw');
  await expect.poll(async () => (await layerInfo(v))?.bar?.draw).toBe(true);
  const open = () => inLayer(v, (root) => root.querySelector<HTMLElement>('.iu .opt')?.hidden === false);
  const focused = () =>
    inLayer(v, (root) => (root.activeElement as HTMLElement | null)?.getAttribute('aria-label') ?? '');
  await frameBarClick(page, v, 'Highlighter');
  await expect.poll(async () => (await layerInfo(v))?.bar?.tool).toBe('Highlighter');

  // A click on the tool in use opens the dialog, and an option is chosen with a click.
  await frameBarClick(page, v, 'Highlighter');
  await expect.poll(open).toBe(true);
  await frameBarClick(page, v, 'Pink');
  await page.keyboard.press('Escape');
  await expect.poll(open).toBe(false);
  expect((await layerInfo(v))?.bar?.draw).toBe(true);

  // From the keyboard, focus goes into the dialog, and Escape puts it back on the tool's button.
  await inLayer(v, (root) =>
    root.querySelector<HTMLElement>('.iu button[aria-label="Highlighter"]')?.focus(),
  );
  await page.keyboard.press('Enter');
  await expect.poll(open).toBe(true);
  await expect.poll(async () => (await focused()) !== 'Highlighter' && (await focused()) !== '').toBe(true);
  await page.keyboard.press('Escape');
  await expect.poll(open).toBe(false);
  await expect.poll(focused).toBe('Highlighter');
  expect((await layerInfo(v))?.bar?.draw).toBe(true);
});

/** What the test reads of a stored stroke. */
type Stored = { tool: string; color: string; w: number; d: string };

test('a red pen ring and a wide highlighter ring on a PDF stay through a reload and come out in the image', async ({
  context,
  ext,
}) => {
  const page = await context.newPage();
  await page.goto(`${srv.url}/doc.pdf`);
  const v = await viewerOf(page);
  await ready(v);
  await showPage(v, 2);
  await frameBarClick(page, v, 'Draw');
  await expect.poll(async () => (await layerInfo(v))?.bar?.draw).toBe(true);
  const open = () => inLayer(v, (root) => root.querySelector<HTMLElement>('.iu .opt')?.hidden === false);
  const pick = async (tool: string, option: string) => {
    // A tool that is not in use is chosen by a press; pressed again, or when it is in use, it opens its options.
    if ((await layerInfo(v))?.bar?.tool !== tool) {
      await frameBarClick(page, v, tool);
      await expect.poll(async () => (await layerInfo(v))?.bar?.tool).toBe(tool);
    }
    await frameBarClick(page, v, tool);
    await expect.poll(open).toBe(true);
    await frameBarClick(page, v, option);
    await page.keyboard.press('Escape');
    await expect.poll(open).toBe(false);
    expect((await layerInfo(v))?.bar?.draw).toBe(true);
  };
  const p = await pageBox(v, 2);
  // Near the top of the page, so both rings are inside the window. A ring stays ink.
  const at = (f: number): Pt => ({ x: p.x + p.w * 0.5, y: p.y + p.w * f });

  await pick('Pen, first colour', 'Red');
  await stroke(page, ring(at(0.15), p.w * 0.15, 12));
  await pick('Highlighter', 'Extra thick');
  await stroke(page, ring(at(0.3), p.w * 0.15, 12));
  await expect.poll(async () => (await allNotes(ext)).length).toBe(2);

  const drawn = async () =>
    Object.fromEntries(
      ((await allNotes(ext)).flatMap((n) => n.strokes) as unknown as Stored[]).map((s) => [
        s.tool,
        { color: s.color, w: s.w, d: s.d },
      ]),
    );
  const before = await drawn();
  expect(before.pen).toMatchObject({ color: 'ink-2', w: 2 });
  expect(before.hi).toMatchObject({ color: 'hi-1', w: 28 });

  await page.reload();
  const v2 = await viewerOf(page);
  await ready(v2);
  await showPage(v2, 2);
  await expect.poll(async () => (await inkCount(v2)).notes).toBe(2);
  expect(await drawn()).toEqual(before);

  // The image of the view has both rings: red and yellow, over the page.
  await frameBarClick(page, v2, 'More');
  const [img] = await Promise.all([page.waitForEvent('download'), frameBarClick(page, v2, 'Save as image')]);
  const png = readFileSync((await img.path())!);
  const p2 = await pageBox(v2, 2);
  const band = (f: number) => ({ x: p2.x + p2.w * 0.33, y: p2.y + p2.w * f - 20, w: p2.w * 0.34, h: 40 });
  const red = await inkCentroid(ext, png, band(0.15), { r: 0xd0, g: 0x3a, b: 0x2f, tol: 90 });
  const yellow = await inkCentroid(ext, png, band(0.3), { r: 0xff, g: 0xe1, b: 0x4d, tol: 90 });
  expect(red?.n ?? 0).toBeGreaterThan(30);
  expect(yellow?.n ?? 0).toBeGreaterThan(30);
});

test('in the PDF viewer, a blue pen ring is cut by the eraser set to part of a stroke, drawn once, kept through a reload, and undo brings it back', async ({
  context,
  ext,
}) => {
  const page = await context.newPage();
  await page.goto(`${srv.url}/doc.pdf`);
  const v = await viewerOf(page);
  await ready(v);
  await showPage(v, 2);
  await frameBarClick(page, v, 'Draw');
  await expect.poll(async () => (await layerInfo(v))?.bar?.draw).toBe(true);
  const open = () => inLayer(v, (root) => root.querySelector<HTMLElement>('.iu .opt')?.hidden === false);
  const pick = async (tool: string, option: string) => {
    if ((await layerInfo(v))?.bar?.tool !== tool) {
      await frameBarClick(page, v, tool);
      await expect.poll(async () => (await layerInfo(v))?.bar?.tool).toBe(tool);
    }
    await frameBarClick(page, v, tool);
    await expect.poll(open).toBe(true);
    await frameBarClick(page, v, option);
    await page.keyboard.press('Escape');
    await expect.poll(open).toBe(false);
  };
  const p = await pageBox(v, 2);
  const c: Pt = { x: p.x + p.w * 0.5, y: p.y + p.w * 0.2 };
  await pick('Pen, first colour', 'Blue');
  await stroke(page, ring(c, p.w * 0.15, 14));
  await expect.poll(async () => (await allNotes(ext)).length).toBe(1);
  const strokes = async () => (await allNotes(ext))[0]?.strokes as unknown as Stored[] | undefined;
  const wrote = (await strokes())!;
  expect(wrote).toHaveLength(1);
  expect(wrote[0]).toMatchObject({ tool: 'pen', color: 'ink-3' });
  // The eraser that cuts: one pass down through the middle of the ring.
  await pick('Eraser', 'Part of a stroke');
  await stroke(page, line({ x: c.x, y: c.y - 40 }, { x: c.x, y: c.y + 40 }, 4));
  await expect.poll(async () => (await strokes())?.length ?? 0).toBeGreaterThanOrEqual(2);
  const cut = (await strokes())!;
  for (const s of cut) expect(s).toMatchObject({ tool: 'pen', color: 'ink-3' });
  expect(cut.some((s) => s.d === wrote[0]!.d)).toBe(false);
  // Drawn once: one note in the viewer's layer, with as many paths as pieces.
  await expect.poll(async () => (await inkCount(v)).notes).toBe(1);
  await expect.poll(async () => (await layerInfo(v))?.notes[0]?.strokes).toBe(cut.length);
  // Undo brings the whole ring back, in blue.
  await frameBarClick(page, v, 'Undo');
  await expect.poll(async () => (await strokes())?.length).toBe(1);
  expect((await strokes())![0]).toMatchObject({ tool: 'pen', color: 'ink-3', d: wrote[0]!.d });
  await expect.poll(async () => (await layerInfo(v))?.notes[0]?.strokes).toBe(1);
  // Redo cuts it again, and the pieces stay through a reload.
  await frameBarClick(page, v, 'Redo');
  await expect.poll(async () => (await strokes())?.length).toBe(cut.length);
  await page.reload();
  const v2 = await viewerOf(page);
  await ready(v2);
  await showPage(v2, 2);
  await expect.poll(async () => (await inkCount(v2)).notes).toBe(1);
  await expect.poll(async () => (await layerInfo(v2))?.notes[0]?.strokes).toBe(cut.length);
});

test('on a browser that cannot run PDF.js, the built-in viewer stays with no offer to retry', async ({
  context,
}) => {
  // Only the extension's pages lose the built-in, the way an old engine would lack it.
  await context.addInitScript(() => {
    if (location.protocol !== 'chrome-extension:') return;
    Object.defineProperty(globalThis, 'Iterator', { value: undefined, writable: false, configurable: false });
  });
  const page = await context.newPage();
  let framed = 0;
  page.on('framenavigated', (f) => {
    if (f.url().includes('pdf.html')) framed++;
  });
  await page.goto(`${srv.url}/doc.pdf`);
  await expect.poll(() => framed).toBeGreaterThan(0);
  // The viewer says it cannot run, and the frame goes with no offer. The other way a frame goes
  // is the fallback after 15 seconds (READY_MS in src/content/pdf.ts), and that one leaves an
  // offer in the same task. So the offer tells the two apart, not the time it took, and the
  // wait is long enough to see the fallback if the viewer never spoke.
  await expect
    .poll(() => page.frames().some((f) => f.url().includes('pdf.html')), { timeout: 30_000 })
    .toBe(false);
  expect(await page.locator('ink-pdf-offer').count()).toBe(0);
  await expect(page.locator('body iframe')).toHaveCount(0);
});

test('the viewer reads its image decoders, a standard font and a character map from its own package', async ({
  context,
}) => {
  const page = await context.newPage();
  const said: string[] = [];
  page.on('console', (m) => said.push(m.text()));
  await page.goto(`${srv.url}/data.pdf`);
  const v = await viewerOf(page);
  await ready(v);
  await expect(v.locator('#count')).toHaveText('of 1');
  // The Japanese words reach the text layer through the character map.
  await expect(v.locator('.textLayer')).toContainText(CJK_TEXT);
  // Share of the part's box, on the canvas of the 612 by 792 page, that is blue or dark.
  const share = (part: readonly number[], kind: 'blue' | 'dark') =>
    v.evaluate(
      ([[x, y, w, h], k]) => {
        const c = document.querySelector<HTMLCanvasElement>('.page canvas')!;
        const sx = c.width / 612;
        const sy = c.height / 792;
        const box = [x! * sx, (792 - y! - h!) * sy, w! * sx, h! * sy].map(Math.round) as number[];
        const d = c.getContext('2d')!.getImageData(box[0]!, box[1]!, box[2]!, box[3]!).data;
        let n = 0;
        for (let i = 0; i < d.length; i += 4) {
          const [r, g, b] = [d[i]!, d[i + 1]!, d[i + 2]!];
          if (k === 'blue' ? b > 200 && r < 60 && g < 60 : r < 100 && g < 100 && b < 100) n++;
        }
        return n / (d.length / 4);
      },
      [part, kind] as const,
    );
  await expect.poll(() => share(DATA_PARTS.jpx, 'blue')).toBeGreaterThan(0.4);
  await expect.poll(() => share(DATA_PARTS.jbig2, 'dark')).toBeGreaterThan(0.2);
  await expect.poll(() => share(DATA_PARTS.dingbats, 'dark')).toBeGreaterThan(0.1);
  // Each file was read from the viewer's own origin, which is the package.
  const reads = packageReads(context);
  expect(reads.map((r) => new URL(r.url).pathname).sort()).toEqual([
    '/pdf/cmaps/Adobe-Japan1-UCS2.bcmap',
    '/pdf/cmaps/UniJIS-UCS2-H.bcmap',
    '/pdf/standard_fonts/FoxitDingbats.pfb',
    '/pdf/wasm/jbig2.wasm',
    '/pdf/wasm/openjpeg.wasm',
  ]);
  for (const r of reads) expect(new URL(r.url).origin).toBe(new URL(v.url()).origin);
  expect(forbidden(context)).toEqual([]);
  expect(
    said.filter((t) => /#getWasmInstance|#getJsInstance|Content Security Policy|Refused/i.test(t)),
  ).toEqual([]);
});
