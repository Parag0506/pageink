/** The PDF.js build step: network code out, and only permissive licences in. */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  dropFakeWorker,
  dropNoWasmFallback,
  dropTestFont,
  keepPostScriptInJs,
  NO_FAKE_WORKER_TEXT,
  NO_FALLBACK_TEXT,
  NO_NET_TEXT,
  NO_TEST_FONT_TEXT,
  pdfDataFiles,
  pdfjsDir,
  stripNetwork,
} from '../build/pdfjs';
import { usesWasm } from '../build/targets';
import { builds, files, read } from './builds';

describe('stripNetwork', () => {
  test('global fetch and XMLHttpRequest become stubs; PDF.js methods named fetch are renamed', () => {
    const src = `
      async function a(u) { const r = await fetch(u); return globalThis.fetch(u); }
      function b() { const x = new XMLHttpRequest(); return x.readyState === XMLHttpRequest.DONE; }
      class XRef { fetch(ref) { return this.fetch(ref.next); } }
      const o = { fetch(a) { return a; }, f() { return xref.fetch(1); } };
    `;
    const out = stripNetwork(src);
    expect(out.match(/\bfetch\s*\(|XMLHttpRequest/g)).toBeNull();
    expect(out).toContain('await inkNoNet(u)');
    expect(out).toContain('return inkNoNet(u)');
    expect(out).toContain('new InkNoXhr()');
    expect(out).toContain('InkNoXhr.DONE');
    expect(out).toContain('inkReadObj(ref) { return this.inkReadObj(ref.next)');
    expect(out).toContain('xref.inkReadObj(1)');
  });

  test('the stubs fail instead of reaching the network', async () => {
    const out = stripNetwork(
      'export const go = () => fetch("x"); export const x = () => new XMLHttpRequest();',
    );
    const mod = await import(`data:text/javascript,${encodeURIComponent(out)}`);
    await expect(mod.go()).rejects.toThrow(NO_NET_TEXT);
    expect(() => mod.x()).toThrow(NO_NET_TEXT);
  });

  test('refuses shapes it cannot rewrite safely', () => {
    expect(() => stripNetwork('const fetch = 1; fetch(2);')).toThrow(/local named fetch/);
    expect(() => stripNetwork('const o = { fetch };')).toThrow(/shorthand/);
    expect(() => stripNetwork('new WebSocket("x")')).toThrow(/WebSocket/);
    expect(() => stripNetwork('const inkNoNet = 1;')).toThrow(/already contains/);
  });

  test('the installed PDF.js goes through it with no network token left', () => {
    for (const f of ['build/pdf.mjs', 'build/pdf.worker.mjs']) {
      const out = stripNetwork(readFileSync(join(pdfjsDir, f), 'utf8'), f);
      expect(out.match(/\bfetch\s*\(|XMLHttpRequest/g)).toBeNull();
    }
  });
});

describe('dropTestFont', () => {
  test('the base64 test font leaves pdf.mjs for a plain error, and the worker has none', () => {
    const src = readFileSync(join(pdfjsDir, 'build/pdf.mjs'), 'utf8');
    expect(src).toMatch(/_loadTestFont \?\?= atob\("T1RUTw/);
    const out = dropTestFont(src, 'build/pdf.mjs');
    expect(out).not.toContain('T1RUTw');
    expect(out).toContain(NO_TEST_FONT_TEXT);
    // The path runs only without the Font Loading API, which every supported browser has.
    expect(out).toContain('!!this._document?.fonts');
    const worker = readFileSync(join(pdfjsDir, 'build/pdf.worker.mjs'), 'utf8');
    expect(dropTestFont(worker, 'build/pdf.worker.mjs')).toBe(worker);
    expect(() => dropTestFont('const a = 1;', 'build/pdf.mjs')).toThrow(/expected 1 test font, found 0/);
  });
});

describe('dropNoWasmFallback', () => {
  test('the import of the plain script image decoder leaves the worker for a plain error', () => {
    const src = readFileSync(join(pdfjsDir, 'build/pdf.worker.mjs'), 'utf8');
    expect(src).toContain('_noWasmFilename = "openjpeg_nowasm_fallback.js"');
    const out = dropNoWasmFallback(src, 'build/pdf.worker.mjs');
    expect(out).not.toMatch(
      /import\(\s*(?:\/\*[^*]*\*\/\s*)*`\$\{WasmImage\.#wasmUrl\}\$\{this\._noWasmFilename\}`/,
    );
    expect(out).toContain(NO_FALLBACK_TEXT);
    // The WebAssembly path is untouched.
    expect(out).toContain('await WebAssembly.instantiate(this.#buffer, imports)');
    const page = readFileSync(join(pdfjsDir, 'build/pdf.mjs'), 'utf8');
    expect(dropNoWasmFallback(page, 'build/pdf.mjs')).toBe(page);
    expect(() => dropNoWasmFallback('const a = 1;', 'build/pdf.worker.mjs')).toThrow(
      /expected 1 import of the plain script decoder, found 0/,
    );
  });
});

describe('dropFakeWorker', () => {
  test('the page never imports the worker script itself', () => {
    const src = readFileSync(join(pdfjsDir, 'build/pdf.mjs'), 'utf8');
    const out = dropFakeWorker(src, 'build/pdf.mjs');
    expect(out).not.toMatch(/import\(\s*(?:\/\*[^*]*\*\/\s*)*this\.workerSrc\)/);
    expect(out).toContain(NO_FAKE_WORKER_TEXT);
    const worker = readFileSync(join(pdfjsDir, 'build/pdf.worker.mjs'), 'utf8');
    expect(dropFakeWorker(worker, 'build/pdf.worker.mjs')).toBe(worker);
    expect(() => dropFakeWorker('const a = 1;', 'build/pdf.mjs')).toThrow(
      /expected 1 import of workerSrc, found 0/,
    );
  });
});

describe('keepPostScriptInJs', () => {
  test('PostScript functions stay on the plain interpreter when WebAssembly is on', () => {
    const src = readFileSync(join(pdfjsDir, 'build/pdf.worker.mjs'), 'utf8');
    expect(src).toContain('PDFFunctionFactory.setOptions(options);');
    const out = keepPostScriptInJs(src, 'build/pdf.worker.mjs');
    expect(out).toContain('PDFFunctionFactory.setOptions({ ...options, useWasm: false });');
    // The image decoders still get the option as given.
    expect(out).toContain('WasmImage.setOptions(options);');
    const page = readFileSync(join(pdfjsDir, 'build/pdf.mjs'), 'utf8');
    expect(keepPostScriptInJs(page, 'build/pdf.mjs')).toBe(page);
    expect(() => keepPostScriptInJs('const a = 1;', 'build/pdf.worker.mjs')).toThrow(/found 0/);
  });
});

const lazy = builds().filter((b) => !b.test);

describe.each(lazy.map((b) => [b.name, b] as const))('%s PDF files', (_n, b) => {
  test('the cmaps, the Foxit fonts and the image decoders are the files pdfjs-dist ships, unchanged', () => {
    expect(existsSync(join(b.dir, 'pdf/worker.js'))).toBe(true);
    const want = pdfDataFiles(b.target).map(([d, n]) => `pdf/${d}/${n}`);
    const cmaps = readdirSync(join(pdfjsDir, 'cmaps')).filter((n) => n.endsWith('.bcmap'));
    expect(want.filter((f) => f.startsWith('pdf/cmaps/'))).toHaveLength(cmaps.length);
    expect(want.filter((f) => /^pdf\/standard_fonts\/Foxit\w+\.pfb$/.test(f))).toHaveLength(10);
    // Nothing else in the three data folders, and no data as script modules.
    const have = files(b.dir, ['']).filter((f) => /^pdf\/(?:cmaps|standard_fonts|wasm|fonts)\//.test(f));
    expect(have).toEqual([...want].sort());
    for (const [d, n] of pdfDataFiles(b.target))
      expect(
        readFileSync(join(b.dir, 'pdf', d, n)).equals(readFileSync(join(pdfjsDir, d, n))),
        `${d}/${n}`,
      ).toBe(true);
    const wasm = usesWasm(b.target);
    for (const n of ['openjpeg.wasm', 'jbig2.wasm'])
      expect(existsSync(join(b.dir, 'pdf/wasm', n)), n).toBe(wasm);
    for (const n of ['openjpeg_nowasm_fallback.js', 'jbig2_nowasm_fallback.js'])
      expect(existsSync(join(b.dir, 'pdf/wasm', n)), n).toBe(!wasm);
  });

  test('the worker names the plain script decoders only where they ship', () => {
    const worker = read(b.dir, 'pdf/worker.js');
    expect(worker.includes(NO_FALLBACK_TEXT)).toBe(usesWasm(b.target));
  });

  test('no string evaluation in the PDF viewer or its worker (Firefox lint, store review)', () => {
    for (const f of files(b.dir, ['']).filter((x) => /^(chunks|pdf)\/.*\.js$/.test(x)))
      expect(read(b.dir, f), f).not.toMatch(/\bFunction\(\s*['"`]return this/);
  });

  test('no third-party GPL file ships: no Liberation font, no GPL licence text', () => {
    const all = files(b.dir, ['']);
    expect(all.filter((f) => /liberation/i.test(f))).toEqual([]);
    // NOTICE names the fonts that are left out. LICENSE is PageInk's own AGPL text, which names the GPL.
    const own = ['NOTICE', 'LICENSE'];
    for (const f of all.filter((x) => !own.includes(x) && /\.(txt|js|html|json|css|md)$|LICENSE/.test(x))) {
      expect(read(b.dir, f), f).not.toMatch(/GNU (?:Lesser )?General Public License|LICENSE_LIBERATION/);
    }
  });

  test('the PDF.js, cmap and Foxit notices ship with them', () => {
    expect(read(b.dir, 'pdf/LICENSE-pdfjs.txt')).toContain('Apache License');
    expect(read(b.dir, 'pdf/LICENSE-cmaps.txt')).toContain('Adobe');
    expect(read(b.dir, 'pdf/LICENSE-foxit.txt')).toContain('Redistribution and use');
    for (const f of ['LICENSE_OPENJPEG', 'LICENSE_PDFJS_OPENJPEG', 'LICENSE_JBIG2', 'LICENSE_PDFJS_JBIG2'])
      expect(existsSync(join(b.dir, 'pdf/wasm', f)), f).toBe(true);
  });
});
