/**
 * Notes across the edge of a fixed bar at the bottom of the screen that an ad fills late or never,
 * and notes beside an ad and a player under a row of clocks that tick: the layout of a clock site
 * on an iPad. A note never depends on whether or where an ad shows, and one note has one stable
 * place (docs/ANCHORING.md, "References").
 *
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { closeAll, openViewer, until, wait } from '../app/testkit';
import { hashKey } from '../hash';
import type { memoryKV } from '../store/memory';
import type { Note, Placed } from '../types';
import { useBox } from './box';
import { useLive } from './live';
import { useRefs } from './refs';
import { createResolver } from './resolve';
import { dropModel } from './text';
import { $, box, chunks, ctx, noteAt, STYLE, seed } from './written.testkit';

beforeAll(async () => {
  await page.viewport(820, 1000);
});
afterAll(async () => {
  await page.viewport(414, 896);
});
let timers: ReturnType<typeof setTimeout>[] = [];
afterEach(() => {
  closeAll();
  for (const t of timers) clearTimeout(t);
  timers = [];
  document.body.innerHTML = '';
  dropModel(document);
  scrollTo(0, 0);
});

/** An ad of another origin: a frame of a set size. */
const AD = (w: number, h: number) =>
  `<iframe title="Advertisement" style="border:0;display:block;width:${w}px;height:${h}px;background:#e0783a"></iframe>`;
/** A player a script builds: a video and its bar. */
const PLAYER =
  '<div class="pl" style="position:relative;width:400px"><video style="width:400px;height:225px;display:block;background:#5a7a3a"></video><div class="ui" style="position:absolute;left:0;top:0;color:#fff">0:02 / 0:15</div></div>';

let ticks = 0;
/**
 * The sticky ad at the bottom of the screen, as the real site has it. The page has a fixed bar
 * across the bottom, centred, with a wrapper that holds a close column 38 px wide and no height:
 * 38 by 0 at the middle of the bottom edge. The ad's script puts the ad's frame before that column
 * later: 766 by 90 in all. The placing log of the real site shows these states: a box 38 wide and
 * 0 high at the middle of the bottom edge, then the 728 by 90 frame and the 766 by 90 wrapper.
 */
const BOTTOM =
  '<div id="bottom" style="position:fixed;left:0;right:0;bottom:0;z-index:5;display:flex;justify-content:center"><div id="sticky" style="display:flex;background:#fff"><div class="close" style="width:38px"></div></div></div>';
const fillSticky = () => document.getElementById('sticky')?.insertAdjacentHTML('afterbegin', AD(728, 90));
const later = (ms: number, fn: () => void) => timers.push(setTimeout(fn, ms));
/** The bar and its ad, added by the ad's script. */
const addBar = () => {
  document.body.insertAdjacentHTML('beforeend', BOTTOM);
  fillSticky();
};

/**
 * The clock site. The still ad, the player and the sticky ad come in later or never: the sticky
 * ad as a whole, added at the end of the body by its script, as on the real site. The clocks tick
 * every 200 ms, as the real site's do every second, so the page makes passes while nothing moves.
 */
function clockSite(o: { ad?: boolean; player?: boolean; sticky?: boolean; bar?: boolean } = {}) {
  document.body.innerHTML = `${STYLE}<style>
      body{font:17px/1.35 Arial,sans-serif;padding:18px 40px 0}main{width:auto;margin:0}
      #clock{font:700 120px/1 Arial,sans-serif;text-align:center;margin:14px 0}
      .cities{display:flex;gap:10px;justify-content:flex-end}.cities div{background:#eee;padding:4px 14px;width:106px}
      .row{display:flex;justify-content:space-between;height:280px;margin:14px -40px 0}#player{width:400px}
      .free{height:110px}footer{background:#333;color:#ccc;height:400px;margin:0 -40px;padding:12px 40px}
    </style><main>
    <h1 id="top">Your time is exact!</h1>
    <p id="diff">The difference from the clock here was +0.019 seconds.</p>
    <div id="clock">09:19:02</div>
    <div class="cities"><div>London <span>02:19pm</span></div><div>Paris <span>03:19pm</span></div><div>Tokyo <span id="tok">11:19pm</span></div></div>
    <div class="row"><div id="slot"></div><div id="player"></div></div>
    <div class="free"></div>
    <footer>Popular time zones and the time in each of them now.</footer>
    </main>${o.bar === false ? '' : BOTTOM}`;
  if (o.ad) $('#slot').innerHTML = AD(300, 250);
  if (o.player) $('#player').innerHTML = PLAYER;
  if (o.sticky) fillSticky();
  const tick = () => {
    if (!document.contains($('#clock'))) return;
    ticks++;
    // Short rounds, so the digits a note was written over come back within a test: every 5 s on
    // the big clock and every 4 s on the city clock.
    $('#clock').textContent = `09:19:${String(ticks % 25).padStart(2, '0')}`;
    $('#tok').textContent = `11:${String(19 + (ticks % 20)).padStart(2, '0')}pm`;
    timers.push(setTimeout(tick, 200));
  };
  timers.push(setTimeout(tick, 200));
}
/** The page as written: every ad and the player in. */
const written = () => clockSite({ ad: true, player: true, sticky: true });

/**
 * Opens a viewer and records every pass: what placed each note, where, and the tray. `t` is the
 * time of the pass from the viewer's start.
 */
async function watch(kv: ReturnType<typeof memoryKV>) {
  const t0 = performance.now();
  const passes: { t: number; placed: Map<string, Placed>; tray: Set<string> }[] = [];
  const rig = await openViewer(kv, {
    hooks: {
      onPass(placed, _hidden, tray: readonly Note[]) {
        passes.push({
          t: performance.now() - t0,
          placed: new Map(placed.map((p) => [p.id, p])),
          tray: new Set(tray.map((n) => n.id)),
        });
      },
    },
  });
  const first = (id: string) => passes.find((p) => p.placed.has(id))?.t;
  const firstTray = (id: string) => passes.find((p) => p.tray.has(id))?.t;
  /** How often the step that places a note changes from one pass to the next, in passes after `from` ms. */
  const changes = (id: string, from = 0) => {
    let n = 0;
    let last: string | undefined;
    for (const p of passes) {
      const m = p.placed.get(id)?.method;
      if (p.t < from || !m) continue;
      if (last && m !== last) n++;
      last = m;
    }
    return n;
  };
  const steps = (id: string) =>
    [...new Set(passes.map((p) => p.placed.get(id)?.method ?? (p.tray.has(id) ? 'tray' : '-')))].join('+');
  return { rig, passes, first, firstTray, changes, steps, now: () => passes.at(-1)?.placed ?? new Map() };
}

/** The box of the big clock's text, not of its block, which is as wide as the page. */
const clockText = (): DOMRect => {
  const r = document.createRange();
  r.selectNodeContents($('#clock'));
  return r.getBoundingClientRect();
};
/** A circle's box round a rect of the screen, in document space. */
const round = (r: DOMRect, dx: number, dy: number) => ({
  x: r.left + scrollX - dx,
  y: r.top + scrollY - dy,
  w: r.width + 2 * dx,
  h: r.height + 2 * dy,
});

/** The notes the owner writes, on the page as written. */
function strokes() {
  written();
  const st = $('#sticky iframe').getBoundingClientRect();
  const v = $('#player video').getBoundingClientRect();
  const a = $('#slot iframe').getBoundingClientRect();
  return {
    // Across the top edge of the sticky ad, left of where the bar of tools would be.
    sticky: noteAt({ x: st.left + scrollX + 60, y: st.top + scrollY - 40, w: 60, h: 80 }, chunks),
    // A loop below the player, on free page.
    loop: noteAt({ x: v.left + scrollX + 150, y: v.bottom + scrollY + 22, w: 100, h: 36 }, chunks),
    // Across the still ad's right edge.
    ad: noteAt({ x: a.right + scrollX - 50, y: a.top + scrollY + 105, w: 100, h: 40 }, chunks),
    // A circle round the big clock, whose digits tick, and one round a city clock.
    clock: noteAt(round(clockText(), 14, 10), chunks),
    city: noteAt(round($('#tok').getBoundingClientRect(), 8, 6), chunks),
    // On the page's own words, shown with the page: the measure of "at once".
    words: noteAt(box($('#diff'), 40, 2, 120, 18)),
  };
}

describe('a note across the edge of a sticky bar at the bottom of the screen', () => {
  // The note is written over the bar's ad: describe gives a media anchor on the frame, and no
  // element in the bar's own flow is the page's own (the frame is a box, its wrapper and the bar
  // are mostly that frame). It keeps the screen edge the bar is pinned to (refs.ts, `k` 4), which
  // is always there. Before, it had no references: the tray while the bar was late or never came,
  // and the empty bar, 0 high, placed it about 40 px off when its ad never came.
  test('is shown with the page, at its place by the screen edge the bar is pinned to, whether its ad comes late or never, and never goes to the tray', async () => {
    const n = strokes();
    const kv = await seed([n.sticky, n.words]);
    written();
    let w = await watch(kv);
    await until(() => w.now().has(n.sticky.id), 'placed as written');
    // Where the note was written, from the bottom of the screen: the bar is pinned there.
    const want = w.now().get(n.sticky.id)!.origin;
    const bottom = innerHeight - want.y;
    const seen: Record<string, unknown>[] = [];
    for (const [name, make] of [
      ['present', written],
      [
        'ad late',
        () => {
          clockSite({ ad: true, player: true });
          later(1500, fillSticky);
        },
      ],
      ['ad never', () => clockSite({ ad: true, player: true })],
      [
        'bar late',
        () => {
          clockSite({ ad: true, player: true, bar: false });
          later(1500, addBar);
        },
      ],
      ['bar never', () => clockSite({ ad: true, player: true, bar: false })],
    ] as [string, () => void][]) {
      closeAll();
      make();
      w = await watch(kv);
      await until(() => w.first(n.words.id) !== undefined, `${name}: the page note`);
      await wait(2500);
      const p = w.now().get(n.sticky.id);
      seen.push({
        name,
        // In the same pass as the note on the page's words, or before it.
        withPage: (w.first(n.sticky.id) ?? 1e9) <= w.first(n.words.id)!,
        tray: w.firstTray(n.sticky.id) !== undefined,
        // Its place by the screen's bottom edge, as written, within 2 px.
        atEdge: !!p && Math.abs(innerHeight - p.origin.y - bottom) <= 2 && Math.abs(p.origin.x - want.x) <= 2,
        steps: w.steps(n.sticky.id),
      });
    }
    expect(
      seen.map(({ steps: _s, ...r }) => r),
      JSON.stringify(seen),
    ).toEqual(
      ['present', 'ad late', 'ad never', 'bar late', 'bar never'].map((name) => ({
        name,
        withPage: true,
        tray: false,
        atEdge: true,
      })),
    );
  }, 40_000);
});

describe('one note has one stable place', () => {
  // The notes round the ticking clocks were placed by the path rung in one pass and by the live
  // text step in the next, and back, while nothing moved: the quick path rung needs the quote's
  // exact digits, so it answered only in a pass in which the clock showed what it showed when the
  // note was written. An anchor known to be live is left to the live text step (resolve.ts quick).
  // On the simulator's clock page (apple/sim/pages/clockads.html) a note written across a 300 by
  // 250 ad's edge changed between the references and the box step many times in one long load that
  // served a 336 by 280 ad: the variant with an ad of another size.
  test('once the page is at rest, the step that places each note does not change from pass to pass', async () => {
    const n = strokes();
    const kv = await seed([n.sticky, n.loop, n.ad, n.clock, n.city, n.words]);
    const seen: Record<string, unknown>[] = [];
    for (const [name, make] of [
      ['present', written],
      [
        'late',
        () => {
          clockSite();
          later(400, () => ($('#slot').innerHTML = AD(300, 250)));
          later(900, () => ($('#player').innerHTML = PLAYER));
          later(1500, fillSticky);
        },
      ],
      ['never', () => clockSite()],
      [
        'ad of another size',
        () => {
          clockSite({ player: true, sticky: true });
          $('#slot').innerHTML = AD(336, 280);
        },
      ],
    ] as [string, () => void][]) {
      closeAll();
      make();
      const w = await watch(kv);
      await until(() => w.first(n.words.id) !== undefined, `${name}: the page note`);
      // At rest from 2 s on: every late part is in. The clocks go on ticking for 8 s more.
      await wait(10_000);
      const from = 2000;
      const rest = w.passes.filter((p) => p.t >= from).length;
      seen.push({
        name,
        rest: rest > 3,
        sticky: w.changes(n.sticky.id, from),
        loop: w.changes(n.loop.id, from),
        ad: w.changes(n.ad.id, from),
        clock: w.changes(n.clock.id, from),
        city: w.changes(n.city.id, from),
        steps: `sticky ${w.steps(n.sticky.id)}, loop ${w.steps(n.loop.id)}, ad ${w.steps(n.ad.id)}, clock ${w.steps(n.clock.id)}, city ${w.steps(n.city.id)}; ${rest} passes at rest`,
      });
    }
    expect(
      seen.map(({ steps: _s, ...r }) => r),
      JSON.stringify(seen),
    ).toEqual(
      ['present', 'late', 'never', 'ad of another size'].map((name) => ({
        name,
        rest: true,
        sticky: 0,
        loop: 0,
        ad: 0,
        clock: 0,
        city: 0,
      })),
    );
  }, 90_000);
});

/** The anchor's references of the screen edge kind. */
const edges = (n: Note) => n.anchor.refs?.filter((f) => f.k === 4) ?? [];
/** Where a placed note is on the screen. */
const onScreen = (p: Placed) => ({
  x: Math.round(p.origin.x - scrollX),
  y: Math.round(p.origin.y - scrollY),
});

describe('notes on bars pinned to the screen', () => {
  // A bar at the top, pinned by its left side: the note keeps the top left corner of the screen.
  const top = (bar: boolean, ad = true) => {
    document.body.innerHTML = `${STYLE}<main><h1>A page with a bar on top</h1>${'<p>Words of the page, one paragraph after another, long enough to scroll.</p>'.repeat(40)}</main>${
      bar
        ? `<div id="bar" style="position:fixed;top:0;left:12px;z-index:5"><div id="w">${ad ? AD(468, 60) : ''}</div></div>`
        : ''
    }`;
  };
  test('a note across the bottom edge of a bar at the top keeps its place by the top edge, also scrolled, the bar late or never', async () => {
    top(true);
    const f = $('#bar iframe').getBoundingClientRect();
    const n = noteAt({ x: f.left + scrollX + 200, y: f.bottom + scrollY - 30, w: 60, h: 60 }, chunks);
    expect(edges(n).map((g) => g.e)).toEqual(['tl']);
    const words = noteAt(box($('main p'), 40, 2, 120, 18));
    const kv = await seed([n, words]);
    const at: Record<string, unknown> = {};
    for (const [name, make] of [
      ['present', () => top(true)],
      ['ad never', () => top(true, false)],
      ['bar never', () => top(false)],
      [
        'bar late',
        () => {
          top(false);
          later(800, () => top(true));
        },
      ],
    ] as [string, () => void][]) {
      closeAll();
      make();
      const w = await watch(kv);
      await w.rig.cmd();
      await until(() => w.first(words.id) !== undefined, `${name}: the page note`);
      await wait(1200);
      const a = onScreen(w.now().get(n.id)!);
      // Scrolled, the note is placed again where it is on the screen, as pinned notes are.
      scrollTo(0, 400);
      await until(() => w.rig.placed(n.id)!.origin.y > 300, `${name}: placed again, scrolled`);
      at[name] = {
        a,
        scrolled: onScreen(w.rig.placed(n.id)!),
        withPage: w.first(n.id)! <= w.first(words.id)!,
      };
      scrollTo(0, 0);
      await wait(100);
    }
    // Written, the note's origin is the frame's top left corner.
    const want = { x: Math.round(f.left), y: Math.round(f.top) };
    for (const v of Object.values(at))
      expect(v, JSON.stringify(at)).toEqual({ a: want, scrolled: want, withPage: true });
  }, 30_000);

  test('a note by the screen edge goes with that edge when the screen changes size or turns', async () => {
    const n = strokes();
    expect(edges(n.sticky).map((g) => g.e)).toEqual(['bc']);
    const kv = await seed([n.sticky]);
    clockSite({ ad: true, player: true });
    const w = await watch(kv);
    await until(() => w.now().has(n.sticky.id), 'placed');
    const from = (p: Placed) => ({
      x: Math.round(p.origin.x - scrollX - document.documentElement.clientWidth / 2),
      y: Math.round(document.documentElement.clientHeight - (p.origin.y - scrollY)),
    });
    const a = from(w.now().get(n.sticky.id)!);
    // Narrower and shorter, then turned: the bar stays centred at the bottom, and so does the note.
    const out = [];
    for (const [vw, vh] of [
      [700, 800],
      [1000, 700],
    ]) {
      const before = w.passes.length;
      await page.viewport(vw!, vh!);
      await until(
        () => w.passes.length > before && Math.abs(from(w.now().get(n.sticky.id)!).y - a.y) <= 2,
        `${vw}`,
      );
      out.push(from(w.now().get(n.sticky.id)!));
    }
    await page.viewport(820, 1000);
    expect(out).toEqual([a, a]);
  }, 30_000);

  test('a note on a bar of the page own with a label goes with its screen edge in another layout, not with the bar', async () => {
    // The bar is the page's own (its label has words), so it is the note's column: measured in the
    // layout written in, it says nothing in another, where the slot it holds is centred elsewhere.
    const lab = () => {
      document.body.innerHTML = `${STYLE}<main>${'<p>Words of the page.</p>'.repeat(30)}</main><div id="bar" style="position:fixed;left:0;right:0;bottom:0;height:100px;display:flex;justify-content:center;align-items:center"><span style="position:absolute;left:10px;top:4px">Advertisement</span><div id="se" style="width:500px;height:90px"></div></div>`;
      $('#se').innerHTML = AD(500, 90);
    };
    lab();
    const f = $('#se iframe').getBoundingClientRect();
    const n = noteAt({ x: f.left + scrollX + 120, y: f.top + scrollY + 30, w: 60, h: 30 }, chunks);
    expect(n.anchor.refs!.map((g) => g.k)).toEqual([2, 4]);
    const kv = await seed([n]);
    lab();
    const w = await watch(kv);
    await until(() => w.now().has(n.id), 'placed');
    const from = (p: Placed) => Math.round(p.origin.x - scrollX - $('#se').getBoundingClientRect().left);
    const a = from(w.now().get(n.id)!);
    const before = w.passes.length;
    await page.viewport(700, 1000);
    await until(() => w.passes.length > before, 'placed again');
    await wait(300);
    const b = from(w.now().get(n.id)!);
    await page.viewport(820, 1000);
    expect(b).toBe(a);
  }, 30_000);

  test('a note on a sticky element, pinned only once the page scrolls past it, keeps its place in its flow, not by the screen', () => {
    // What it is when written decides: a sticky element is in the flow of its container until the
    // page scrolls past it, and stays in that container, so the screen edge is not always its place.
    document.body.innerHTML = `${STYLE}<main><h1>Title</h1><p id="p">Words before the sticky box.</p><div id="side" style="position:sticky;top:0"><p>The sticky box's own words.</p><div id="w">${AD(300, 100)}</div></div>${'<p>More words.</p>'.repeat(30)}</main>`;
    const n = noteAt(box($('#w iframe'), 200, 20, 60, 40), chunks);
    expect([n.anchor.type, edges(n).length, n.anchor.refs?.map((f) => f.k)]).toEqual(['media', 0, [1, 2, 5]]);
  });

  test('a stroke half over a fixed bar and half over the page goes with what its anchor is on', () => {
    // Its anchor says what the note is on, as for every note: on the bar's ad, the screen edge;
    // on the page's words, the page, and it scrolls with them.
    document.body.innerHTML = `${STYLE}<main>${'<p>Words of the page, one paragraph after another.</p>'.repeat(30)}</main>${BOTTOM}`;
    fillSticky();
    const f = $('#sticky iframe').getBoundingClientRect();
    const onBar = noteAt({ x: f.left + scrollX + 100, y: f.top + scrollY - 20, w: 60, h: 60 }, chunks);
    const words = [...document.querySelectorAll('main p')].find((p) => {
      const r = p.getBoundingClientRect();
      return r.bottom < f.top - 10 && r.bottom > f.top - 60;
    })!;
    const r = words.getBoundingClientRect();
    const onPage = noteAt(
      { x: r.left + scrollX + 20, y: r.top + scrollY - 4, w: 200, h: f.top - r.top + 14 },
      chunks,
    );
    expect([onBar.anchor.type, edges(onBar).length]).toEqual(['media', 1]);
    expect([onPage.anchor.type, edges(onPage).length]).toEqual(['text', 0]);
  });
});

describe('the quick rung and the full ladder', () => {
  // The quick rung places notes before the page's text is built, the full ladder after. On a slow
  // device a page that ticks has its text dropped at every tick, so passes take turns between the
  // two. When they decided differently, a note's step changed at every tick: on the simulator a
  // note across an ad's edge changed between the box step and the references 1958 times in one
  // load that served an ad of another size, as the box step's scale (the ad's size over the size
  // written) counted as another layout, where the box placed it, while the quick rung, which has
  // no box step, gave it to the references. The size of content that is not the page's own is
  // not the layout.
  test('place every note by the same step at the same place, whatever ad comes', async () => {
    const n = strokes();
    const notes = [n.sticky, n.loop, n.ad, n.clock, n.city];
    const seen: Record<string, string[]> = {};
    for (const [name, ad, row] of [
      ['as written', [300, 250]],
      ['ad of another size', [336, 280]],
      ['ad of another shape', [320, 100]],
      ['ad never', null],
      // The row round the slot as wide as what it holds: the page's own part round the ad is not
      // as wide as when written, so the box step finds the ad's frame itself.
      ['ad of another size, row as wide as it holds', [336, 280], 'inline-flex'],
    ] as [string, number[] | null, string?][]) {
      clockSite({ player: true, sticky: true });
      if (row) $('.row').style.display = row;
      const c = ctx();
      const res = createResolver(c);
      useLive(
        res,
        c,
        () => ({ notes }) as never,
        () => {},
      );
      useBox(res, c);
      useRefs(
        res,
        c,
        () => ({ notes }),
        () => {},
        hashKey,
      );
      // The ad comes after the page was first seen.
      if (ad) $('#slot').innerHTML = AD(ad[0]!, ad[1]!);
      await wait(50);
      seen[name] = notes.map((m) => {
        dropModel(document);
        const a = res.quick!(m.anchor, m.frame);
        const b = res.resolve(m.anchor, m.frame);
        const at = (r: typeof b | undefined) =>
          r && `${r.method} ${Math.round(r.origin.x)},${Math.round(r.origin.y)}`;
        return a === undefined || at(a) === at(b) ? 'same' : `${at(a)} / ${at(b)}`;
      });
    }
    for (const v of Object.values(seen)) expect(v, JSON.stringify(seen)).toEqual(notes.map(() => 'same'));
  });

  test('place a note on a bar with words of the page own by the same step, also one written before screen edges', async () => {
    // A bar whose wrapper holds a close button with words is the page's own: the note's column
    // is that wrapper. The note's record is from before screen edges were kept. The full ladder
    // let the box step's place on the bar stand, as it is pinned; the quick rung gave the note to
    // the references: on the real site the note changed between the two at each tick of a clock.
    const bar = () => {
      document.body.innerHTML = `${STYLE}<main>${'<p>Words of the page, one paragraph after another.</p>'.repeat(30)}</main><div style="position:fixed;left:0;right:0;bottom:0;display:flex;justify-content:center"><div id="sticky" style="display:flex;background:#fff"><div style="width:200px">Close this box</div></div></div>`;
    };
    const ad = () => $('#sticky').insertAdjacentHTML('afterbegin', AD(300, 90));
    bar();
    ad();
    const f = $('#sticky iframe').getBoundingClientRect();
    const n = noteAt({ x: f.left + scrollX + 100, y: f.top + scrollY - 20, w: 60, h: 60 }, chunks);
    const a = { ...n.anchor, refs: n.anchor.refs!.filter((g) => g.k !== 4) };
    expect(a.refs.map((g) => g.k)).toEqual([2]);
    bar();
    const c = ctx();
    const res = createResolver(c);
    useBox(res, c);
    useRefs(
      res,
      c,
      () => ({ notes: [] }),
      () => {},
      hashKey,
    );
    ad();
    await wait(50);
    dropModel(document);
    const q = res.quick!(a, n.frame);
    const full = res.resolve(a, n.frame);
    expect([q?.method, q?.origin]).toEqual([full?.method, full?.origin]);
    expect(full?.method).toBe('refs');
  });
});
