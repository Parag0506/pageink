/**
 * Builds the code that runs in web pages. WXT bundles content scripts as one
 * IIFE with its own runtime, which is too big for the stub and cannot split
 * chunks. So the stub is built here as a bare IIFE.
 *
 * The viewer and the tools are built as ES modules first, so the bundler splits
 * them and the tools chunk takes shared code from the viewer. Each module is then
 * turned into a plain script: its imports and exports become reads and writes of
 * one object in the content script world (`globalThis.__ink`), which the page
 * cannot see. Plain scripts can be registered as content scripts and injected by
 * the background, so no file has to be web accessible.
 */
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'acorn';
import { simple } from 'acorn-walk';
import { build, type InlineConfig } from 'vite';
import { defines, pkgDir, type Target } from './targets.ts';

const src = (p: string) => resolve(pkgDir, 'src/content', p);

/** The object in the content script world that holds the loaded modules. */
export const GLOBAL = 'globalThis.__ink';

/**
 * Module names the background may inject. Each is content/<name>.js. The brief is the ink
 * brief for "Copy for agent", which the tools load the first time it is used. The frames chunk
 * gives out the notes written inside frames; the viewer loads it in a subframe and in a top page
 * with frame notes. The live text chunk finds notes whose words changed; the viewer loads it when
 * notes are missing, when one sits on live text, or with the tools. The box chunk comes with it:
 * notes on an ad, a video or a frame, found again without their content. The refs chunk comes
 * with it too: notes that are not on words, held by the page's own elements round them. So does the
 * fuzzy chunk: the approximate search that finds a note whose words changed, and the inframe chunk:
 * notes that follow the words of a frame the top page can read, and the framed chunk: ink over a
 * frame in the colours under it, and notes on a frame's content that follow its scroll. The bar chunk links the
 * top page's one bar to the frames. The off chunk is the viewer of a site where ink is off.
 * The share chunk holds what the tools do now and then: the page's picture, files, the clipboard
 * for chat and a note's thumbnail. The tools load it the first time one is used. The opts chunk is
 * the options of a tool on the bar, loaded the first time a tool button is pressed again; the
 * eraser chunk the eraser, with the one that cuts, loaded when it is picked or at its first stroke;
 * the pointer chunk the red dot and trail of the pointer, at its first use;
 * the md chunk notes as Markdown, at the first save.
 * The PDF chunk hands a PDF address to the bundled viewer, in every browser that runs content
 * scripts on the browser's own PDF view (Chrome, Edge and Safari; not Firefox, where it never runs).
 */
export const modulesFor = (_t: Target): string[] => [
  'loader',
  'tools',
  'brief',
  'share',
  'opts',
  'eraser',
  'pointer',
  'md',
  'live',
  'box',
  'refs',
  'fuzzy',
  'inframe',
  'framed',
  'bar',
  'reach',
  'off',
  'pdf',
];

function base(t: Target, mode: string): InlineConfig {
  return {
    configFile: false,
    logLevel: 'warn',
    publicDir: false,
    define: { ...defines(t, mode), 'process.env.NODE_ENV': '"production"' },
  };
}

type Node = { type: string; start: number; end: number } & Record<string, unknown>;
type Spec = {
  type: string;
  local: { name: string };
  imported?: { name: string };
  exported?: { name: string };
};

/**
 * One ES module as a plain script that stores its exports under `name`. An import from one
 * of `from` reads that module's stored exports. A dynamic import of `lazy` becomes a request
 * for that module through `need`, which the stub provides. Bindings are copied once, so
 * no source module may export a binding that changes (test/stub-size.test.ts checks this).
 */
export function toScript(
  code: string,
  name: string,
  o: {
    from?: { spec: string; name: string } | { spec: string; name: string }[];
    lazy?: { spec: RegExp; name: string } | { spec: RegExp; name: string }[];
  } = {},
): string {
  const froms = o.from ? (Array.isArray(o.from) ? o.from : [o.from]) : [];
  const lazies = o.lazy ? (Array.isArray(o.lazy) ? o.lazy : [o.lazy]) : [];
  const cuts: { start: number; end: number; text: string }[] = [];
  // The minifier leaves its pure call marks in: they do nothing at run time and cost bytes.
  const ast = parse(code, {
    ecmaVersion: 'latest',
    sourceType: 'module',
    onComment: (block: boolean, text: string, start: number, end: number) => {
      if (block && text.trim() === '@__PURE__')
        cuts.push({ start, end: end + (code[end] === ' ' ? 1 : 0), text: '' });
    },
  }) as unknown as { body: Node[] };
  let exports = '';
  for (const n of ast.body) {
    if (n.type === 'ImportDeclaration') {
      const from = (n.source as { value: string }).value;
      const src = froms.find((f) => f.spec === from);
      if (!src) throw new Error(`${name}: unexpected import of ${from}`);
      const parts = (n.specifiers as Spec[]).map((s) => {
        if (s.type !== 'ImportSpecifier') throw new Error(`${name}: only named imports are supported`);
        return `${s.imported!.name}:${s.local.name}`;
      });
      cuts.push({ start: n.start, end: n.end, text: `const{${parts.join(',')}}=${GLOBAL}.${src.name};` });
    } else if (n.type === 'ExportNamedDeclaration' && !n.declaration && !n.source) {
      const parts = (n.specifiers as Spec[]).map((s) => `${s.exported!.name}:${s.local.name}`);
      exports += parts.join(',');
      cuts.push({ start: n.start, end: n.end, text: '' });
    } else if (n.type.startsWith('Export')) {
      throw new Error(`${name}: unsupported export form ${n.type}`);
    }
  }
  simple(
    ast as never,
    {
      ImportExpression(n: Node) {
        const s = n.source as { type: string; value?: string; quasis?: { value: { cooked: string } }[] };
        const spec = s.type === 'Literal' ? s.value : s.quasis?.length === 1 ? s.quasis[0]!.value.cooked : '';
        const lazy = spec ? lazies.find((l) => l.spec.test(spec)) : undefined;
        if (!lazy) throw new Error(`${name}: unexpected import(${spec})`);
        cuts.push({ start: n.start, end: n.end, text: `${GLOBAL}.need(\`${lazy.name}\`)` });
      },
      MetaProperty() {
        throw new Error(`${name}: import.meta is not available in a plain script`);
      },
    } as never,
  );
  let out = code;
  for (const c of cuts.sort((a, b) => b.start - a.start))
    out = out.slice(0, c.start) + c.text + out.slice(c.end);
  // A second copy (a registered script and an injected one) keeps the first.
  return `(()=>{"use strict";if((${GLOBAL}??={}).${name})return;\n${out.trim()}\n${GLOBAL}.${name}={${exports}};})();\n`;
}

export async function buildContent(outDir: string, t: Target, mode = 'production'): Promise<string[]> {
  const files = ['stub.js'];
  await build({
    ...base(t, mode),
    build: {
      outDir,
      emptyOutDir: false,
      copyPublicDir: false,
      minify: true,
      target: 'es2022',
      lib: {
        entry: src('stub.main.ts'),
        formats: ['iife'],
        name: 'inkStub',
        fileName: () => 'stub.js',
      },
    },
  });
  const tmp = resolve(outDir, '.content-esm');
  const maps = !!process.env.INK_SOURCEMAP;
  rmSync(tmp, { recursive: true, force: true });
  // The view path is one file: loader.js holds the viewer and everything it
  // needs. The tools are a chunk that only loader.js imports, so they share its
  // modules and load only on pen-down or the draw toggle. Library mode keeps
  // the bundler's preload helper out, so loading the viewer touches no DOM.
  await build({
    ...base(t, mode),
    build: {
      outDir: tmp,
      emptyOutDir: false,
      copyPublicDir: false,
      minify: true,
      target: 'es2022',
      lib: { entry: { loader: src('loader.ts') }, formats: ['es'] },
      // INK_SOURCEMAP=1, for profiling only: maps of the viewer and the tools, kept apart below.
      sourcemap: maps,
      rolldownOptions: {
        // Lets the tools chunk import shared code from loader.js instead of a third file.
        preserveEntrySignatures: 'allow-extension',
        output: {
          entryFileNames: '[name].js',
          chunkFileNames: 'chunks/[name].js',
          minify: true,
        },
      },
    },
  });
  // The PDF chunk shares nothing with the viewer, so it is built on its own.
  const pdf = modulesFor(t).includes('pdf');
  if (pdf)
    await build({
      ...base(t, mode),
      build: {
        outDir: tmp,
        emptyOutDir: false,
        copyPublicDir: false,
        minify: true,
        target: 'es2022',
        lib: { entry: { pdf: src('pdf.ts') }, formats: ['es'] },
        rolldownOptions: { output: { entryFileNames: '[name].js', minify: true } },
      },
    });
  // The first read of a page with ink runs before the viewer, so it is built on its own: it holds
  // only the page's identity and the storage keys, and needs nothing from the viewer.
  await build({
    ...base(t, mode),
    build: {
      outDir: tmp,
      emptyOutDir: false,
      copyPublicDir: false,
      minify: true,
      target: 'es2022',
      lib: { entry: { boot: src('boot.main.ts') }, formats: ['es'] },
      rolldownOptions: { output: { entryFileNames: '[name].js', minify: true } },
    },
  });
  // Covers over frames with no PageInk inside, while Draw is on. The background runs it in the
  // page that holds such frames, which may have no viewer, so it is a plain script of its own.
  await build({
    ...base(t, mode),
    build: {
      outDir: resolve(outDir, 'content'),
      emptyOutDir: false,
      copyPublicDir: false,
      minify: true,
      target: 'es2022',
      lib: { entry: src('cover.ts'), formats: ['iife'], name: 'inkCover', fileName: () => 'cover.js' },
    },
  });
  files.push('content/cover.js');
  // A frame says what it shows as its document scrolls, for the notes on its content in the top
  // page. The background runs it in the frames the top page asks about, which may have no viewer.
  await build({
    ...base(t, mode),
    build: {
      outDir: resolve(outDir, 'content'),
      emptyOutDir: false,
      copyPublicDir: false,
      minify: true,
      target: 'es2022',
      lib: { entry: src('watch.ts'), formats: ['iife'], name: 'inkWatch', fileName: () => 'watch.js' },
    },
  });
  files.push('content/watch.js');
  // What ink on an app frame's content is on, in the frame: the anchoring of the page, in a script
  // of its own. Only a frame where a pen writes, or that draws notes on its content, asks for it.
  await build({
    ...base(t, mode),
    build: {
      outDir: resolve(outDir, 'content'),
      emptyOutDir: false,
      copyPublicDir: false,
      minify: true,
      target: 'es2022',
      lib: { entry: src('frefs.ts'), formats: ['iife'], name: 'inkFrefs', fileName: () => 'frefs.js' },
    },
  });
  files.push('content/frefs.js');
  // The tools, and the brief they load the first time "Copy for agent" or the agent link needs it.
  const chunks = readdirSync(resolve(tmp, 'chunks'))
    .filter((f) => !f.endsWith('.map'))
    .sort();
  if (
    chunks.join() !==
    'bar.js,box.js,brief.js,eraser.js,framed.js,front.js,fuzzy.js,inframe.js,live.js,md.js,off.js,opts.js,pointer.js,reach.js,refs.js,share.js,tools.js'
  )
    throw new Error(`unexpected chunks: ${chunks.join(', ')}`);
  const read = (f: string) => readFileSync(resolve(tmp, f), 'utf8');
  const out = resolve(outDir, 'content');
  mkdirSync(out, { recursive: true });
  const scripts: Record<string, string> = {
    // No compile hint here. Asking V8 to compile the whole viewer as it loads saved about a
    // millisecond before the first paint, but it made the parse task longer, and the bench's
    // stress page then ran its first update as one long task far more often: 30 of 40 cold loads
    // with the hint, 6 of 20 without it, and 24 of 50 with a do-nothing extension.
    loader: toScript(read('loader.js'), 'loader', {
      lazy: [
        { spec: /^\.\/chunks\/tools\.js$/, name: 'tools' },
        { spec: /^\.\/chunks\/live\.js$/, name: 'live' },
        { spec: /^\.\/chunks\/box\.js$/, name: 'box' },
        { spec: /^\.\/chunks\/refs\.js$/, name: 'refs' },
        { spec: /^\.\/chunks\/fuzzy\.js$/, name: 'fuzzy' },
        { spec: /^\.\/chunks\/inframe\.js$/, name: 'inframe' },
        { spec: /^\.\/chunks\/framed\.js$/, name: 'framed' },
        { spec: /^\.\/chunks\/front\.js$/, name: 'front' },
        { spec: /^\.\/chunks\/bar\.js$/, name: 'bar' },
        { spec: /^\.\/chunks\/off\.js$/, name: 'off' },
      ],
    }),
    // References round notes that are not on words, which come with live text.
    refs: toScript(read('chunks/refs.js'), 'refs', { from: { spec: '../loader.js', name: 'loader' } }),
    // The approximate search, which comes with live text: notes whose words changed.
    fuzzy: toScript(read('chunks/fuzzy.js'), 'fuzzy', { from: { spec: '../loader.js', name: 'loader' } }),
    // Notes that follow the words of a frame the top page can read, which come with live text.
    inframe: toScript(read('chunks/inframe.js'), 'inframe', {
      from: { spec: '../loader.js', name: 'loader' },
    }),
    // Ink over a frame in the colours under it, and notes on a frame's content, which come with live text.
    framed: toScript(read('chunks/framed.js'), 'framed', { from: { spec: '../loader.js', name: 'loader' } }),
    // The top page's layer kept where a person can see and reach it: over a modal dialog or a
    // popover of the page, and back when the page removes it. The top page's viewer asks for it.
    front: toScript(read('chunks/front.js'), 'front', { from: { spec: '../loader.js', name: 'loader' } }),
    // Notes on embedded boxes, which come with live text, and the top page's frame boxes.
    box: toScript(read('chunks/box.js'), 'box', { from: { spec: '../loader.js', name: 'loader' } }),
    // One bar for the page: the top page's bar and its frames.
    bar: toScript(read('chunks/bar.js'), 'bar', {
      from: { spec: '../loader.js', name: 'loader' },
      lazy: [
        { spec: /^\.\/box\.js$/, name: 'box' },
        { spec: /^\.\/reach\.js$/, name: 'reach' },
      ],
    }),
    // Selections and keys in frames, for the one bar. The bar chunk asks for it.
    reach: toScript(read('chunks/reach.js'), 'reach', { from: { spec: '../loader.js', name: 'loader' } }),
    // The viewer of a site where ink is off.
    off: toScript(read('chunks/off.js'), 'off', { from: { spec: '../loader.js', name: 'loader' } }),
    // Live text: notes whose words changed. The viewer asks for it when notes are missing, when one
    // sits on live text, or when the tools load.
    live: toScript(read('chunks/live.js'), 'live', { from: { spec: '../loader.js', name: 'loader' } }),
    tools: toScript(read('chunks/tools.js'), 'tools', {
      from: { spec: '../loader.js', name: 'loader' },
      lazy: [
        { spec: /^\.\/brief\.js$/, name: 'brief' },
        { spec: /^\.\/share\.js$/, name: 'share' },
        { spec: /^\.\/opts\.js$/, name: 'opts' },
        { spec: /^\.\/eraser\.js$/, name: 'eraser' },
        { spec: /^\.\/pointer\.js$/, name: 'pointer' },
        { spec: /^\.\/md\.js$/, name: 'md' },
      ],
    }),
    // Pictures, files, the clipboard for chat and thumbnails. Only the tools ask for it.
    share: toScript(read('chunks/share.js'), 'share', { from: { spec: '../loader.js', name: 'loader' } }),
    // The options of a tool, the eraser, the pointer's trail and notes as Markdown.
    // Only the tools ask for them, so the tools are always in first.
    ...Object.fromEntries(
      ['opts', 'eraser', 'pointer', 'md'].map((n) => [
        n,
        toScript(read(`chunks/${n}.js`), n, {
          from: [
            { spec: '../loader.js', name: 'loader' },
            { spec: './tools.js', name: 'tools' },
          ],
        }),
      ]),
    ),
    // The tools are always in before the brief: only they ask for it, and the agent link waits for them.
    brief: toScript(read('chunks/brief.js'), 'brief', {
      from: [
        { spec: '../loader.js', name: 'loader' },
        { spec: './tools.js', name: 'tools' },
      ],
    }),
    ...(pdf ? { pdf: toScript(read('pdf.js'), 'pdf') } : {}),
    // Registered ahead of loader.js on hosts with ink: the record read is on its way while the
    // viewer compiles.
    boot: toScript(read('boot.js'), 'boot'),
  };
  // A profile of content/<name>.js maps back through the same text in maps/<name>.esm.js, whose map
  // points into the sources. These files are not listed in the manifest and no page can load them.
  if (maps) {
    const dir = resolve(outDir, 'maps');
    mkdirSync(dir, { recursive: true });
    for (const [n, f] of [
      ['loader', 'loader.js'],
      ['tools', 'chunks/tools.js'],
    ] as const) {
      writeFileSync(resolve(dir, `${n}.esm.js`), read(f));
      writeFileSync(resolve(dir, `${n}.esm.js.map`), read(`${f}.map`));
    }
  }
  rmSync(tmp, { recursive: true, force: true });
  for (const [n, code] of Object.entries(scripts)) {
    writeFileSync(resolve(out, `${n}.js`), code);
    files.push(`content/${n}.js`);
  }
  return files;
}
