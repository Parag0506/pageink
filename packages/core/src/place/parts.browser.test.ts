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
import { closeAll, drawn, line, openViewer, type Rig, settle, stroke, wait } from '../app/testkit';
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

/** The surface a note's groups are in, and the element the browser keeps on the screen. */
function partOf(rig: Rig, id: string) {
  const g = rig.v!.layer.root.querySelector(`g[data-note="${id}"]`) as SVGGElement;
  const svg = g.ownerSVGElement!;
  const st = getComputedStyle(svg);
  const up = svg.parentElement && getComputedStyle(svg.parentElement);
  return {
    position: up?.position === 'sticky' ? 'sticky' : st.position,
    top: st.top,
    bottom: st.bottom,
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
  // A screen edge is never gone. The note goes to the tray only when the page's own part round its
  // box is gone: a bar of the page's own, with its own words and an id, taken out when closed.
  test('a bar of the page own taken out: the tray; a bar that holds only an ad taken out: the note stays at its edge', async () => {
    const out: Record<string, boolean> = {};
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
      $('#bar').remove();
      await wait(200);
      await settle();
      out[name] = rig.v!.placer.unplaced().some((u) => u.id === n.id);
      closeAll();
    }
    expect(out).toEqual({ own: true, 'ad only': false });
  });
});
