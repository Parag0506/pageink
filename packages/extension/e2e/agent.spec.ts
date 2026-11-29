/**
 * The agent build (`wxt build --mode agent`, .output/chrome-mv3-agent). A local helper program
 * reads `__ink.agent` in the extension's content script world through the debugging protocol.
 * These tests do the same: real pen input on a page, then calls in that world, across a reload
 * that removed an element the ink sat on, as a coding agent's edit would.
 */

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { BrowserContext, Page } from '@playwright/test';
import {
  barClick,
  centre,
  dropProfile,
  expect,
  inLayer,
  launch,
  layerInfo,
  line,
  newProfile,
  readStorage,
  ring,
  seedStorage,
  stroke,
  test,
  textBox,
  workerOf,
} from './fixtures';

const agentDir = resolve(import.meta.dirname, '../.output/chrome-mv3-agent');

/** The page the agent works on. `cut` leaves out the testimonials, as an edit that removed them. */
const demo = (cut = false): string => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Agent demo</title>
<style>
body { margin: 0; font: 18px/1.6 Georgia, serif; }
main { width: 640px; margin: 30px 60px; }
#cta { font: 20px system-ui, sans-serif; padding: 10px 24px; margin: 20px 0; }
.testimonials { margin: 40px 0; padding: 12px; border: 1px solid #ccc; }
#far { margin-top: 1600px; }
</style></head>
<body><main>
<h1>Quokka gardens for small teams</h1>
<p id="intro">An opening line about the gardens and the tools.</p>
<button type="button" id="cta">Get started</button>
${cut ? '' : '<section class="testimonials"><p>Zanzibar marmalade praise from a happy customer.</p></section>'}
<p id="far">A closing line about the lighthouse far down the page.</p>
</main></body></html>`;

type World = { id: number; origin: string; auxData?: { type?: string; frameId?: string } };

/** Run an expression in the extension's content script world of the page's top frame. */
async function inWorld<T>(page: Page, extId: string, expression: string): Promise<T> {
  const cdp = await page.context().newCDPSession(page);
  try {
    const worlds: World[] = [];
    cdp.on('Runtime.executionContextCreated', (e) => worlds.push(e.context as World));
    await cdp.send('Runtime.enable');
    const { frameTree } = (await cdp.send('Page.getFrameTree')) as { frameTree: { frame: { id: string } } };
    const world = worlds.find(
      (w) =>
        w.auxData?.type === 'isolated' &&
        w.origin.includes(extId) &&
        w.auxData.frameId === frameTree.frame.id,
    );
    if (!world) throw new Error('no content script world on this page');
    const r = (await cdp.send('Runtime.evaluate', {
      contextId: world.id,
      expression,
      awaitPromise: true,
      returnByValue: true,
    })) as { result: { value: T }; exceptionDetails?: { exception?: { description?: string } } };
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'call failed');
    return r.result.value;
  } finally {
    await cdp.detach().catch(() => {});
  }
}

/** A call on `__ink.agent`, with JSON arguments. */
const call = <T>(page: Page, extId: string, fn: string, ...args: unknown[]): Promise<T> =>
  inWorld<T>(page, extId, `globalThis.__ink.agent.${fn}(${args.map((a) => JSON.stringify(a)).join(',')})`);

type Status = {
  off: boolean;
  since: number;
  url: string;
  marks: number;
  starting: boolean;
  inkAt: number;
  pen: boolean;
};
type Mark = {
  id: string;
  note: string;
  label: number;
  in_view: boolean;
  box: { page: { x: number; y: number; w: number; h: number } };
  targets: { selector: string; tag: string; why: string }[];
};
type Brief = {
  format: string;
  page: { url: string };
  scope: { kind: string; since?: string; left_out: number };
  marks: Mark[];
  intents: unknown[];
  images: { id: string; kind: string; mark?: string }[];
};
type Picture = { image: { id: string; kind: string; mark?: string }; png: string };
type BriefAnswer = { brief: Brief; pictures: Picture[] };

const PNG = 'iVBORw0KGgo';

/** Wait until the agent link answers on this page, and return its status. */
async function linkUp(page: Page, extId: string): Promise<Status> {
  await expect
    .poll(() =>
      inWorld<boolean>(page, extId, 'typeof globalThis.__ink?.agent?.status === "function"').catch(
        () => false,
      ),
    )
    .toBe(true);
  await expect.poll(async () => (await call<Status>(page, extId, 'status')).since).toBeGreaterThan(0);
  return call<Status>(page, extId, 'status');
}

async function agentBrowser(): Promise<{ ctx: BrowserContext; extId: string; ext: Page; profile: string }> {
  const profile = newProfile();
  const ctx = await launch(profile, [], agentDir);
  const sw = await workerOf(ctx);
  const extId = new URL(sw.url()).host;
  const ext = await ctx.newPage();
  await ext.goto(`chrome-extension://${extId}/pdf.html`);
  return { ctx, extId, ext, profile };
}

/** Notes the layer shows: drawn ink and text marks. */
async function shown(page: Page): Promise<number> {
  const info = await layerInfo(page);
  return new Set([...(info?.notes ?? []), ...(info?.marks ?? [])].map((n) => n.id)).size;
}

/** Note ids in the page records of extension storage. */
async function storedIds(ext: Page): Promise<string[]> {
  const all = await readStorage(ext);
  return Object.entries(all)
    .filter(([k]) => k.startsWith('p:'))
    .flatMap(([, v]) => (v as { notes: { id: string }[] }).notes.map((n) => n.id));
}

test('the agent build reads, pictures and resolves what the person drew, across a reload', async ({
  origin,
}) => {
  test.setTimeout(180_000);
  const { ctx, extId, ext, profile } = await agentBrowser();
  try {
    // Its manifest says it is the agent build, and it asks for what the store build asks for.
    const m = await ext.evaluate(() => chrome.runtime.getManifest());
    expect(m.name).toMatch(/\(agent build\)$/);
    expect(m.version_name).toMatch(/agent build/);
    expect(m.permissions).toEqual(['storage', 'unlimitedStorage', 'scripting']);
    expect(m.host_permissions).toEqual(['<all_urls>']);

    // A note on another page first. It must never reach the agent from the demo page.
    const other = await ctx.newPage();
    await other.goto(`${origin.a}/article.html`);
    await linkUp(other, extId);
    const pb = (await textBox(other, 'pomegranate'))!;
    await stroke(other, ring(centre(pb), pb.w / 2 + 8, pb.h / 2 + 6));
    await expect.poll(async () => (await layerInfo(other))?.notes.length).toBe(1);
    const otherNote = (await layerInfo(other))!.notes[0]!.id;
    await expect.poll(() => storedIds(ext)).toContain(otherNote);
    await other.close();

    let cut = false;
    const page = await ctx.newPage();
    await page.route(`${origin.a}/agent-demo.html`, (r) =>
      r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: demo(cut) }),
    );
    await page.goto(`${origin.a}/agent-demo.html`);
    const s0 = await linkUp(page, extId);
    expect(s0.off).toBe(false);
    expect(s0.url).toBe(`${origin.a}/agent-demo.html`);
    expect(s0.marks).toBe(0);
    // Pages cannot see the content script world.
    expect(await page.evaluate(() => typeof (globalThis as { __ink?: unknown }).__ink)).toBe('undefined');
    // The person can see that the link is on: the bar's one-line note says so.
    await expect
      .poll(() => inLayer(page, (root) => root.querySelector('.pop.note .msg')?.textContent ?? ''))
      .toMatch(/^Agent link on\. Your agent reads ink made on this page since \d\d:\d\d\.$/);
    // And the agent chip on the bar says it is on and since when.
    const chip = () =>
      inLayer(page, (root) => root.querySelector('.iu .ag')?.getAttribute('aria-label') ?? '');
    await expect.poll(chip).toMatch(/^Agent link on since \d\d:\d\d$/);

    // Real pen input: a ring round the button, a cross over the testimonials, and a line far
    // down. Each waits until the one before is a note of its own, apart in time.
    const notes = async (n: number) => {
      await expect.poll(() => shown(page)).toBe(n);
      await page.waitForTimeout(1700);
    };
    const cta = (await page.locator('#cta').boundingBox())!;
    await stroke(
      page,
      ring({ x: cta.x + cta.width / 2, y: cta.y + cta.height / 2 }, cta.width / 2 + 14, cta.height / 2 + 10),
    );
    await notes(1);
    const tb = (await textBox(page, 'Zanzibar marmalade'))!;
    await stroke(page, line({ x: tb.x, y: tb.y - 6 }, { x: tb.x + tb.w, y: tb.y + tb.h + 6 }));
    await stroke(page, line({ x: tb.x + tb.w, y: tb.y - 6 }, { x: tb.x, y: tb.y + tb.h + 6 }), {
      after: 200,
    });
    await notes(2);
    await page.evaluate(() => document.getElementById('far')!.scrollIntoView({ block: 'center' }));
    await page.waitForTimeout(300);
    const fb = (await textBox(page, 'lighthouse'))!;
    await stroke(page, line({ x: fb.x - 4, y: fb.y + fb.h + 3 }, { x: fb.x + fb.w + 4, y: fb.y + fb.h + 3 }));
    await notes(3);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(async () => (await call<Status>(page, extId, 'status')).marks).toBe(3);
    // The pen is up, and the last change to the ink is the line far down.
    const drawn = await call<Status>(page, extId, 'status');
    expect(drawn).toMatchObject({ starting: false, pen: false });
    expect(drawn.inkAt).toBeGreaterThan(s0.since);
    expect(drawn.inkAt).toBeLessThanOrEqual(Date.now());

    // The brief: three marks from this page only, with targets and pictures.
    const got = await call<BriefAnswer>(page, extId, 'brief', { images: true });
    const b = got.brief;
    expect(b.format).toBe('pageink.brief/1');
    expect(b.page.url).toBe(`${origin.a}/agent-demo.html`);
    expect(b.scope.kind).toBe('since');
    expect(Date.parse(b.scope.since!)).toBe(s0.since);
    expect(b.marks.map((x) => x.label)).toEqual([1, 2, 3]);
    expect(b.marks.map((x) => x.note)).not.toContain(otherNote);
    expect(b.scope.left_out).toBe(0);
    const ring1 = b.marks.find((x) => x.targets.some((t) => t.selector === '#cta'));
    expect(ring1, JSON.stringify(b.marks.map((x) => x.targets))).toBeTruthy();
    const cross = b.marks.find((x) => x.note !== ring1!.note && x.box.page.y < 600)!;
    const far = b.marks.find((x) => x.box.page.y > 1000)!;
    expect(cross && far).toBeTruthy();
    expect(far.in_view).toBe(false);
    expect(cross.targets.some((t) => /testimonials|p/.test(t.selector))).toBe(true);
    // One picture per image the brief lists, each a PNG, the view first.
    expect(got.pictures.map((p) => p.image.id)).toEqual(b.images.map((i) => i.id));
    expect(got.pictures[0]!.image.kind).toBe('view-annotated');
    for (const p of got.pictures) expect(p.png.startsWith(PNG)).toBe(true);

    // Pictures by mark id and by note id. A note id wins over a mark id.
    const byMark = await call<Picture[]>(page, extId, 'images', { mark: ring1!.id });
    expect(byMark.map((p) => [p.image.kind, p.image.mark])).toEqual([['page-crop', ring1!.id]]);
    expect(byMark[0]!.png.startsWith(PNG)).toBe(true);
    const crop = await call<Picture[]>(page, extId, 'images', { note: cross.note, kind: 'ink-crop' });
    expect(crop.map((p) => [p.image.kind, p.image.mark])).toEqual([['ink-crop', cross.id]]);
    const both = await call<Picture[]>(page, extId, 'images', { mark: ring1!.id, note: far.note });
    expect(both.map((p) => p.image.mark)).toEqual([far.id]);
    // The far mark was out of view, so it was scrolled into view for its picture.
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(800);
    expect(await call<Picture[]>(page, extId, 'images', { note: otherNote })).toEqual([]);
    expect(await call<Picture[]>(page, extId, 'images', { mark: 'm9' })).toEqual([]);
    const view = await call<Picture[]>(page, extId, 'images');
    expect(view.map((p) => p.image.kind)).toEqual(['view-annotated']);

    // The agent edits the page: the testimonials are gone. The page reloads.
    cut = true;
    await page.reload();
    const s1 = await linkUp(page, extId);
    expect(s1.since).toBe(s0.since);
    expect(s1.starting).toBe(false);
    expect(await page.locator('.testimonials').count()).toBe(0);
    // The cross lost its words, so it waits in the tray and is in no brief.
    await expect.poll(() => shown(page)).toBe(2);
    const after = (await call<BriefAnswer>(page, extId, 'brief', { scope: 'all' })).brief;
    expect(after.marks.map((x) => x.note).sort()).toEqual([ring1!.note, far.note].sort());
    expect(after.scope.left_out).toBe(1);
    // The bar counts it as a moved note.
    const badge = () =>
      inLayer(page, (root) => {
        const c = root.querySelector<HTMLElement>('.iu .cnt');
        return c && !c.hidden ? (c.textContent ?? '') : '';
      });
    await expect.poll(badge).toBe('1');

    // Resolve in this fresh page load: the ring and the cross, which were in a brief before the
    // reload, go. The note from the other page and an unknown id are ignored.
    const res = await call<{ cleared: string[] }>(page, extId, 'resolve', [
      ring1!.note,
      cross.note,
      otherNote,
      'no-such-note',
    ]);
    expect(res.cleared.sort()).toEqual([ring1!.note, cross.note].sort());
    await expect.poll(() => storedIds(ext)).not.toContain(cross.note);
    let ids = await storedIds(ext);
    expect(ids).not.toContain(ring1!.note);
    expect(ids).toContain(far.note);
    expect(ids).toContain(otherNote);
    await expect.poll(() => shown(page)).toBe(1);
    // The cross was in the tray. It is gone from there too: the bar counts no moved note.
    await expect.poll(badge).toBe('');

    // One Undo brings both back. Notes that come back get new ids: ids are never used twice.
    await barClick(page, 'Undo');
    await expect.poll(async () => (await storedIds(ext)).length).toBe(4);
    ids = await storedIds(ext);
    expect(ids).toContain(far.note);
    expect(ids).toContain(otherNote);
    expect(ids).not.toContain(ring1!.note);
    expect(ids).not.toContain(cross.note);
    // The ring is back where it was, and the next brief has it again.
    const back = (await call<BriefAnswer>(page, extId, 'brief')).brief;
    expect(back.marks.filter((x) => x.targets.some((t) => t.selector === '#cta'))).toHaveLength(1);
    await expect.poll(() => shown(page)).toBe(2);

    // The person turns the link off: every call answers { off: true }, and nothing changes.
    const link = (await readStorage(ext, ['agent:link']))['agent:link'] as { since: number; off: boolean };
    expect(link).toEqual({ since: s0.since, off: false });
    await seedStorage(ext, { 'agent:link': { since: s0.since, off: true } });
    await expect.poll(async () => (await call<Status>(page, extId, 'status')).off).toBe(true);
    expect(await call(page, extId, 'brief')).toEqual({ off: true });
    expect(await call(page, extId, 'images', { note: far.note })).toEqual({ off: true });
    expect(await call(page, extId, 'resolve', [far.note])).toEqual({ off: true });
    const offStatus = await call<Status>(page, extId, 'since');
    expect(offStatus).toMatchObject({ off: true, since: s0.since, marks: 0 });
    expect(await storedIds(ext)).toContain(far.note);
    await expect
      .poll(() => inLayer(page, (root) => root.querySelector('.pop.note .msg')?.textContent ?? ''))
      .toBe('Agent link off. Your agent cannot read ink on this page.');

    await expect.poll(chip).toBe('Agent link off');

    // The person turns it back on from the chip: it opens the menu, whose item turns the link on.
    await barClick(page, 'Agent link off');
    await barClick(page, 'Turn agent link on');
    await expect.poll(async () => (await call<Status>(page, extId, 'status')).off).toBe(false);
    await expect.poll(chip).toMatch(/^Agent link on since \d\d:\d\d$/);
    // And off again, from the chip, which a call cannot undo: only the person turns the link on.
    await barClick(page, (await chip())!);
    await barClick(page, 'Turn agent link off');
    await expect.poll(async () => (await call<Status>(page, extId, 'status')).off).toBe(true);
    expect(await call(page, extId, 'brief')).toEqual({ off: true });

    // Back on, "Start fresh" moves the start of the link, and no older note is in scope.
    await seedStorage(ext, { 'agent:link': { since: s0.since, off: false } });
    await expect.poll(async () => (await call<Status>(page, extId, 'status')).off).toBe(false);
    const fresh = await call<Status>(page, extId, 'since');
    expect(fresh.since).toBeGreaterThan(s0.since);
    expect(fresh.marks).toBe(0);
    expect((await call<BriefAnswer>(page, extId, 'brief')).brief.marks).toEqual([]);
    await page.reload();
    expect((await linkUp(page, extId)).since).toBe(fresh.since);

    // Wrong arguments are refused and change nothing.
    await expect(call(page, extId, 'resolve', 'nope')).rejects.toThrow(/noteIds must be a list/);
    await expect(call(page, extId, 'brief', { scope: 'everything' })).rejects.toThrow(/scope must be/);
  } finally {
    // Closing fails if the extension made any network request.
    await ctx.close();
    dropProfile(profile);
  }
});

test('a brief made at once after Undo has the note Undo brought back', async ({ origin }) => {
  const { ctx, extId, profile } = await agentBrowser();
  try {
    const page = await ctx.newPage();
    await page.route(`${origin.a}/agent-demo.html`, (r) =>
      r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: demo() }),
    );
    await page.goto(`${origin.a}/agent-demo.html`);
    await linkUp(page, extId);
    const cta = (await page.locator('#cta').boundingBox())!;
    await stroke(
      page,
      ring({ x: cta.x + cta.width / 2, y: cta.y + cta.height / 2 }, cta.width / 2 + 14, cta.height / 2 + 10),
    );
    await expect.poll(() => shown(page)).toBe(1);
    const first = (await call<BriefAnswer>(page, extId, 'brief')).brief;
    expect(first.marks).toHaveLength(1);
    await call(page, extId, 'resolve', [first.marks[0]!.note]);
    await expect.poll(() => shown(page)).toBe(0);

    // A brief asked for in the same task as the click on Undo, before the viewer's next pass
    // places the note that comes back. Every click asks for one; the last is Undo's.
    await inWorld(
      page,
      extId,
      `globalThis.__briefs = []; addEventListener('click', () => globalThis.__briefs.push(globalThis.__ink.agent.brief()));`,
    );
    await barClick(page, 'Undo');
    const b = await inWorld<Brief>(
      page,
      extId,
      'Promise.all(globalThis.__briefs).then((a) => a.at(-1).brief)',
    );
    expect(b.marks.filter((x) => x.targets.some((t) => t.selector === '#cta'))).toHaveLength(1);
    expect(b.scope.left_out).toBe(0);
  } finally {
    await ctx.close();
    dropProfile(profile);
  }
});

test('on a hidden page a brief answers at once and counts the note not placed yet', async ({ origin }) => {
  const { ctx, extId, profile } = await agentBrowser();
  try {
    const page = await ctx.newPage();
    await page.route(`${origin.a}/agent-demo.html`, (r) =>
      r.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: demo() }),
    );
    await page.goto(`${origin.a}/agent-demo.html`);
    await linkUp(page, extId);
    const cta = (await page.locator('#cta').boundingBox())!;
    await stroke(
      page,
      ring({ x: cta.x + cta.width / 2, y: cta.y + cta.height / 2 }, cta.width / 2 + 14, cta.height / 2 + 10),
    );
    await expect.poll(() => shown(page)).toBe(1);
    const first = (await call<BriefAnswer>(page, extId, 'brief')).brief;
    await call(page, extId, 'resolve', [first.marks[0]!.note]);
    await expect.poll(() => shown(page)).toBe(0);

    // The page as a browser hides it, in a tab behind another one or a covered window: it says it
    // is hidden and gives no frames. Headless pages are never hidden, so the content script world
    // is told so, and its frame callbacks wait until the page shows again.
    await inWorld(
      page,
      extId,
      `globalThis.__frames = [];
       globalThis.__raf = requestAnimationFrame;
       requestAnimationFrame = (cb) => globalThis.__frames.push(cb);
       Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });`,
    );
    // Undo brings the note back while the page is hidden, as another tab's change would.
    await barClick(page, 'Undo');
    const [ms, hidden] = await inWorld<[number, Brief]>(
      page,
      extId,
      `(async () => { const t = performance.now(); const b = await globalThis.__ink.agent.brief();
        return [performance.now() - t, b.brief]; })()`,
    );
    expect(ms).toBeLessThan(1500);
    expect(hidden.marks).toHaveLength(0);
    expect(hidden.scope.left_out).toBe(1);

    // Shown again, the viewer places the note and the next brief has it.
    await inWorld(
      page,
      extId,
      `delete document.visibilityState;
       requestAnimationFrame = globalThis.__raf;
       for (const cb of globalThis.__frames.splice(0)) requestAnimationFrame(cb);`,
    );
    await expect.poll(() => shown(page)).toBe(1);
    const b = (await call<BriefAnswer>(page, extId, 'brief')).brief;
    expect(b.marks.filter((x) => x.targets.some((t) => t.selector === '#cta'))).toHaveLength(1);
    expect(b.scope.left_out).toBe(0);
  } finally {
    await ctx.close();
    dropProfile(profile);
  }
});

test('on file pages the agent build runs as the helper program launches it', async () => {
  const { ctx, extId, profile } = await agentBrowser();
  try {
    // Loaded with --load-extension, as the helper program and these tests load it, the build
    // has file access already. The extensions page says so.
    const admin = await ctx.newPage();
    await admin.goto('chrome://extensions/');
    const access = await admin.evaluate(
      (id) =>
        (
          globalThis as unknown as {
            chrome: { developerPrivate: { getExtensionInfo(id: string): Promise<{ fileAccess: unknown }> } };
          }
        ).chrome.developerPrivate
          .getExtensionInfo(id)
          .then((i) => i.fileAccess),
      extId,
    );
    expect(access).toMatchObject({ isActive: true });
    await admin.close();
    const url = pathToFileURL(resolve(import.meta.dirname, 'pages/article.html')).href;
    const page = await ctx.newPage();
    await page.goto(url);
    const s = await linkUp(page, extId);
    expect(s.url).toBe(url);
    const pb = (await textBox(page, 'pomegranate'))!;
    await stroke(page, ring(centre(pb), pb.w / 2 + 8, pb.h / 2 + 6));
    await expect.poll(async () => (await call<Status>(page, extId, 'status')).marks).toBe(1);
    const b = (await call<BriefAnswer>(page, extId, 'brief')).brief;
    expect(b.marks).toHaveLength(1);
    expect(b.page.url).toBe(url);
  } finally {
    await ctx.close();
    dropProfile(profile);
  }
});
