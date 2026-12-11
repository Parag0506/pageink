/**
 * Notes on what stays on the screen while the page scrolls: a bar fixed to an edge, the screen
 * edge such a bar is pinned to, and a sticky element. Mobile Safari scrolls the page ahead of its
 * scripts, so a note placed again by a script on each scroll trails its bar there by the distance
 * scrolled. Such a note is drawn in a part of the layer the browser keeps with the bar: a surface
 * fixed to the same edge, or one sticky as the element is (docs/ANCHORING.md, "Bars that stay").
 * Desktop engines run the scripts in time, so these tests prove the structure: the part the note is
 * in, its place in every frame, and no write to the note while the page scrolls.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { chunks, noteAt, seed } from '../anchor/written.testkit';
import { closeAll, drawn, line, openViewer, type Rig, settle, stroke, until, wait } from '../app/testkit';
import { inkBox } from '../render/geom';
import { frame } from '../testkit';

beforeAll(async () => {
  await page.viewport(820, 1000);
});
afterAll(async () => {
  await page.viewport(414, 896);
});
afterEach(() => {
  closeAll();
  document.body.innerHTML = '';
  scrollTo(0, 0);
});

/** An ad: a box of another origin's kind, which pointer events reach the page over. */
const AD = (id: string, w: number, h: number) =>
  `<video id="${id}" style="display:block;width:${w}px;height:${h}px;background:#e0783a"></video>`;
const WORDS = '<p>Words of the page, one paragraph after another, long enough to scroll a good way.</p>';
const STYLE =
  '<style>body{margin:0;font:16px/1.5 Arial,sans-serif}main{width:600px;margin:20px 120px}</style>';
const $ = (s: string) => document.querySelector(s) as HTMLElement;

/** A long page and a bar fixed with the given style, holding an ad. */
function barPage(bar: string, ad = AD('ad', 300, 90)) {
  document.body.innerHTML = `${STYLE}<main>${WORDS.repeat(80)}</main><div id="bar" style="position:fixed;z-index:5;${bar}">${ad}</div>`;
}

/** Draw on, the chunks in, and a stroke through client points; the note it made. */
async function write(rig: Rig, pts: [number, number][], after?: number) {
  const c = await rig.cmd();
  c.setDraw(true);
  await settle();
  await stroke(pts, 'pen', 0, after === undefined ? {} : { after });
  await settle();
  return rig.notes().at(-1)!;
}

/**
 * The surface a note's groups are in, and the element the browser keeps on the screen: for an edge,
 * the fixed box the surface hangs from (its edge) and where across it the surface hangs.
 */
function partOf(rig: Rig, id: string) {
  const g = rig.v!.layer.root.querySelector(`g[data-note="${id}"]`) as SVGGElement;
  const svg = g.ownerSVGElement!;
  const st = getComputedStyle(svg);
  const up = svg.parentElement && getComputedStyle(svg.parentElement);
  const box = up?.position === 'fixed' ? up : st;
  return {
    position: up?.position === 'sticky' || up?.position === 'fixed' ? up.position : st.position,
    top: box.top,
    bottom: box.bottom,
    left: st.left,
    right: st.right,
  };
}

/** Counts the layer's writes to a note's own groups from now. */
function writes(rig: Rig, id: string) {
  let n = 0;
  const sel = `[data-note="${id}"]`;
  const hit = (x: Node) => (x.nodeType === 1 ? (x as Element) : x.parentElement)?.closest(sel);
  const mo = new MutationObserver((ms) => {
    for (const m of ms) if (hit(m.target) || [...m.addedNodes, ...m.removedNodes].some((x) => hit(x))) n++;
  });
  mo.observe(rig.v!.layer.root, { subtree: true, attributes: true, childList: true, characterData: true });
  return () => {
    for (const m of mo.takeRecords()) if (hit(m.target)) n++;
    mo.disconnect();
    return n;
  };
}

/** Where a note's ink is from an element, on the screen, in CSS px. */
function from(rig: Rig, id: string, el: Element) {
  const d = drawn(rig, id)!;
  const r = el.getBoundingClientRect();
  return {
    x: Math.round(d.x - scrollX - r.left),
    y: Math.round(d.y - scrollY - r.top),
    w: Math.round(d.w),
    h: Math.round(d.h),
  };
}

/** Scrolls the page to y in steps, one per frame, and returns where the note was from el in each. */
async function scrollAlong(rig: Rig, id: string, el: Element, to: number, steps = 12) {
  const seen: { x: number; y: number }[] = [];
  const y0 = scrollY;
  for (let i = 1; i <= steps; i++) {
    scrollTo(0, y0 + ((to - y0) * i) / steps);
    await frame();
    const f = from(rig, id, el);
    seen.push({ x: f.x, y: f.y });
  }
  return seen;
}

describe('a note on a bar fixed to the bottom of the screen', () => {
  test('is drawn in a part fixed to the bottom edge, stays on the bar in every frame of a scroll, and the scroll writes nothing to it', async () => {
    barPage('left:0;right:0;bottom:0;display:flex;justify-content:center');
    const rig = await openViewer();
    const a = $('#ad').getBoundingClientRect();
    // Across the top edge of the ad, a little onto the page above it: the owner's kind of stroke.
    const n = await write(rig, line([a.left + 100, a.top - 20], [a.left + 160, a.top + 60]));
    expect(n.anchor.refs?.find((f) => f.k === 4)?.e).toBe('bc');
    expect(partOf(rig, n.id)).toMatchObject({ position: 'fixed', bottom: '0px', left: '410px' });
    const at = from(rig, n.id, $('#ad'));
    const done = writes(rig, n.id);
    const seen = await scrollAlong(rig, n.id, $('#ad'), 600);
    await wait(300);
    await settle();
    expect(seen).toEqual(seen.map(() => ({ x: at.x, y: at.y })));
    expect(done()).toBe(0);
    expect(from(rig, n.id, $('#ad'))).toEqual(at);
  });

  test('with a stroke joined to it, the joined note stays on the bar as the page scrolls', async () => {
    // A stroke joined to a note placed by a screen edge was drawn from the writer's pose, kept
    // against the note's element: the root, which does not move with the bar. In the fixed surface
    // the note then went up with the page by the distance scrolled, until the page was loaded again.
    barPage('left:0;right:0;bottom:0;display:flex;justify-content:center');
    const rig = await openViewer();
    const a = $('#ad').getBoundingClientRect();
    const n = await write(rig, line([a.left + 100, a.top - 20], [a.left + 160, a.top + 60]));
    const m = await write(rig, line([a.left + 170, a.top + 10], [a.left + 220, a.top + 70]), 40);
    expect(m.id).toBe(n.id);
    expect(m.strokes).toHaveLength(2);
    const at = from(rig, n.id, $('#ad'));
    const seen = await scrollAlong(rig, n.id, $('#ad'), 400);
    await wait(300);
    await settle();
    expect(seen).toEqual(seen.map(() => ({ x: at.x, y: at.y })));
    expect(from(rig, n.id, $('#ad'))).toEqual(at);
  });

  test('keeps its place by the edge when the bar grows, when its ad is swapped and when the bar comes back late', async () => {
    barPage('left:0;right:0;bottom:0;display:flex;justify-content:center');
    const rig = await openViewer();
    const a = $('#ad').getBoundingClientRect();
    const n = await write(rig, line([a.left + 100, a.top + 10], [a.left + 160, a.top + 70]));
    const bottom = () => Math.round(innerHeight - (drawn(rig, n.id)!.y - scrollY));
    const b0 = bottom();
    scrollTo(0, 300);
    await settle();
    const seen: Record<string, number> = {};
    // Taller: the bar's top goes up, its bottom stays on the edge, and so does the note.
    $('#ad').style.height = '120px';
    await settle();
    seen.taller = bottom();
    $('#bar').innerHTML = AD('ad2', 300, 90);
    await settle();
    seen.swapped = bottom();
    $('#bar').remove();
    await settle();
    seen.closed = bottom();
    document.body.insertAdjacentHTML(
      'beforeend',
      `<div id="bar" style="position:fixed;z-index:5;left:0;right:0;bottom:0;display:flex;justify-content:center">${AD('ad3', 300, 90)}</div>`,
    );
    await settle();
    seen.back = bottom();
    expect(seen).toEqual({ taller: b0, swapped: b0, closed: b0, back: b0 });
    expect(partOf(rig, n.id).position).toBe('fixed');
  });
});

describe('notes on bars fixed to other edges', () => {
  for (const [name, bar, part] of [
    ['the bottom left', 'left:12px;bottom:0', { bottom: '0px', left: '0px' }],
    ['the bottom right', 'right:12px;bottom:0', { bottom: '0px', right: '0px' }],
    [
      'the top middle',
      'left:0;right:0;top:0;display:flex;justify-content:center',
      { top: '0px', left: '410px' },
    ],
    ['the left side, half way down', 'left:0;top:40%', { top: '0px', left: '0px' }],
  ] as [string, string, Record<string, string>][])
    test(`a note on a bar at ${name} is drawn in the part fixed to that edge and stays on the bar`, async () => {
      barPage(bar);
      const rig = await openViewer();
      const a = $('#ad').getBoundingClientRect();
      const n = await write(rig, line([a.left + 100, a.top + 10], [a.left + 160, a.top + 70]));
      expect(partOf(rig, n.id)).toMatchObject({ position: 'fixed', ...part });
      const at = from(rig, n.id, $('#ad'));
      const done = writes(rig, n.id);
      const seen = await scrollAlong(rig, n.id, $('#ad'), 500);
      await wait(300);
      await settle();
      expect(seen).toEqual(seen.map(() => ({ x: at.x, y: at.y })));
      expect(done()).toBe(0);
    });
});

describe('a note on a sticky element', () => {
  // A banner sticky at the top of its section: it scrolls with the page, sticks while its section
  // passes, and goes up with the section's end.
  const sticky = () => {
    document.body.innerHTML = `${STYLE}<main>${WORDS.repeat(8)}<section id="sec" style="padding:10px 0">${'<p>Before the banner.</p>'}<div id="band" style="position:sticky;top:20px;background:#fff">${AD('ad', 300, 60)}</div>${WORDS.repeat(20)}</section>${WORDS.repeat(40)}</main>`;
  };

  test('is drawn in a part sticky as the element is, on it in every frame as it sticks and lets go, and the scroll writes nothing to it', async () => {
    sticky();
    const rig = await openViewer();
    const a = $('#ad').getBoundingClientRect();
    const n = await write(rig, line([a.left + 100, a.top + 5], [a.left + 160, a.top + 75]));
    expect(partOf(rig, n.id).position).toBe('sticky');
    const at = from(rig, n.id, $('#ad'));
    const done = writes(rig, n.id);
    const sec = $('#sec').getBoundingClientRect();
    // Down past the point it sticks, on to where the section's end takes it away, and back.
    const end = sec.bottom + scrollY;
    const seen = [
      ...(await scrollAlong(rig, n.id, $('#ad'), end - 200, 30)),
      ...(await scrollAlong(rig, n.id, $('#ad'), end + 300, 20)),
      ...(await scrollAlong(rig, n.id, $('#ad'), 0, 30)),
    ];
    await wait(300);
    await settle();
    expect(seen).toEqual(seen.map(() => ({ x: at.x, y: at.y })));
    expect(done()).toBe(0);
  });

  test('written while it sticks, it is on it as the page scrolls back and it lets go', async () => {
    sticky();
    const rig = await openViewer();
    const sec = $('#sec').getBoundingClientRect();
    scrollTo(0, sec.top + scrollY + 300);
    await settle();
    // It sticks: 20 px from the top of the screen.
    expect(Math.round($('#band').getBoundingClientRect().top)).toBe(20);
    const a = $('#ad').getBoundingClientRect();
    const n = await write(rig, line([a.left + 100, a.top + 5], [a.left + 160, a.top + 75]));
    const at = from(rig, n.id, $('#ad'));
    const seen = await scrollAlong(rig, n.id, $('#ad'), 0, 30);
    expect(seen).toEqual(seen.map(() => ({ x: at.x, y: at.y })));
  });

  test('a header sticky from the page top, whose top margin passes through the body, has its note on it before and after it sticks', async () => {
    // As many pages have it: the header is the body's first box and its top margin is the body's
    // too (they collapse), so in the flow it is no lower than where it sticks. Its part must not
    // add that margin again: the note was 12 px under the header until the page scrolled.
    document.body.innerHTML =
      '<style>body{margin:0;font:16px/1.5 Arial,sans-serif}main{width:600px;margin:0 120px}</style>' +
      `<div id="hd" style="position:sticky;top:12px;margin-top:12px;background:#eee">${AD('ad', 300, 50)}</div><main>${WORDS.repeat(60)}</main>`;
    const rig = await openViewer();
    expect(Math.round($('#hd').getBoundingClientRect().top)).toBe(12);
    const a = $('#ad').getBoundingClientRect();
    const n = await write(rig, line([a.left + 100, a.top + 10], [a.left + 160, a.top + 40]));
    expect(partOf(rig, n.id).position).toBe('sticky');
    const at = from(rig, n.id, $('#ad'));
    // Written 10 px below the ad's top, with a pen some px wide: its ink starts within the ad.
    expect(at.y).toBeGreaterThanOrEqual(0);
    expect(at.y).toBeLessThan(12);
    const seen = [
      ...(await scrollAlong(rig, n.id, $('#ad'), 400, 20)),
      ...(await scrollAlong(rig, n.id, $('#ad'), 0, 20)),
    ];
    await wait(300);
    await settle();
    expect(seen).toEqual(seen.map(() => ({ x: at.x, y: at.y })));
    expect(from(rig, n.id, $('#ad'))).toEqual(at);
  });
});

describe('a stroke partly on a bar and partly on the page', () => {
  // Its anchor says what the note is on, as for every note: written over the bar's ad, the bar;
  // begun on the page's words and mostly over them, the page. Either way the note is drawn whole,
  // in one part, at its own size.
  test('over the ad, it goes with the bar, whole', async () => {
    barPage('left:0;right:0;bottom:0;display:flex;justify-content:center');
    const rig = await openViewer();
    const a = $('#ad').getBoundingClientRect();
    const n = await write(rig, line([a.left + 100, a.top - 30], [a.left + 160, a.top + 70]));
    expect(n.anchor.type).toBe('media');
    const g = rig.v!.layer.root.querySelectorAll(`g[data-note="${n.id}"] path`);
    expect(new Set([...g].map((p) => p.closest('svg')))).toHaveProperty('size', 1);
    const at = from(rig, n.id, $('#ad'));
    scrollTo(0, 500);
    await settle();
    expect(from(rig, n.id, $('#ad'))).toEqual(at);
    // Not split or stretched: drawn at the size written.
    expect([at.w, at.h]).toEqual([Math.round(drawn(rig, n.id)!.w), Math.round(drawn(rig, n.id)!.h)]);
    expect(at.h).toBeGreaterThan(95);
  });

  test('over the page, it goes with the page, whole', async () => {
    barPage('left:0;right:0;bottom:0;display:flex;justify-content:center');
    const rig = await openViewer();
    const a = $('#ad').getBoundingClientRect();
    const p = [...document.querySelectorAll('main p')].find((e) => {
      const r = e.getBoundingClientRect();
      return r.bottom < a.top - 10 && r.bottom > a.top - 70;
    })!;
    const r = p.getBoundingClientRect();
    const n = await write(rig, line([r.left + 20, r.top + 2], [r.left + 220, a.top + 8]));
    expect(n.anchor.type).toBe('text');
    expect(partOf(rig, n.id).position).toBe('absolute');
    const at = from(rig, n.id, p);
    scrollTo(0, 500);
    await settle();
    expect(from(rig, n.id, p)).toEqual(at);
  });
});

describe('what else sees these notes', () => {
  test('the picture of the screen has the note where it is on the screen, and Clear page takes it', async () => {
    barPage('left:0;right:0;bottom:0;display:flex;justify-content:center');
    const rig = await openViewer();
    const a = $('#ad').getBoundingClientRect();
    const n = await write(rig, line([a.left + 100, a.top + 10], [a.left + 160, a.top + 70]));
    scrollTo(0, 700);
    await wait(300);
    await settle();
    const area = { x: scrollX, y: scrollY, w: innerWidth, h: innerHeight };
    const svg = rig.v!.layer.toSVG(area);
    const t = /<g transform="translate\(([-\d.]+) ([-\d.]+)\)/.exec(svg);
    expect(t, svg).toBeTruthy();
    // The note's origin in the picture, document space: on the bar, where it is drawn now.
    const d = drawn(rig, n.id)!;
    const ib = inkBox(n.strokes)!;
    expect(Math.abs(Number(t![1]) - (d.x - ib.x))).toBeLessThan(1.5);
    expect(Math.abs(Number(t![2]) - (d.y - ib.y))).toBeLessThan(1.5);
    expect(d.y - scrollY).toBeGreaterThan(innerHeight - 100);
    (await rig.cmd()).clearPage();
    await settle();
    expect(drawn(rig, n.id)).toBeNull();
  });
});

describe('a bar closed with its X', () => {
  // A screen edge is never gone. A bar may be taken out, emptied or hidden by its script and come
  // back, as a clock site's bottom ad does, so its note never goes to the tray for that, whether the
  // bar is the page's own with its own words or holds only an ad.
  test('a bar of the page own or one that holds only an ad, taken out: the note stays by its edge, out of the tray', async () => {
    const out: Record<string, unknown> = {};
    for (const [name, label] of [
      ['own', '<span style="position:absolute;left:8px;top:2px;font-size:11px">Advertisement</span>'],
      ['ad only', ''],
    ] as [string, string][]) {
      barPage(
        'left:0;right:0;bottom:0;height:100px;display:flex;justify-content:center;align-items:flex-end',
      );
      $('#bar').insertAdjacentHTML('afterbegin', label);
      const rig = await openViewer();
      const a = $('#ad').getBoundingClientRect();
      const n = await write(rig, line([a.left + 100, a.top + 10], [a.left + 160, a.top + 70]));
      const bottom = () => Math.round(innerHeight - (drawn(rig, n.id)!.y - scrollY));
      const b0 = bottom();
      $('#bar').remove();
      await wait(200);
      await settle();
      out[name] = {
        tray: rig.v!.placer.unplaced().some((u) => u.id === n.id),
        drawn: !!drawn(rig, n.id),
        same: bottom() === b0,
      };
      closeAll();
    }
    expect(out).toEqual({
      own: { tray: false, drawn: true, same: true },
      'ad only': { tray: false, drawn: true, same: true },
    });
  });
});

describe('a note stored by 034891d on a bottom ad, as the owner wrote it', () => {
  // The owner's notes: written over the sticky bottom ad of a clock site, placed by the screen edge
  // alone (the diagnostics line said "refs" with the screen as the box, `0,418,1024,1280` once the
  // page had scrolled by 418). Their own frame is gone on the next load: the ad's address and the
  // ids round it change. Such a note must be in the part fixed to the bottom edge from its first pass.
  test('loaded again with another, taller ad in the bar, it is drawn in the bottom part and stays on the bar as the page scrolls', async () => {
    barPage(
      'left:0;right:0;bottom:0;display:flex;justify-content:center',
      AD('google_ads_iframe_1', 728, 90),
    );
    const a = $('#google_ads_iframe_1').getBoundingClientRect();
    const n0 = noteAt({ x: a.left + scrollX + 60, y: a.top + scrollY - 30, w: 90, h: 80 }, chunks);
    const edge = n0.anchor.refs!.filter((f) => f.k === 4);
    expect(edge.map((f) => f.e)).toEqual(['bc']);
    // As stored: the screen edge its only reference, its frame by an id the next load does not have.
    const n = {
      ...n0,
      anchor: {
        ...n0.anchor,
        refs: edge,
        path: { css: '#google_ads_iframe_1', xpath: '/html[1]/body[1]/div[1]/video[1]' },
      },
    };
    const kv = await seed([n]);
    barPage(
      'left:0;right:0;bottom:0;display:flex;justify-content:center',
      AD('google_ads_iframe_2', 728, 250),
    );
    const rig = await openViewer(kv);
    await rig.cmd();
    await until(() => !!rig.placed(n.id), 'placed');
    await settle();
    expect(rig.placed(n.id)!.method).toBe('refs');
    expect(partOf(rig, n.id)).toMatchObject({ position: 'fixed', bottom: '0px' });
    // Its place from the bottom edge is the one written, whatever the ad's height.
    const bottom = () => Math.round(innerHeight - (drawn(rig, n.id)!.y - scrollY));
    const b0 = bottom();
    const o = rig.placed(n.id)!.origin;
    expect([Math.round(o.x - scrollX - innerWidth / 2), Math.round(o.y - scrollY - innerHeight)]).toEqual([
      edge[0]!.x,
      edge[0]!.y,
    ]);
    const done = writes(rig, n.id);
    const seen: number[] = [];
    for (let i = 1; i <= 12; i++) {
      scrollTo(0, i * 50);
      await frame();
      seen.push(bottom());
    }
    await wait(300);
    await settle();
    expect(seen).toEqual(seen.map(() => b0));
    expect(done()).toBe(0);
  });
});

describe('a bottom ad whose wrapper the ad script puts in late', () => {
  // On the real clock site the note across the sticky ad's edge went to the tray first and showed
  // only after 1 to 2 s: the element with an id round its box was the ad's own wrapper, which the ad
  // script puts in late. A screen edge is never gone, so such a note shows with the page.
  test('a note by the screen edge is placed in the first pass, before the wrapper comes, and never goes to the tray', async () => {
    const wrapped = () =>
      `<div id="bottom-ad-slot" style="display:flex"><div id="ad-container-7" style="display:flex">${AD('ad', 728, 90)}</div></div>`;
    barPage('left:0;right:0;bottom:0;display:flex;justify-content:center', wrapped());
    const a = $('#ad').getBoundingClientRect();
    const n0 = noteAt({ x: a.left + scrollX + 60, y: a.top + scrollY - 30, w: 90, h: 80 }, chunks);
    const kv = await seed([n0]);
    barPage('left:0;right:0;bottom:0;display:flex;justify-content:center', '');
    setTimeout(() => $('#bar')?.insertAdjacentHTML('beforeend', wrapped()), 1500);
    const rig = await openViewer(kv);
    await rig.cmd();
    let tray = false;
    const t0 = performance.now();
    await until(() => {
      tray ||= rig.v!.placer.unplaced().some((u) => u.id === n0.id);
      return !!rig.placed(n0.id);
    }, 'placed');
    const at = performance.now() - t0;
    await wait(2000);
    tray ||= rig.v!.placer.unplaced().some((u) => u.id === n0.id);
    expect({ early: at < 1000, tray }).toEqual({ early: true, tray: false });
  });
});

describe('the bottom ad of a clock site, built as it really is', () => {
  // As the diagnostics build read it on the real site in the simulator: a footer fixed to the bottom
  // across the screen, in it a wrapper fixed to the bottom too, centred, with the ad and a close
  // column 38 px wide; the ad's slot is a block 0 px high round a positioned box round the frame. The
  // ad script puts the footer in late, empties the wrapper to its close column (38 by 0, then 26
  // high), swaps the ad for one 970 px wide (the wrapper is then 1008 px wide, wider than the
  // screen), and another network's bar fixed to the bottom shows while the wrapper is hidden. The
  // note was placed by the wrapper, its column there: it jumped with each change, hid with the
  // wrapper, and went to the tray on the next load until the footer came.
  const SLOT = (w: number, h: number) =>
    `<div id="time.is_970x90_728x90_320x50_sti" style="height:0"><div id="google_ads_iframe_slot" style="position:relative">${AD('ad', w, h)}</div></div>`;
  const footer = (inner: string, h = 90, wh = 90) =>
    `<div id="fs-sticky-footer" style="position:fixed;left:0;right:0;bottom:0;height:${h}px;z-index:5;background:#f4f4f4"><div id="fs-slot-footer-wrapper" style="position:fixed;bottom:0;left:50%;transform:translateX(-50%);display:flex;align-items:flex-start;height:${wh}px;background:#fff">${inner}<div class="close" style="width:38px;height:26px"></div></div></div>`;
  const page = (bar: string) => {
    document.body.innerHTML = `${STYLE}<main>${WORDS.repeat(80)}</main>${bar}`;
  };
  const withAd = (w = 728, h = 90) => footer(SLOT(w, h), 90, h);

  test('a note across the ad stays by the bottom edge through every change, never hides, and is placed at once on the next load', async () => {
    page(withAd());
    const rig = await openViewer();
    const a = $('#ad').getBoundingClientRect();
    const n = await write(rig, line([a.left + 100, a.top - 25], [a.left + 160, a.top + 60]));
    expect(n.anchor.refs?.find((f) => f.k === 4)).toBeTruthy();
    // And one inside the ad, tied to its frame by a box part.
    const m = await write(rig, line([a.left + 300, a.top + 20], [a.left + 360, a.top + 70]), 400);
    expect([m.id !== n.id, m.anchor.type, !!m.anchor.box, !!m.anchor.refs?.find((f) => f.k === 4)]).toEqual([
      true,
      'media',
      true,
      true,
    ]);
    const at = () => {
      const d = drawn(rig, n.id);
      return d
        ? { x: Math.round(d.x - scrollX), bottom: Math.round(innerHeight - (d.y - scrollY)) }
        : 'not drawn';
    };
    const a0 = at();
    const seen: Record<string, unknown> = {};
    const step = async (name: string, change: () => void) => {
      change();
      await wait(100);
      await settle();
      seen[name] = at();
    };
    await step('emptied to its close column', () => {
      $('#fs-slot-footer-wrapper').innerHTML = '<div class="close" style="width:38px;height:0"></div>';
      $('#fs-slot-footer-wrapper').style.height = '0';
    });
    await step('close column 26 high', () => {
      ($('#fs-slot-footer-wrapper .close') as HTMLElement).style.height = '26px';
      $('#fs-slot-footer-wrapper').style.height = '26px';
    });
    await step('a wider ad', () => {
      $('#fs-sticky-footer').outerHTML = withAd(970, 90);
      $('#fs-sticky-footer').style.height = '26px';
    });
    await step('another bar while the wrapper hides', () => {
      $('#fs-slot-footer-wrapper').style.display = 'none';
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div id="ad_is_1" style="position:fixed;left:0;right:0;bottom:0;height:68px;z-index:6"><video style="position:absolute;width:100%;height:68px;background:#333"></video></div>',
      );
    });
    scrollTo(0, 400);
    await settle();
    seen.scrolled = at();
    expect(seen).toEqual({
      'emptied to its close column': a0,
      'close column 26 high': a0,
      'a wider ad': a0,
      'another bar while the wrapper hides': a0,
      scrolled: a0,
    });
    // The next load: the footer comes after 500 ms and its ad after 1.5 s.
    const kv = rig.kv;
    closeAll();
    scrollTo(0, 0);
    page('');
    setTimeout(() => document.body.insertAdjacentHTML('beforeend', footer('', 100, 0)), 500);
    setTimeout(() => {
      $('#fs-sticky-footer')?.remove();
      document.body.insertAdjacentHTML('beforeend', withAd());
    }, 1500);
    const r2 = await openViewer(kv);
    await r2.cmd();
    let tray = false;
    const t0 = performance.now();
    await until(() => {
      tray ||= r2.v!.placer.unplaced().some((u) => u.id === n.id || u.id === m.id);
      return !!drawn(r2, n.id) && !!drawn(r2, m.id);
    }, 'drawn on the next load');
    const first = performance.now() - t0;
    const b1 = Math.round(innerHeight - (drawn(r2, n.id)!.y - scrollY));
    await wait(2000);
    await settle();
    tray ||= r2.v!.placer.unplaced().some((u) => u.id === n.id || u.id === m.id);
    const b2 = Math.round(innerHeight - (drawn(r2, n.id)!.y - scrollY));
    expect({ early: first < 450, tray, b1, b2 }).toEqual({
      early: true,
      tray: false,
      b1: (a0 as { bottom: number }).bottom,
      b2: (a0 as { bottom: number }).bottom,
    });
  });
});

describe("a stroke over a bar, with a quarter or more of it on the bar's ad", () => {
  // An ad frame or a video takes a note from a quarter of its samples, for ads in the page's flow.
  // A box that stays on the screen is the box's only when most of the ink box lies on it: else the
  // stroke is the page's, described as if the bar were not there, and scrolls with the page.
  for (const share of [0.3, 0.45])
    test(`with ${share * 100}% of its box on the ad and the rest on the words above, it goes with the words, whole`, async () => {
      barPage('left:0;right:0;bottom:0;display:flex;justify-content:center');
      const rig = await openViewer();
      const a = $('#ad').getBoundingClientRect();
      const top = a.top - 100 * (1 - share);
      const n = await write(rig, line([a.left + 100, top], [a.left + 180, top + 100]));
      expect([n.anchor.type === 'media', !!n.anchor.box, !!n.anchor.refs?.some((f) => f.k === 4)]).toEqual([
        false,
        false,
        false,
      ]);
      expect(partOf(rig, n.id).position).toBe('absolute');
      const g = rig.v!.layer.root.querySelectorAll(`g[data-note="${n.id}"] path`);
      expect(new Set([...g].map((p) => p.closest('svg')))).toHaveProperty('size', 1);
      const d0 = drawn(rig, n.id)!;
      scrollTo(0, 400);
      await wait(200);
      await settle();
      const d1 = drawn(rig, n.id)!;
      expect([Math.round(d1.x - d0.x), Math.round(d1.y - d0.y), Math.round(d1.w - d0.w)]).toEqual([0, 0, 0]);
      // On the screen it went up with the page, by as much as the page scrolled.
      expect(Math.round(d1.y - scrollY - (d0.y - 0))).toBe(-400);
    });

  test('with 60% of its box on the ad, it goes with the bar', async () => {
    barPage('left:0;right:0;bottom:0;display:flex;justify-content:center');
    const rig = await openViewer();
    const a = $('#ad').getBoundingClientRect();
    const top = a.top - 40;
    const n = await write(rig, line([a.left + 100, top], [a.left + 180, top + 100]));
    expect(n.anchor.refs?.find((f) => f.k === 4)?.e).toBe('bc');
    expect(partOf(rig, n.id).position).toBe('fixed');
    const at = from(rig, n.id, $('#ad'));
    scrollTo(0, 400);
    await wait(200);
    await settle();
    expect(from(rig, n.id, $('#ad'))).toEqual(at);
  });
});

describe('a player that floats in a corner of the screen', () => {
  // A player a script builds pops out of its slot into the bottom right corner while its slot is
  // out of view (docs/ANCHORING.md, "Players that float"). A note written on it while it floats is
  // shown only while it floats; while shown, it is held like a note on a bar, in the part fixed to
  // its corner, with no script as the page scrolls. A note written across the player in its slot
  // stays at the slot, one piece, while the player floats.
  const CSS =
    '<style>.pl{position:relative;display:block;width:480px;height:270px}.float{position:fixed!important;right:16px;bottom:16px;width:240px!important;height:135px!important;z-index:9}</style>';
  const PLAYER =
    '<div id="pl" class="pl"><video style="display:block;width:100%;height:100%;background:#3a5a7a"></video></div>';
  async function lab() {
    document.body.innerHTML = `${STYLE}${CSS}<main><h1>Clock news</h1><p id="p1">Intro words of the page about clocks.</p><figure id="fig" style="margin:0"><div id="slot"></div><figcaption id="cap">A clip</figcaption></figure>${WORDS.repeat(60)}</main>`;
    const rig = await openViewer();
    await rig.cmd();
    // The player comes from the page's script, after the page was first seen.
    $('#slot').innerHTML = PLAYER;
    await settle();
    return rig;
  }
  const float = async () => {
    scrollTo(0, 700);
    $('#pl').classList.add('float');
    await settle();
  };
  const back = async () => {
    scrollTo(0, 0);
    $('#pl').classList.remove('float');
    await wait(100);
    await settle();
  };

  test('a note written on it while it floats is in the part fixed to its corner, on it in every frame of a scroll with no write, and hidden, not in the tray, once it is back; a scroll then does not show it', async () => {
    const rig = await lab();
    await float();
    const p = $('#pl').getBoundingClientRect();
    const n = await write(rig, line([p.left + 60, p.top + 30], [p.left + 160, p.top + 100]));
    expect(n.anchor.refs?.map((f) => `${f.k}${f.e ?? ''}${f.f ? 'f' : ''}`)).toEqual(['4brf']);
    expect(partOf(rig, n.id)).toMatchObject({ position: 'fixed', bottom: '0px' });
    const at = from(rig, n.id, $('#pl'));
    const done = writes(rig, n.id);
    const seen = await scrollAlong(rig, n.id, $('#pl'), 1500);
    await wait(300);
    await settle();
    expect(seen).toEqual(seen.map(() => ({ x: at.x, y: at.y })));
    expect(done()).toBe(0);
    // Back in its slot: not drawn, hidden, not in the tray, also after scrolls and the pass after them.
    await back();
    const state = () => ({
      drawn: !!drawn(rig, n.id),
      tray: rig.v!.placer.unplaced().some((u) => u.id === n.id),
    });
    const atTop = state();
    for (let y = 20; y <= 200; y += 20) {
      scrollTo(0, y);
      await frame();
    }
    await wait(400);
    await settle();
    const afterScroll = state();
    expect({ atTop, afterScroll }).toEqual({
      atTop: { drawn: false, tray: false },
      afterScroll: { drawn: false, tray: false },
    });
    // Floats again: shown at its corner, in the part.
    await float();
    expect(from(rig, n.id, $('#pl'))).toEqual(at);
    expect(partOf(rig, n.id).position).toBe('fixed');
  });

  test("a stroke written on the floating player with most of its box on the words beside it is the page's and stays with those words", async () => {
    const rig = await lab();
    await float();
    const p = $('#pl').getBoundingClientRect();
    const n = await write(rig, line([p.left - 70, p.top + 20], [p.left + 30, p.top + 100]));
    expect([!!n.anchor.box, !!n.anchor.refs?.some((f) => f.k === 4)]).toEqual([false, false]);
    // Its words: the player back in its slot, which keeps no room, moves them down.
    const words = document.querySelector(n.anchor.path.css)!;
    expect($('#pl').contains(words)).toBe(false);
    const at = from(rig, n.id, words);
    scrollTo(0, 900);
    await wait(200);
    await settle();
    const scrolled = from(rig, n.id, words);
    await back();
    expect([scrolled, from(rig, n.id, words)]).toEqual([at, at]);
  });

  test("a stroke across the player's edge in its slot stays at the slot, one piece, while it floats, and is over the player when it is back", async () => {
    const rig = await lab();
    const p = $('#pl').getBoundingClientRect();
    const n = await write(rig, line([p.left - 50, p.top + 100], [p.left + 60, p.top + 160]));
    const d0 = drawn(rig, n.id)!;
    const one = () =>
      new Set(
        [...rig.v!.layer.root.querySelectorAll(`g[data-note="${n.id}"] path`)].map((x) => x.closest('svg')),
      ).size;
    await float();
    // The slot keeps no room: the caption and the page below it move up by the player's height.
    const d1 = drawn(rig, n.id)!;
    const slot = $('#slot').getBoundingClientRect().top + scrollY;
    const parts1 = { part: partOf(rig, n.id).position, pieces: one() };
    scrollBy(0, 300);
    await wait(200);
    await settle();
    const d2 = drawn(rig, n.id)!;
    await back();
    const d3 = drawn(rig, n.id)!;
    const r = (d: { x: number; y: number }) => [Math.round(d.x), Math.round(d.y)];
    expect({ parts1, slotSame: Math.round(slot) === Math.round(p.top) }).toEqual({
      parts1: { part: 'absolute', pieces: 1 },
      slotSame: true,
    });
    expect([r(d1), r(d2), r(d3)]).toEqual([r(d0), r(d0), r(d0)]);
  });
});

describe('a banner sticky at the bottom of the screen', () => {
  // A banner at the end of the article, sticky 110 px above the bottom of the screen: from the
  // first screen on it sits there while the article above it scrolls, until the article's end
  // takes it up. Its natural place in the flow is far below where it sticks. Before, the part took
  // where it stuck for its place in the flow, and a margin held the surface there, which the
  // browser keeps inside the part's box: the surface could not rise, and the note went up with
  // the page, 900 px off its banner after a scroll of 900 px.
  const P = (i: number) =>
    `<p>Paragraph ${i} of the article goes on about clocks, railways and the time of day.</p>`;
  const lab = () => {
    document.body.innerHTML = `<style>body{margin:0;font:16px/1.5 Arial,sans-serif}main{width:700px;margin:30px 60px}</style><main id="main"><section id="top"><h2>Clocks</h2>${P(0)}</section><section id="story">${Array.from({ length: 60 }, (_, i) => P(i + 1)).join('')}</section><div id="band" style="position:sticky;bottom:110px;height:70px;margin-top:12px;background:#e8f0ff;display:flex;align-items:center;justify-content:center"></div></main>`;
  };
  // The banner's ad comes from the ad's script, after the page was first seen.
  const fill = () => {
    $('#band').innerHTML = AD('ad', 320, 50);
  };

  test('a note on it is in a part sticky as it is, on it in every frame of a scroll, and the scroll writes nothing to it', async () => {
    lab();
    const rig = await openViewer();
    await rig.cmd();
    fill();
    await settle();
    const a = $('#ad').getBoundingClientRect();
    const n = await write(rig, line([a.left + 100, a.top + 8], [a.left + 170, a.top + 42]));
    expect(n.anchor.refs?.every((f) => f.s === 1)).toBe(true);
    expect(partOf(rig, n.id).position).toBe('sticky');
    const at = from(rig, n.id, $('#band'));
    const done = writes(rig, n.id);
    const seen = await scrollAlong(rig, n.id, $('#band'), 900, 20);
    seen.push(...(await scrollAlong(rig, n.id, $('#band'), 0, 20)));
    await wait(300);
    await settle();
    expect(seen).toEqual(seen.map(() => ({ x: at.x, y: at.y })));
    expect(done()).toBe(0);
  });

  test('a note stored by 034891d on it, measured where the banner stuck, is on it on load and in every frame of a scroll', async () => {
    lab();
    const c = { doc: document, isOurs: (e: Element) => e.localName === 'ink-layer' };
    const boxed = chunks(c);
    fill();
    await wait(50);
    const a = $('#ad').getBoundingClientRect();
    const n = noteAt({ x: a.left + scrollX + 100, y: a.top + scrollY + 8, w: 70, h: 34 }, () => boxed, c);
    // As 034891d stored it: no `s`, and each reference measured from where the banner stuck, its
    // ad's top left corner being the note's origin.
    const o = { x: a.left + scrollX, y: a.top + scrollY };
    const old = {
      ...n,
      anchor: {
        ...n.anchor,
        refs: n.anchor.refs!.map(({ s: _, ...f }) => {
          const r = document.querySelector(f.css)!.getBoundingClientRect();
          const y = r.top + scrollY + (f.k === 1 || f.k === 3 ? r.height : 0);
          return { ...f, y: Math.round((o.y - y) * 10) / 10 };
        }),
      },
    };
    expect(old.anchor.refs.map((f) => f.k)).toContain(2);
    // Where the note's ink is on the banner when written, by the same measure as after.
    const ink = { x: Math.round(a.left + 100 - $('#band').getBoundingClientRect().left) };
    const kv = await seed([old]);
    lab();
    fill();
    const rig = await openViewer(kv);
    await rig.cmd();
    await until(() => !!drawn(rig, n.id), 'drawn');
    await settle();
    expect(rig.v!.placer.unplaced().some((u) => u.id === n.id)).toBe(false);
    const at = from(rig, n.id, $('#band'));
    // On the banner, where it was written: its left within the ink's width of the stroke's start.
    expect(Math.abs(at.x - ink.x)).toBeLessThanOrEqual(2);
    expect(at.y).toBeGreaterThanOrEqual(0);
    expect(at.y + at.h).toBeLessThanOrEqual(70);
    expect(partOf(rig, n.id).position).toBe('sticky');
    const seen = await scrollAlong(rig, n.id, $('#band'), 900, 20);
    await wait(300);
    await settle();
    expect(seen).toEqual(seen.map(() => ({ x: at.x, y: at.y })));
  });
});
