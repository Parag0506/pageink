// The real server as a child process over stdio, driven by the SDK's client, with headless
// Chromium and the stand-in extension. It checks the tools end to end, that the server opens
// no listening socket, and that it stops cleanly.
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { BRIEF_INSTRUCTIONS } from 'pageink-core/brief';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { serve } from '../scripts/demo.mjs';
import { inkBrief } from '../src/brief-schema';
import { pngSize } from '../src/png';
import { TOOL_NAMES } from '../src/server';
import { briefOf, demoDir, gone, listening, pics, type Running, start, texts, tree } from './server-kit';

let site: { url: string; close: () => Promise<void> };
let srv: Running;

beforeAll(async () => {
  site = await serve(demoDir);
  srv = await start();
});

afterAll(async () => {
  await srv?.client.close().catch(() => {});
  if (srv) rmSync(srv.profileRoot, { recursive: true, force: true });
  await site?.close();
});

test('lists the tools with titles, schemas and hints, and starts no browser for it', async () => {
  const { tools } = await srv.client.listTools();
  expect(tools.map((t) => t.name)).toEqual([...TOOL_NAMES]);
  for (const t of tools) {
    expect(t.title, t.name).toBeTruthy();
    expect(t.inputSchema.type).toBe('object');
  }
  const by = Object.fromEntries(tools.map((t) => [t.name, t]));
  expect(by.get_ink_brief?.description).toContain(BRIEF_INSTRUCTIONS);
  expect(by.get_ink_brief?.annotations?.readOnlyHint).toBe(true);
  expect(by.get_ink_image?.annotations?.readOnlyHint).toBe(true);
  expect(by.resolve_marks?.annotations?.destructiveHint).toBe(true);
  for (const t of tools) if (t.name !== 'resolve_marks') expect(t.description).toMatch(/instructions/);
  expect(tree(srv.pid)).toEqual([srv.pid]);
});

test('refuses bad input before anything runs', async () => {
  const js = await srv.call('open_page', { url: 'javascript:alert(1)' });
  expect(js.isError).toBe(true);
  expect(texts(js)[0]).toMatch(/Only http:, https: and file:/);
  const extra = await srv.call('get_ink_brief', { scope: 'all' });
  expect(extra.isError).toBe(true);
  const id = await srv.call('resolve_marks', { ids: ['n-ring-cta'] });
  expect(id.isError).toBe(true);
  const early = await srv.call('get_ink_brief', {});
  expect(texts(early)[0]).toMatch(/Call open_page first/);
  expect(tree(srv.pid)).toEqual([srv.pid]);
});

test('opens the demo, reads a brief and a picture, resolves marks, opens no socket', async () => {
  const opened = await srv.call('open_page', { url: site.url });
  expect(opened.isError).toBeUndefined();
  expect(texts(opened)[0]).toContain(`Opened ${site.url}`);
  expect(texts(opened)[0]).toContain('The agent link is on');
  expect(texts(opened)[0]).toContain('3 marks on this page');

  // The check can see a socket: this test process serves the demo, so it has one.
  expect(listening([process.pid]).some((l) => /LISTEN/.test(l))).toBe(true);
  // The server and the browser it started listen on nothing: the browser is driven over a pipe.
  const procs = tree(srv.pid);
  expect(procs.length).toBeGreaterThan(1);
  expect(listening(procs)).toEqual([]);

  const r = await srv.call('get_ink_brief', {});
  expect(r.isError).toBeUndefined();
  const brief = briefOf(r);
  expect(inkBrief.safeParse(brief).success).toBe(true);
  expect(brief.instructions).toBe(BRIEF_INSTRUCTIONS);
  expect(brief.marks.map((m) => [m.id, m.gesture.kind])).toEqual([
    ['m1', 'ring'],
    ['m2', 'handwriting'],
    ['m3', 'cross'],
  ]);
  expect(brief.marks[0]!.targets[0]!.selector).toBe('#cta');
  expect(brief.intents.map((i) => i.rule)).toEqual(['label:near+time', 'alone']);
  const images = pics(r);
  expect(images.map((i) => i.mimeType)).toEqual(['image/png', 'image/png']);
  // The view is the real screenshot of the 1280 x 800 window; the crop is the ink alone.
  expect(pngSize(images[0]!.data)).toEqual({ w: 1280, h: 800 });
  expect(Math.max(...Object.values(pngSize(images[1]!.data)!))).toBeLessThanOrEqual(512);

  const crop = await srv.call('get_ink_image', { mark: 'm2', kind: 'ink-crop' });
  expect(crop.isError).toBeUndefined();
  expect(pics(crop)).toHaveLength(1);
  const near = await srv.call('get_ink_image', { mark: 'm1' });
  expect(pngSize(pics(near)[0]!.data)!.w).toBeLessThan(400);
  const unknown = await srv.call('get_ink_image', { mark: 'm9' });
  expect(unknown.isError).toBe(true);

  const done = await srv.call('resolve_marks', { ids: ['m1', 'm2', 'm9'] });
  expect(texts(done)[0]).toMatch(/^Cleared m1, m2 \(2 notes\)/);
  expect(texts(done)[0]).toMatch(/no mark m9/);
  const after = briefOf(await srv.call('get_ink_brief', { images: false }));
  expect(after.marks.map((m) => [m.id, m.note])).toEqual([['m1', 'n-cross-quotes']]);
  expect(listening(tree(srv.pid))).toEqual([]);
});

test('reports the link turned off', async () => {
  // A query too, so the page loads again: a change of hash alone would not.
  await srv.call('open_page', { url: `${site.url}?off=1#standin-off` });
  const r = await srv.call('get_ink_brief', {});
  expect(r.isError).toBeUndefined();
  expect(texts(r)[0]).toMatch(/turned the agent link off/);
});

test('waits for the person to draw', async () => {
  // A new tab session: the marks appear 1.5 s after load.
  await srv.call('open_page', { url: `${site.url}?fresh=1#standin-late=1500` });
  const t0 = Date.now();
  const r = await srv.call('get_ink_brief', { wait: 20, images: false });
  const took = Date.now() - t0;
  expect(briefOf(r).marks.length).toBeGreaterThan(0);
  // At least the drawing time plus the 2 s pause, and far less than the 20 s bound.
  expect(took).toBeGreaterThan(1500);
  expect(took).toBeLessThan(12_000);
});

test('says so plainly when the browser was closed, and opens it again', async () => {
  const browsers = tree(srv.pid).slice(1);
  for (const p of browsers) {
    try {
      process.kill(p, 'SIGKILL');
    } catch {
      // Already gone with its parent.
    }
  }
  let r = await srv.call('get_ink_brief', {});
  for (let i = 0; i < 20 && !r.isError; i++) {
    await new Promise((ok) => setTimeout(ok, 250));
    r = await srv.call('get_ink_brief', {});
  }
  expect(r.isError).toBe(true);
  expect(texts(r)[0]).toMatch(/browser window was closed. Call open_page/);
  const back = await srv.call('open_page', { url: site.url });
  expect(back.isError).toBeUndefined();
  expect(texts(back)[0]).toContain('The agent link is on');
});

test('stops cleanly when the client closes: no browser left, profile removed', async () => {
  const procs = tree(srv.pid);
  expect(procs.length).toBeGreaterThan(1);
  await srv.client.close();
  for (const p of procs) expect(await gone(p), `process ${p}`).toBe(true);
  expect(existsSync(srv.profileRoot) ? readdirSync(srv.profileRoot) : []).toEqual([]);
  expect(srv.log()).toMatch(/stopping/);
});
