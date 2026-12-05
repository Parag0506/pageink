/**
 * The npm build of pageink-core holds no code that hides what it does. The same scanner as
 * the extension's readability check (scripts/readscan.ts) parses every file of a fresh build
 * (vite.lib.config.ts) made into a temporary folder. The only finding allowed is an import of
 * one of the package's own declared dependencies, which the reader's bundler resolves.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { build } from 'vite';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { scanFile } from '../../../scripts/readscan';
import pkg from '../package.json' with { type: 'json' };

const root = resolve(import.meta.dirname, '..');
let out = '';

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), 'pageink-core-'));
  await build({
    root,
    configFile: join(root, 'vite.lib.config.ts'),
    logLevel: 'silent',
    build: { outDir: out, emptyOutDir: true },
  });
}, 60_000);

afterAll(() => {
  if (out) rmSync(out, { recursive: true, force: true });
});

function files(dir: string): string[] {
  const acc: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else acc.push(p);
    }
  };
  walk(dir);
  return acc.sort();
}

test('no code a store reviewer would read as hidden in the npm build', () => {
  const deps = new Set(Object.keys(pkg.dependencies));
  const all = files(out);
  expect(all.some((f) => f.endsWith('index.js'))).toBe(true);
  const bad: string[] = [];
  const imports = new Set<string>();
  for (const f of all) {
    for (const x of scanFile(f, readFileSync(f, 'utf8'))) {
      // The package's own dependencies, imported by name.
      if (x.rule === 'remote-code' && deps.has(x.detail)) imports.add(x.detail);
      else bad.push(`${relative(out, f)}: ${x.rule} ${x.detail}`);
    }
  }
  expect(bad).toEqual([]);
  expect([...imports].sort()).toEqual(Object.keys(pkg.dependencies).sort());
});
