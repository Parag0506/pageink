// ChromiumLink on its own, in process: scaling pictures in the server's own world, and the
// page's own scripts never seeing the agent API.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { serve } from '../scripts/demo.mjs';
import { ChromiumLink } from '../src/browser';
import { LinkError } from '../src/link';
import { pngSize } from '../src/png';
import { solidPng } from './brief-sample';
import { agentBuild, demoDir } from './server-kit';

let site: { url: string; close: () => Promise<void> };
let root: string;
let link: ChromiumLink;

beforeAll(async () => {
  site = await serve(demoDir);
  root = mkdtempSync(join(tmpdir(), 'pageink-mcp-link-'));
  link = new ChromiumLink({ extension: agentBuild, headless: true, profileRoot: root });
});

afterAll(async () => {
  await link?.close();
  rmSync(root, { recursive: true, force: true });
  await site?.close();
});

test('calls before open_page say what to do', async () => {
  await expect(link.agent('status', undefined, 1000)).rejects.toThrow(/Call open_page first/);
  expect(link.current()).toBeNull();
  expect(link.running()).toBe(false);
});

test('scales a picture down to the cap, and leaves a small one alone', async () => {
  await link.open(site.url);
  const big = solidPng(3000, 1000, [10, 20, 200]);
  expect(pngSize(await link.fit(big, 1568))).toEqual({ w: 1568, h: 523 });
  const small = solidPng(100, 50);
  expect(await link.fit(small, 1568)).toBe(small);
});

test('the agent API is in the extension world only, not the page', async () => {
  expect((await link.agent<{ off: boolean }>('status', undefined, 5000)).off).toBe(false);
  // The page's own main world sees no __ink. Playwright's evaluate runs there.
  const page = (link as unknown as { page: import('playwright-core').Page }).page;
  expect(await page.evaluate(() => typeof (globalThis as { __ink?: unknown }).__ink)).toBe('undefined');
});

test('a world changes on reload', async () => {
  const before = link.world();
  expect(before).not.toBe('');
  await link.reload();
  await link.agent('status', undefined, 5000);
  expect(link.world()).not.toBe(before);
});

test('a page without the extension has no agent link', async () => {
  await link.open('about:blank').catch(() => {});
  const err = await link.agent('status', undefined, 800).catch((e) => e);
  expect(err).toBeInstanceOf(LinkError);
  expect((err as LinkError).code).toBe('no-agent');
});
