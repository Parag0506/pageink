/**
 * Notes over, across or beside content a script builds late or keeps changing: shown with the page,
 * independent of that content, never blinking or jumping, and held by references to the page's own
 * elements round them (anchor/refs.ts, FORMAT "References").
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { closeAll, openViewer, until, wait } from '../app/testkit';
import { hashKey } from '../hash';
import type { memoryKV } from '../store/memory';
import type { Note, PageRecord, Patch, Placed } from '../types';
import { liveStep, useLive } from './live';
import { useRefs } from './refs';
import type { Parts } from './resolve';
import { createResolver } from './resolve';
import { dropModel, fold } from './text';
import { $, article, box, chunks, ctx, noteAt, STYLE, seed } from './written.testkit';

beforeAll(async () => {
  await page.viewport(1000, 900);
});
afterAll(async () => {
  await page.viewport(414, 896);
});
/** Timers a test's page script starts. They stop with the test, so none reaches the next test's page. */
const timers: ReturnType<typeof setInterval>[] = [];
afterEach(() => {
  for (const t of timers.splice(0)) clearInterval(t);
  closeAll();
  document.body.innerHTML = '';
  dropModel(document);
  scrollTo(0, 0);
});

/** A clock page whose player a script puts in: ordinary markup round a video, with a timer and a title. */
const PLAYER = (title: string) =>
  `<div class="pbs"><div class="pl" style="position:relative;width:300px"><video style="width:300px;height:170px;display:block;background:#123"></video><div class="ui" style="position:absolute;left:0;top:0;width:300px;color:#fff"><span class="tm">0:02 / 1:42</span> <span>Keep watching</span><br><span class="tt">${title}</span></div><div class="bar" style="font-size:13px">Up next: markets in Asia and the weather for the weekend</div></div></div>`;
const clockSite = (slotAfter = false) => {
  document.body.innerHTML = `${STYLE}<style>#rec{display:flex;gap:40px;min-height:230px}#side{width:220px;margin:0}#slot,#slot2{width:300px}</style><main><h1>Time now</h1>
    <p id="top">Your time is exact. The difference from the atomic clock is 0.1 seconds.</p>
    <div id="rec"><p id="side">Weather in Boston: light rain, 9 degrees, wind from the west.</p><div id="slot"></div></div>
    <p id="after">Sunrise 7:01, sunset 16:12, and the day is 9 hours and 11 minutes long.</p>${slotAfter ? '<div id="slot2"></div>' : ''}</main>`;
};
const put = (id: string, title: string) => {
  const el = document.getElementById(id);
  if (el) el.innerHTML = PLAYER(title);
};

const withPlayer = (id: string, title: string, slotAfter = false) => {
  clockSite(slotAfter);
  put(id, title);
};

/** Opens a viewer with no tools and records, per note, when it was first placed and where, pass by pass. */
async function watch(kv: ReturnType<typeof memoryKV>) {
  const t0 = performance.now();
  const first = new Map<string, number>();
  let last = new Map<string, Placed>();
  const passes: Map<string, Placed>[] = [];
  const rig = await openViewer(kv, {
    hooks: {
      // A pass whose ink the viewer holds back paints nothing: the first paint waits for the notes
      // near the screen that the pass's budget left for the next frame, so they show together.
      onPass(placed, _hidden, _tray, held) {
        if (held) return;
        last = new Map(placed.map((p) => [p.id, p]));
        passes.push(last);
        for (const p of placed) if (!first.has(p.id)) first.set(p.id, performance.now() - t0);
      },
    },
  });
  return { rig, first, passes, now: () => last };
}

describe('notes beside or over content a script puts in', () => {
  test('a note across the edge of a player a script builds is shown with the page and holds still, whatever the player does', async () => {
    clockSite();
    put('slot', 'China: Weihe river floods');
    const v = $('#slot video').getBoundingClientRect();
    const across = noteAt({ x: v.left + scrollX - 50, y: v.top + scrollY + 60, w: 100, h: 30 }, chunks);
    const below = noteAt({ x: v.left + scrollX + 120, y: v.bottom + scrollY + 20, w: 60, h: 24 }, chunks);
    const inside = noteAt({ x: v.left + scrollX + 100, y: v.top + scrollY + 70, w: 80, h: 40 }, chunks);
    const words = noteAt(box($('#top'), 40, 2, 120, 18));
    const onBar = noteAt(box($('#slot .bar'), 10, 0, 70, 16), chunks);
    const nearBar = noteAt(box($('#slot .bar'), -66, 0, 70, 16), chunks);
    // The notes on the player's own words below its video, and across their edge, are tied to
    // them, as on time.is: on the words, and beside them.
    expect([onBar.anchor.type, nearBar.anchor.type]).toEqual(['text', 'block']);
    for (const n of [onBar, nearBar])
      expect(document.querySelector(n.anchor.path.css)?.closest('.pbs')).not.toBeNull();
    for (const n of [across, below, inside, onBar, nearBar])
      expect(n.anchor.refs?.length, 'references written').toBeGreaterThan(0);
    // No reference is the player's own chrome.
    for (const n of [across, below, inside, onBar, nearBar])
      for (const f of n.anchor.refs!)
        expect(document.querySelector(f.css)!.closest('.pbs'), f.css).toBeNull();
    const kv = await seed([across, below, inside, onBar, nearBar, words]);
    const ids = [across.id, below.id, inside.id, onBar.id, nearBar.id];
    // Where each note is drawn when the page is as written.
    clockSite();
    put('slot', 'China: Weihe river floods');
    let w = await watch(kv);
    await until(() => [...ids, words.id].every((id) => w.now().has(id)), 'placed as written');
    const want = new Map(ids.map((id) => [id, w.now().get(id)!.origin]));
    const variants: [string, () => void][] = [
      ['present', () => withPlayer('slot', 'China: Weihe river floods')],
      ['never', () => clockSite()],
      [
        'late',
        () => {
          clockSite();
          timers.push(setTimeout(() => put('slot', 'Late clip'), 700));
        },
      ],
      ['another clip', () => withPlayer('slot', 'Markets rise in Asia on Friday')],
      ['moved', () => withPlayer('slot2', 'China: Weihe river floods', true)],
      [
        'swapped every 300 ms',
        () => {
          clockSite();
          let k = 0;
          const t = setInterval(
            () => (document.contains($('#slot')) ? put('slot', `Clip ${k++}`) : clearInterval(t)),
            300,
          );
          timers.push(t);
        },
      ],
    ];
    const report: string[] = [];
    for (const [name, make] of variants) {
      closeAll();
      make();
      w = await watch(kv);
      await until(() => w.first.has(words.id), `${name}: the page note`);
      await wait(2500);
      const t = w.first.get(words.id)!;
      // In the same pass as the note on the page's words, or before it.
      for (const id of ids)
        expect(w.first.get(id), `${name}: shown with the page note`).toBeLessThanOrEqual(t);
      let gaps = 0;
      let moved = 0;
      for (const p of w.passes.slice(w.passes.findIndex((m) => m.has(ids[0]!)))) {
        for (const id of ids) {
          const q = p.get(id);
          if (!q) gaps++;
          else if (Math.hypot(q.origin.x - want.get(id)!.x, q.origin.y - want.get(id)!.y) > 2) moved++;
        }
      }
      report.push(`${name}: ${Math.round(t)} ms, ${w.passes.length} passes`);
      expect({ name, gaps, moved, tray: w.rig.viewer.state().tray }).toEqual({
        name,
        gaps: 0,
        moved: 0,
        tray: 0,
      });
    }
    console.log(`player variants: ${report.join('; ')}`);
  }, 60_000);
});

describe('notes saved before references', () => {
  test('a note an earlier version tied to the words of a player gets references on the next load, and then shows at once without the player', async () => {
    clockSite();
    put('slot', 'China: Weihe river floods');
    // Written without the chunks: tied to the player's words below its video, with no references.
    const old = noteAt(box($('#slot .bar'), -66, 0, 70, 16));
    const words = noteAt(box($('#top'), 40, 2, 120, 18));
    expect(old.anchor.refs).toBeUndefined();
    expect(document.querySelector(old.anchor.path.css)?.closest('.pbs')).not.toBeNull();
    const kv = await seed([old, words]);
    // The next load, with the player: the note shows on it as before, and gets its references.
    let w = await watch(kv);
    await until(() => w.now().has(old.id), 'placed by its old anchor');
    const want = w.now().get(old.id)!.origin;
    // The page has loaded: references are learned at the first pass.
    await wait(1500);
    // Then a load without the player: shown with the page note, where it was.
    closeAll();
    clockSite();
    w = await watch(kv);
    await until(() => w.first.has(words.id), 'the page note');
    await wait(300);
    expect(w.first.get(old.id), 'shown with the page note').toBeLessThanOrEqual(w.first.get(words.id)!);
    const p = w.now().get(old.id)!;
    expect(Math.hypot(p.origin.x - want.x, p.origin.y - want.y)).toBeLessThan(2);
    expect(w.rig.viewer.state().tray).toBe(0);
  }, 30_000);
});

describe('references decide only where the anchor cannot', () => {
  const margin = () => {
    article();
    return noteAt(box($('#b'), -100, 0, 60, 24), chunks);
  };
  /** Where a viewer with the refs chunk in places the note now. */
  const at = (n: Note, f = n.frame) => {
    dropModel(document);
    const c = ctx();
    const res = createResolver(c);
    useRefs(
      res,
      c,
      () => ({ notes: [] }),
      () => {},
      hashKey,
    );
    return res.resolve(n.anchor, f);
  };

  test('a margin note keeps references round it, none of them a pinned bar', () => {
    article();
    $('main').insertAdjacentHTML(
      'afterbegin',
      '<div style="position:sticky;top:0">Site menu and search</div>',
    );
    const n = noteAt(box($('#b'), -100, 0, 60, 24), chunks);
    const refs = n.anchor.refs!;
    expect(refs.length).toBeGreaterThan(1);
    for (const f of refs)
      expect(document.querySelector(f.css)!.closest('[style*="sticky"]'), f.css).toBeNull();
  });

  test('its paragraph rebuilt with other words: the references place it where it was', () => {
    const n = margin();
    const was = at(n)!.origin;
    $('#b').textContent = 'A different paragraph now, about the river and the old mill by the bridge.';
    const r = at(n)!;
    expect(r.method).toBe('refs');
    expect(Math.hypot(r.origin.x - was.x, r.origin.y - was.y)).toBeLessThan(1);
  });

  test('the page the parser puts in after the references come in is the page’s own, as on a page already loaded', async () => {
    const n = margin();
    const was = at(n)!.origin;
    const html = document.body.innerHTML;
    // The next load: the chunks come with the viewer, so the references are in while the page parses.
    document.body.innerHTML = '';
    dropModel(document);
    Object.defineProperty(document, 'readyState', { configurable: true, get: () => 'loading' });
    const c = ctx();
    const res = createResolver(c);
    try {
      useRefs(
        res,
        c,
        () => ({ notes: [] }),
        () => {},
        hashKey,
      );
      // The parser puts the page in.
      document.body.innerHTML = html;
      await wait(0);
    } finally {
      delete (document as { readyState?: unknown }).readyState;
    }
    document.dispatchEvent(new Event('DOMContentLoaded'));
    // Its paragraph rebuilt with other words: only the references place it.
    $('#b').textContent = 'A different paragraph now, about the river and the old mill by the bridge.';
    await wait(0);
    dropModel(document);
    const r = res.resolve(n.anchor, n.frame);
    expect(r?.method).toBe('refs');
    expect(Math.hypot(r!.origin.x - was.x, r!.origin.y - was.y)).toBeLessThan(1);
  });

  test('a viewer destroyed with the references in leaves nothing watching the page', async () => {
    const n = margin();
    // Every watcher of the whole document, and whether it still watches.
    const watching = new Map<MutationObserver, boolean>();
    const observe = MutationObserver.prototype.observe;
    const disconnect = MutationObserver.prototype.disconnect;
    MutationObserver.prototype.observe = function (t, o) {
      if (t === document && o?.subtree) watching.set(this, true);
      return observe.call(this, t, o);
    };
    MutationObserver.prototype.disconnect = function () {
      if (watching.has(this)) watching.set(this, false);
      return disconnect.call(this);
    };
    try {
      const { rig, first } = await watch(await seed([n]));
      await until(() => first.has(n.id), 'the note placed');
      // The note is not on words, so the chunks with the references came for it.
      await until(() => watching.size > 0, 'the references watching the page');
      rig.viewer.destroy();
      expect([...watching.values()].filter(Boolean)).toEqual([]);
    } finally {
      MutationObserver.prototype.observe = observe;
      MutationObserver.prototype.disconnect = disconnect;
    }
  });

  test('a banner above the article: anchor and references move together, and the anchor places it', () => {
    const n = margin();
    const was = at(n)!.origin;
    const y0 = $('#b').getBoundingClientRect().top;
    $('main').insertAdjacentHTML('afterbegin', '<div style="height:90px">Cookie banner</div>');
    const r = at(n)!;
    expect(r.method).not.toBe('refs');
    expect(r.origin.y - was.y).toBeCloseTo($('#b').getBoundingClientRect().top - y0, 0);
  });

  test('its paragraph moved elsewhere in the same layout: the note beside it goes with it', () => {
    const n = margin();
    const was = at(n)!.origin;
    const y0 = $('#b').getBoundingClientRect().top;
    $('main').append($('#b'));
    const r = at(n)!;
    expect(r.method).not.toBe('refs');
    expect(r.origin.y - was.y).toBeCloseTo($('#b').getBoundingClientRect().top - y0, 0);
  });

  test('in another layout the anchor stands: the references measured in the written one do not move it', () => {
    const n = margin();
    const other = { ...n.frame, viewportW: n.frame.viewportW + 200 };
    $('main').append($('#b'));
    const r = at(n, other)!;
    expect(r.method).not.toBe('refs');
  });

  test('its paragraph hidden: the note hides with it, references or not', () => {
    const n = margin();
    $('#b').style.display = 'none';
    expect(at(n)).toBeNull();
  });

  test('its paragraph rebuilt and the block before it gone: the next in the flow, its column, places it', () => {
    const n = margin();
    const was = at(n)!.origin;
    const prev = document.querySelector(n.anchor.refs![0]!.css)!;
    const h = prev.getBoundingClientRect().bottom - $('#b').getBoundingClientRect().top;
    expect(prev.contains($('#b'))).toBe(false);
    $('#b').textContent = 'A different paragraph now, about the river and the old mill by the bridge.';
    prev.remove();
    const r = at(n)!;
    expect(r.method).toBe('refs');
    // Where it was on its column: what was above it is gone, so the column holds it.
    expect(Math.abs(r.origin.y - was.y)).toBeLessThan(1);
    expect(h).toBeLessThan(0);
  });

  test('a block comes before the first words of its column: the column is still found', () => {
    const n = margin();
    $('#b').textContent = 'A different paragraph now, about the river and the old mill by the bridge.';
    document.querySelector(n.anchor.refs![0]!.css)!.remove();
    const col = document.querySelector(n.anchor.refs![1]!.css)!;
    col.insertAdjacentHTML('afterbegin', '<p>Breaking: a new first paragraph put in by the site.</p>');
    expect(at(n)?.method).toBe('refs');
  });

  test('content a script built before the page was first seen: once a note was written over it, the references place that note from the first pass on', async () => {
    const ad = (t: number) =>
      `<div class="t">Now playing: clip 7 part ${t}</div><div class="b" style="height:150px">Live 7.${t}.0 and the next clip</div>`;
    const site = (pre = '') => {
      clockSite();
      $('#slot').innerHTML = `<div class="ad">${pre}${ad(0)}</div>`;
    };
    site();
    // Written while the page was open: the ad was rebuilt, so it is known not to be the page's own.
    const c = ctx();
    const boxed = chunks(c);
    $('#slot .ad').innerHTML = ad(5);
    await wait(0);
    const n = noteAt(box($('#slot .b'), 40, 40, 60, 30), () => boxed);
    expect(document.querySelector(n.anchor.path.css)?.closest('.ad')).not.toBeNull();
    const was = at(n)!.origin;
    const side = $('#side').getBoundingClientRect();
    // On the next load the ad is there before the page is first seen, so it looks like the page's
    // own, and its markup has another shape: the anchor's path finds other words in it.
    site('<div class="x">Sponsored</div>');
    expect($('#side').getBoundingClientRect().top).toBe(side.top);
    const r = at(n)!;
    expect(r.method).toBe('refs');
    expect(Math.hypot(r.origin.x - was.x, r.origin.y - was.y)).toBeLessThan(1);
  });

  test('strokes join a note over a slot: it gets references for what it is over now, and they place it', () => {
    clockSite();
    $('#slot').innerHTML = '<iframe style="width:300px;height:200px;border:0;display:block"></iframe>';
    // The first stroke is on the page's own words above the slot.
    const n = noteAt(box($('#top'), 300, 4, 80, 16), chunks);
    const c = ctx();
    let notes = [n];
    const updates: Note[] = [];
    useRefs(
      createResolver(c),
      c,
      () => ({ notes }),
      (p) => updates.push(...(p.update ?? [])),
      hashKey,
    );
    const f = $('#slot iframe').getBoundingClientRect();
    const first = at(n)!;
    const pass = (h: number) =>
      c.placed!([
        {
          id: n.id,
          origin: first.origin,
          scale: 1,
          bbox: { x: first.origin.x, y: first.origin.y, w: 80, h },
          docked: false,
          method: first.method,
        } as Placed,
      ]);
    pass(16);
    expect(updates).toEqual([]);
    // A later stroke goes down over the slot and joins the note.
    notes = [{ ...n, strokes: [...n.strokes, n.strokes[0]!] }];
    pass(f.top + scrollY + 40 - first.origin.y);
    expect(updates.length).toBe(1);
    const col = updates[0]!.anchor.refs!.find((x) => x.k === 2)!;
    expect(document.querySelector(col.css)).toBe($('#rec'));
    // The slot's row is its column now, not the anchor's paragraph's: the references place it.
    expect(at(updates[0]!)?.method).toBe('refs');
  });

  test("a note joined over a slot, its first stroke on words above it: with a larger text size the references still place it by the slot's row", () => {
    clockSite();
    $('#slot').innerHTML = '<iframe style="width:300px;height:200px;border:0;display:block"></iframe>';
    const n = noteAt(box($('#top'), 300, 4, 80, 16), chunks);
    const c = ctx();
    let notes = [n];
    const updates: Note[] = [];
    useRefs(
      createResolver(c),
      c,
      () => ({ notes }),
      (p) => updates.push(...(p.update ?? [])),
      hashKey,
    );
    const f = $('#slot iframe').getBoundingClientRect();
    const first = at(n)!;
    const pass = (h: number) =>
      c.placed!([
        {
          id: n.id,
          origin: first.origin,
          scale: 1,
          bbox: { x: first.origin.x, y: first.origin.y, w: 80, h },
          docked: false,
          method: first.method,
        } as Placed,
      ]);
    pass(16);
    // A later stroke goes down over the slot and joins the note.
    notes = [{ ...n, strokes: [...n.strokes, n.strokes[0]!] }];
    pass(f.top + scrollY + 40 - first.origin.y);
    const joined = updates[0]!;
    const was = at(joined)!.origin;
    const row = $('#rec').getBoundingClientRect();
    // A web font comes in larger: the words above the row wrap again and the row moves down.
    $('main').style.fontSize = '19px';
    const now = $('#rec').getBoundingClientRect();
    expect(now.top).not.toBeCloseTo(row.top, 0);
    const r = at(joined)!;
    expect(r.method).toBe('refs');
    expect(r.origin.x - was.x).toBeCloseTo(now.left - row.left, 0);
    expect(r.origin.y - was.y).toBeCloseTo(now.top - row.top, 0);
  });

  test('a clock in a row moves to the front and ticks: the note on it goes with it, never to the clock now in its place', () => {
    article();
    const city = (id: string, name: string, t: string) =>
      `<div id="${id}" style="width:150px;height:70px"><b>${name}</b> <span class="t">${t}</span></div>`;
    $('main').insertAdjacentHTML(
      'afterbegin',
      `<div id="clocks" style="display:flex">${city('la', 'Los Angeles', '10:31am')}${city('ld', 'London', '06:31pm')}${city('tk', 'Tokyo', '03:31am')}</div>`,
    );
    const n = noteAt(box($('#tk'), 10, 40, 100, 20), chunks);
    expect(document.querySelector(n.anchor.refs![0]!.css)).toBe($('#tk'));
    const was = at(n)!.origin;
    const x0 = $('#tk').getBoundingClientRect().left;
    $('#clocks').prepend($('#tk'));
    $('#tk .t').textContent = '03:32am';
    $('#tk b').textContent = 'Tokyo';
    const r = at(n)!;
    expect(r.origin.x - was.x).toBeCloseTo($('#tk').getBoundingClientRect().left - x0, 0);
    expect(r.origin.y).toBeCloseTo(was.y, 0);
  });

  test('a clock that ticked before the note on it was first seen: the live step holds it, and it gets no references', async () => {
    article();
    // As time.is shows it: one element per digit, in a box of its own under the city's name.
    const digits = (t: string) => [...t].map((ch) => (/\d/.test(ch) ? `<span>${ch}</span>` : ch)).join('');
    $('main').insertAdjacentHTML(
      'afterbegin',
      `<div id="msg">Time in Boston now:</div><div id="twd"><div id="clock0_bg"><time id="clock">${digits('08:07:28pm')}</time></div></div>`,
    );
    const n = noteAt(box($('#clock'), -2, -1, $('#clock').getBoundingClientRect().width + 4, 26));
    expect(n.anchor.quote.exact).toBe('08:07:28pm');
    dropModel(document);
    const c = ctx();
    const res = createResolver(c);
    // The viewer's record: an update takes the note's place.
    let notes = [n];
    const saved: Note[] = [];
    const commit = (p: Patch) => {
      for (const u of p.update ?? []) notes = notes.map((x) => (x.id === u.id ? u : x));
      saved.push(...(p.update ?? []));
    };
    const record = () => ({ notes }) as unknown as PageRecord;
    useLive(res, c, record, commit);
    useRefs(res, c, record, commit, hashKey);
    // The clock ticks, rebuilt in place, before the page placed the note: its words are put in late.
    $('#clock').innerHTML = digits('08:07:29pm');
    await wait(0);
    const r = res.resolve(n.anchor, n.frame)!;
    expect(r).toBeTruthy();
    const placed: Placed = {
      id: n.id,
      origin: r.origin,
      scale: r.scale,
      bbox: { x: r.origin.x, y: r.origin.y, w: 90, h: 20 },
      anchorBox: r.box,
      docked: false,
      method: r.method,
    };
    c.placed!([placed]);
    // The live step saves its live part once the pass is over. References would take the note from
    // it: they would place it by the page round the clock.
    await until(() => saved.some((x) => x.anchor.live), 'the live part saved');
    expect(saved.filter((x) => x.anchor.refs)).toEqual([]);
  });

  test('a note over an ad whose words change: the live text step never carries it to a look-alike ad elsewhere', async () => {
    const ad = (n: number, t: number) =>
      `<div class="ad"><div class="t">Now playing: clip ${n} part ${t}</div><div class="b" style="height:150px">Live ${n}.${t}.0 Live ${n}.${t}.1</div><div class="c">0:0${t} / 3:12</div></div>`;
    clockSite(true);
    const c = ctx();
    const boxed = chunks(c);
    // The ad comes after the page was first seen, so it is not the page's own.
    $('#slot').innerHTML = ad(100, 3);
    await wait(0);
    const n = noteAt(box($('#slot .b'), 40, 40, 60, 30), () => boxed);
    expect(n.anchor.refs?.length, 'references written').toBeGreaterThan(0);
    // Its words changed while the page was open: the live step stored the row round them.
    const live = { tag: 'div', x: 0, y: 0, pre: 'Now playing: clip 100 part 5 ', post: ' 0:05 / 3:12 ' };
    const a = { ...n.anchor, live };
    /** A viewer's resolver with the live text step and the references, made once the page is there. */
    const viewer = () => {
      dropModel(document);
      const c2 = ctx();
      const res = createResolver(c2);
      res.use?.((p: Parts) => liveStep(c2, p));
      useRefs(
        res,
        c2,
        () => ({ notes: [] }),
        () => {},
        hashKey,
      );
      return res;
    };
    // The next load: this slot stays empty.
    clockSite(true);
    let res = viewer();
    const want = res.resolve(a, n.frame)!;
    expect(want.method).toBe('refs');
    // Another slot lower down shows an ad of the same network, with the same words but numbers:
    // late, or there before the page was first seen, when it looks like the page's own.
    $('#slot2').innerHTML = ad(101, 1);
    await wait(0);
    for (const when of ['late', 'there first']) {
      if (when === 'there first') res = viewer();
      dropModel(document);
      const r = res.resolve(a, n.frame)!;
      expect(r.method, when).toBe('refs');
      expect(Math.hypot(r.origin.x - want.origin.x, r.origin.y - want.origin.y), when).toBeLessThan(1);
    }
  });

  /** Two sections; a slot first in a row of the first, and an in-text slot first in the second. */
  const twoSections = () => {
    document.body.innerHTML = `${STYLE}<style>p{margin:0 0 12px}#row{display:flex;gap:20px}#s2 .slot{margin:0 0 12px}</style><main>
      <section id="s1"><p id="intro">Two boxes below are filled by another site, and what they show changes.</p>
      <div id="row"><div id="rowslot"><iframe style="width:300px;height:150px;border:0;display:block"></iframe></div><p id="side">Visitors today: 1204</p></div>
      <p id="last">After the boxes the article goes on, and the harbour towns kept their own time.</p></section>
      <section id="s2"><div class="slot" id="textslot"><iframe style="width:500px;height:90px;border:0;display:block"></iframe></div>
      <p id="q1">Railway companies needed one time for a whole line, so the stations set their clocks.</p>
      <p id="q2">The change was not welcome everywhere, and some towns kept two clocks on one tower.</p></section></main>`;
  };
  const corner = (sel: string) => {
    const r = $(sel).getBoundingClientRect();
    return { x: r.left + scrollX, y: r.top + scrollY };
  };

  test('content first in its column keeps the block before the column too, down to its words', () => {
    twoSections();
    const n = noteAt(box($('#textslot iframe'), 100, 20, 60, 30), chunks);
    const refs = n.anchor.refs!.map((f) => [document.querySelector(f.css), f.k]);
    // And the block after it in its column, which tells whether the content moved out of it.
    expect(refs).toEqual([
      [$('#s2'), 2],
      [$('#last'), 3],
      [$('#q1'), 5],
    ]);
  });

  test('an in-text slot first in its column put between the paragraphs before the column: the note goes with it', () => {
    twoSections();
    const n = noteAt(box($('#textslot iframe'), 100, 20, 60, 30), chunks);
    const was = at(n)!.origin;
    const f0 = corner('#textslot iframe');
    const s0 = corner('#s2');
    $('#last').after($('#textslot'));
    const f1 = corner('#textslot iframe');
    // The column's top moves down by the slot; the block before the column stays.
    expect(corner('#s2').y - s0.y).toBeGreaterThanOrEqual(90);
    const r = at(n)!;
    expect(r.method).toBe('refs');
    expect(r.origin.x - was.x).toBeCloseTo(f1.x - f0.x, 0);
    expect(r.origin.y - was.y).toBeCloseTo(f1.y - f0.y, 0);
  });

  test('a block comes between the block before the column and a slot first in it: the note stays with the column', () => {
    twoSections();
    const n = noteAt(box($('#rowslot iframe'), 100, 20, 60, 30), chunks);
    expect(n.anchor.refs!.map((f) => f.k)).toEqual([2, 3]);
    const was = at(n)!.origin;
    const c0 = corner('#row');
    $('#row').insertAdjacentHTML(
      'beforebegin',
      '<div style="height:81px">Before you begin: read the overview.</div>',
    );
    const c1 = corner('#row');
    expect(c1.y - c0.y).toBeCloseTo(81, 0);
    const r = at(n)!;
    expect(r.origin.y - was.y).toBeCloseTo(81, 0);
    // The same with the slot gone: the column places it.
    $('#rowslot').remove();
    expect(at(n)!.origin.y - was.y).toBeCloseTo(81, 0);
  });

  test('the slot moved and gone: the column places the note, never the block before it alone', () => {
    twoSections();
    const n = noteAt(box($('#textslot iframe'), 100, 20, 60, 30), chunks);
    const was = at(n)!.origin;
    const s0 = corner('#s2');
    $('#textslot').remove();
    $('#last').insertAdjacentHTML(
      'afterend',
      '<div style="height:90px;margin:0 0 12px">A notice of the site.</div>',
    );
    const s1 = corner('#s2');
    const r = at(n)!;
    expect(r.method).toBe('refs');
    expect(r.origin.y - was.y).toBeCloseTo(s1.y - s0.y, 0);
  });

  test('with its paragraph and its column gone, the note is not guessed', () => {
    const n = margin();
    $('main').remove();
    expect(at(n)).toBeNull();
  });

  test('numbers in a reference change, as a clock: it still counts', () => {
    article();
    $('main').insertAdjacentHTML(
      'beforeend',
      '<p id="t">Local time 09:41:07 in Boston</p><p id="u">Sunrise and sunset.</p>',
    );
    const n = noteAt(box($('#u'), -100, 0, 60, 24), chunks);
    const f = n.anchor.refs!.find((x) => document.querySelector(x.css)?.id === 't');
    expect(f).toBeDefined();
    $('#t').textContent = 'Local time 10:02:59 in Boston';
    expect(hashKey(fold($('#t').textContent ?? '').replace(/\d/g, '0'))).toBe(f!.h);
  });

  test('a note in an inner scrolling area keeps references in it only, and they place it there when its slot goes', () => {
    document.body.innerHTML = `${STYLE}<main><p>Above the box.</p><div id="pane" style="height:160px;overflow:auto"><p id="p0">The first line of the box.</p><div id="slot"><iframe style="width:300px;height:100px;border:0;display:block"></iframe></div><p>${'Scroll me. '.repeat(80)}</p></div></main>`;
    const n = noteAt(box($('#slot iframe'), 100, 30, 60, 20), chunks);
    expect(n.anchor.refs?.map((f) => document.querySelector(f.css))).toEqual([
      $('#p0'),
      $('#slot').nextElementSibling,
    ]);
    const was = at(n)!;
    $('#slot').remove();
    const r = at(n)!;
    expect(r.method).toBe('refs');
    expect(r.scroller).toBe($('#pane'));
    expect(Math.hypot(r.origin.x - was.origin.x, r.origin.y - was.origin.y)).toBeLessThan(1);
  });
});

describe('notes under words', () => {
  /** The top left corner of the first line box of the words w in el, document px. */
  const wordsAt = (el: Element, w: string) => {
    const t = el.firstChild!;
    const i = t.textContent!.indexOf(w);
    const r = document.createRange();
    r.setStart(t, i);
    r.setEnd(t, i + w.length);
    const q = r.getClientRects()[0]!;
    return { x: q.left + scrollX, y: q.top + scrollY };
  };

  test('a note under the last line of a paragraph keeps its place by those words when the column narrows or widens and the paragraph wraps again', () => {
    document.body.innerHTML = `${STYLE}<main style="width:900px"><p>Above the row.</p><div id="row" style="display:flex;gap:40px"><div id="box" style="width:300px;height:250px"></div><div id="side" style="flex:none;width:190px;font-size:14px"><p id="s">Sunrise and sunset times for every city are listed further down.</p></div></div><p>Below the row.</p></main>`;
    const last = 'down.';
    const w0 = wordsAt($('#s'), last);
    const s = $('#s').getBoundingClientRect();
    // Under the paragraph, a little to the left of its last line, over nothing.
    const n = noteAt({ x: s.left + scrollX - 54, y: s.bottom + scrollY + 10, w: 30, h: 30 }, chunks);
    const at = () => {
      dropModel(document);
      const c = ctx();
      const res = createResolver(c);
      useRefs(
        res,
        c,
        () => ({ notes: [] }),
        () => {},
        hashKey,
      );
      return res.resolve(n.anchor, n.frame)!;
    };
    const was = at().origin;
    for (const width of ['500px', '150px']) {
      $('#side').style.width = width;
      const w1 = wordsAt($('#s'), last);
      expect(w1.x === w0.x && w1.y === w0.y, `${width}: the words moved`).toBe(false);
      const r = at();
      expect(r, width).not.toBeNull();
      expect(r.origin.x - was.x, `${width}: across`).toBeCloseTo(w1.x - w0.x, 0);
      expect(r.origin.y - was.y, `${width}: down`).toBeCloseTo(w1.y - w0.y, 0);
    }
  });
  test('in a narrower window a note under the last line of a side column follows those words, also onto the paragraph after the row', async () => {
    document.body.innerHTML = `${STYLE}<main style="width:auto;max-width:560px;margin:20px"><p>Above the row.</p><div id="row" style="display:flex"><div id="box" style="flex:none;width:300px;height:110px"></div><div id="side" style="flex:1;min-width:120px;margin-left:30px;font-size:14px"><p id="s" style="margin:0">Sunrise and sunset times for every city of the world and its harbour towns are listed further down.</p></div></div><p id="after" style="font-size:20px;line-height:20px">${'Below the row the article goes on with more words. '.repeat(6)}</p></main>`;
    const last = 'down.';
    const s = $('#s').getBoundingClientRect();
    const ink = s.bottom + scrollY + 10 - wordsAt($('#s'), last).y;
    const n = noteAt({ x: s.left + scrollX - 54, y: s.bottom + scrollY + 10, w: 30, h: 30 }, chunks);
    expect([n.anchor.type, n.anchor.place, n.anchor.quote.exact.endsWith(last)]).toEqual([
      'text',
      'below',
      true,
    ]);
    const v = await watch(await seed([n]));
    await until(() => v.now().has(n.id), 'placed');
    // Its place is measured from the start of the words it is tied to.
    const q = n.anchor.quote.exact;
    const gap = () => {
      const p = v.now().get(n.id)!;
      const w = wordsAt($('#s'), q);
      return { x: p.origin.x - w.x, y: p.origin.y - w.y, docked: p.docked };
    };
    const g0 = gap();
    const w0 = wordsAt($('#s'), last);
    await page.viewport(490, 900);
    try {
      await until(() => wordsAt($('#s'), last).y > w0.y + 40, 'the words wrap lower');
      // Where its words put it now, the ink is on the paragraph after the row.
      const a = $('#after').getBoundingClientRect();
      const w = wordsAt($('#s'), last);
      expect(w.y + ink + 25).toBeGreaterThan(a.top + scrollY);
      await wait(300);
      const g = gap();
      expect([g.x - g0.x, g.y - g0.y, g.docked]).toEqual([expect.closeTo(0, 0), expect.closeTo(0, 0), false]);
    } finally {
      await page.viewport(1000, 900);
    }
  });

  test('in a window narrower than a row, a note under the last line of a side column past the right edge stays under those words', async () => {
    document.body.innerHTML = `${STYLE}<main style="width:auto;max-width:none;margin:20px"><p>Above the row.</p><div id="row" style="display:flex"><div id="box" style="flex:none;width:600px;height:110px"></div><div id="side" style="flex:1;min-width:220px;margin-left:30px;font-size:14px"><p id="s" style="margin:0">Sunrise and sunset times for every city of the world and its harbour towns are listed further down.</p></div></div><p>${'Below the row the article goes on with more words. '.repeat(6)}</p></main>`;
    const last = 'down.';
    const s = $('#s').getBoundingClientRect();
    const n = noteAt({ x: s.left + scrollX + 60, y: s.bottom + scrollY + 10, w: 30, h: 30 }, chunks);
    expect([n.anchor.type, n.anchor.place, n.anchor.quote.exact.endsWith(last)]).toEqual([
      'text',
      'below',
      true,
    ]);
    const v = await watch(await seed([n]));
    await until(() => v.now().has(n.id), 'placed');
    const q = n.anchor.quote.exact;
    const gap = () => {
      const p = v.now().get(n.id)!;
      const w = wordsAt($('#s'), q);
      return { x: p.origin.x - w.x, y: p.origin.y - w.y, docked: p.docked };
    };
    const g0 = gap();
    const w0 = wordsAt($('#s'), last);
    // The row keeps its width, so the side column and its words lie past the window's right edge,
    // as when the page is zoomed: a reader scrolls across to them.
    await page.viewport(700, 900);
    try {
      await until(() => wordsAt($('#s'), last).y > w0.y + 10, 'the words wrap lower');
      expect($('#s').getBoundingClientRect().right).toBeGreaterThan(document.documentElement.clientWidth);
      await wait(300);
      const g = gap();
      expect([g.x - g0.x, g.y - g0.y, g.docked]).toEqual([expect.closeTo(0, 0), expect.closeTo(0, 0), false]);
    } finally {
      await page.viewport(1000, 900);
    }
  });

  test('a note under words a script puts in and keeps changing keeps the block they are in, and is found in another layout when they changed', async () => {
    clockSite();
    const c = ctx();
    const boxed = chunks(c);
    put('slot', 'China: Weihe river floods');
    $('#slot .bar').textContent = 'Now playing: clip 7 part 1';
    await wait(0);
    const bar = $('#slot .bar').getBoundingClientRect();
    const n = noteAt({ x: bar.left + scrollX + 20, y: bar.bottom + scrollY + 8, w: 40, h: 16 }, () => boxed);
    expect(n.anchor).toMatchObject({ type: 'block', place: 'below' });
    expect(document.querySelector(n.anchor.path.css)).toBe($('#slot .bar'));
    $('#slot .bar').textContent = 'Now playing: clip 7 part 9';
    dropModel(document);
    const r = createResolver(ctx()).resolve(n.anchor, { ...n.frame, viewportW: n.frame.viewportW + 200 });
    expect(r?.el).toBe($('#slot .bar'));
  });
});
