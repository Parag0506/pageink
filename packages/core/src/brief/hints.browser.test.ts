import { afterEach, expect, test } from 'vitest';
import { nameOf, roleOf, sourceHints } from './hints';
import { selectorFor } from './selector';

afterEach(() => {
  document.body.innerHTML = '';
});

const select = (e: Element): string => selectorFor(e).selector;
const $ = (s: string): Element => document.querySelector(s)!;

test('hints carry the stable id, written classes and known source attributes', () => {
  document.body.innerHTML =
    '<main id="main"><section id="pricing"><button id="cta" class="btn primary css-1x2y3z" ' +
    'data-testid="cta" data-sentry-component="PricingCard" data-sentry-source-file="Pricing.tsx" ' +
    `data-other="no" data-source="src/Pricing.tsx:12:5">Go</button></section></main>`;
  const h = sourceHints($('#cta'), select);
  expect(h.id).toBe('cta');
  expect(h.classes).toEqual(['btn', 'primary']);
  expect(h.data).toEqual({
    'data-testid': 'cta',
    'data-source': 'src/Pricing.tsx:12:5',
    'data-sentry-component': 'PricingCard',
    'data-sentry-source-file': 'Pricing.tsx',
  });
  expect(h.ancestors).toEqual(['#pricing', '#main']);
});

test('framework traces in the DOM are named: Vue, Svelte, Angular, Astro, Next', () => {
  document.body.innerHTML =
    '<div data-v-app><p data-v-7ba5bd90 id="vue">v</p></div>' +
    '<p class="svelte-1abc2de" id="sv">s</p>' +
    '<app-root ng-version="17.0.0"><p _ngcontent-ng-c12 id="ng">a</p></app-root>' +
    '<astro-island><p data-astro-cid-abc123 id="as">x</p></astro-island>' +
    '<div id="__next"><p id="nx">n</p></div>';
  expect(sourceHints($('#vue'), select).framework).toContain('vue');
  expect(sourceHints($('#sv'), select).framework).toContain('svelte');
  expect(sourceHints($('#ng'), select).framework).toContain('angular');
  expect(sourceHints($('#as'), select).framework).toContain('astro');
  expect(sourceHints($('#nx'), select).framework).toEqual(expect.arrayContaining(['react', 'next']));
});

test('hint values are cut short and cleaned', () => {
  document.body.innerHTML = `<div data-component="${'x'.repeat(400)}" class="a\`b">z</div>`;
  const h = sourceHints($('div'), select);
  expect(h.data?.['data-component']).toHaveLength(160);
  expect(JSON.stringify(h)).not.toContain('`');
});

test('roles and names follow HTML: implied roles, labels, alt text', () => {
  document.body.innerHTML =
    '<nav><a href="/x">Docs</a></nav><h2>Plans</h2><label for="e">Email</label><input id="e">' +
    '<img alt="Logo" src="data:,"><button aria-label="Close">x</button><div role="tab">T</div>' +
    '<header>top</header><article><header>inner</header></article>';
  expect(roleOf($('nav'))).toBe('navigation');
  expect(roleOf($('a'))).toBe('link');
  expect(nameOf($('a'), 'link')).toBe('Docs');
  expect(roleOf($('h2'))).toBe('heading');
  expect(nameOf($('#e'), roleOf($('#e')))).toBe('Email');
  expect(nameOf($('img'), 'img')).toBe('Logo');
  expect(nameOf($('button'), 'button')).toBe('Close');
  expect(roleOf($('div'))).toBe('tab');
  expect(roleOf($('body > header'))).toBe('banner');
  expect(roleOf($('article header'))).toBe('');
});

test('the nearest heading: one inside the element, else the closest one before it', () => {
  document.body.innerHTML =
    '<main><h1>Studio</h1><section id="classes"><h2>Classes</h2><div class="cards">' +
    '<article id="card"><h3>Wheel</h3><p id="p">Throw a bowl.</p></article></div></section>' +
    '<section id="visit"><p id="hours">Open daily.</p></section></main>';
  expect(sourceHints($('#card'), select).heading).toBe('Wheel');
  expect(sourceHints($('#p'), select).heading).toBe('Wheel');
  expect(sourceHints($('#classes'), select).heading).toBe('Classes');
  // Not inside, so the closest heading before it: the last one in the section above.
  expect(sourceHints($('#hours'), select).heading).toBe('Wheel');
  // A heading has no heading hint: its text is its own.
  expect(sourceHints($('h2'), select).heading).toBeUndefined();
});

test('source locator attributes from inspector tools are hints', () => {
  document.body.innerHTML =
    '<button data-inspector-relative-path="src/App.tsx" data-inspector-line="12" ' +
    'data-locator="App.tsx:12" data-loc="src/App.tsx:12:3">Go</button>';
  expect(sourceHints($('button'), select).data).toEqual({
    'data-inspector-relative-path': 'src/App.tsx',
    'data-inspector-line': '12',
    'data-locator': 'App.tsx:12',
    'data-loc': 'src/App.tsx:12:3',
  });
});
