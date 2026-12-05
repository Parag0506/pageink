/**
 * Notes across the edge of a fixed bar at the bottom of the screen that an ad fills late or never,
 * and notes beside an ad and a player under a row of clocks that tick: the layout of a clock site
 * on an iPad. A note never depends on whether or where an ad shows, and one note has one stable
 * place (docs/ANCHORING.md, "References").
 *
 * Known faults, kept as tests (test.fails) until they are fixed. Each says what it sees today.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { closeAll, openViewer, until, wait } from '../app/testkit';
import type { memoryKV } from '../store/memory';
import type { Note, Placed } from '../types';
import { dropModel } from './text';
import { $, box, chunks, noteAt, STYLE, seed } from './written.testkit';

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
  // Known fault. What each engine shows today:
  // - The note has no references. It is written over the bar's ad (describe: a media anchor on the
  //   frame, with a box of three levels up to the bar), and refs.ts pick() finds no element in the
  //   bar's own flow that is the page's own: the frame is a box, its wrapper and the bar are mostly
  //   that frame (refs.ts mine()). Nothing outside the bar is offered, as the bar is a flow of its
  //   own. The screen edge the bar is pinned to is never used.
  // - Bar late and bar never: before the bar is in the page no step finds anything, and the placer
  //   sends the note to the tray in the first pass that decides it, not with the page. On the real
  //   site the placing log shows the same: "tray, no rung found it" at 318 to 597 ms.
  // - Ad never: the box step (box.ts boxStep, place()) finds the empty bar, 0 high, and places the
  //   note by it, about 40 px off the place written.
  test.fails('is shown with the page, at its place by the screen edge the bar is pinned to, whether its ad comes late or never, and never goes to the tray', async () => {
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
  // Known fault. What each engine shows today: the notes round the ticking clocks are placed by
  // the path rung in one pass and by the live text step in the next, and back, while nothing moves.
  // live.ts liveStep() runs the ladder first for an anchor not yet marked live. The ladder's path
  // rung (resolve.ts findQuoted) needs the quote's exact digits, so it answers only in a pass in
  // which the clock shows what it showed when the note was written. In the other passes the ladder
  // finds nothing and the live step places the note by its node or by its masked words. The place
  // is about the same; the step and what holds the note change with the clock's digits. On the real
  // site the log shows the same kind of turns between the references and the live text step for a
  // loop below the player, and between the box step and the references for a note over the sticky
  // ad. On the simulator's clock page (apple/sim/pages/clockads.html) a note written across a 300
  // by 250 ad's edge changed between the references and the box step 1958 times in one long load
  // that served a 336 by 280 ad. Those turns are not reproduced here: the variant with an ad of
  // another size stays on the references.
  test.fails('once the page is at rest, the step that places each note does not change from pass to pass', async () => {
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
