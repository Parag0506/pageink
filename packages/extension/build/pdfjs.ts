/**
 * PDF.js for the viewer page, with no way to reach the network.
 *
 * PDF.js can load documents, fonts, cmaps and wasm over the network. The viewer
 * hands it bytes, and the viewer page reads the cmaps, fonts and image decoders
 * from its own package (src/pdf/pdfjs.ts), so those paths of PDF.js are never
 * used. This build removes them: every use of the global fetch
 * and XMLHttpRequest becomes a stub that fails. PDF.js also names some of its own
 * methods `fetch` (reading objects inside the file). They are renamed, so the
 * bundle scan stays a plain token check with no exceptions for PDF.js.
 */
import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { build, type Plugin, parseAst } from 'vite';
import { NAME } from '../src/brand.ts';
import { pkgDir, type Target, usesWasm } from './targets.ts';

/** The error every removed network path throws. */
export const NO_NET_TEXT = `${NAME} makes no network requests.`;

const require = createRequire(import.meta.url);
/** Root of the installed pdfjs-dist package. */
export const pdfjsDir = dirname(require.resolve('pdfjs-dist/package.json'));

const NO_NET = 'inkNoNet';
const NO_XHR = 'InkNoXhr';
const RENAMED = 'inkReadObj';
const PREAMBLE =
  `const ${NO_NET} = () => Promise.reject(new Error(${JSON.stringify(NO_NET_TEXT)}));\n` +
  `class ${NO_XHR} { static DONE = 4; constructor() { throw new Error(${JSON.stringify(NO_NET_TEXT)}); } }\n`;
const GLOBALS = new Set(['globalThis', 'self', 'window']);
const NEVER = new Set(['WebSocket', 'EventSource', 'sendBeacon', 'importScripts']);

type Node = { type: string; start: number; end: number; [k: string]: unknown };
type Edit = { start: number; end: number; text: string };

const isNode = (v: unknown): v is Node =>
  !!v && typeof v === 'object' && typeof (v as Node).type === 'string';

/** Binding positions: a local named fetch would make the global rewrite wrong. */
function isBinding(parent: Node, key: string): boolean {
  const t = parent.type;
  return (
    (t === 'VariableDeclarator' && key === 'id') ||
    ((t === 'FunctionDeclaration' || t === 'FunctionExpression' || t === 'ClassDeclaration') &&
      key === 'id') ||
    key === 'params' ||
    t === 'CatchClause' ||
    t === 'ImportSpecifier' ||
    t === 'ImportDefaultSpecifier' ||
    t === 'AssignmentPattern' ||
    t === 'RestElement' ||
    t === 'ArrayPattern' ||
    t === 'ObjectPattern'
  );
}

/** Rewrites one PDF.js module. Throws on any shape it does not expect, so a new PDF.js release is checked by hand. */
export function stripNetwork(code: string, file = 'pdf.js'): string {
  for (const n of [NO_NET, NO_XHR, RENAMED]) {
    if (code.includes(n)) throw new Error(`${file}: already contains ${n}`);
  }
  const ast = parseAst(code) as unknown as Node;
  const edits: Edit[] = [];
  const fail = (n: Node, why: string): never => {
    const line = code.slice(0, n.start).split('\n').length;
    throw new Error(`${file}:${line}: ${why}`);
  };

  const visit = (node: Node, parent: Node | null, key: string): void => {
    if (node.type === 'Identifier' && parent) {
      const name = node.name as string;
      if (NEVER.has(name)) fail(node, `unexpected ${name}`);
      if (name === 'fetch' || name === 'XMLHttpRequest') {
        const p = parent;
        const isProp = p.type === 'MemberExpression' && key === 'property' && !p.computed;
        const isKey =
          (p.type === 'Property' || p.type === 'MethodDefinition' || p.type === 'PropertyDefinition') &&
          key === 'key' &&
          !p.computed;
        if (name === 'XMLHttpRequest') {
          if (isProp || isKey) fail(node, 'XMLHttpRequest used as a property');
          if (isBinding(p, key)) fail(node, 'a local named XMLHttpRequest');
          edits.push({ start: node.start, end: node.end, text: NO_XHR });
        } else if (isProp) {
          const obj = p.object as Node;
          if (obj.type === 'Identifier' && GLOBALS.has(obj.name as string))
            edits.push({ start: p.start, end: p.end, text: NO_NET });
          else edits.push({ start: node.start, end: node.end, text: RENAMED });
        } else if (isKey) {
          if (p.shorthand) fail(node, 'shorthand property named fetch');
          edits.push({ start: node.start, end: node.end, text: RENAMED });
        } else {
          if (isBinding(p, key)) fail(node, 'a local named fetch');
          edits.push({ start: node.start, end: node.end, text: NO_NET });
        }
      }
    }
    for (const [k, v] of Object.entries(node)) {
      if (k === 'type' || k === 'start' || k === 'end') continue;
      if (Array.isArray(v)) {
        for (const c of v) if (isNode(c)) visit(c, node, k);
      } else if (isNode(v)) visit(v, node, k);
    }
  };
  visit(ast, null, '');

  edits.sort((a, b) => b.start - a.start);
  let out = code;
  let last = Number.POSITIVE_INFINITY;
  for (const e of edits) {
    // A member edit and its property edit overlap. The outer one wins.
    if (e.end > last) continue;
    out = out.slice(0, e.start) + e.text + out.slice(e.end);
    last = e.start;
  }
  return PREAMBLE + out;
}

/**
 * Every target ships the modern build of PDF.js. The legacy build carries the
 * core-js polyfills, whose code for old Internet Explorer builds `<script>` and
 * `javascript:` out of pieces, which store review reads as hidden code. The few
 * newer built-ins the modern build needs and the oldest supported browsers lack
 * are added in plain code by src/pdf/compat.ts.
 */
export function pdfjsAlias(): { find: RegExp; replacement: string }[] {
  return [
    { find: /^pdfjs-dist$/, replacement: join(pdfjsDir, 'build/pdf.mjs') },
    {
      find: /^pdfjs-dist\/build\/pdf\.worker\.mjs$/,
      replacement: join(pdfjsDir, 'build/pdf.worker.mjs'),
    },
  ];
}

const PDFJS_FILE = /[\\/]pdfjs-dist[\\/]build[\\/]pdf(?:\.worker)?\.mjs$/;

/** What the removed test font path throws, if it is ever reached. */
export const NO_TEST_FONT_TEXT = 'PDF.js font load test removed: this browser has no Font Loading API.';

/**
 * PDF.js keeps a small font as base64 text, decoded with atob, to test when a font has loaded
 * in a browser without the Font Loading API (document.fonts). Every supported browser has
 * that API, so the path never runs. Store review reads base64 decoded at run time as hidden
 * code, so the font is replaced by a plain error. Throws unless pdf.mjs holds it exactly once,
 * so a new PDF.js release is checked by hand.
 */
export function dropTestFont(code: string, file = 'pdf.mjs'): string {
  const ast = parseAst(code) as unknown as Node;
  const hits: Node[] = [];
  const visit = (node: Node): void => {
    if (node.type === 'AssignmentExpression') {
      const left = node.left as Node;
      const right = node.right as Node;
      const prop = left.type === 'MemberExpression' ? (left.property as Node) : null;
      const callee = right.type === 'CallExpression' ? (right.callee as Node) : null;
      if (prop?.name === '_loadTestFont' && callee?.type === 'Identifier' && callee.name === 'atob')
        hits.push(right);
    }
    for (const [k, v] of Object.entries(node)) {
      if (k === 'type' || k === 'start' || k === 'end') continue;
      if (Array.isArray(v)) {
        for (const c of v) if (isNode(c)) visit(c);
      } else if (isNode(v)) visit(v);
    }
  };
  visit(ast);
  const expected = /pdf\.mjs$/.test(file) && !/worker/.test(file) ? 1 : 0;
  if (hits.length !== expected)
    throw new Error(`${file}: expected ${expected} test font, found ${hits.length}`);
  const hit = hits[0];
  if (!hit) return code;
  const text = `(() => { throw new Error(${JSON.stringify(NO_TEST_FONT_TEXT)}); })()`;
  return code.slice(0, hit.start) + text + code.slice(hit.end);
}

/** What the removed fallback path throws, if it is ever reached. */
export const NO_FALLBACK_TEXT = 'PDF.js image decoder: this build has the WebAssembly decoder only.';

/** Calls the visitor on every node of a parsed module. */
function walk(node: Node, visit: (n: Node) => void): void {
  visit(node);
  for (const [k, v] of Object.entries(node)) {
    if (k === 'type' || k === 'start' || k === 'end') continue;
    if (Array.isArray(v)) {
      for (const c of v) if (isNode(c)) walk(c, visit);
    } else if (isNode(v)) walk(v, visit);
  }
}

const isWorkerFile = (file: string): boolean => /pdf\.worker\.mjs$/.test(file);

/**
 * The PDF.js worker imports the plain script copy of an image decoder when the WebAssembly one
 * fails to start. For a target that ships only the WebAssembly decoders, that import becomes a
 * plain error, so the worker names no file the package does not have. Throws unless the worker
 * holds exactly one such import (and pdf.mjs none), so a new PDF.js release is checked by hand.
 */
export function dropNoWasmFallback(code: string, file = 'pdf.worker.mjs'): string {
  const ast = parseAst(code) as unknown as Node;
  const hits: Node[] = [];
  walk(ast, (n) => {
    if (n.type !== 'ImportExpression') return;
    const src = n.source as Node;
    if (src.type === 'TemplateLiteral' && code.slice(src.start, src.end).includes('this._noWasmFilename'))
      hits.push(n);
  });
  const expected = isWorkerFile(file) ? 1 : 0;
  if (hits.length !== expected)
    throw new Error(`${file}: expected ${expected} import of the plain script decoder, found ${hits.length}`);
  const hit = hits[0];
  if (!hit) return code;
  const text = `Promise.reject(new Error(${JSON.stringify(NO_FALLBACK_TEXT)}))`;
  return code.slice(0, hit.start) + text + code.slice(hit.end);
}

/** What the removed main-thread worker path throws, if it is ever reached. */
export const NO_FAKE_WORKER_TEXT = 'PDF.js runs in its worker only (pdf/worker.js).';

/**
 * PDF.js imports its worker script into the page itself when it is given no worker. The viewer
 * always hands it one (GlobalWorkerOptions.workerPort, src/pdf/pdfjs.ts) and sets no workerSrc,
 * so that import never runs; it becomes a plain error. Throws unless pdf.mjs holds exactly one
 * such import (and the worker none), so a new PDF.js release is checked by hand.
 */
export function dropFakeWorker(code: string, file = 'pdf.mjs'): string {
  const ast = parseAst(code) as unknown as Node;
  const hits: Node[] = [];
  walk(ast, (n) => {
    if (n.type !== 'ImportExpression') return;
    const src = n.source as Node;
    if (src.type === 'MemberExpression' && code.slice(src.start, src.end) === 'this.workerSrc') hits.push(n);
  });
  const expected = isWorkerFile(file) ? 0 : 1;
  if (hits.length !== expected)
    throw new Error(`${file}: expected ${expected} import of workerSrc, found ${hits.length}`);
  const hit = hits[0];
  if (!hit) return code;
  const text = `Promise.reject(new Error(${JSON.stringify(NO_FAKE_WORKER_TEXT)}))`;
  return code.slice(0, hit.start) + text + code.slice(hit.end);
}

/**
 * With WebAssembly allowed, PDF.js would also compile the small PostScript functions inside a
 * PDF (Type 4 functions, used for colours and shadings) into WebAssembly at run time. The
 * viewer keeps those on PDF.js's plain interpreter, so the only WebAssembly that runs is the two
 * image decoders in the package. Throws unless the worker sets the option exactly once.
 */
export function keepPostScriptInJs(code: string, file = 'pdf.worker.mjs'): string {
  const ast = parseAst(code) as unknown as Node;
  const hits: Node[] = [];
  walk(ast, (n) => {
    if (n.type !== 'CallExpression') return;
    const callee = n.callee as Node;
    if (callee.type !== 'MemberExpression') return;
    const obj = callee.object as Node;
    const prop = callee.property as Node;
    if (obj.type === 'Identifier' && obj.name === 'PDFFunctionFactory' && prop.name === 'setOptions')
      hits.push(n);
  });
  const expected = isWorkerFile(file) ? 1 : 0;
  if (hits.length !== expected)
    throw new Error(`${file}: expected ${expected} PDFFunctionFactory.setOptions call, found ${hits.length}`);
  const hit = hits[0];
  if (!hit) return code;
  const args = hit.arguments as Node[];
  const arg = args[0];
  if (args.length !== 1 || !arg || arg.type !== 'Identifier')
    throw new Error(`${file}: PDFFunctionFactory.setOptions takes one named argument`);
  return `${code.slice(0, arg.start)}{ ...${arg.name as string}, useWasm: false }${code.slice(arg.end)}`;
}

/** Vite plugin: applies the steps above to the PDF.js modules of one target. */
export function pdfjsOffline(target: Target): Plugin {
  return {
    name: 'ink-pdfjs-offline',
    enforce: 'pre',
    transform(code, id) {
      const file = id.split('?')[0] ?? id;
      if (!PDFJS_FILE.test(file)) return null;
      let out = dropTestFont(stripNetwork(code, file), file);
      out = dropFakeWorker(keepPostScriptInJs(out, file), file);
      if (usesWasm(target)) out = dropNoWasmFallback(out, file);
      return { code: out, map: null };
    },
  };
}

/** Files the viewer page loads besides its own bundle. Paths are relative to the build folder. */
export const PDF_DIR = 'pdf';

/** The folders of binary data the viewer reads from its own package, as PDF.js names them. */
export const DATA_DIRS = ['cmaps', 'standard_fonts', 'wasm'] as const;

/** The WebAssembly image decoders and their licences (BSD and Apache 2.0). */
export const WASM_FILES = [
  'openjpeg.wasm',
  'jbig2.wasm',
  'LICENSE_OPENJPEG',
  'LICENSE_PDFJS_OPENJPEG',
  'LICENSE_JBIG2',
  'LICENSE_PDFJS_JBIG2',
];
/** The same decoders as plain script, for a target without WebAssembly in the viewer. */
export const NOWASM_FILES = [
  'openjpeg_nowasm_fallback.js',
  'jbig2_nowasm_fallback.js',
  'LICENSE_OPENJPEG',
  'LICENSE_PDFJS_OPENJPEG',
  'LICENSE_JBIG2',
  'LICENSE_PDFJS_JBIG2',
];

/**
 * The binary files the viewer reads, copied unchanged from pdfjs-dist: [folder, file name].
 * Only licences the product may ship: the Adobe cmaps (BSD) and the Foxit fonts (BSD). The
 * Liberation fonts are left out; PDF.js uses system fonts for the standard fonts they would
 * replace.
 */
export function pdfDataFiles(t: Target): [string, string][] {
  const out: [string, string][] = [];
  for (const name of readdirSync(join(pdfjsDir, 'cmaps')).sort())
    if (name.endsWith('.bcmap')) out.push(['cmaps', name]);
  for (const name of readdirSync(join(pdfjsDir, 'standard_fonts')).sort())
    if (/^Foxit\w+\.pfb$/.test(name)) out.push(['standard_fonts', name]);
  for (const name of usesWasm(t) ? WASM_FILES : NOWASM_FILES) out.push(['wasm', name]);
  return out;
}

/**
 * Writes the PDF.js worker for the target's build, and copies the cmaps, the standard fonts
 * and the image decoders as the files pdfjs-dist ships. The viewer page reads them from its
 * own package (src/pdf/pdfjs.ts). Returns the files written.
 */
export async function buildPdfAssets(outDir: string, target: Target): Promise<string[]> {
  const out = resolve(outDir, PDF_DIR);
  const files: string[] = [];
  await build({
    configFile: false,
    logLevel: 'warn',
    publicDir: false,
    plugins: [pdfjsOffline(target)],
    resolve: { alias: pdfjsAlias() },
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      outDir: out,
      emptyOutDir: false,
      copyPublicDir: false,
      minify: true,
      target: 'es2022',
      lib: {
        entry: resolve(pkgDir, 'src/pdf/worker.ts'),
        formats: ['es'],
        fileName: () => 'worker.js',
      },
      rolldownOptions: { output: { legalComments: 'none' } as never },
    },
  });
  files.push(`${PDF_DIR}/worker.js`);

  for (const [dir, name] of pdfDataFiles(target)) {
    mkdirSync(join(out, dir), { recursive: true });
    copyFileSync(join(pdfjsDir, dir, name), join(out, dir, name));
    files.push(`${PDF_DIR}/${dir}/${name}`);
  }
  // PDF.js is Apache 2.0, the cmaps and Foxit fonts BSD. Their notices ship with them.
  for (const [src, name] of [
    ['LICENSE', 'LICENSE-pdfjs.txt'],
    ['cmaps/LICENSE', 'LICENSE-cmaps.txt'],
    ['standard_fonts/LICENSE_FOXIT', 'LICENSE-foxit.txt'],
  ] as const) {
    copyFileSync(join(pdfjsDir, src), join(out, name));
    files.push(`${PDF_DIR}/${name}`);
  }
  return files;
}
