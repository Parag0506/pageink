/**
 * Live text: notes written over words that change (clock, counter, price, score, relative time,
 * a feed, a rotating headline) are found again by the live text step, and look-alikes never
 * take a note. Runs in Chromium, WebKit and Firefox.
 */
import { afterEach, expect, describe as group, test } from 'vitest';
import { page } from 'vitest/browser';
import { keepViewport } from '../testkit';
import type { Anchor, AnchorContext, Described, LiveAnchor, Point, Rect, Resolver } from '../types';
import { describe, describeRange } from './describe';
import * as fuzzy from './fuzzy';
import { liveStep } from './live';
import type { Parts } from './resolve';
import { createResolver, useFuzzy } from './resolve';
import { dropModel } from './text';

keepViewport(1024, 768);
afterEach(() => {
  dropModel(document);
  scrollTo(0, 0);
  document.body.innerHTML = '';
});

const ctx: AnchorContext = { doc: document, isOurs: (el) => el.localName === 'ink-layer' };
const $ = (sel: string) => document.querySelector(sel)!;

/** A resolver with the live text step, and the live parts it reported. */
function liveResolver(): { r: Resolver; told: { a: Anchor; live: LiveAnchor }[] } {
  // A new resolver is a new page load: nothing is kept from before.
  dropModel(document);
  const r = createResolver(ctx);
  const told: { a: Anchor; live: LiveAnchor }[] = [];
  r.use!((p: Parts) => liveStep(ctx, p, (a, live) => told.push({ a, live })));
  return { r, told };
}

/** The box of the text of el, from..to characters, document space. */
function textBox(el: Element, from = 0, to?: number): Rect {
  const t = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let n = t.nextNode(); n; n = t.nextNode()) nodes.push(n as Text);
  const r = document.createRange();
  // Character offsets across the element's text nodes.
  const at = (k: number): [Text, number] => {
    for (const n of nodes) {
      if (k <= n.length) return [n, k];
      k -= n.length;
    }
    const last = nodes[nodes.length - 1]!;
    return [last, last.length];
  };
  r.setStart(...at(from));
  r.setEnd(...at(to ?? el.textContent!.length));
  // The text in these pages is on one line, so its box is the line's box.
  const q = r.getBoundingClientRect();
  return { x: q.left + scrollX, y: q.top + scrollY, w: q.width, h: q.height };
}

/** Write a note over the text of el, as a pen loop round it. */
function write(el: Element, from = 0, to?: number): Described {
  dropModel(document);
  const b = textBox(el, from, to);
  return describe(ctx, { x: b.x - 2, y: b.y - 1, w: b.w + 4, h: b.h + 2 });
}

function near(a: Point, b: Point, tol = 6) {
  expect(Math.abs(a.x - b.x), `x ${a.x} vs ${b.x}`).toBeLessThanOrEqual(tol);
  expect(Math.abs(a.y - b.y), `y ${a.y} vs ${b.y}`).toBeLessThanOrEqual(tol);
}

/** Set a time.is style clock: one span per digit, changed in place. */
function setClock(el: Element, text: string) {
  el.innerHTML = [...text].map((c) => (/\d/.test(c) ? `<span>${c}</span>` : c)).join('');
}

const STYLE = '<style>body{margin:0;font:18px/1.5 Arial,sans-serif}main{width:640px;margin:24px}</style>';

function clockPage(time: string, date = 'Thursday, December 3, 2026') {
  document.body.innerHTML = `${STYLE}<main><h1>Time.is</h1>
    <div id="msg">Time in Boston, Massachusetts, United States now:</div>
    <div id="twd"><div id="clock0_bg"><time id="clock"></time></div></div>
    <div id="dd">${date}</div>
    <section id="side"><div class="c"><a href="#t">Tokyo</a><br><span class="t">10:07am</span></div>
    <div class="c"><a href="#b">Beijing</a><br><span class="t">09:07am</span></div></section>
    <p>Sun rises at 06:56 and sets at 16:12 in this city on most days of the winter.</p></main>`;
  setClock($('#clock'), time);
}

group('numbers masked', () => {
  test('a note on a clock comes back on the clock after the time changed', () => {
    clockPage('08:07:28pm');
    const d = write($('#clock'));
    expect(d.anchor.type).toBe('text');
    expect(d.anchor.quote.exact).toBe('08:07:28pm');
    setClock($('#clock'), '08:12:03pm');
    // The ladder alone has nothing to find.
    dropModel(document);
    expect(createResolver(ctx).resolve(d.anchor, d.frame)).toBeNull();
    const { r } = liveResolver();
    const got = r.resolve(d.anchor, d.frame)!;
    expect(got.method).toBe('live');
    near(got.origin, textBox($('#clock')));
    expect(got.el.contains($('#clock'))).toBe(true);
  });

  test('from pm to am, and the next day, as long as the label is there', () => {
    clockPage('11:59:58pm');
    const d = write($('#clock'));
    clockPage('09:00:01am', 'Friday, December 4, 2026');
    const got = liveResolver().r.resolve(d.anchor, d.frame)!;
    expect(got.method).toBe('live');
    near(got.origin, textBox($('#clock')));
  });

  test('a note over the clock and the date under it comes back the next day', () => {
    clockPage('08:07:28pm');
    const b = textBox($('#clock'));
    const dd = textBox($('#dd'));
    // A large note: the ink reaches down over the date.
    const d = describe(ctx, { x: b.x, y: b.y, w: Math.max(b.w, dd.w), h: dd.y + dd.h - b.y - 2 });
    expect(d.anchor.quote.exact).toContain('Thursday');
    clockPage('09:41:02am', 'Friday, December 4, 2026');
    const got = liveResolver().r.resolve(d.anchor, d.frame)!;
    expect(got?.method).toBe('live');
    near(got.origin, textBox($('#clock')));
    // Where neither side of the saved context is all there, it is not taken.
    $('#msg').textContent = 'Time in Lisbon now:';
    $('#side').remove();
    expect(liveResolver().r.resolve(d.anchor, d.frame)).toBeNull();
  });

  test('a note on part of the clock lands on the same part', () => {
    clockPage('08:07:28pm');
    // The minutes only.
    const d = write($('#clock'), 3, 5);
    expect(d.anchor.quote.exact).toBe('07');
    setClock($('#clock'), '08:41:09pm');
    const got = liveResolver().r.resolve(d.anchor, d.frame)!;
    expect(got.method).toBe('live');
    near(got.origin, textBox($('#clock'), 3, 5));
  });

  test('two clocks are told apart by their labels', () => {
    clockPage('08:07:28pm');
    const tokyo = $('#side .c:nth-child(1) .t');
    const d = write(tokyo);
    expect(d.anchor.quote.exact).toBe('10:07am');
    tokyo.textContent = '10:31am';
    $('#side .c:nth-child(2) .t').textContent = '10:07am';
    const got = liveResolver().r.resolve(d.anchor, d.frame)!;
    expect(got).not.toBeNull();
    near(got.origin, textBox(tokyo));
  });

  test('clocks that swap places: the label decides, never the old place', () => {
    clockPage('08:07:28pm');
    const d = write($('#side .c:nth-child(2) .t'));
    const { r, told } = liveResolver();
    r.resolve(d.anchor, d.frame);
    $('#side .c:nth-child(2) .t').textContent = '09:08am';
    r.invalidate();
    r.resolve(d.anchor, d.frame);
    // The clock ticked while the page was open: the note is on live text.
    expect(told).toHaveLength(1);
    const side = $('#side');
    side.insertBefore(side.children[1]!, side.children[0]!);
    side.querySelectorAll('.t')[0]!.textContent = '09:44am';
    side.querySelectorAll('.t')[1]!.textContent = '10:44am';
    // Known as live, the label of its row places it.
    const got = liveResolver().r.resolve({ ...d.anchor, live: told[0]!.live }, d.frame)!;
    expect(got).not.toBeNull();
    near(got.origin, textBox(side.querySelectorAll('.t')[0]!));
    // Not known as live, the row agrees only as far as it reaches and the rest of the page moved:
    // the tray, never the old place.
    expect(liveResolver().r.resolve(d.anchor, d.frame)).toBeNull();
  });

  test('relative time changes its unit and still comes back', () => {
    document.body.innerHTML = `${STYLE}<main><ul id="feed">
      <li><b>Harbour lights switched on</b> <span class="ago">3 minutes ago</span></li>
      <li><b>Bridge closed for repairs</b> <span class="ago">25 minutes ago</span></li></ul></main>`;
    const span = $('#feed li:nth-child(1) .ago');
    const d = write(span);
    expect(d.anchor.quote.exact).toBe('3 minutes ago');
    span.textContent = '1 hour ago';
    $('#feed li:nth-child(2) .ago').textContent = '2 hours ago';
    const got = liveResolver().r.resolve(d.anchor, d.frame)!;
    expect(got?.method).toBe('live');
    near(got.origin, textBox(span));
  });

  test('a text mark under a counter is drawn under the new number', () => {
    document.body.innerHTML = `${STYLE}<main><h2>Today</h2><div class="row"><div>Births today</div><div id="b">316,915</div></div>
      <div class="row"><div>Deaths today</div><div id="d">149,332</div></div></main>`;
    dropModel(document);
    const r = document.createRange();
    r.selectNodeContents($('#b'));
    const d = describeRange(ctx, r);
    expect(d.anchor.quote.exact).toBe('316,915');
    $('#b').textContent = '317,002';
    $('#d').textContent = '316,915';
    const got = liveResolver().r.resolve(d.anchor, d.frame)!;
    expect(got?.range?.toString()).toBe('317,002');
    near(got.origin, textBox($('#b')));
  });

  test('a counter and a score board', () => {
    document.body.innerHTML = `${STYLE}<main><p>Visitors today: <b id="n">1,204</b></p>
      <table><tr><td>Home</td><td id="h">3</td></tr><tr><td>Away</td><td id="w">1</td></tr></table></main>`;
    const n = write($('#n'));
    const w = write($('#w'));
    $('#n').textContent = '1,311';
    $('#w').textContent = '3';
    const { r } = liveResolver();
    near(r.resolve(n.anchor, n.frame)!.origin, textBox($('#n')));
    // "3" is the home score now, but the note was on the away score.
    const gw = r.resolve(w.anchor, w.frame)!;
    expect(gw).not.toBeNull();
    near(gw.origin, textBox($('#w')));
  });

  test('look-alike rows with the same label are a guess: the note goes to the tray', () => {
    const rows = (a: string, b: string) =>
      `${STYLE}<main><h2>Prices</h2><table id="t"><tr><td>Pear</td><td>${a}</td></tr><tr><td>Pear</td><td>${b}</td></tr></table></main>`;
    document.body.innerHTML = rows('$3.40', '$2.10');
    const d = write($('#t tr:nth-child(1) td:nth-child(2)'));
    document.body.innerHTML = rows('$3.45', '$2.15');
    expect(liveResolver().r.resolve(d.anchor, d.frame)).toBeNull();
  });

  test('a row whose label only ends like the old one never takes the note', () => {
    const page = (rows: [string, string][]) =>
      `${STYLE}<main><h2>Your order</h2><table id="t">${rows.map(([l, v]) => `<tr><td>${l}</td><td>${v}</td></tr>`).join('')}</table><p>Thank you for shopping with us today.</p></main>`;
    document.body.innerHTML = page([
      ['Tax:', '$1.10'],
      ['Sub Total:', '$12.00'],
      ['Total:', '$13.10'],
    ]);
    const d = write($('#t tr:nth-child(2) td:nth-child(2)'));
    document.body.innerHTML = page([
      ['Tax:', '$1.30'],
      ['Total:', '$15.30'],
    ]);
    expect(liveResolver().r.resolve(d.anchor, d.frame)).toBeNull();
  });

  test('a removed clock is gone: no other number takes the note', () => {
    clockPage('08:07:28pm');
    const d = write($('#clock'));
    $('#clock0_bg').remove();
    expect(liveResolver().r.resolve(d.anchor, d.frame)).toBeNull();
  });

  test('a clock replaced by a new node on a re-render is found again', () => {
    clockPage('08:07:28pm');
    const d = write($('#clock'));
    const fresh = document.createElement('time');
    fresh.id = 'clock';
    setClock(fresh, '08:09:00pm');
    $('#clock').replaceWith(fresh);
    const got = liveResolver().r.resolve(d.anchor, d.frame)!;
    expect(got?.method).toBe('live');
    near(got.origin, textBox(fresh));
  });
});

group('while the page is open', () => {
  test('words that change under a placed note keep it on its element, and are reported once as live', () => {
    document.body.innerHTML = `${STYLE}<main><h2>Breaking</h2><div class="row"><span class="lbl">Top story:</span>
      <div id="head">Harbour lights switched on for the winter</div></div><p>Other news follows below this line.</p></main>`;
    const d = write($('#head'), 8, 14);
    expect(d.anchor.quote.exact).toBe('lights');
    const { r, told } = liveResolver();
    const first = r.resolve(d.anchor, d.frame)!;
    expect(first.method).not.toBe('live');
    $('#head').textContent = 'Bridge closed for repairs until spring';
    r.invalidate();
    const held = r.resolve(d.anchor, d.frame)!;
    expect(held.method).toBe('live');
    // The note keeps its place on the element.
    near(held.origin, first.origin, 2);
    expect(told).toHaveLength(1);
    expect(told[0]!.a).toBe(d.anchor);
    expect(told[0]!.live.pre.trim()).toBe('Top story:');
    $('#head').textContent = 'Snow expected on the hills';
    r.invalidate();
    r.resolve(d.anchor, d.frame);
    expect(told).toHaveLength(1);
  });

  test('a clock box moved to the front of its row keeps the note at its size, its label smaller than its time', () => {
    document.body.innerHTML = `${STYLE}<main><div id="row" style="display:flex;gap:10px">
      <div class="c"><b style="display:block;font-size:13px">Paris</b><span>07:31pm</span></div>
      <div class="c" id="tk"><b style="display:block;font-size:13px">Tokyo</b><span id="t">03:31am</span></div></div>
      <p>Two boxes below are filled by a third party.</p></main>`;
    const d = write($('#tk'));
    expect(d.frame.fontPx).toBe(13);
    const { r } = liveResolver();
    const first = r.resolve(d.anchor, d.frame)!;
    expect(first.scale).toBeCloseTo(1, 3);
    // The time ticks and the page puts the box first, as a reordered row of city clocks does.
    $('#t').textContent = '03:32am';
    $('#row').prepend($('#tk'));
    r.invalidate();
    const got = r.resolve(d.anchor, d.frame)!;
    expect(got.method).toBe('live');
    expect(got.scale).toBeCloseTo(1, 3);
    near(got.origin, textBox($('#tk b')), 2);
  });

  test('a clock that ticks after its text was read keeps a live note on the live step, not on approximate words', () => {
    useFuzzy(fuzzy);
    try {
      clockPage('08:07:28pm');
      const d = write($('#clock'));
      const { r, told } = liveResolver();
      r.resolve(d.anchor, d.frame);
      setClock($('#clock'), '08:07:29pm');
      r.invalidate();
      r.resolve(d.anchor, d.frame);
      const anchor: Anchor = { ...d.anchor, live: told[0]!.live };
      // The next load reads the page's text for another note first.
      const r2 = liveResolver().r;
      r2.resolve(write($('#dd')).anchor, write($('#dd')).frame);
      // The clock ticks before the next pass, one digit off the words the note was written on, so
      // approximate search would take them; the text the resolver read is old now.
      setClock($('#clock'), '08:07:21pm');
      const got = r2.resolve(anchor, d.frame);
      expect(got?.method).toBe('live');
      near(got!.origin, textBox($('#clock')));
    } finally {
      useFuzzy(undefined);
    }
  });

  test('the next load finds a live note by its element and its row, without its words', () => {
    document.body.innerHTML = `${STYLE}<main><h2>Breaking</h2><div class="row"><span class="lbl">Top story:</span>
      <div id="head">Harbour lights switched on for the winter</div></div><p>Other news follows below this line.</p></main>`;
    const d = write($('#head'), 8, 14);
    const { r, told } = liveResolver();
    const first = r.resolve(d.anchor, d.frame)!;
    $('#head').textContent = 'Bridge closed for repairs until spring';
    r.invalidate();
    r.resolve(d.anchor, d.frame);
    const anchor: Anchor = { ...d.anchor, live: told[0]!.live };
    // A reload: a new resolver, a new node, new words.
    document.querySelector('.row')!.innerHTML =
      '<span class="lbl">Top story:</span><div id="head">Snow on the hills</div>';
    dropModel(document);
    const got = liveResolver().r.resolve(anchor, d.frame)!;
    expect(got?.method).toBe('live');
    near(got.origin, first.origin, 2);
    // Without the live part the words are simply gone.
    expect(liveResolver().r.resolve(d.anchor, d.frame)).toBeNull();
  });

  test('words that say a time of day are reported as live at the first sight, so the next load places the note by the live step from its first pass', () => {
    // A city clock shows hours and minutes. Before, its note was found by its words until the
    // minute changed the first time, and then by the live step: the step that placed it changed
    // once at rest, on whichever load that happened.
    clockPage('08:07:28pm');
    const tokyo = $('#side .t');
    const d = write(tokyo);
    expect(d.anchor.quote.exact).toContain('10:07');
    const { r, told } = liveResolver();
    const first = r.resolve(d.anchor, d.frame)!;
    expect(told).toHaveLength(1);
    expect(told[0]!.a).toBe(d.anchor);

    // The next load, the clock not changed yet: the live step places it, where the words did.
    const anchor: Anchor = { ...d.anchor, live: told[0]!.live };
    dropModel(document);
    const got = liveResolver().r.resolve(anchor, d.frame)!;
    expect(got.method).toBe('live');
    near(got.origin, first.origin, 2);
    // And after the minute changed, the same step, at the same place.
    tokyo.textContent = '10:08am';
    dropModel(document);
    const later = liveResolver().r.resolve(anchor, d.frame)!;
    expect(later.method).toBe('live');
    near(later.origin, first.origin, 2);
  });

  test('a ring round a city clock whose name runs into its time in the page text is reported as live at the first sight', () => {
    // As on a clock site: the city's name in a bold block, the time beside it, no space between in
    // the text, so the quote reads "Tokyo10:07am".
    document.body.innerHTML = `${STYLE}<main><h1>World clock</h1><div id="row" style="display:flex;gap:12px">
      <div class="c"><b style="display:block">London</b><span>01:07am</span></div>
      <div class="c" id="tk"><b style="display:block">Tokyo</b><span>10:07am</span></div></div>
      <p>Times in other cities are shown below the clock.</p></main>`;
    const d = write($('#tk'));
    expect(d.anchor.quote.exact).toMatch(/Tokyo\s?10:07am/);
    const { r, told } = liveResolver();
    r.resolve(d.anchor, d.frame);
    expect(told).toHaveLength(1);
  });

  test('a live note whose row is gone is not placed on another row', () => {
    document.body.innerHTML = `${STYLE}<main><div class="row"><span>Top story:</span> <div id="head">Harbour lights</div></div>
      <div class="row"><span>Weather:</span> <div id="w">Rain later</div></div></main>`;
    const d = write($('#head'));
    const anchor: Anchor = { ...d.anchor, live: { tag: 'div', x: 0, y: 0, pre: 'Top story: ', post: '' } };
    $('.row').remove();
    expect(liveResolver().r.resolve(anchor, d.frame)).toBeNull();
  });

  test('words that change with the address (a single-page app reusing its elements) are not flagged', () => {
    document.body.innerHTML = `${STYLE}<main><h2>Breaking</h2><div class="row"><span class="lbl">Top story:</span>
      <div id="head">Harbour lights switched on for the winter</div></div><p>Other news follows below this line.</p></main>`;
    const d = write($('#head'), 8, 14);
    const { r, told } = liveResolver();
    r.resolve(d.anchor, d.frame);
    const before = location.href;
    history.pushState(null, '', `${location.pathname}?route=two${location.hash}`);
    try {
      $('#head').textContent = 'Bridge closed for repairs until spring';
      r.invalidate();
      r.resolve(d.anchor, d.frame);
      expect(told).toHaveLength(0);
    } finally {
      history.replaceState(null, '', before);
    }
  });

  test('a note that is not on live text is never flagged', () => {
    clockPage('08:07:28pm');
    const d = write($('#msg'), 8, 14);
    const { r, told } = liveResolver();
    r.resolve(d.anchor, d.frame);
    setClock($('#clock'), '08:07:29pm');
    r.invalidate();
    expect(r.resolve(d.anchor, d.frame)?.method).not.toBe('live');
    expect(told).toHaveLength(0);
  });
});

group('layout', () => {
  test('a centred clock after the page gets narrower, as on a rotated tablet', async () => {
    document.body.innerHTML = `${STYLE}<main style="width:auto"><div>Time in Boston now:</div>
      <div id="c" style="text-align:center;font-size:64px"><time id="clock"></time></div></main>`;
    setClock($('#clock'), '08:07:28pm');
    const d = write($('#clock'));
    await page.viewport(700, 900);
    setClock($('#clock'), '08:09:00pm');
    const got = liveResolver().r.resolve(d.anchor, d.frame)!;
    expect(got?.method).toBe('live');
    near(got.origin, textBox($('#clock')));
  });

  test('in a scrolled container and in a sticky bar', () => {
    document.body.innerHTML = `${STYLE}<main><div id="bar" style="position:sticky;top:0;background:#eee">Price now: <b id="p">$3.40</b></div>
      <div id="box" style="height:120px;overflow:auto"><div style="height:300px"></div><p>Counter here: <b id="n">41</b> ticks</p><div style="height:300px"></div></div></main>`;
    $('#box').scrollTop = 260;
    const p = write($('#p'));
    const n = write($('#n'));
    $('#p').textContent = '$3.52';
    $('#n').textContent = '42';
    const { r } = liveResolver();
    const gp = r.resolve(p.anchor, p.frame)!;
    expect(gp.pinned).toBe(true);
    near(gp.origin, textBox($('#p')));
    const gn = r.resolve(n.anchor, n.frame)!;
    expect(gn.scroller).toBe($('#box'));
    near(gn.origin, textBox($('#n')));
  });
});
