import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { closeAll, settle } from '../app/testkit';
import { memoryKV } from '../store/memory';
import { createBuildBrief, groupAlone } from './build';
import { blobToBase64, briefImages, CROP_MAX, placeLabels, toAgentPicture, VIEW_MAX } from './image';
import { addInk, classifyByArea, loopRound, pageRect, pixels, rigOn, solidPng, word } from './page-testkit';

beforeAll(async () => {
  await page.viewport(1000, 700);
});
afterAll(async () => {
  await page.viewport(414, 896);
});
afterEach(() => {
  closeAll();
  document.body.innerHTML = '';
});

const PAGE = `<style>body{margin:0;font:16px/1.5 sans-serif;background:#fff;color:#222}
main{display:block;padding:80px 60px}#cta{padding:10px 20px}p{width:500px}</style>
<main><p id="p1">Some words on the page that must never show in an ink crop.</p>
<button id="cta">Get started</button><p id="p2">More page text here.</p></main>`;

const $ = (s: string): Element => document.querySelector(s)!;
const near = (a: number[], b: number[], tol = 12): boolean =>
  a.slice(0, 3).every((v, i) => Math.abs(v - b[i]!) <= tol);
const WHITE = [255, 255, 255];

async function setup(hooks: Record<string, unknown> = {}) {
  const rig = await rigOn(PAGE, memoryKV(), { hooks });
  const cta = pageRect($('#cta'));
  const ring = await addInk(rig, [loopRound(cta)]);
  const p1 = pageRect($('#p1'));
  // Handwriting written over page text: its crop must hold the ink alone.
  const hw = await addInk(rig, [word(p1.x + 40, p1.y + p1.h / 2, 120)]);
  await settle();
  const classify = classifyByArea([
    { at: { x: p1.x, y: p1.y - 10, w: p1.w, h: p1.h + 20 }, kind: 'handwriting' },
    { at: { x: cta.x - 12, y: cta.y - 12, w: cta.w + 24, h: cta.h + 24 }, kind: 'ring' },
  ]);
  const brief = await createBuildBrief({ classify, group: groupAlone })(rig.v!, { scope: 'all' });
  return { rig, brief, ring, hw };
}

test('the view from a screenshot keeps the page pixels and adds one disc per mark, off the ink', async () => {
  const { rig, brief } = await setup();
  const view = brief.images[0]!;
  const dpr = brief.page.dpr;
  const shot = await solidPng(Math.round(view.covers.w * dpr), Math.round(view.covers.h * dpr), '#33aa55');
  const [pic] = await briefImages(rig.v!, brief, { shot, ids: ['view'] });
  expect(pic!.image.id).toBe('view');
  const px = await pixels(pic!.png);
  expect(px.w).toBe(Math.round(view.covers.w * view.scale));
  expect(Math.max(px.w, px.h)).toBeLessThanOrEqual(VIEW_MAX);
  // A corner far from any mark is the screenshot.
  expect(near(px.at(px.w - 3, px.h - 3), [0x33, 0xaa, 0x55])).toBe(true);
  // Each disc's middle is the ink colour; its edge ring is white.
  const spots = placeLabels(
    brief.marks.filter((m) => m.in_view),
    view.covers,
  );
  expect(spots).toHaveLength(2);
  for (const s of spots) {
    const m = brief.marks.find((x) => x.id === s.mark)!;
    const hex = m.color.hex;
    const rgb = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
    const edge = px.at((s.x + s.r - 0.5) * view.scale, s.y * view.scale);
    expect(near(edge, WHITE, 40), `edge of ${s.mark}`).toBe(true);
    const off = px.at((s.x - s.r * 0.6) * view.scale, (s.y - s.r * 0.6) * view.scale);
    expect(near(off, rgb, 40), `body of ${s.mark}`).toBe(true);
  }
});

test('without a screenshot the host hook is asked; without either the view is the ink on plain paper', async () => {
  let asked = 0;
  const c = document.createElement('canvas');
  const { rig, brief } = await setup({
    captureVisible: async () => {
      asked++;
      c.width = innerWidth;
      c.height = innerHeight;
      const g = c.getContext('2d')!;
      g.fillStyle = '#ff0000';
      g.fillRect(0, 0, c.width, c.height);
      return c.toDataURL('image/png');
    },
  });
  const [fromHook] = await briefImages(rig.v!, brief, { ids: ['view'] });
  expect(asked).toBe(1);
  const hp = await pixels(fromHook!.png);
  expect(near(hp.at(hp.w - 3, hp.h - 3), [255, 0, 0])).toBe(true);

  rig.v!.opts.hooks = {};
  const [plain] = await briefImages(rig.v!, brief, { ids: ['view'] });
  const pp = await pixels(plain!.png);
  expect(near(pp.at(pp.w - 3, pp.h - 3), WHITE)).toBe(true);
  // The ring's ink is drawn: some pixel on the loop is dark.
  const m = brief.marks.find((x) => x.gesture.kind === 'ring')!;
  const k = brief.images[0]!.scale;
  const dark = m.path[0]!.some(([x, y]) => {
    const v = pp.at((x - brief.page.scroll.x) * k, (y - brief.page.scroll.y) * k);
    return v[0]! < 120 && v[1]! < 120 && v[2]! < 150;
  });
  expect(dark).toBe(true);
});

test('a screenshot that does not show this viewport, as from a frame, is not used', async () => {
  const { rig, brief } = await setup();
  const shot = await solidPng(300, 900, '#0000ff');
  const [pic] = await briefImages(rig.v!, brief, { shot, ids: ['view'] });
  const px = await pixels(pic!.png);
  expect(near(px.at(px.w - 3, px.h - 3), WHITE)).toBe(true);
});

test('an ink crop is the ink alone on white, capped at 512 px, with no page text in it', async () => {
  const { rig, brief, hw } = await setup();
  const mark = brief.marks.find((m) => m.note === hw)!;
  expect(mark.crop).toBe(`crop-${mark.id}`);
  const shot = await solidPng(2000, 1400, '#000000');
  const [pic] = await briefImages(rig.v!, brief, { shot, ids: [mark.crop!] });
  expect(pic!.image.kind).toBe('ink-crop');
  const px = await pixels(pic!.png);
  expect(Math.max(px.w, px.h)).toBeLessThanOrEqual(CROP_MAX);
  for (const [x, y] of [
    [1, 1],
    [px.w - 2, 1],
    [1, px.h - 2],
    [px.w - 2, px.h - 2],
  ])
    expect(near(px.at(x!, y!), WHITE, 2)).toBe(true);
  // The ink is there. The black screenshot passed in never is: a crop takes no page pixels.
  let ink = 0;
  for (let y = 0; y < px.h; y += 2)
    for (let x = 0; x < px.w; x += 2) {
      if (px.at(x, y)[0]! < 200) ink++;
    }
  expect(ink).toBeGreaterThan(10);
  // A row between the text lines away from the ink is white: no page pixels came in.
  expect(near(px.at(2, px.h / 2), WHITE, 2)).toBe(true);
});

test('dark theme ink still shows in a crop, drawn in the light colours', async () => {
  const { rig, brief, hw } = await setup();
  rig.v!.layer.setTheme('dark');
  const mark = brief.marks.find((m) => m.note === hw)!;
  const [pic] = await briefImages(rig.v!, brief, { ids: [mark.crop!] });
  const px = await pixels(pic!.png);
  let dark = 0;
  for (let y = 0; y < px.h; y += 2) for (let x = 0; x < px.w; x += 2) if (px.at(x, y)[0]! < 120) dark++;
  expect(dark).toBeGreaterThan(10);
});

test('a page crop can be asked for though the brief does not list it, and unknown ids are skipped', async () => {
  const { rig, brief } = await setup();
  const ring = brief.marks.find((m) => m.gesture.kind === 'ring')!;
  const dpr = brief.page.dpr;
  const v = brief.images[0]!.covers;
  const shot = await solidPng(Math.round(v.w * dpr), Math.round(v.h * dpr), '#123456');
  const pics = await briefImages(rig.v!, brief, { shot, ids: [`page-crop-${ring.id}`, 'nope', 'crop-m99'] });
  expect(pics.map((p) => p.image.id)).toEqual([`page-crop-${ring.id}`]);
  expect(pics[0]!.image.mark).toBe(ring.id);
  const px = await pixels(pics[0]!.png);
  expect(near(px.at(1, 1), [0x12, 0x34, 0x56])).toBe(true);
});

test('by default every listed picture is made, and pictures turn into base64 PNG for the agent', async () => {
  const { rig, brief } = await setup();
  const pics = await briefImages(rig.v!, brief);
  expect(pics.map((p) => p.image.id)).toEqual(brief.images.map((i) => i.id));
  const agent = await toAgentPicture(pics[0]!);
  expect(agent.png.startsWith('iVBORw0KGgo')).toBe(true);
  expect(JSON.parse(JSON.stringify(agent))).toEqual(agent);
  expect(await blobToBase64(pics[0]!.png)).toBe(agent.png);
});

test('at device pixel ratio 2 the view is made at 2x until the cap', async () => {
  const own = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
  Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
  try {
    const { brief } = await setup();
    expect(brief.page.dpr).toBe(2);
    const view = brief.images[0]!;
    expect(view.scale).toBeCloseTo(Math.min(2, VIEW_MAX / Math.max(view.covers.w, view.covers.h)), 3);
  } finally {
    if (own) Object.defineProperty(window, 'devicePixelRatio', own);
    else delete (window as { devicePixelRatio?: number }).devicePixelRatio;
  }
});
