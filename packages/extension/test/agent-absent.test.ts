/**
 * The agent build keeps `__ink.agent` for a local helper program. The store builds must hold
 * none of it: not the code, not the strings of src/content/agent.ts, and not a changed manifest.
 * The test script builds every target and the agent build first. The agent build is checked
 * too, so the strings this test looks for are known to survive the bundler.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { AGENT_SCRIPT, checkAgent, manifestFor, storeName } from '../build/targets';
import { NAME } from '../src/brand';
import { AGENT_NAME, agentBuild, builds, files, manifest, pkg, read } from './builds';

const stores = builds().filter((b) => !b.test);
const agent = agentBuild();

/** Every TypeScript source of a folder, tests left out. */
function sources(dir: string): string[] {
  const out: string[] = [];
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (n.endsWith('.ts') && !n.endsWith('.test.ts')) out.push(p);
  }
  return out;
}

const agentFile = join(pkg, 'src/content/agent.ts');
const others = [...sources(join(pkg, 'src')), ...sources(join(pkg, '../core/src'))]
  .filter((f) => f !== agentFile)
  .map((f) => readFileSync(f, 'utf8'))
  .join('\n');

/** Plain string literals of agent.ts that no other source holds: keys, notes and error messages. */
const code = readFileSync(agentFile, 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '')
  .replace(/`[^`]*`/g, '');
const unique = [...code.matchAll(/'([^'\\\n]{8,})'/g)]
  .map((m) => m[1]!)
  .filter((s) => !s.startsWith('.') && !s.startsWith('pageink-core') && !others.includes(s));

/** Code that runs in pages: the stub and the content modules. */
const pageCode = (dir: string) =>
  files(dir, ['.js']).filter((f) => f === 'stub.js' || f.startsWith('content/'));

test('every store target and the agent build have been built', () => {
  expect(stores.map((b) => b.target).sort()).toEqual(['chrome', 'edge', 'firefox', 'safari']);
  expect(agent?.name).toBe(AGENT_NAME);
});

test('agent.ts has strings of its own to look for, and the agent build carries them', () => {
  expect(unique).toEqual(expect.arrayContaining(['agent:link', 'agent:seen:']));
  expect(unique.length).toBeGreaterThanOrEqual(8);
  const loader = read(agent!.dir, 'content/loader.js');
  for (const s of unique) expect(loader, s).toContain(s);
  expect(loader).toMatch(/\.agent=/);
  // The link asks for the brief chunk; the loader carries none of the brief itself.
  expect(loader).toMatch(/[`'"]brief[`'"]/);
  expect(loader).not.toContain('cross:diagonals');
});

describe.each(stores.map((b) => [b.name, b] as const))('%s', (_n, b) => {
  test('holds no agent code and no string unique to agent.ts', () => {
    for (const f of files(b.dir)) {
      const t = read(b.dir, f);
      expect(t, f).not.toContain('__ink.agent');
      for (const s of unique) expect(t, `${f}: ${s}`).not.toContain(s);
    }
    // "Copy for agent" is in every build, so page code may say "agent". It never sets an agent
    // property: only agent.ts gives the viewer its agent link, and with it the agent chip.
    for (const f of pageCode(b.dir)) expect(read(b.dir, f), f).not.toMatch(/\.agent\s*=(?!=)/);
    // The loader, which agent.ts would be bundled into, does not even name it.
    expect(read(b.dir, 'content/loader.js')).not.toMatch(/(?<![\w$])agent(?![\w$])/i);
  });

  test('its manifest is the store manifest, with no trace of the agent build', () => {
    const m = manifest(b);
    expect(m.name).toBe(storeName(b.target));
    expect(m.short_name).toBe(NAME);
    expect(m.version_name).toBeUndefined();
    expect((m.action as { default_title: string }).default_title).toBe(NAME);
    const perms =
      b.target === 'safari'
        ? ['storage', 'unlimitedStorage', 'scripting', 'nativeMessaging']
        : b.target === 'firefox'
          ? ['storage', 'unlimitedStorage', 'scripting', 'identity']
          : ['storage', 'unlimitedStorage', 'scripting'];
    expect(m.permissions).toEqual(perms);
    expect(m.host_permissions).toEqual(['<all_urls>']);
    expect(m.content_scripts).toEqual([
      {
        matches: ['<all_urls>'],
        js: ['stub.js'],
        run_at: 'document_start',
        all_frames: true,
        match_about_blank: true,
        match_origin_as_fallback: true,
      },
    ]);
    expect(read(b.dir, 'manifest.json')).not.toMatch(/agent/i);
  });
});

describe('the agent build', () => {
  test('says what it is, and asks for exactly what the store build asks for', () => {
    const m = manifest(agent!);
    const store = manifest(stores.find((b) => b.target === 'chrome')!);
    expect(m.name).toBe(`${NAME} (agent build)`);
    expect(m.version).toBe(store.version);
    expect(m.version_name).toBe(`${store.version} agent build, not for stores`);
    for (const k of [
      'permissions',
      'optional_permissions',
      'host_permissions',
      'optional_host_permissions',
      'content_security_policy',
      'web_accessible_resources',
      'minimum_chrome_version',
      'commands',
    ])
      expect(m[k], k).toEqual(store[k]);
    expect(m.key).toBeUndefined();
    expect(m.content_scripts).toEqual([...(store.content_scripts as unknown[]), AGENT_SCRIPT]);
  });

  test('is made for Chrome only, and never as a test, diagnostics or release build', () => {
    for (const t of ['edge', 'firefox', 'safari'] as const) {
      expect(() => checkAgent(t, 'agent', {})).toThrow(/Chrome only/);
      expect(() => manifestFor(t, 'agent')).toThrow(/Chrome only/);
    }
    expect(() => checkAgent('chrome', 'agent', {})).not.toThrow();
    expect(() => checkAgent('chrome', 'agent', { INK_CLOUD_FAKE: '1' })).toThrow();
    expect(() => checkAgent('chrome', 'agent', { INK_DIAG_ORIGIN: 'http://127.0.0.1:1' })).toThrow();
    expect(() => checkAgent('chrome', 'agent', { INK_RELEASE: '1' })).toThrow();
    expect(() => checkAgent('chrome', 'production', { INK_RELEASE: '1' })).not.toThrow();
  });

  test('cannot be zipped for a store', () => {
    const wxt = join(pkg, 'node_modules/wxt/bin/wxt.mjs');
    for (const args of [
      ['zip', '--mode', 'agent'],
      ['zip', '--mode=agent'],
    ]) {
      const r = spawnSync(process.execPath, [wxt, ...args], { cwd: pkg, encoding: 'utf8', timeout: 60_000 });
      expect(r.status, args.join(' ')).not.toBe(0);
      expect(`${r.stdout}${r.stderr}`).toContain('The agent build cannot be zipped');
    }
  });
});
