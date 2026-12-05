/**
 * Store review: no shipped file holds code that hides what it does (Chrome Web Store
 * program policy, code readability). Minified code is fine; polyfill code for old
 * Internet Explorer, words like `javascript:` put together from pieces, string
 * evaluation, encoded text, hidden property names, encoded blobs and code from
 * another address are not. Every script and page of every build is parsed
 * (scripts/readscan.ts). Each accepted finding is in readable-allow.json with an
 * exact count and the reason it is harmless data.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { type Finding, scanFile } from '../../../scripts/readscan';
import { pdfjsDir } from '../build/pdfjs';
import { agentBuild, type Build, builds, diagBuild, files, globToRegExp, pkg, read } from './builds';

type Allow = {
  file: string;
  rule: Finding['rule'];
  detail: string;
  count: number;
  shape?: 'pdfjs-copy';
  /** The build targets the entry applies to, all when absent. */
  targets?: Build['target'][];
  reason: string;
};
const allow: Allow[] = JSON.parse(readFileSync(join(pkg, 'readable-allow.json'), 'utf8')).entries;
const forTarget = (t: Build['target']) => allow.filter((a) => !a.targets || a.targets.includes(t));

/** Findings in one build that no entry accepts, and the entries that were used. */
function check(dir: string, found: { file: string; f: Finding }[], entries: Allow[]) {
  const groups = new Map<string, { file: string; f: Finding; n: number }>();
  for (const { file, f } of found) {
    const k = `${file}\0${f.rule}\0${f.detail}`;
    const g = groups.get(k);
    if (g) g.n++;
    else groups.set(k, { file, f, n: 1 });
  }
  const bad: string[] = [];
  const used = new Set<Allow>();
  for (const { file, f, n } of groups.values()) {
    const e = entries.find(
      (a) => a.rule === f.rule && a.detail === f.detail && globToRegExp(a.file).test(file),
    );
    const where = `${file}: ${f.rule} ${f.detail}`;
    if (!e) bad.push(where);
    else if (n !== e.count) bad.push(`${where} appears ${n} times, allowed ${e.count}`);
    else if (
      e.shape === 'pdfjs-copy' &&
      !readFileSync(join(dir, file)).equals(readFileSync(join(pdfjsDir, 'wasm', basename(file))))
    )
      bad.push(`${where} is not the file pdfjs-dist ships`);
    else used.add(e);
  }
  return { bad, used };
}

function scanBuild(b: Build) {
  const found: { file: string; f: Finding }[] = [];
  for (const file of files(b.dir, ['.js', '.mjs', '.html', '.css', '.json', '.txt']))
    for (const f of scanFile(file, read(b.dir, file))) found.push({ file, f });
  return found;
}

const all = builds();
const extra = [
  ...builds(true),
  ...(diagBuild() ? [diagBuild()!] : []),
  ...(agentBuild() ? [agentBuild()!] : []),
];

test('every target has been built', () => {
  expect(
    all
      .filter((b) => !b.test)
      .map((b) => b.target)
      .sort(),
  ).toEqual(['chrome', 'edge', 'firefox', 'safari']);
});

test('a finding outside the list, a wrong count or a changed decoder file fails', () => {
  const copy = allow.find((a) => a.shape === 'pdfjs-copy')!;
  const safari = all.find((b) => b.target === 'safari')!;
  const fake = { file: copy.file, f: { rule: 'base64-blob', detail: 'base64' } as Finding };
  expect(check(safari.dir, Array(copy.count).fill(fake), [copy]).bad).toEqual([]);
  expect(check(safari.dir, Array(copy.count + 1).fill(fake), [copy]).bad).toHaveLength(1);
  expect(
    check(safari.dir, Array(copy.count).fill({ ...fake, file: 'pdf/worker.js' }), [copy]).bad,
  ).toHaveLength(1);
  expect(
    check(safari.dir, [{ ...fake, f: { rule: 'built-word', detail: '<script' } }], [copy]).bad,
  ).toHaveLength(1);
  // A decoder file that is not the pdfjs-dist copy fails, even with the same findings.
  const dir = mkdtempSync(join(tmpdir(), 'readable-'));
  try {
    mkdirSync(join(dir, 'pdf/wasm'), { recursive: true });
    writeFileSync(join(dir, copy.file), `${read(safari.dir, copy.file)}\n`);
    expect(check(dir, Array(copy.count).fill(fake), [copy]).bad).toHaveLength(1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('what is still allowed: the two plain script image decoders and their import, on Safari only', () => {
  expect(allow.map((a) => `${a.file} ${a.rule} ${a.count} ${a.targets?.join(',') ?? 'all'}`)).toEqual([
    'pdf/wasm/jbig2_nowasm_fallback.js base64-blob 9 safari',
    'pdf/wasm/openjpeg_nowasm_fallback.js base64-blob 3 safari',
    'pdf/worker.js remote-code 1 safari',
  ]);
  for (const t of ['chrome', 'edge', 'firefox'] as const) expect(forTarget(t)).toEqual([]);
});

describe.each([...all, ...extra].map((b) => [b.name, b] as const))('%s', (_name, b) => {
  test('no code a store reviewer would read as hidden', () => {
    const entries = forTarget(b.target);
    const { bad, used } = check(b.dir, scanBuild(b), entries);
    expect(bad).toEqual([]);
    // Every entry is still needed, so the list cannot grow stale and cover a new finding by chance.
    expect([...used].map((a) => a.file).sort()).toEqual(entries.map((a) => a.file).sort());
  });

  test('no polyfill library and no licence of one', () => {
    const names = files(b.dir, ['']);
    expect(names.filter((f) => /core-js/i.test(f))).toEqual([]);
    for (const f of names.filter((x) => /\.(m?js|html|txt|json)$/.test(x)))
      expect(read(b.dir, f), f).not.toMatch(/IE_PROTO|ActiveXObject|__core-js_shared__|core-js/);
  });
});
