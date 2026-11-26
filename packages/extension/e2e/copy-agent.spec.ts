import {
  allNotes,
  barClick,
  centre,
  expect,
  extensionRequests,
  inkCentroid,
  inLayer,
  layerInfo,
  ring,
  stroke,
  test,
  textBox,
} from './fixtures';

test('copy for agent puts the labelled picture and the brief on the clipboard', async ({
  context,
  origin,
  ext,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: origin.a });
  const page = await context.newPage();
  await page.goto(`${origin.a}/article.html`);

  // Two marks with the pen: a ring round the button, then a ring round a word in the second paragraph.
  const btn = await page.locator('#btn').boundingBox();
  if (!btn) throw new Error('no button');
  const b = { x: btn.x, y: btn.y, w: btn.width, h: btn.height };
  await stroke(page, ring(centre(b), b.w / 2 + 14, b.h / 2 + 10));
  await expect.poll(async () => (await allNotes(ext)).length).toBe(1);
  const w = (await textBox(page, 'pomegranate'))!;
  await stroke(page, ring(centre(w), w.w / 2 + 8, w.h / 2 + 6));
  await expect.poll(async () => (await allNotes(ext)).length).toBe(2);
  // The pen never pressed the button.
  expect(await page.evaluate(() => (window as unknown as { hits: { btn: number } }).hits.btn)).toBe(0);

  await page.bringToFront();
  await barClick(page, 'More');
  await barClick(page, 'Copy for agent');

  // The bar says what was copied.
  await expect
    .poll(() => inLayer(page, (root) => root.querySelector('.note .msg')?.textContent ?? ''))
    .toBe('Copied 2 marks for your agent. Paste into a chat.');

  const clip = await page.evaluate(async () => {
    const items = await navigator.clipboard.read();
    const types = items.flatMap((i) => i.types).sort();
    const t = items.find((i) => i.types.includes('text/plain'));
    const text = t ? await (await t.getType('text/plain')).text() : '';
    const p = items.find((i) => i.types.includes('image/png'));
    const png = p ? await p.getType('image/png') : null;
    const bmp = png ? await createImageBitmap(png) : null;
    const bytes = png ? new Uint8Array(await png.arrayBuffer()) : new Uint8Array();
    let b64 = '';
    for (let i = 0; i < bytes.length; i += 0x8000)
      b64 += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return {
      items: items.length,
      types,
      text,
      size: png?.size ?? 0,
      b64: btoa(b64),
      w: bmp?.width ?? 0,
      h: bmp?.height ?? 0,
      vw: innerWidth,
      vh: innerHeight,
      dpr: devicePixelRatio,
    };
  });
  expect(clip.items).toBe(1);
  expect(clip.types).toEqual(['image/png', 'text/plain']);

  // The text: a head line, the requests, and the brief as JSON that names both elements.
  expect(clip.text).toMatch(/^\S+ ink brief: 2 marks on one page\./);
  expect(clip.text).toContain('Requests:');
  const json = /```json\n(.*)\n```/s.exec(clip.text)?.[1];
  expect(json).toBeTruthy();
  const brief = JSON.parse(json!) as {
    format: string;
    scope: { kind: string; left_out: number };
    marks: { id: string; label: number; targets: { selector: string }[] }[];
  };
  expect(brief.format).toBe('pageink.brief/1');
  expect(brief.scope).toEqual({ kind: 'all', left_out: 0 });
  expect(brief.marks.map((m) => m.id)).toEqual(['m1', 'm2']);
  // Reading order: the paragraph is above the button. Each selector finds that element on the page.
  const ids = (sels: string[]) =>
    page.evaluate((s) => s.map((x) => document.querySelector(x)?.id ?? ''), sels);
  expect(await ids(brief.marks[0]!.targets.map((t) => t.selector))).toContain('p2');
  expect(brief.marks[1]!.targets[0]?.selector).toBe('#btn');
  expect(await ids([brief.marks[1]!.targets[0]!.selector])).toEqual(['btn']);

  // The picture: the visible page at its real pixel size, capped at 1568 px on the long side.
  const long = Math.min(1568, Math.round(Math.max(clip.vw, clip.vh) * clip.dpr));
  expect(Math.max(clip.w, clip.h)).toBeGreaterThanOrEqual(long - 2);
  expect(Math.max(clip.w, clip.h)).toBeLessThanOrEqual(1568);
  expect(Math.abs(clip.w / clip.h - clip.vw / clip.vh)).toBeLessThan(0.02);
  expect(clip.size).toBeGreaterThan(5_000);
  // It is the tab's own screenshot, so the ink round the button is on it.
  const ink = (await layerInfo(page))!.notes.map((n) => n.box).find((x) => x.y > w.y + w.h)!;
  const seen = await inkCentroid(
    ext,
    Buffer.from(clip.b64, 'base64'),
    { x: ink.x - 2, y: ink.y - 2, w: ink.w + 4, h: ink.h + 4 },
    { r: 0x1f, g: 0x2a, b: 0x44, tol: 40 },
    clip.w / clip.vw,
  );
  expect(seen?.n ?? 0).toBeGreaterThan(30);
  // The page's own text is on it too, where there is no ink.
  const p1 = (await page.locator('#p1').boundingBox())!;
  const text = await inkCentroid(
    ext,
    Buffer.from(clip.b64, 'base64'),
    { x: p1.x, y: p1.y, w: p1.width, h: p1.height },
    'dark',
    clip.w / clip.vw,
  );
  expect(text?.n ?? 0).toBeGreaterThan(200);

  // A store build has no agent link, so its bar has no agent chip and no agent items.
  expect(await inLayer(page, (root) => !!root.querySelector('.iu .ag'))).toBe(false);
  expect(await inLayer(page, (root) => !!root.querySelector('[aria-label="Start fresh"]'))).toBe(false);

  // Nothing left the device.
  expect(extensionRequests(context)).toEqual([]);
});
