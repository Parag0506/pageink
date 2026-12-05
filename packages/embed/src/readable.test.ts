/**
 * Store review and readers of the embed script: no built file holds code that hides what it
 * does. The same scanner as the extension's readability check (scripts/readscan.ts) parses
 * every built file. Minified code is fine; polyfill code for old Internet Explorer, words like
 * `javascript:` put together from pieces, string evaluation, encoded text and blobs, hidden
 * property names and code from another address are not. Run after the build; the test
 * script builds first.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { scanFile } from '../../../scripts/readscan';

const dist = resolve(import.meta.dirname, '../dist');

function files(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      const p = join(d, n);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(p);
    }
  };
  walk(dir);
  return out.sort();
}

test('no code a store reviewer would read as hidden in any built file', () => {
  expect(existsSync(join(dist, 'pageink.js'))).toBe(true);
  const bad: string[] = [];
  for (const f of files(dist)) {
    for (const x of scanFile(f, readFileSync(f, 'utf8')))
      bad.push(`${relative(dist, f)}: ${x.rule} ${x.detail}`);
  }
  expect(bad).toEqual([]);
});
