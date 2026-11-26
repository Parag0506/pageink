import { afterEach, expect, test } from 'vitest';
import { hostChain, matchesOnly, resolveSelector, selectorFor } from './selector';

afterEach(() => {
  document.body.innerHTML = '';
});

const $ = (sel: string): Element => document.querySelector(sel)!;

/** The selector must match exactly this element, found again from the document. */
function check(el: Element, kind: string, expected?: string): string {
  const s = selectorFor(el);
  expect(s.kind, s.selector).toBe(kind);
  if (expected) expect(s.selector).toBe(expected);
  expect(resolveSelector(document, s.selector, hostChain(el))).toBe(el);
  return s.selector;
}

test('a test id wins over everything else', () => {
  document.body.innerHTML =
    '<main id="main"><button id="cta" class="btn" data-testid="cta-button">Go</button><button class="btn">No</button></main>';
  check($('#cta'), 'testid', '[data-testid="cta-button"]');
});

test('data-test and data-cy count as test ids, and a repeated test id gets its tag', () => {
  document.body.innerHTML =
    '<div data-cy="save">a</div><button data-cy="save">b</button><span data-test="x">c</span>';
  check($('button'), 'testid', 'button[data-cy="save"]');
  check($('span'), 'testid', '[data-test="x"]');
});

test('a data attribute that names a component is kind data, after the test ids', () => {
  document.body.innerHTML =
    '<div data-component="Card" class="c">a</div><div data-component="Hero" data-testid="hero">b</div>';
  check($('.c'), 'data', 'div[data-component="Card"]');
  check($('[data-testid]'), 'testid', '[data-testid="hero"]');
});

test('a stable unique id is used; a generated one is not', () => {
  document.body.innerHTML =
    '<section id="pricing"><h2 id="radix-r1a2b3">Plans</h2><p id="ember1234">x</p></section><p>y</p>';
  check($('#pricing'), 'id', '#pricing');
  const h2 = check($('h2'), 'path');
  expect(h2).not.toContain('radix');
  expect(check($('#ember1234'), 'path')).not.toContain('ember');
});

test('duplicate ids are never trusted', () => {
  document.body.innerHTML =
    '<div class="a"><span id="dup" class="first">one</span></div><div class="b"><span id="dup" class="second">two</span></div>';
  const [a, b] = Array.from(document.querySelectorAll('#dup'));
  expect(check(a!, 'class')).toBe('span.first');
  expect(check(b!, 'class')).toBe('span.second');
});

test('aria-label, then name, alt and title make a selector', () => {
  document.body.innerHTML =
    '<button aria-label="Close dialog">x</button><button>y</button>' +
    '<input name="email"><input name="phone"><img alt="Team photo" src="data:,"><img alt="Logo" src="data:,">';
  check($('button'), 'aria', 'button[aria-label="Close dialog"]');
  check($('input'), 'aria', 'input[name="email"]');
  check($('img'), 'aria', 'img[alt="Team photo"]');
});

test('written classes make a short class path; generated classes are left out', () => {
  document.body.innerHTML =
    '<ul class="nav"><li class="item css-1x2y3z">A</li><li class="item active jsx-2810744157">B</li></ul>' +
    '<div class="card _card_x7f3a_12">C</div><div class="card featured">D</div>';
  expect(check(document.querySelectorAll('li')[1]!, 'class')).toBe('li.active');
  const s = check($('div.card'), 'path');
  expect(s).not.toContain('x7f3a');
  check(document.querySelectorAll('div.card')[1]!, 'class', 'div.featured');
});

test('Tailwind classes are escaped and still match', () => {
  document.body.innerHTML =
    '<div class="p-4"><a class="text-sm hover:underline md:text-lg">One</a><a class="text-sm">Two</a></div>';
  check($('a'), 'class');
});

test('classes repeated on many elements fall back to a class path under a stable id or to the path', () => {
  document.body.innerHTML =
    '<section id="features"><div class="card">1</div><div class="card">2</div></section>' +
    '<section><div class="card">3</div><div class="card">4</div></section>';
  const cards = document.querySelectorAll('.card');
  check(cards[0]!, 'path');
  check(cards[3]!, 'path');
  for (const c of cards) expect(matchesOnly(document, selectorFor(c).selector, c)).toBe(true);
});

test('a class path under a stable id ancestor is tried before the path', () => {
  document.body.innerHTML =
    '<section id="pricing"><button class="buy">Buy</button></section><section id="other"><button class="buy">Buy</button></section>';
  check(document.querySelectorAll('button')[0]!, 'class', '#pricing button.buy');
});

test('inside an open shadow root the selector is unique in that root, with the host chain', () => {
  document.body.innerHTML = '<x-card id="outer"></x-card><x-card></x-card>';
  for (const host of document.querySelectorAll('x-card')) {
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<div><button>Buy</button></div><div><button>Info</button></div>';
  }
  const second = document.querySelectorAll('x-card')[1]!;
  const btn = second.shadowRoot!.querySelectorAll('button')[1]!;
  const sel = check(btn, 'path');
  expect(matchesOnly(second.shadowRoot!, sel, btn)).toBe(true);
  expect(hostChain(btn)).toHaveLength(1);
  expect(resolveSelector(document, hostChain(btn)[0]!)).toBe(second);
});

test('a closed shadow root works through an accessor', () => {
  document.body.innerHTML = '<x-closed></x-closed>';
  const host = $('x-closed');
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = '<p class="note">hi</p><p class="note">there</p>';
  const p = root.querySelectorAll('p')[1]!;
  const s = selectorFor(p);
  expect(resolveSelector(document, s.selector, hostChain(p), (h) => (h === host ? root : null))).toBe(p);
});

test('nested shadow roots list every host, outermost first', () => {
  document.body.innerHTML = '<x-a></x-a>';
  const a = $('x-a').attachShadow({ mode: 'open' });
  a.innerHTML = '<x-b></x-b>';
  const b = a.querySelector('x-b')!.attachShadow({ mode: 'open' });
  b.innerHTML = '<span>deep</span>';
  const span = b.querySelector('span')!;
  const chain = hostChain(span);
  expect(chain).toHaveLength(2);
  expect(resolveSelector(document, selectorFor(span).selector, chain)).toBe(span);
});

test('values with quotes and odd characters are quoted safely; backticks are refused', () => {
  document.body.innerHTML = `<button aria-label='Say "hi" \\ now'>a</button><button aria-label="a\`b">b</button><b>c</b>`;
  check($('button'), 'aria');
  const s = check(document.querySelectorAll('button')[1]!, 'path');
  expect(s).not.toContain('`');
});

test('every element of a busy page gets a selector that matches only it', () => {
  document.body.innerHTML =
    '<header class="top"><nav><a href="/">Home</a><a href="/a">A</a></nav></header>' +
    '<main><article class="post"><h2>T</h2><p>1</p><p>2</p></article><article class="post"><h2>U</h2><p>3</p></article></main>' +
    '<footer><p id="dup">x</p><p id="dup">y</p></footer>';
  for (const el of document.body.querySelectorAll('*')) {
    const s = selectorFor(el);
    expect(matchesOnly(document, s.selector, el), s.selector).toBe(true);
  }
});
