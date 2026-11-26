// The real server as a child process over stdio, driven by the SDK's client, with headless
// Chromium and the agent build of the extension. It checks the tools end to end where no ink is
// needed, that the server and its browser open no listening socket, and that it stops cleanly.
// Drawing and the whole loop are in loop.browser.test.ts.
import { existsSync, readdirSync, rmSync } from 'node:fs';
import { BRIEF_INSTRUCTIONS } from 'pageink-core/brief';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { serve } from '../scripts/demo.mjs';
import { inkBrief } from '../src/brief-schema';
import { TOOL_NAMES } from '../src/server';
import { briefOf, demoDir, gone, listening, type Running, start, texts, tree } from './server-kit';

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

test('opens the demo in the agent build, with the link on, and opens no socket', async () => {
  const opened = await srv.call('open_page', { url: site.url });
  expect(opened.isError).toBeUndefined();
  expect(texts(opened)[0]).toContain(`Opened ${site.url}`);
  expect(texts(opened)[0]).toContain('The agent link is on');
  expect(texts(opened)[0]).toContain('0 marks on this page');

  // The check can see a socket: this test process serves the demo, so it has one.
  expect(listening([process.pid]).some((l) => /LISTEN/.test(l))).toBe(true);
  // The server and the browser it started listen on nothing: the browser is driven over a pipe.
  const procs = tree(srv.pid);
  expect(procs.length).toBeGreaterThan(1);
  expect(listening(procs)).toEqual([]);

  // Nothing drawn yet: a valid brief with no marks, and no pictures.
  const r = await srv.call('get_ink_brief', {});
  expect(r.isError).toBeUndefined();
  const brief = briefOf(r);
  expect(inkBrief.safeParse(brief).success).toBe(true);
  expect(brief.instructions).toBe(BRIEF_INSTRUCTIONS);
  expect(brief.marks).toEqual([]);
  expect(brief.scope.kind).toBe('since');
  expect(texts(r)[0]).toMatch(/No marks on this page since the link started/);
  expect(r.content.some((c) => c.type === 'image')).toBe(false);
  const unknown = await srv.call('get_ink_image', { mark: 'm1' });
  expect(unknown.isError).toBe(true);
  expect(listening(tree(srv.pid))).toEqual([]);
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
