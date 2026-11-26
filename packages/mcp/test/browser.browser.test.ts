// ChromiumLink on its own, in process: scaling pictures in the server's own world, and the
// page's own scripts never seeing the agent API.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { serve } from '../scripts/demo.mjs';
import { ChromiumLink, KEPT_FEATURES, launchFailure } from '../src/browser';
import { LinkError } from '../src/link';
import { pngSize } from '../src/png';
import { OWNER_FILE } from '../src/profile';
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

/** The command line of the browser process that runs this profile, as the system shows it. */
function browserFlags(profile: string): string[] {
  const out = execFileSync('ps', ['-ax', '-ww', '-o', 'pid=,command='], { encoding: 'utf8' });
  const line = out
    .split('\n')
    .find((l) => l.includes(`--user-data-dir=${profile}`) && !l.includes('--type='));
  if (!line) throw new Error(`no browser process for ${profile}`);
  return line.trim().split(/\s+(?=--)/);
}

test('the browser runs with its sandbox on and without the flags that make it less safe', () => {
  const profile = link.profileDir()!;
  expect(profile).toBeTruthy();
  const flags = browserFlags(profile);
  expect(flags.some((f) => f.startsWith('--remote-debugging-pipe'))).toBe(true);
  for (const bad of [
    '--no-sandbox',
    '--enable-unsafe-swiftshader',
    '--disable-popup-blocking',
    '--disable-ipc-flooding-protection',
    '--unsafely-disable-devtools-self-xss-warnings',
    '--remote-debugging-port',
    '--remote-debugging-address',
  ]) {
    expect(
      flags.filter((f) => f.startsWith(bad)),
      bad,
    ).toEqual([]);
  }
  // One list of features turned off, the server's own: HTTPS upgrades and storage partitioning stay on.
  const off = flags.filter((f) => f.startsWith('--disable-features='));
  expect(off).toHaveLength(1);
  for (const feature of KEPT_FEATURES) expect(off[0]!.split(/[=,]/), feature).not.toContain(feature);
});

test('the profile is private to its owner, in the given root, with this process as its owner', () => {
  const profile = link.profileDir()!;
  expect(profile.startsWith(join(root, 'pageink-mcp', 'profile-'))).toBe(true);
  expect(statSync(profile).mode & 0o777).toBe(0o700);
  expect(readFileSync(join(profile, OWNER_FILE), 'utf8')).toBe(`${process.pid} ${hostname()}`);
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

test('on Linux, a sandbox that cannot start is reported plainly, never turned off', () => {
  const msg = launchFailure(new Error('No usable sandbox! Update your kernel'), 'linux');
  expect(msg).toMatch(/could not start its sandbox/);
  expect(msg).toMatch(/does not run the browser without it/);
  expect(msg).not.toMatch(/--no-sandbox|sysctl|userns_clone|disable/);
  expect(msg).toMatch(/AppArmor profile that lets this one Chromium program use its sandbox/);
  // Elsewhere the message says how to install the Chromium this package uses.
  expect(launchFailure(new Error('Executable does not exist'), 'darwin')).toContain(
    'corepack pnpm exec playwright install chromium',
  );
});
