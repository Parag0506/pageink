/**
 * Clues that lead from a page element to its source code, and the page text a brief
 * may quote. Everything here reads the DOM as an isolated world sees it. Nothing is
 * fetched, and framework internals in the page's own world are never touched.
 */
import { isStableId } from '../anchor/path';
import { flatParent } from '../anchor/text';
import type { Framework, SourceHints } from './types';

// ---------------------------------------------------------------------------
// Page text
// ---------------------------------------------------------------------------

/**
 * Control characters, backticks, the marks that turn text direction around, and invisible
 * characters that can carry words a person does not see: zero width characters, the soft
 * hyphen, variation selectors, interlinear annotation marks and the tag characters.
 */
export function unsafe(c: number): boolean {
  return (
    c < 0x20 ||
    (c >= 0x7f && c <= 0x9f) ||
    c === 0x60 ||
    c === 0xad ||
    c === 0x34f ||
    c === 0x61c ||
    c === 0x115f ||
    c === 0x1160 ||
    c === 0x17b4 ||
    c === 0x17b5 ||
    (c >= 0x180b && c <= 0x180f) ||
    (c >= 0x200b && c <= 0x200f) ||
    (c >= 0x2028 && c <= 0x202e) ||
    (c >= 0x2060 && c <= 0x206f) ||
    c === 0x3164 ||
    (c >= 0xfe00 && c <= 0xfe0f) ||
    c === 0xfeff ||
    c === 0xffa0 ||
    (c >= 0xfff9 && c <= 0xfffb) ||
    (c >= 0x1d173 && c <= 0x1d17a) ||
    (c >= 0xe0000 && c <= 0xe007f) ||
    (c >= 0xe0100 && c <= 0xe01ef)
  );
}

/** True when the string holds a control character, a backtick or a direction mark. */
export function hasUnsafe(s: string): boolean {
  for (const ch of s) if (unsafe(ch.codePointAt(0) ?? 0)) return true;
  return false;
}

/** The string with unsafe characters turned into spaces. */
function scrub(s: string): string {
  let out = '';
  for (const ch of s) out += unsafe(ch.codePointAt(0) ?? 0) ? ' ' : ch;
  return out;
}

/**
 * Page text made safe to quote: unsafe characters out, white space folded, cut to `max`
 * characters without splitting a character in two.
 */
export function cleanText(s: string | null | undefined, max: number): string {
  if (!s) return '';
  const flat = scrub(s).replace(/\s+/g, ' ').trim();
  const chars = Array.from(flat);
  if (chars.length <= max) return flat;
  return chars
    .slice(0, Math.max(0, max - 1))
    .join('')
    .trimEnd()
    .concat('…');
}

// ---------------------------------------------------------------------------
// Generated names
// ---------------------------------------------------------------------------

const GENERATED_CLASS = [
  // CSS-in-JS and scoped styles.
  /^(css|sc|jsx|svelte|emotion|styled|tw|chakra|mantine|makeStyles|jss)-/i,
  // CSS modules: _btn_x7f3a_12, Button_root__a1B2c, root-a1b2c3.
  /^_?[A-Za-z][\w]*__?[A-Za-z0-9]{5,}(_\d+)?$/,
  // A hash alone.
  /^_?[a-z0-9]{6,}$/i,
];

/** True for a class name that looks made by a build, not written by a person. */
export function isGeneratedClass(c: string): boolean {
  if (!c || c.length > 60) return true;
  if (/^[a-z]+$/i.test(c)) return false;
  for (const re of GENERATED_CLASS) {
    if (!re.test(c)) continue;
    // A plain word with an underscore or a hyphen in it is still a word.
    if (re === GENERATED_CLASS[2] && !/\d/.test(c)) continue;
    if (re === GENERATED_CLASS[1] && !/\d/.test(c.split(/__?/).pop() ?? '')) continue;
    return true;
  }
  // A chunk after a hyphen or an underscore that mixes letters and digits, five or more long.
  for (const part of c.split(/[-_]/)) {
    if (part.length >= 5 && /\d/.test(part) && /[a-z]/i.test(part)) return true;
  }
  return false;
}

/** Class names a person wrote, in page order. */
export function humanClasses(el: Element): string[] {
  const out: string[] = [];
  for (const c of Array.from(el.classList)) {
    if (!isGeneratedClass(c) && !out.includes(c)) out.push(c);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Roles and names
// ---------------------------------------------------------------------------

const INPUT_ROLE: Record<string, string> = {
  button: 'button',
  submit: 'button',
  reset: 'button',
  image: 'button',
  checkbox: 'checkbox',
  radio: 'radio',
  range: 'slider',
  search: 'searchbox',
  email: 'textbox',
  tel: 'textbox',
  text: 'textbox',
  url: 'textbox',
  password: 'textbox',
  number: 'spinbutton',
};

const TAG_ROLE: Record<string, string> = {
  button: 'button',
  nav: 'navigation',
  main: 'main',
  aside: 'complementary',
  article: 'article',
  ul: 'list',
  ol: 'list',
  menu: 'list',
  li: 'listitem',
  table: 'table',
  tr: 'row',
  td: 'cell',
  th: 'columnheader',
  dialog: 'dialog',
  summary: 'button',
  details: 'group',
  fieldset: 'group',
  figure: 'figure',
  hr: 'separator',
  p: 'paragraph',
  progress: 'progressbar',
  option: 'option',
  textarea: 'textbox',
  output: 'status',
  blockquote: 'blockquote',
  code: 'code',
  meter: 'meter',
};

/**
 * Role words a brief may print outside its JSON block. A role read from the page is
 * kept out of the listing unless it is one of these, so the page cannot name itself
 * into the listing.
 */
export const KNOWN_ROLES = new Set([
  ...Object.values(INPUT_ROLE),
  ...Object.values(TAG_ROLE),
  'link',
  'heading',
  'img',
  'banner',
  'contentinfo',
  'region',
  'form',
  'combobox',
  'listbox',
  'tab',
  'tablist',
  'tabpanel',
  'menuitem',
  'menubar',
  'switch',
  'alert',
  'tooltip',
  'grid',
  'gridcell',
  'search',
  'toolbar',
  'navigation',
]);

/**
 * Tag names of HTML itself. A summary may name an element by one of these when it has no known
 * role. A custom element's name is chosen by the page, so it is called "element" instead.
 */
export const KNOWN_TAGS = new Set(
  (
    'a abbr address article aside audio b blockquote button canvas caption cite code dd details ' +
    'dialog div dl dt em fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr i ' +
    'iframe img input label legend li main mark menu nav ol output p picture pre progress q ' +
    's search section select small span strong sub summary sup svg table tbody td textarea tfoot ' +
    'th thead time tr u ul video'
  ).split(' '),
);

/** A word for an element in a summary: a known role, else an HTML tag name, else "element". */
export function kindWord(t: { role?: string; tag: string }): string {
  if (t.role && KNOWN_ROLES.has(t.role)) return t.role;
  return KNOWN_TAGS.has(t.tag) ? t.tag : 'element';
}

const SECTIONING = new Set(['article', 'aside', 'main', 'nav', 'section']);

function insideSectioning(el: Element): boolean {
  for (let p = el.parentElement; p; p = p.parentElement) if (SECTIONING.has(p.localName)) return true;
  return false;
}

/** The explicit role, or the one HTML implies. Empty when none. */
export function roleOf(el: Element): string {
  const own = el.getAttribute('role')?.trim().split(/\s+/)[0];
  if (own) return cleanText(own.toLowerCase(), 40);
  const t = el.localName;
  if (/^h[1-6]$/.test(t)) return 'heading';
  if (t === 'a' || t === 'area') return el.hasAttribute('href') ? 'link' : '';
  if (t === 'img') return el.getAttribute('alt') === '' ? 'presentation' : 'img';
  if (t === 'input') {
    const type = (el.getAttribute('type') ?? 'text').toLowerCase();
    if (type === 'hidden') return '';
    if (el.hasAttribute('list') && /^(text|search|tel|url|email)$/.test(type)) return 'combobox';
    return INPUT_ROLE[type] ?? 'textbox';
  }
  if (t === 'select') return el.hasAttribute('multiple') ? 'listbox' : 'combobox';
  if (t === 'header') return insideSectioning(el) ? '' : 'banner';
  if (t === 'footer') return insideSectioning(el) ? '' : 'contentinfo';
  if (t === 'section')
    return el.hasAttribute('aria-label') || el.hasAttribute('aria-labelledby') ? 'region' : '';
  if (t === 'form') return 'form';
  if (t === 'search') return 'search';
  return TAG_ROLE[t] ?? '';
}

const NAME_FROM_CONTENT = new Set([
  'button',
  'link',
  'heading',
  'tab',
  'menuitem',
  'option',
  'cell',
  'columnheader',
  'listitem',
  'switch',
  'checkbox',
  'radio',
  'tooltip',
  'summary',
]);

function byIds(el: Element, ids: string): string {
  const root = el.getRootNode() as Document | ShadowRoot;
  return ids
    .split(/\s+/)
    .map((id) => root.getElementById?.(id)?.textContent ?? '')
    .join(' ');
}

/** Visible text of an element, as innerText gives it when it can. */
export function visibleText(el: Element): string {
  const h = el as HTMLElement;
  // biome-ignore lint/performance/useDomNodeTextContent: the text shown is wanted, not hidden text.
  const t = typeof h.innerText === 'string' ? h.innerText : el.textContent;
  return t ?? '';
}

/** A short accessible name: the usual sources in the usual order. Not the full algorithm. */
export function nameOf(el: Element, role: string): string {
  const label = el.getAttribute('aria-label');
  if (label?.trim()) return label;
  const by = el.getAttribute('aria-labelledby');
  if (by) {
    const t = byIds(el, by);
    if (t.trim()) return t;
  }
  const t = el.localName;
  if (t === 'img' || (t === 'input' && el.getAttribute('type') === 'image') || t === 'area') {
    const alt = el.getAttribute('alt');
    if (alt?.trim()) return alt;
  }
  if (t === 'input' || t === 'select' || t === 'textarea') {
    const labels = (el as HTMLInputElement).labels;
    if (labels?.length) {
      const s = Array.from(labels)
        .map((l) => l.textContent ?? '')
        .join(' ');
      if (s.trim()) return s;
    }
    const type = el.getAttribute('type');
    if (t === 'input' && (type === 'submit' || type === 'button' || type === 'reset')) {
      const v = (el as HTMLInputElement).value;
      if (v.trim()) return v;
    }
    const ph = el.getAttribute('placeholder');
    if (ph?.trim()) return ph;
  }
  if (t === 'svg') {
    const title = el.querySelector('title')?.textContent;
    if (title?.trim()) return title;
  }
  if (NAME_FROM_CONTENT.has(role) || t === 'summary') {
    const s = visibleText(el);
    if (s.trim()) return s;
  }
  const title = el.getAttribute('title');
  return title?.trim() ? title : '';
}

// ---------------------------------------------------------------------------
// Source hints
// ---------------------------------------------------------------------------

/**
 * Attributes that name source files or components. Tools put them in at build time:
 * test frameworks, Sentry, Onlook, Astro's dev toolbar, LocatorJS and React dev inspectors.
 */
export const SOURCE_ATTRS = [
  'data-testid',
  'data-test',
  'data-cy',
  'data-component',
  'data-source',
  'data-oid',
  'data-sentry-component',
  'data-sentry-source-file',
  'data-astro-source-file',
  'data-astro-source-loc',
  'data-inspector-relative-path',
  'data-inspector-line',
  'data-locator',
  'data-loc',
] as const;

const LANDMARK_ROLES = new Set([
  'main',
  'navigation',
  'banner',
  'contentinfo',
  'complementary',
  'region',
  'form',
  'search',
]);

/** True for an element with a stable id or a landmark role. */
export function isWaypoint(el: Element): boolean {
  if (el.id && isStableId(el.id)) return true;
  return LANDMARK_ROLES.has(roleOf(el));
}

/** Traces frameworks leave in the DOM, for the whole document. Read each time: pages change. */
function documentFrameworks(doc: Document): Framework[] {
  const out = new Set<Framework>();
  const has = (sel: string): boolean => {
    try {
      return !!doc.querySelector(sel);
    } catch {
      return false;
    }
  };
  if (has('#__next, script#__NEXT_DATA__, next-route-announcer')) out.add('next').add('react');
  if (has('#__nuxt, script#__NUXT_DATA__')) out.add('nuxt').add('vue');
  if (has('[ng-version]')) out.add('angular');
  if (has('[data-v-app]')) out.add('vue');
  if (has('astro-island, astro-slot, [data-astro-cid], [data-astro-source-file]')) out.add('astro');
  if (has('[data-reactroot], [data-react-helmet], [data-inspector-relative-path]')) out.add('react');
  if (has('[data-svelte-h], [data-sveltekit-preload-data], [data-sveltekit-reload]')) out.add('svelte');
  return [...out];
}

/** Traces on the element and its ancestors: scoped style attributes and classes. */
function localFrameworks(el: Element): Framework[] {
  const out = new Set<Framework>();
  for (let e: Element | null = el, i = 0; e && i < 6; e = flatParent(e), i++) {
    for (const a of Array.from(e.attributes)) {
      const n = a.name;
      if (n.startsWith('data-v-')) out.add('vue');
      else if (n.startsWith('_ngcontent-') || n.startsWith('_nghost-') || n.startsWith('ng-reflect-'))
        out.add('angular');
      else if (n.startsWith('data-astro-cid-') || n.startsWith('data-astro-source')) out.add('astro');
      else if (n.startsWith('data-svelte-')) out.add('svelte');
      else if (n.startsWith('data-react')) out.add('react');
    }
    for (const c of Array.from(e.classList)) {
      if (/^svelte-[a-z0-9]+$/i.test(c)) out.add('svelte');
      else if (c.startsWith('astro-')) out.add('astro');
    }
    if (e.localName === 'astro-island') out.add('astro');
  }
  return [...out];
}

const FRAMEWORK_ORDER: Framework[] = ['react', 'next', 'vue', 'nuxt', 'svelte', 'angular', 'astro'];

/** Frameworks the DOM shows traces of, near the element and in its document. */
export function frameworksOf(el: Element): Framework[] {
  const set = new Set([...localFrameworks(el), ...documentFrameworks(el.ownerDocument)]);
  return FRAMEWORK_ORDER.filter((f) => set.has(f));
}

const HEADING_SEL = 'h1, h2, h3, h4, h5, h6, [role="heading"]';
/** Ancestors and earlier siblings a heading search looks through. */
const HEADING_UP = 8;
const HEADING_BACK = 40;

const isHeading = (el: Element): boolean => roleOf(el) === 'heading';

/**
 * The nearest heading: the first one inside the element, else the closest one before it,
 * looking back through earlier siblings and then the parent's. Null for a heading itself.
 */
export function nearestHeading(el: Element): Element | null {
  if (isHeading(el)) return null;
  const inside = el.querySelector(HEADING_SEL);
  if (inside) return inside;
  let e: Element | null = el;
  for (let up = 0; e && up < HEADING_UP; up++, e = e.parentElement) {
    if (e.localName === 'body' || e.localName === 'html') break;
    let back = 0;
    for (let s = e.previousElementSibling; s && back < HEADING_BACK; s = s.previousElementSibling, back++) {
      if (isHeading(s)) return s;
      const all = s.querySelectorAll(HEADING_SEL);
      if (all.length) return all[all.length - 1]!;
    }
  }
  return null;
}

/**
 * Source hints for an element. `select` makes the selector of an ancestor, so the
 * hints stay free of selector code. It returns '' when it cannot make one.
 */
export function sourceHints(el: Element, select: (e: Element) => string): SourceHints {
  const out: SourceHints = {};
  if (el.id && isStableId(el.id)) out.id = el.id;
  const classes = humanClasses(el)
    .map((c) => cleanText(c, 80))
    .filter(Boolean)
    .slice(0, 8);
  if (classes.length) out.classes = classes;
  const data: Record<string, string> = {};
  for (const a of SOURCE_ATTRS) {
    const v = el.getAttribute(a);
    if (v?.trim()) data[a] = cleanText(v, 160);
  }
  if (Object.keys(data).length) out.data = data;
  const fw = frameworksOf(el);
  if (fw.length) out.framework = fw;
  const ancestors: string[] = [];
  for (let e = flatParent(el); e && ancestors.length < 3; e = flatParent(e)) {
    if (e.localName === 'body' || e.localName === 'html') break;
    if (!isWaypoint(e)) continue;
    const s = select(e);
    if (s) ancestors.push(s);
  }
  if (ancestors.length) out.ancestors = ancestors;
  const h = nearestHeading(el);
  const heading = h ? cleanText(visibleText(h), 120) : '';
  if (heading) out.heading = heading;
  return out;
}
