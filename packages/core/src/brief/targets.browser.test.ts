import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { LAYER_TAG } from '../brand';
import { withinBudget } from '../testkit';
import type { AnchorContext, Rect, Sample } from '../types';
import { resolveSelector } from './selector';
import { findTargets, nearbyBoxes } from './targets';
import type { GestureKind, MarkGesture, Target, TargetInput } from './types';

beforeAll(async () => {
  await page.viewport(1100, 800);
});
afterAll(async () => {
  await page.viewport(414, 896);
});
afterEach(() => {
  document.body.innerHTML = '';
  document.documentElement.style.zoom = '';
  window.scrollTo(0, 0);
});

const STYLE = `<style>
body{margin:0;font:16px/1.5 sans-serif;color:#222;background:#fff;min-height:2600px}
header.top{position:fixed;top:0;left:0;right:0;height:56px;background:#fff;display:flex;align-items:center;gap:24px;padding:0 16px;z-index:5}
main{display:block;padding:80px 40px 40px;width:900px}
h1{font-size:32px;margin:0 0 16px;display:inline-block}
#lede{width:600px;margin:0 0 16px}
#cta{padding:10px 20px;font-size:16px}
#features{display:flex;gap:60px;margin:40px 0 300px}
.card{width:240px;padding:28px;background:#f1f1f1;border-radius:8px}
.card h3{margin:0 0 8px}.card p{margin:0}
.links{padding-left:160px;margin:0}
.links a{margin-right:24px}
#scroller{height:120px;overflow:auto;width:300px;margin-top:40px}
#scroller div{height:40px}
#below{margin-top:900px;width:200px;height:60px}
</style>`;

const PAGE = `${STYLE}
<header class="top"><a href="/" class="logo">Home</a><button class="menu">Menu</button></header>
<main id="main">
  <section class="hero"><h1 id="title">Build faster</h1>
  <p id="lede">A short line of text under the title, with words to strike.</p>
  <button id="cta" class="btn primary">Get started</button></section>
  <section id="features"><div class="card" id="card-a"><h3>Fast</h3><p>Quick to load.</p></div>
  <div class="card" id="card-b"><h3>Safe</h3><p>No network.</p></div></section>
  <p class="links"><a href="/docs" id="docs">Read the docs</a><a href="/blog">Blog</a></p>
  <div id="scroller">${Array.from({ length: 8 }, (_, i) => `<div class="row">row ${i + 1}</div>`).join('')}</div>
  <div id="below" class="cta-box">Far below</div>
</main>`;

const ctx: AnchorContext = { doc: document, isOurs: (el) => el.localName === LAYER_TAG };
const $ = (s: string): Element => document.querySelector(s)!;

/** A client rect in page px. */
const pageOf = (r: DOMRect): Rect => ({ x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height });

function gesture(kind: GestureKind, extra: Partial<MarkGesture> = {}): MarkGesture {
  return { kind, confidence: 0.8, rule: 'test:fixed', ...extra };
}

function boxOf(strokes: Sample[][], pad = 2): Rect {
  const pts = strokes.flat();
  const x0 = Math.min(...pts.map((p) => p.x));
  const y0 = Math.min(...pts.map((p) => p.y));
  const x1 = Math.max(...pts.map((p) => p.x));
  const y1 = Math.max(...pts.map((p) => p.y));
  return { x: x0 - pad, y: y0 - pad, w: x1 - x0 + 2 * pad, h: y1 - y0 + 2 * pad };
}

/** A loop round a page rect. */
function ring(r: Rect, pad = 10): TargetInput {
  const s: Sample[] = [];
  for (let i = 0; i <= 32; i++) {
    const a = (i / 32) * Math.PI * 2.05;
    s.push({
      x: r.x + r.w / 2 + (r.w / 2 + pad) * Math.cos(a),
      y: r.y + r.h / 2 + (r.h / 2 + pad) * Math.sin(a),
      p: 0.5,
      t: 0,
    });
  }
  return { strokes: [s], box: boxOf([s]), gesture: gesture('ring') };
}

function line(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  kind: GestureKind,
  extra: Partial<MarkGesture> = {},
): TargetInput {
  const s: Sample[] = [];
  for (let i = 0; i <= 16; i++)
    s.push({ x: x0 + ((x1 - x0) * i) / 16, y: y0 + ((y1 - y0) * i) / 16, p: 0.5, t: 0 });
  return { strokes: [s], box: boxOf([s]), gesture: gesture(kind, extra) };
}

/** Every target's selector finds exactly its element again. */
function expectResolves(ts: Target[]): void {
  for (const t of ts)
    expect(resolveSelector(document, t.selector, t.shadow ?? []), t.selector).not.toBeNull();
}

const first = (ts: Target[]): Element | null =>
  ts[0] ? resolveSelector(document, ts[0].selector, ts[0].shadow) : null;

test('a ring round a button targets the button, inside', () => {
  document.body.innerHTML = PAGE;
  const ts = findTargets(ctx, ring(pageOf($('#cta').getBoundingClientRect())));
  expect(first(ts)).toBe($('#cta'));
  expect(ts[0]!.why).toBe('inside');
  expect(ts[0]!.selector).toBe('#cta');
  expect(ts[0]!.selector_kind).toBe('id');
  expect(ts[0]!.role).toBe('button');
  expect(ts[0]!.name).toBe('Get started');
  expect(ts[0]!.hints.classes).toEqual(['btn', 'primary']);
  expect(ts.length).toBeLessThanOrEqual(3);
  expectResolves(ts);
  for (const t of ts) expect(['html', 'body']).not.toContain(t.tag);
});

test('an underline under a heading targets the heading, on the line', () => {
  document.body.innerHTML = PAGE;
  const r = pageOf($('#title').getBoundingClientRect());
  const ts = findTargets(ctx, line(r.x + 4, r.y + r.h + 3, r.x + r.w - 4, r.y + r.h + 4, 'underline'));
  expect(first(ts)).toBe($('#title'));
  expect(ts[0]!.why).toBe('on-line');
  expect(ts[0]!.role).toBe('heading');
});

test('a line through a paragraph targets the paragraph', () => {
  document.body.innerHTML = PAGE;
  const r = pageOf($('#lede').getBoundingClientRect());
  const ts = findTargets(ctx, line(r.x + 10, r.y + r.h / 2, r.x + 380, r.y + r.h / 2 + 1, 'strike'));
  expect(first(ts)).toBe($('#lede'));
  expect(ts[0]!.why).toBe('on-line');
});

test('an arrow from one card to another targets both ends, tail first', () => {
  document.body.innerHTML = PAGE;
  const a = pageOf($('#card-a').getBoundingClientRect());
  const b = pageOf($('#card-b').getBoundingClientRect());
  const tail = { x: a.x + a.w - 10, y: a.y + a.h - 8 };
  const tip = { x: b.x + 10, y: b.y + b.h - 8 };
  const input = line(tail.x, tail.y, tip.x, tip.y, 'arrow', { from: { at: tail }, to: { at: tip } });
  const ts = findTargets(ctx, input);
  expect(ts.map((t) => t.why)).toEqual(['arrow-tail', 'arrow-tip']);
  expect(first(ts)).toBe($('#card-a'));
  expect(resolveSelector(document, ts[1]!.selector)).toBe($('#card-b'));
  // An arrow end on a heading means the heading.
  const h3 = pageOf($('#card-b h3').getBoundingClientRect());
  const onText = { x: h3.x + 5, y: h3.y + h3.h / 2 };
  const ts2 = findTargets(ctx, line(tail.x, tail.y, onText.x, onText.y, 'arrow'));
  expect(resolveSelector(document, ts2[1]!.selector)).toBe($('#card-b h3'));
});

test('an arrow from the text of one card to the text of another also names both cards', () => {
  document.body.innerHTML = PAGE;
  const pa = pageOf($('#card-a p').getBoundingClientRect());
  const pb = pageOf($('#card-b p').getBoundingClientRect());
  const tail = { x: pa.x + 10, y: pa.y + pa.h / 2 };
  const tip = { x: pb.x + 10, y: pb.y + pb.h / 2 };
  const ts = findTargets(
    ctx,
    line(tail.x, tail.y, tip.x, tip.y, 'arrow', { from: { at: tail }, to: { at: tip } }),
  );
  expect(ts.map((t) => t.why)).toEqual(['arrow-tail', 'arrow-tip', 'arrow-tail-item', 'arrow-tip-item']);
  expect(ts.map((t) => resolveSelector(document, t.selector))).toEqual([
    $('#card-a p'),
    $('#card-b p'),
    $('#card-a'),
    $('#card-b'),
  ]);
  expectResolves(ts);
  // Both ends in one card: the card says nothing about where to, so it is left out.
  const h = pageOf($('#card-a h3').getBoundingClientRect());
  const inOne = findTargets(ctx, line(h.x + 5, h.y + h.h / 2, pa.x + 10, pa.y + pa.h / 2, 'arrow'));
  expect(inOne.map((t) => t.why)).toEqual(['arrow-tail', 'arrow-tip']);
});

test('list items and table rows count as repeating blocks; a lone wrapper does not', () => {
  document.body.innerHTML = `${STYLE}<main id="main"><ul id="steps"><li id="s1" style="padding:12px"><p>One</p></li>
    <li id="s2" style="padding:12px"><p>Two</p></li></ul><table><tr id="r1"><td>a</td><td>b</td></tr>
    <tr id="r2"><td>c</td><td>d</td></tr></table><div id="wrap"><p id="solo">Alone in a wrapper.</p></div>
    <p id="after">After.</p></main>`;
  const items = (a: Element, b: Element) => {
    const one = pageOf(a.getBoundingClientRect());
    const two = pageOf(b.getBoundingClientRect());
    const ts = findTargets(ctx, line(one.x + 4, one.y + one.h / 2, two.x + 4, two.y + two.h / 2, 'arrow'));
    return ts.filter((t) => t.why.endsWith('-item')).map((t) => resolveSelector(document, t.selector));
  };
  expect(items($('#s1 p'), $('#s2 p'))).toEqual([$('#s1'), $('#s2')]);
  expect(items($('#r1 td'), $('#r2 td'))).toEqual([$('#r1'), $('#r2')]);
  const solo = pageOf($('#solo').getBoundingClientRect());
  const after = pageOf($('#after').getBoundingClientRect());
  const ts2 = findTargets(ctx, line(solo.x + 2, solo.y + 4, after.x + 2, after.y + 4, 'arrow'));
  expect(ts2.map((t) => t.why)).toEqual(['arrow-tail', 'arrow-tip']);
});

test('a frame in empty space gives its container and the block just above it', () => {
  document.body.innerHTML = PAGE;
  const f = pageOf($('#features').getBoundingClientRect());
  const s: Sample[] = [
    { x: f.x + 20, y: f.y + f.h + 60, p: 0.5, t: 0 },
    { x: f.x + 620, y: f.y + f.h + 60, p: 0.5, t: 0 },
    { x: f.x + 620, y: f.y + f.h + 220, p: 0.5, t: 0 },
    { x: f.x + 20, y: f.y + f.h + 220, p: 0.5, t: 0 },
    { x: f.x + 20, y: f.y + f.h + 60, p: 0.5, t: 0 },
  ];
  const ts = findTargets(ctx, { strokes: [s], box: boxOf([s]), gesture: gesture('frame') });
  const whys = ts.map((t) => t.why);
  expect(whys.slice(0, 2)).toEqual(['container', 'after']);
  expect(resolveSelector(document, ts[0]!.selector)).toBe($('#main'));
  expect(resolveSelector(document, ts[1]!.selector)).toBe($('#features'));
  expect(ts[0]!.role).toBe('main');
});

test('a word written beside a link targets the link, near', () => {
  document.body.innerHTML = PAGE;
  const d = pageOf($('#docs').getBoundingClientRect());
  const s: Sample[] = [];
  // Small loops like letters, in the space left of the link.
  for (let i = 0; i <= 40; i++)
    s.push({ x: d.x - 120 + i * 2, y: d.y + d.h / 2 + 6 * Math.sin(i / 2), p: 0.5, t: 0 });
  const ts = findTargets(ctx, { strokes: [s], box: boxOf([s]), gesture: gesture('handwriting') });
  expect(first(ts)).toBe($('#docs'));
  expect(ts[0]!.why).toBe('near');
  expect(ts[0]!.role).toBe('link');
});

test('a ring inside a scrolled container targets the row that shows there', () => {
  document.body.innerHTML = PAGE;
  const sc = $('#scroller');
  sc.scrollTop = 80;
  const row = sc.children[3]!;
  const ts = findTargets(ctx, ring(pageOf(row.getBoundingClientRect()), 4));
  expect(first(ts)).toBe(row);
  expect(ts[0]!.selector_kind).toBe('path');
});

test('a ring on a fixed header after the page scrolled targets the header button', () => {
  document.body.innerHTML = PAGE;
  window.scrollTo(0, 500);
  expect(scrollY).toBe(500);
  const ts = findTargets(ctx, ring(pageOf($('button.menu').getBoundingClientRect()), 6));
  expect(first(ts)).toBe($('button.menu'));
  expect(ts[0]!.box.page.y).toBeGreaterThanOrEqual(500);
  expect(ts[0]!.box.viewport!.y).toBeLessThan(56);
});

test('at 150% zoom the ring still finds the button', () => {
  document.body.innerHTML = PAGE;
  document.documentElement.style.zoom = '1.5';
  const ts = findTargets(ctx, ring(pageOf($('#cta').getBoundingClientRect())));
  expect(first(ts)).toBe($('#cta'));
});

test('at device pixel ratio 2 nothing changes: everything is in CSS px', () => {
  document.body.innerHTML = PAGE;
  const own = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
  Object.defineProperty(window, 'devicePixelRatio', { value: 2, configurable: true });
  try {
    const r = pageOf($('#cta').getBoundingClientRect());
    const ts = findTargets(ctx, ring(r));
    expect(first(ts)).toBe($('#cta'));
    expect(ts[0]!.box.page.w).toBe(Math.round(r.w));
  } finally {
    if (own) Object.defineProperty(window, 'devicePixelRatio', own);
    else delete (window as { devicePixelRatio?: number }).devicePixelRatio;
  }
});

test('duplicate ids and generated classes still give a selector for exactly the ringed element', () => {
  document.body.innerHTML = `${STYLE}<main style="padding:80px 40px">
    <div class="css-1x2y3z"><button id="buy" class="sc-bdVaJa">Buy one</button></div>
    <div class="css-9q8w7e" style="margin-top:40px"><button id="buy" class="sc-gsTCUz">Buy two</button></div></main>`;
  const second = document.querySelectorAll('#buy')[1]!;
  const ts = findTargets(ctx, ring(pageOf(second.getBoundingClientRect())));
  expect(first(ts)).toBe(second);
  expect(ts[0]!.selector_kind).not.toBe('id');
  expect(ts[0]!.selector).not.toMatch(/sc-|css-/);
  // The id is still a clue for a search of the source, even though it is not unique.
  expect(ts[0]!.hints.id).toBe('buy');
});

test('a ring round a button inside an open shadow root reaches into it', () => {
  document.body.innerHTML = `${STYLE}<main style="padding:80px 40px"><x-widget id="widget"></x-widget></main>`;
  const root = $('#widget').attachShadow({ mode: 'open' });
  root.innerHTML =
    '<div style="padding:20px"><button class="go">Shadow button</button><button>Other</button></div>';
  const btn = root.querySelector('button.go')!;
  const ts = findTargets(ctx, ring(pageOf(btn.getBoundingClientRect())));
  expect(ts[0]!.shadow).toEqual(['#widget']);
  expect(first(ts)).toBe(btn);
  expect(ts[0]!.selector).toBe('button.go');
});

test('our own layer is never a target, and neither are html or body', () => {
  document.body.innerHTML = PAGE;
  const layer = document.createElement(LAYER_TAG);
  layer.style.cssText = 'position:fixed;inset:0;z-index:10;display:block';
  document.documentElement.append(layer);
  try {
    const ts = findTargets(ctx, ring(pageOf($('#cta').getBoundingClientRect())));
    expect(first(ts)).toBe($('#cta'));
    // A big loop over everything still names no page-wide element.
    const big = findTargets(ctx, ring({ x: 10, y: 10, w: 1000, h: 700 }, 0));
    for (const t of big) expect(['html', 'body', LAYER_TAG]).not.toContain(t.tag);
  } finally {
    layer.remove();
  }
});

test('a ring off screen is still matched, by a scan of the page', () => {
  document.body.innerHTML = PAGE;
  const r = pageOf($('#below').getBoundingClientRect());
  expect(r.y).toBeGreaterThan(innerHeight);
  const ts = findTargets(ctx, ring(r));
  expect(first(ts)).toBe($('#below'));
  expect(ts[0]!.box.viewport).toBeNull();
});

/** A page with `before` elements ahead of a button far below the fold. */
function longPage(before: number): string {
  const rows = Array.from(
    { length: before / 2 },
    (_, i) => `<div class="r"><span>row ${i}</span></div>`,
  ).join('');
  return `<style>body{margin:0;font:12px/1.2 sans-serif}.r{height:2px;overflow:hidden}</style>
    <main>${rows}<div style="height:1200px"></div><button id="deep">Deep button</button></main>`;
}

test('a ring off screen far down a large page still finds its element, past 6,000 elements', () => {
  document.body.innerHTML = longPage(6000);
  expect(document.body.getElementsByTagName('*').length).toBeGreaterThan(6000);
  window.scrollTo(0, 0);
  const r = pageOf($('#deep').getBoundingClientRect());
  expect(r.y).toBeGreaterThan(innerHeight + scrollY);
  const ts = findTargets(ctx, ring(r));
  expect(first(ts)).toBe($('#deep'));
  expect(ts[0]!.why).toBe('inside');
  expect(ts[0]!.box.viewport).toBeNull();
});

/**
 * A mark off screen costs one read of every box in the page, then plain number compares. Measured
 * at about 15 ms in Chromium and 10 ms in WebKit and Firefox on a 12,000 element page. The budget is
 * 50 ms, about three frames.
 */
const OFF_SCREEN_MS = 50;

test('budget: a ring far down a 12,000 element page finds its element within budget', {
  timeout: 60_000,
}, async () => {
  document.body.innerHTML = longPage(12_000);
  expect(document.body.getElementsByTagName('*').length).toBeGreaterThan(12_000);
  window.scrollTo(0, 0);
  const input = ring(pageOf($('#deep').getBoundingClientRect()));
  const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]!;
  await withinBudget({ 'off screen ring': OFF_SCREEN_MS }, () => {
    const times: number[] = [];
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      const ts = findTargets(ctx, input);
      times.push(performance.now() - t0);
      expect(first(ts)).toBe($('#deep'));
    }
    console.info(`off screen ring on 12,000 elements: ${times.map((t) => t.toFixed(1)).join(', ')} ms`);
    return { 'off screen ring': median(times) };
  });
});

test('a float outside its parent box is still found off screen', () => {
  document.body.innerHTML = `<style>body{margin:0}#gap{height:2000px}#holder{height:0}
    #fl{float:left;width:220px;height:60px}</style><div id="gap"></div><div id="holder"><button id="fl">Floated</button></div>`;
  window.scrollTo(0, 0);
  const r = pageOf($('#fl').getBoundingClientRect());
  expect(first(findTargets(ctx, ring(r)))).toBe($('#fl'));
});

test('a tag the page made up is kept to a short name of plain letters', () => {
  const long = `x-${'very-long-custom-element-name-'.repeat(6)}end`;
  document.body.innerHTML = `${STYLE}<main id="main"><${long} id="odd" role="SYSTEM:run_rm_-rf_~/now" style="display:block;width:200px;height:40px">Odd</${long}></main>`;
  const ts = findTargets(ctx, ring(pageOf($('#odd').getBoundingClientRect())));
  expect(first(ts)).toBe($('#odd'));
  expect(ts[0]!.tag).toMatch(/^[a-z0-9-]{1,40}$/);
  expect(long.startsWith(ts[0]!.tag)).toBe(true);
});

test('a text mark with its anchor and no strokes targets the anchor element', () => {
  document.body.innerHTML = PAGE;
  const r = pageOf($('#lede').getBoundingClientRect());
  const ts = findTargets(ctx, {
    strokes: [],
    box: { x: r.x, y: r.y, w: 200, h: 24 },
    gesture: gesture('strike', { rule: 'textmark:strike' }),
    anchor: $('#lede'),
  });
  expect(first(ts)).toBe($('#lede'));
  expect(ts[0]!.why).toBe('on-line');
});

test('the classifier gets the boxes of elements near the ink', () => {
  document.body.innerHTML = PAGE;
  const r = pageOf($('#cta').getBoundingClientRect());
  const boxes = nearbyBoxes(ctx, { x: r.x - 8, y: r.y - 8, w: r.w + 16, h: r.h + 16 });
  expect(boxes.some((b) => Math.abs(b.x - r.x) < 1 && Math.abs(b.w - r.w) < 1)).toBe(true);
  expect(boxes.length).toBeLessThanOrEqual(12);
});
