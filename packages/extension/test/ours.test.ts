/**
 * Everything PageInk adds to a page is never under ink (pageink-core brand OURS). The layer's own
 * hosts and the covers are found by their tag (LAYER_TAG); every other element of ours carries the
 * mark. This walks the sources of the extension and of pageink-core for every element they make
 * with a tag of ours and checks that the mark is set right after, so a new element cannot be
 * forgotten.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { LAYER_TAG, OURS, PREFIX } from 'pageink-core/brand';
import { expect, test } from 'vitest';

const roots = [join(import.meta.dirname, '../src'), join(import.meta.dirname, '../../core/src')];
const files = (d: string): string[] =>
  readdirSync(d).flatMap((f) => {
    const p = join(d, f);
    if (statSync(p).isDirectory()) return files(p);
    return /\.ts$/.test(f) && !/\.test\.ts$|testkit|fixtures/.test(f) ? [p] : [];
  });

test('the mark is a data attribute, and the injected permission note writes the same one', () => {
  expect(OURS).toBe('data-ink');
  const tell = readFileSync(join(roots[0]!, 'background/tell.ts'), 'utf8');
  expect(tell).toContain(`host.setAttribute('${OURS}', '')`);
});

test('every element of ours carries the mark, or is the layer found by its tag', () => {
  const ours = new RegExp(`createElement\\((?:'${PREFIX}-([\\w-]+)'|\`\\$\\{PREFIX\\}-([\\w-]+)\`)\\)`, 'g');
  const found: string[] = [];
  const missing: string[] = [];
  for (const f of roots.flatMap(files)) {
    const src = readFileSync(f, 'utf8');
    for (const m of src.matchAll(ours)) {
      const tag = `${PREFIX}-${m[1] ?? m[2]}`;
      found.push(tag);
      if (tag === LAYER_TAG) continue;
      const after = src.slice(m.index!, m.index! + 220);
      if (!/setAttribute\((OURS|'data-ink'), ''\)/.test(after)) missing.push(`${f}: ${tag}`);
    }
  }
  console.log(`elements of ours: ${[...new Set(found)].join(', ')}`);
  expect(found.length).toBeGreaterThan(3);
  expect(missing).toEqual([]);
});
