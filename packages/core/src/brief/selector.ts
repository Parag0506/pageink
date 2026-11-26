/**
 * A selector for a page element that is unique in its root and survives small page
 * changes. Rules are tried in order, best first, and a selector is kept only when it
 * matches exactly that one element. Generated ids and classes are never used: the
 * positional path comes before them.
 */
import { isStableId, pathOf, SHADOW_SEP } from '../anchor/path';
import { hasUnsafe, humanClasses } from './hints';
import type { SelectorKind } from './types';

/** Attributes test tools and source tools put on elements, best first. */
export const TEST_ATTRS = ['data-testid', 'data-test', 'data-cy', 'data-qa', 'data-test-id'] as const;
/** Other data attributes that name a component or an element, tried after the test ids. */
export const NAME_ATTRS = [
  'data-oid',
  'data-component',
  'data-sentry-component',
  'data-id',
  'data-name',
] as const;

/** Longest attribute value a selector quotes. A longer one is text, not a name. */
const MAX_VALUE = 80;
/** Longest selector kept from the rules before the path. */
const MAX_SELECTOR = 240;
/**
 * Longest path a brief gives: a path selector, an XPath, a shadow host's selector or an
 * ancestor's selector. A longer one is left out, so a page cannot fill a brief with its nesting.
 */
export const PATH_MAX = 500;
/** Longest tag name a selector or an XPath step names. A longer one is written as "*". */
export const TAG_STEP_MAX = 40;
const TAG_STEP = new RegExp(`^[a-z][a-z0-9-]{0,${TAG_STEP_MAX - 1}}$`);
/** Classes tried, and the most combined in one selector. */
const MAX_CLASSES = 6;
const MAX_COMBINED = 3;

export interface Selected {
  selector: string;
  kind: SelectorKind;
}

type Root = Document | ShadowRoot;

const rootOf = (el: Element): Root => el.getRootNode() as Root;

/** True when sel matches exactly el in root. */
export function matchesOnly(root: Root, sel: string, el: Element): boolean {
  try {
    const all = root.querySelectorAll(sel);
    return all.length === 1 && all[0] === el;
  } catch {
    return false;
  }
}

const cssEscape = (s: string): string =>
  typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
    ? CSS.escape(s)
    : s.replace(/[^\w-]/g, (c) => `\\${c.charCodeAt(0).toString(16)} `);

/** Attribute value in double quotes. */
const quote = (v: string): string =>
  `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\a ')}"`;

/** A value worth quoting: short, one line, no backticks or control characters. */
const fitValue = (v: string | null): v is string =>
  !!v && v.trim() === v && v.length > 0 && v.length <= MAX_VALUE && !hasUnsafe(v);

const tagOf = (el: Element): string => (TAG_STEP.test(el.localName) ? el.localName : '*');

function* subsets<T>(list: T[], max: number): Generator<T[]> {
  for (let k = 1; k <= Math.min(max, list.length); k++) {
    const idx = Array.from({ length: k }, (_, i) => i);
    while (true) {
      yield idx.map((i) => list[i]!);
      let i = k - 1;
      while (i >= 0 && idx[i] === list.length - k + i) i--;
      if (i < 0) break;
      idx[i]!++;
      for (let j = i + 1; j < k; j++) idx[j] = idx[j - 1]! + 1;
    }
  }
}

/** The nearest ancestor in the same root with a stable id that is unique there. */
function stableAncestor(el: Element, root: Root): Element | null {
  for (let e = el.parentElement; e; e = e.parentElement) {
    if (e.id && isStableId(e.id) && matchesOnly(root, `#${cssEscape(e.id)}`, e)) return e;
  }
  return null;
}

/** Candidate selectors for el, in rank order, with their kind. Not yet checked. */
function* candidates(el: Element, root: Root): Generator<Selected> {
  const tag = tagOf(el);
  for (const a of TEST_ATTRS) {
    const v = el.getAttribute(a);
    if (!fitValue(v)) continue;
    yield { selector: `[${a}=${quote(v)}]`, kind: 'testid' };
    yield { selector: `${tag}[${a}=${quote(v)}]`, kind: 'testid' };
  }
  for (const a of NAME_ATTRS) {
    const v = el.getAttribute(a);
    if (fitValue(v)) yield { selector: `${tag}[${a}=${quote(v)}]`, kind: 'data' };
  }
  if (el.id && isStableId(el.id)) yield { selector: `#${cssEscape(el.id)}`, kind: 'id' };
  const label = el.getAttribute('aria-label');
  if (fitValue(label)) {
    yield { selector: `${tag}[aria-label=${quote(label)}]`, kind: 'aria' };
    const role = el.getAttribute('role');
    if (fitValue(role))
      yield { selector: `${tag}[role=${quote(role)}][aria-label=${quote(label)}]`, kind: 'aria' };
  }
  for (const a of ['name', 'alt', 'title', 'placeholder'] as const) {
    const v = el.getAttribute(a);
    if (fitValue(v)) yield { selector: `${tag}[${a}=${quote(v)}]`, kind: 'aria' };
  }
  const classes = humanClasses(el)
    .filter((c) => c.length <= 60)
    .slice(0, MAX_CLASSES);
  const classSels: string[] = [];
  for (const set of subsets(classes, MAX_COMBINED)) {
    const s = `${tag}${set.map((c) => `.${cssEscape(c)}`).join('')}`;
    classSels.push(s);
    yield { selector: s, kind: 'class' };
  }
  // A class path under the nearest stable id: "#pricing button.primary".
  const anc = stableAncestor(el, root);
  if (anc) {
    const head = `#${cssEscape(anc.id)}`;
    for (const s of classSels) yield { selector: `${head} ${s}`, kind: 'class' };
    if (el.parentElement === anc) yield { selector: `${head} > ${tag}`, kind: 'path' };
  }
  // A class path under the parent's own classes: "nav.main > a.item".
  const parent = el.parentElement;
  if (parent && classSels.length) {
    const pc = humanClasses(parent).slice(0, 2);
    if (pc.length) {
      const ps = `${tagOf(parent)}${pc.map((c) => `.${cssEscape(c)}`).join('')}`;
      for (const s of classSels.slice(0, MAX_CLASSES)) yield { selector: `${ps} > ${s}`, kind: 'class' };
    }
  }
}

/** The positional path inside el's own root. Unique by construction, checked anyway. */
export function pathSelector(el: Element): string {
  const css = pathOf(el).css.split(SHADOW_SEP).pop() ?? '';
  const root = rootOf(el);
  if (root.nodeType === 9 || css.startsWith('#')) return css;
  // In a shadow root the first step has no parent element. Say so, or it could match deeper down.
  const steps = css.split(' > ');
  steps[0] = `${steps[0]}:not(* > *)`;
  return steps.join(' > ');
}

/**
 * XPath inside el's own root. Each step names the tag when it is a plain short name, else "*"
 * counted among all elements, so no character of a tag the page chose gets into it. Null when it
 * is longer than PATH_MAX.
 */
export function xpathOf(el: Element): string | null {
  const steps: string[] = [];
  for (let e: Element | null = el; e; e = e.parentElement) {
    const t = TAG_STEP.test(e.localName) ? e.localName : '*';
    let n = 1;
    for (let s = e.previousElementSibling; s; s = s.previousElementSibling)
      if (t === '*' || s.localName === e.localName) n++;
    steps.push(`/${t}[${n}]`);
    if (steps.length * 4 > PATH_MAX) return null;
  }
  const x = steps.reverse().join('');
  return x.length <= PATH_MAX ? x : null;
}

/** True when a path selector names a tag longer than TAG_STEP_MAX. */
const longTag = (sel: string): boolean =>
  sel.split(/\s*>\s*/).some((s) => (/^[a-z][a-z0-9-]*/.exec(s)?.[0].length ?? 0) > TAG_STEP_MAX);

/**
 * The best selector for el that matches only el in its root (the document, or the
 * shadow root it lives in), and the rule that made it.
 */
export function selectorFor(el: Element): Selected {
  const root = rootOf(el);
  for (const c of candidates(el, root)) {
    if (c.selector.length > MAX_SELECTOR || hasUnsafe(c.selector)) continue;
    if (matchesOnly(root, c.selector, el)) return c;
  }
  const path = pathSelector(el);
  if (path.length <= PATH_MAX && !longTag(path) && matchesOnly(root, path, el))
    return { selector: path, kind: 'path' };
  // The path rules failed (an odd tag name, a root that is neither). Number every step.
  return { selector: nthPath(el), kind: 'path' };
}

/** A path of nth-child steps from the root down. The last resort. */
function nthPath(el: Element): string {
  const steps: string[] = [];
  for (let e: Element | null = el; e; e = e.parentElement) {
    const i = e.parentElement ? Array.prototype.indexOf.call(e.parentElement.children, e) + 1 : 1;
    steps.push(e.parentElement ? `:nth-child(${i})` : ':not(* > *)');
  }
  return steps.reverse().join(' > ');
}

/**
 * Selectors of the shadow hosts above el, outermost first. Empty outside shadow roots. A caller
 * leaves out the element when an entry is longer than PATH_MAX.
 */
export function hostChain(el: Element): string[] {
  const hosts: Element[] = [];
  for (let r = rootOf(el); r.nodeType === 11; r = rootOf((r as ShadowRoot).host))
    hosts.unshift((r as ShadowRoot).host);
  return hosts.map((h) => selectorFor(h).selector);
}

/** Find the element a selector and host chain point at. For tests and for checking a brief. */
export function resolveSelector(
  doc: Document,
  selector: string,
  shadow: string[] = [],
  open: (host: Element) => ShadowRoot | null = (h) => h.shadowRoot,
): Element | null {
  let root: Root = doc;
  for (const h of shadow) {
    const host: Element | null = root.querySelector(h);
    const next: ShadowRoot | null = host ? open(host) : null;
    if (!next) return null;
    root = next;
  }
  try {
    const all = root.querySelectorAll(selector);
    return all.length === 1 ? all[0]! : null;
  } catch {
    return null;
  }
}
