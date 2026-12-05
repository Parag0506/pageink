/**
 * Parser-based scan for code a store reviewer would read as hidden, in shipped files.
 * The Chrome Web Store allows minified code (no white space, short names, files joined)
 * and refuses code that conceals what it does. This finds the shapes that do:
 * polyfill code for old Internet Explorer, words like `javascript:` or `<script` put
 * together from pieces, string evaluation, text written as escapes or char codes,
 * properties reached through a name held in a variable, long encoded blobs, and code
 * loaded from another address. Scripts are parsed, so comments and licence text are
 * never matched. The extension, the embed script and the core library scan their
 * builds with it, from their tests only.
 */
import { type Node, parse } from 'acorn';
import { fullAncestor } from 'acorn-walk';
import { scanJs as scanNet } from './netscan';

export interface Finding {
  rule:
    | 'polyfill-marker'
    | 'built-word'
    | 'word'
    | 'eval'
    | 'string-timer'
    | 'escaped-text'
    | 'char-codes'
    | 'decoded-string'
    | 'hidden-property'
    | 'base64-blob'
    | 'hex-blob'
    | 'data-url'
    | 'remote-code';
  /** What matched: a word, a name, a size or an address. */
  detail: string;
}

/** Text that only polyfill libraries for old browsers carry (core-js and its kin). */
export const POLYFILL_MARKERS = [
  'IE_PROTO',
  'ActiveXObject',
  '__core-js_shared__',
  'document.F=Object',
  'core-js',
];

/** Words that run code or open a script when they reach the page. */
export const WORDS = ['javascript:', 'vbscript:', '<script', '</script'];

/** Long strings of these characters only are encoded data, not text. */
const BASE64 = /^[A-Za-z0-9+/_-]+={0,2}$/;
const HEX = /^[0-9a-fA-F]+$/;
/** The shortest blob reported. A sha-256 in hex is 64, so 200 leaves hashes and ids alone. */
export const BLOB_MIN = 200;
const DATA_URL = /data:([\w.+-]+\/[\w.+-]+)?((?:;[\w.+-]+=[\w.+-]+)*)(;base64)?,/gi;
/**
 * Names that reach code, the page, the network or the browser. Reached through a name held in
 * a variable, as in `el[k]` with k = 'innerHTML', they hide what the line does. A minifier never
 * writes that; a hand-written key of the code's own, such as a storage key, is not in this list.
 */
export const SENSITIVE = new Set([
  'prototype',
  'constructor',
  '__proto__',
  'call',
  'apply',
  'bind',
  'eval',
  'Function',
  'innerHTML',
  'outerHTML',
  'insertAdjacentHTML',
  'srcdoc',
  'write',
  'writeln',
  'open',
  'createElement',
  'appendChild',
  'setAttribute',
  'src',
  'href',
  'cookie',
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'fetch',
  'XMLHttpRequest',
  'WebSocket',
  'sendBeacon',
  'importScripts',
  'postMessage',
  'location',
  'document',
  'navigator',
  'chrome',
  'browser',
  'runtime',
  'tabs',
  'scripting',
  'executeScript',
  'sendMessage',
  'storage',
  'defineProperty',
  'getOwnPropertyDescriptor',
  'setPrototypeOf',
  'atob',
  'btoa',
  'fromCharCode',
]);
const GLOBALS = new Set(['window', 'self', 'globalThis', 'top', 'parent', 'frames']);

// ESTree nodes have many shapes. The walk reads fields by name and checks each type first.
// biome-ignore lint/suspicious/noExplicitAny: see above.
type N = Node & Record<string, any>;
const FUNCTIONS = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
  'Program',
]);

/**
 * For each function and the program, the names declared in it directly, with the string each
 * holds when it is bound once to a string literal (null: declared, but not a fixed string).
 * Block scopes count as their function's, so a name declared twice with different values is null.
 */
function scopes(ast: N): Map<N, Map<string, string | null>> {
  const out = new Map<N, Map<string, string | null>>();
  const at = (fn: N) => {
    let m = out.get(fn);
    if (!m) {
      m = new Map();
      out.set(fn, m);
    }
    return m;
  };
  const declare = (fn: N | undefined, name: string, value: string | null) => {
    if (!fn) return;
    const m = at(fn);
    if (!m.has(name)) m.set(name, value);
    else if (m.get(name) !== value) m.set(name, null);
  };
  const names = (p: N | null | undefined, acc: string[] = []): string[] => {
    if (!p) return acc;
    if (p.type === 'Identifier') acc.push(p.name);
    else if (p.type === 'ObjectPattern')
      for (const q of p.properties) names(q.type === 'RestElement' ? q : q.value, acc);
    else if (p.type === 'ArrayPattern') for (const q of p.elements) names(q, acc);
    else if (p.type === 'RestElement') names(p.argument, acc);
    else if (p.type === 'AssignmentPattern') names(p.left, acc);
    return acc;
  };
  const owner = (ancestors: N[], from = ancestors.length - 2): N | undefined => {
    for (let i = from; i >= 0; i--) if (FUNCTIONS.has(ancestors[i]!.type)) return ancestors[i];
    return undefined;
  };
  fullAncestor(ast, (node, _s, anc) => {
    const n = node as N;
    const ancestors = anc as N[];
    if (n.type === 'VariableDeclarator') {
      const v = n.init?.type === 'Literal' && typeof n.init.value === 'string' ? n.init.value : null;
      const plain =
        n.init?.type === 'TemplateLiteral' && n.init.expressions.length === 0
          ? n.init.quasis[0].value.cooked
          : null;
      for (const name of names(n.id))
        declare(owner(ancestors), name, n.id.type === 'Identifier' ? (v ?? plain) : null);
    } else if (FUNCTIONS.has(n.type) && n.type !== 'Program') {
      for (const p of n.params) for (const name of names(p)) declare(n, name, null);
      if (n.type === 'FunctionDeclaration' && n.id) declare(owner(ancestors), n.id.name, null);
      if (n.type === 'FunctionExpression' && n.id) declare(n, n.id.name, null);
    } else if (n.type === 'ClassDeclaration' && n.id) declare(owner(ancestors), n.id.name, null);
    else if (n.type === 'CatchClause')
      for (const name of names(n.param)) declare(owner(ancestors), name, null);
    else if (n.type === 'AssignmentExpression') {
      // A name assigned after its declaration holds no fixed string. It is marked where it is declared.
      for (const name of names(n.left)) {
        for (let i = ancestors.length - 2; i >= 0; i--) {
          const m = FUNCTIONS.has(ancestors[i]!.type) ? out.get(ancestors[i]!) : undefined;
          if (m?.has(name)) {
            m.set(name, null);
            break;
          }
        }
      }
    }
  });
  return out;
}

/** The string an identifier holds at this point, when it is bound once to a string literal. */
function resolve(name: string, ancestors: N[], table: Map<N, Map<string, string | null>>): string | null {
  for (let i = ancestors.length - 1; i >= 0; i--) {
    const m = table.get(ancestors[i]!);
    if (m?.has(name)) return m.get(name) ?? null;
  }
  return null;
}

/** A string expression folded to text, and the text of each literal piece in it. Unknown parts are \0. */
function fold(n: N, ancestors: N[], table: Map<N, Map<string, string | null>>, pieces: string[]): string {
  if (n.type === 'Literal' && typeof n.value === 'string') {
    pieces.push(n.value);
    return n.value;
  }
  if (n.type === 'TemplateLiteral') {
    let s = '';
    n.quasis.forEach((q: N, i: number) => {
      const t = q.value.cooked ?? '';
      pieces.push(t);
      s += t;
      if (i < n.expressions.length) s += fold(n.expressions[i], ancestors, table, pieces);
    });
    return s;
  }
  if (n.type === 'BinaryExpression' && n.operator === '+')
    return fold(n.left, ancestors, table, pieces) + fold(n.right, ancestors, table, pieces);
  if (n.type === 'Identifier') {
    const v = resolve(n.name, ancestors, table);
    if (v !== null) {
      pieces.push(v);
      return v;
    }
  }
  return '\0';
}

/** Escapes in a literal's source that stand for plain printable text, such as \x68 for h. */
function escapedText(raw: string): number {
  let n = 0;
  for (const m of raw.matchAll(/\\(?:x([0-9a-fA-F]{2})|u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4}))/g)) {
    const code = Number.parseInt(m[1] ?? m[2] ?? m[3]!, 16);
    if (/[A-Za-z0-9 .:/()=;]/.test(String.fromCharCode(code))) n++;
  }
  return n;
}

function blobs(s: string, out: Finding[]): void {
  for (const m of s.matchAll(DATA_URL)) {
    const mime = (m[1] ?? 'text/plain').toLowerCase();
    if (/javascript|ecmascript|html/.test(mime)) out.push({ rule: 'data-url', detail: mime });
    else if (m[3]) {
      const body = /^[A-Za-z0-9+/=]*/.exec(s.slice(m.index! + m[0].length))![0];
      if (body.length >= BLOB_MIN) out.push({ rule: 'data-url', detail: mime });
    }
  }
  if (s.length < BLOB_MIN || s.startsWith('data:')) return;
  if (HEX.test(s)) out.push({ rule: 'hex-blob', detail: 'hex' });
  else if (BASE64.test(s) && /\d/.test(s) && /[A-Z]/.test(s) && /[a-z]/.test(s))
    out.push({ rule: 'base64-blob', detail: 'base64' });
}

const words = (s: string) => {
  const low = s.toLowerCase();
  return WORDS.filter((w) => low.includes(w));
};

const nameOf = (n: N): string | null =>
  n.type === 'Identifier'
    ? n.name
    : n.type === 'MemberExpression' && !n.computed && n.property.type === 'Identifier'
      ? n.property.name
      : null;

export function scanJs(text: string): Finding[] {
  const found: Finding[] = [];
  let ast: N;
  try {
    ast = parse(text, { ecmaVersion: 'latest', sourceType: 'module', allowHashBang: true }) as N;
  } catch {
    ast = parse(text, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true }) as N;
  }
  const table = scopes(ast);
  const strings: string[] = [];

  fullAncestor(ast, (node, _s, anc) => {
    const n = node as N;
    const ancestors = anc as N[];
    const parent = ancestors[ancestors.length - 2];
    switch (n.type) {
      case 'Literal':
        if (typeof n.value !== 'string') break;
        strings.push(n.value);
        for (const w of words(n.value)) found.push({ rule: 'word', detail: w });
        if (escapedText(n.raw ?? '') >= 2) found.push({ rule: 'escaped-text', detail: n.value.slice(0, 40) });
        blobs(n.value, found);
        break;
      case 'TemplateElement': {
        const v = n.value.cooked ?? '';
        strings.push(v);
        for (const w of words(v)) found.push({ rule: 'word', detail: w });
        if (escapedText(n.value.raw ?? '') >= 2) found.push({ rule: 'escaped-text', detail: v.slice(0, 40) });
        blobs(v, found);
        break;
      }
      case 'BinaryExpression':
      case 'TemplateLiteral': {
        if (n.type === 'BinaryExpression' && n.operator !== '+') break;
        // Only the outermost piece of a concatenation is checked, so a split word is seen whole.
        if (
          parent &&
          (parent.type === 'BinaryExpression' ? parent.operator === '+' : parent.type === 'TemplateLiteral')
        )
          break;
        const pieces: string[] = [];
        const whole = fold(n, ancestors, table, pieces);
        if (pieces.length < 2) break;
        for (const w of words(whole)) {
          if (!pieces.some((p) => p.toLowerCase().includes(w))) found.push({ rule: 'built-word', detail: w });
        }
        break;
      }
      case 'CallExpression':
      case 'NewExpression': {
        const callee = n.callee as N;
        const name = nameOf(callee);
        const onGlobal =
          callee.type === 'Identifier' ||
          (callee.type === 'MemberExpression' &&
            callee.object.type === 'Identifier' &&
            GLOBALS.has(callee.object.name));
        if (name === 'eval' && onGlobal) found.push({ rule: 'eval', detail: 'eval' });
        if (name === 'Function' && onGlobal) found.push({ rule: 'eval', detail: 'Function' });
        const a0 = n.arguments[0] as N | undefined;
        const isText = (a: N | undefined) =>
          !!a && ((a.type === 'Literal' && typeof a.value === 'string') || a.type === 'TemplateLiteral');
        if (name === 'constructor' && n.arguments.some(isText))
          found.push({ rule: 'eval', detail: 'constructor' });
        if (
          (name === 'setTimeout' || name === 'setInterval') &&
          (isText(a0) || a0?.type === 'BinaryExpression')
        )
          found.push({ rule: 'string-timer', detail: name });
        if (name === 'fromCharCode' && n.arguments.filter((a: N) => a.type === 'Literal').length >= 3)
          found.push({ rule: 'char-codes', detail: `${n.arguments.length} codes` });
        if ((name === 'atob' || name === 'unescape') && isText(a0))
          found.push({ rule: 'decoded-string', detail: name });
        if (name === 'importScripts') {
          for (const a of n.arguments as N[]) {
            const path = fold(a, ancestors, table, []);
            if (!/^\.{0,2}\/(?!\/)/.test(path))
              found.push({ rule: 'remote-code', detail: `importScripts ${path}` });
          }
        }
        break;
      }
      case 'MemberExpression': {
        if (!n.computed || n.property.type !== 'Identifier') break;
        const v = resolve(n.property.name, ancestors, table);
        if (v !== null && SENSITIVE.has(v)) found.push({ rule: 'hidden-property', detail: v });
        break;
      }
    }
  });

  // The markers are checked on the code with comments gone, in strings and names alike.
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, '');
  for (const m of POLYFILL_MARKERS) {
    const squeezed = m.replace(/\s+/g, '');
    if (code.includes(squeezed) || strings.some((s) => s.includes(m)))
      found.push({ rule: 'polyfill-marker', detail: m });
  }

  for (const h of scanNet(text)) {
    if (h.rule === 'import' || h.rule === 'worker') found.push({ rule: 'remote-code', detail: h.detail });
    if (h.rule === 'remote-assign' && /^src\b/i.test(h.detail))
      found.push({ rule: 'remote-code', detail: h.detail });
  }
  return found;
}

/** Inline scripts, script addresses and `javascript:` addresses in a page. */
export function scanHtml(text: string): Finding[] {
  const html = text.replace(/<!--[\s\S]*?-->/g, '');
  const found: Finding[] = [];
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (m[2]!.trim()) found.push(...scanJs(m[2]!));
    const src = /\bsrc\s*=\s*(['"]?)([^'"\s>]*)\1/i.exec(m[1]!)?.[2];
    if (src && /^(?:[a-z][\w+.-]*:|\/\/)/i.test(src)) found.push({ rule: 'remote-code', detail: src });
  }
  for (const m of html.matchAll(/\b(?:href|src|action|formaction)\s*=\s*(['"]?)\s*(javascript|vbscript):/gi))
    found.push({ rule: 'word', detail: `${m[2]!.toLowerCase()}:` });
  for (const m of html.matchAll(/\son[a-z]+\s*=/gi)) found.push({ rule: 'eval', detail: m[0].trim() });
  return found;
}

export function scanFile(name: string, text: string): Finding[] {
  if (/\.m?js$/.test(name)) return scanJs(text);
  if (name.endsWith('.html')) return scanHtml(text);
  // Other text files: only the markers, which have no business anywhere.
  return POLYFILL_MARKERS.filter((m) => text.includes(m)).map((m) => ({
    rule: 'polyfill-marker',
    detail: m,
  }));
}
