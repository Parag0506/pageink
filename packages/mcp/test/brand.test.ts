/**
 * The same rule as the extension's brand test: the product name is written by hand only in the
 * brand files. The server takes it from pageink-core/brand. Comments are for developers and are
 * not checked. Tests, the stand-in and the README are not shipped code and are not checked.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { FORMER_NAMES, NAME } from 'pageink-core/brand';
import { expect, test } from 'vitest';

const pkg = resolve(import.meta.dirname, '..');
const ROOTS = ['src', 'demo', 'vite.config.ts'];

function walk(p: string, out: string[]): void {
  if (statSync(p).isDirectory()) {
    for (const n of readdirSync(p)) walk(join(p, n), out);
  } else if (/\.(ts|html|css|json|mjs)$/.test(p)) out.push(p);
}

function code(text: string, file: string): string {
  if (file.endsWith('.html')) return text.replace(/<!--[\s\S]*?-->/g, '');
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:\\'"`])\/\/.*$/gm, '$1');
}

const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function written(word: RegExp): string[] {
  const files: string[] = [];
  for (const r of ROOTS) walk(join(pkg, r), files);
  expect(files.length).toBeGreaterThan(5);
  const hits: string[] = [];
  for (const f of files) {
    const rel = relative(pkg, f);
    code(readFileSync(f, 'utf8'), rel)
      .split('\n')
      .forEach((l, i) => {
        if (word.test(l)) hits.push(`${rel}:${i + 1}: ${l.trim()}`);
      });
  }
  return hits;
}

test('the product name is not written by hand in the server or the demo', () => {
  expect(written(new RegExp(`\\b${literal(NAME)}\\b`))).toEqual([]);
});

test('former names are not written either', () => {
  for (const old of FORMER_NAMES) expect(written(new RegExp(`\\b${literal(old)}\\b`))).toEqual([]);
});
