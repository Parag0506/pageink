/**
 * Notes on embedded boxes (anchor/box.ts): an ad slot whose frame changes on every load, a video
 * player with a running timer and a title that changes, a picture whose source changes, look-alike
 * slots and cards. The note stays on its box, never on another one, and never in the tray while the
 * part of the page that holds the box is there.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { closeAll, noteOf, openViewer, type Rig, seed, settle, until, wait } from '../app/testkit';
import { type InkViewer, SETTLE_MAX_MS } from '../app/view';
import { newId } from '../hash';
import type { memoryKV } from '../store/memory';
import { makeStroke } from '../strokes/stroke';
import type { AnchorContext, BoxAnchor, Note, Point, Rect } from '../types';
import { boxed, boxPart, boxUnder, side, useBox } from './box';
import { describe as describeInk } from './describe';
import { useInFrame } from './inframe';
import { createResolver } from './resolve';
import { dropModel } from './text';

beforeAll(async () => {
  await page.viewport(1000, 900);
});
afterAll(async () => {
  await page.viewport(414, 896);
});
afterEach(() => {
  closeAll();
  document.body.innerHTML = '';
  dropModel(document);
  scrollTo(0, 0);
});

const $ = (sel: string) => document.querySelector(sel)!;
const ctx = () => ({ doc: document, isOurs: (e: Element) => e.localName === 'ink-layer' });
const STYLE =
  '<style>body{margin:0;font:16px/1.5 Arial,sans-serif}main{width:700px;margin:20px}.slot{width:300px;margin:8px 0}</style>';

/** A frame of another address each load, with its own words. */
const ad = (n: number) =>
  `<iframe width="300" height="250" style="border:0;display:block" srcdoc="<p style='font:20px Arial'>Offer number ${n}: buy ${n * 7} widgets today</p>" src="about:blank#${n}"></iframe>`;

function adPage(n: number, m = n + 1): void {
  document.body.innerHTML = `${STYLE}<main><h1>Gardening weekly</h1>
    <p>Roses need sun for six hours a day and water at the roots in the morning.</p>
    <div class="slot" id="ad-right">${ad(n)}</div>
    <p>Tomatoes grow best against a warm wall and like a deep weekly soak.</p>
    <div class="slot">${ad(m)}</div>
    <p>Mulch keeps the soil moist through the dry weeks of late summer.</p></main>`;
}

function rectOf(el: Element, inset = 30): Rect {
  const r = el.getBoundingClientRect();
  return {
    x: r.left + scrollX + inset,
    y: r.top + scrollY + inset,
    w: r.width - 2 * inset,
    h: r.height - 2 * inset,
  };
}

/** A note written over the box r, as the tools write it once the box chunk is in. */
function noteOver(r: Rect): Note {
  dropModel(document);
  const c = ctx();
  const d = boxed(c)(describeInk(c, r), r);
  return noteOf(d, [
    [r.x, r.y + r.h],
    [r.x + r.w / 2, r.y],
    [r.x + r.w, r.y + r.h],
  ]);
}

/** The note's origin is at the same place on el as when it was written. */
function onBox(rig: Rig, id: string, el: Element, slack = 3): boolean {
  const p = rig.placed(id);
  if (!p) return false;
  const r = el.getBoundingClientRect();
  return (
    Math.abs(p.origin.x - (r.left + scrollX)) < slack && Math.abs(p.origin.y - (r.top + scrollY)) < slack
  );
}

/** Opens a viewer, loads its tools, and waits past the time a moved note would show. */
async function load(kv: ReturnType<typeof memoryKV>): Promise<Rig> {
  const rig = await openViewer(kv);
  await rig.viewer.ready;
  await rig.cmd();
  await settle();
  return rig;
}

describe('writing on a box', () => {
  test('ink over an ad frame is tied to the frame, with the text round its slot and no words of its own', async () => {
    adPage(1);
    const n = noteOver(rectOf($('#ad-right iframe')));
    expect(n.anchor.type).toBe('media');
    expect(n.anchor.quote.exact).toBe('');
    const b = n.anchor.box!;
    expect(b.up[0]!.tag).toBe('iframe');
    expect(b.up.map((l) => l.tag)).toContain('div');
    expect(b.up.some((l) => l.id === 'ad-right')).toBe(true);
    expect(b.pre).toContain('morning.');
    expect(b.post).toContain('Tomatoes');
  });

  test('ink over a player, its timer and its title, is tied to the video, not to their words', async () => {
    document.body.innerHTML = `${STYLE}<main><h1>Clocks of the world</h1><p>Tokyo time now: 12:38am</p>
      <div class="player" style="position:relative;width:480px;height:270px">
        <video style="width:480px;height:270px;background:#222;display:block"></video>
        <div class="title" style="position:absolute;top:6px;left:8px;color:#fff;font-size:22px">China: Weihe River's Role in Shaping Chinese Civilization</div>
        <div class="timer" style="position:absolute;bottom:6px;left:8px;color:#fff;font-size:22px">0:02 / 0:15</div>
      </div><p>More videos are below this line every day.</p></main>`;
    const r = rectOf($('.player'), 4);
    expect(boxUnder(ctx(), r)?.localName).toBe('video');
    const n = noteOver(r);
    expect(n.anchor.type).toBe('media');
    expect(n.anchor.quote.exact).toBe('');
    expect(JSON.stringify(n.anchor)).not.toContain('Weihe');
    expect(JSON.stringify(n.anchor)).not.toContain('0:02');
    expect(n.anchor.box!.pre).toContain('Tokyo time now');
  });

  test('ink beside a picture over the words of an article stays on the words', async () => {
    document.body.innerHTML = `${STYLE}<main><p id="t">Roses need sun for six hours a day and water at the roots in the morning, before the heat.</p>
      <img width="200" height="120" style="display:block" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></main>`;
    const n = noteOver(rectOf($('#t'), 2));
    expect(n.anchor.type).toBe('text');
    expect(n.anchor.box).toBeUndefined();
  });

  test('a surface the host marked, such as a PDF page drawn on a canvas, keeps its own anchor', async () => {
    document.body.innerHTML = `${STYLE}<main><div id="pg" data-ink-media="page-1" style="position:relative;width:400px;height:500px">
      <canvas width="400" height="500" style="display:block"></canvas></div></main>`;
    const n = noteOver(rectOf($('#pg'), 60));
    expect(n.anchor.type).toBe('media');
    expect(n.anchor.path.id).toBe('pg');
    expect(n.anchor.box).toBeUndefined();
  });

  test('a paragraph laid over a canvas behind the text stays on its words', async () => {
    document.body.innerHTML = `${STYLE}<main><div style="position:relative;width:700px;height:300px">
      <canvas width="700" height="300" style="position:absolute;left:0;top:0"></canvas>
      <p id="t" style="position:relative;margin:0;padding:20px">Roses need sun for six hours a day and water at the roots in the morning, before the heat of the day dries the soil and the leaves.</p></div></main>`;
    const n = noteOver(rectOf($('#t'), 12));
    expect(n.anchor.type).toBe('text');
    expect(n.anchor.box).toBeUndefined();
  });

  test('a side agrees, says nothing or disagrees, with numbers as any number', () => {
    expect(side('Tokyo time now: 12:38am', 'Tokyo time now: 11:02pm', true)).toBe(1);
    expect(side('x', '12', true)).toBe(0);
    expect(side('Weather in Paris', 'Tokyo time now', true)).toBe(-1);
    expect(side('Tomatoes grow best', 'Tomatoes grow', false)).toBe(1);
  });
});

describe('finding the box again', () => {
  test('an ad frame with a new address and new words on every load: the note stays on its slot, never in the tray', async () => {
    adPage(1);
    const note = noteOver(rectOf($('#ad-right iframe')));
    const kv = await seed([note]);
    for (const n of [5, 9, 14]) {
      closeAll();
      adPage(n);
      const rig = await load(kv);
      await until(() => onBox(rig, note.id, $('#ad-right iframe')), `on its slot, load ${n}`);
      // Over content that is not the page's own: its references place it there.
      expect(rig.placed(note.id)!.method).toBe('refs');
      expect(rig.viewer.state().tray).toBe(0);
    }
  });

  test('the frame is swapped while the page is open, the slot folds to nothing and comes back', async () => {
    adPage(1);
    const note = noteOver(rectOf($('#ad-right iframe')));
    const kv = await seed([note]);
    const rig = await load(kv);
    await until(() => onBox(rig, note.id, $('#ad-right iframe')), 'on the first frame');
    // Ad rotation: a new frame in the same slot.
    $('#ad-right').innerHTML = ad(40);
    await until(() => onBox(rig, note.id, $('#ad-right iframe')), 'on the new frame');
    // The slot is empty for a moment: the note is hidden, not moved.
    $('#ad-right').innerHTML = '';
    await wait(SETTLE_MAX_MS + 500);
    expect(rig.viewer.state().tray).toBe(0);
    expect(rig.placed(note.id)).toBeTruthy();
    // Filled again, later.
    $('#ad-right').innerHTML = ad(41);
    await until(() => onBox(rig, note.id, $('#ad-right iframe')), 'back on the refilled slot');
    expect(rig.viewer.state().tray).toBe(0);
  });

  test('a slot filled late: the note waits, then comes back on it', async () => {
    adPage(1);
    const note = noteOver(rectOf($('#ad-right iframe')));
    const kv = await seed([note]);
    adPage(2);
    $('#ad-right').innerHTML = '';
    const rig = await load(kv);
    setTimeout(() => {
      $('#ad-right').innerHTML = ad(3);
    }, 300);
    await until(
      () => !!$('#ad-right iframe') && onBox(rig, note.id, $('#ad-right iframe')),
      'on the late frame',
    );
    expect(rig.viewer.state().tray).toBe(0);
  });

  test('another ad network fills the slot with its own frame, or none, and the words after it change: the note stays where it was written', async () => {
    // As on a clock site: the slot sits in a block of its own with a stable id, under a row of
    // clocks with no words, and the words after it are a city's weather that changes.
    const clockPage = (fill: string, after: string) => {
      document.body.innerHTML = `${STYLE}<main><h1>World clocks</h1>
        <p>The exact time now in your zone, kept right by an atomic clock.</p>
        <p class="clocks">10:42:17 - 22:42:17 - 03:42:17 - 18:42:17 - 07:42:17</p>
        <div id="ads" style="width:700px;padding:20px 0">${fill}</div>
        <p>${after}</p></main>`;
    };
    const google = `<div class="slot"><div class="wrap">${ad(1)}</div></div>`;
    clockPage(google, 'Los Angeles is sunny and warm this afternoon by the sea');
    const note = noteOver(rectOf($('#ads iframe')));
    const at = $('#ads iframe').getBoundingClientRect();
    const kv = await seed([note]);
    const fills = [
      // Another network: its own frame, with an id of its own, in other wrappers.
      `<div class="fs"><section><iframe id="fs-ad-7f3a" width="300" height="250" style="border:0;display:block" srcdoc="<p>Shoes</p>"></iframe></section></div>`,
      // No ad at all on this load.
      '',
      google,
    ];
    for (const [i, fill] of fills.entries()) {
      closeAll();
      clockPage(fill, 'Reykjavik has light snow and a strong north wind tonight');
      const rig = await load(kv);
      // Over content that is not the page's own: placed by where it sits in the page's flow.
      await until(() => !!rig.placed(note.id), `placed, load ${i + 1}`);
      expect(rig.viewer.state().tray, `load ${i + 1}`).toBe(0);
      const p = rig.placed(note.id)!;
      // Where it was written on the page, with the ink at its size.
      expect(Math.abs(p.origin.x - (at.left + scrollX)), `x, load ${i + 1}`).toBeLessThan(3);
      expect(Math.abs(p.origin.y - (at.top + scrollY)), `y, load ${i + 1}`).toBeLessThan(3);
      expect(p.scale).toBe(1);
    }
  });

  test('two look-alike slots, and a new slot ahead of them: the note stays where it was written on the page, not with a slot', async () => {
    adPage(1);
    // The second slot, with no id: the page's own part round it is the main column.
    const second = document.querySelectorAll('.slot')[1]!.querySelector('iframe')!;
    const note = noteOver(rectOf(second));
    const at = second.getBoundingClientRect();
    const kv = await seed([note]);
    adPage(2);
    // One more slot at the top: the slots after it move down. The note is the page's, at its place.
    $('main').insertAdjacentHTML('afterbegin', `<div class="slot">${ad(99)}</div>`);
    const rig = await load(kv);
    await until(() => !!rig.placed(note.id), 'placed');
    const p = rig.placed(note.id)!;
    expect(Math.abs(p.origin.x - (at.left + scrollX))).toBeLessThan(3);
    expect(Math.abs(p.origin.y - (at.top + scrollY))).toBeLessThan(3);
    expect(rig.viewer.state().tray).toBe(0);
  });

  test('a slot whose words round it are gone stays where it was written while the page round it is there, and goes to the tray when that is gone', async () => {
    adPage(1);
    const second = document.querySelectorAll('.slot')[1]!.querySelector('iframe')!;
    const note = noteOver(rectOf(second));
    const at = second.getBoundingClientRect();
    const kv = await seed([note]);
    document.body.innerHTML = `${STYLE}<main><h1>Gardening weekly</h1>
      <p>Roses need sun for six hours a day and water at the roots in the morning.</p>
      <div class="slot" id="ad-right">${ad(3)}</div><p>A new paragraph now follows the first slot here.</p></main>`;
    let rig = await load(kv);
    await until(() => !!rig.placed(note.id), 'placed');
    expect(Math.abs(rig.placed(note.id)!.origin.y - (at.top + scrollY))).toBeLessThan(3);
    expect(rig.viewer.state().tray).toBe(0);
    // Another page at this address, with nothing of the column the note was written in.
    closeAll();
    document.body.innerHTML = `${STYLE}<div class="shop"><p>Seeds and tools for every garden, sent the next day.</p></div>`;
    rig = await openViewer(kv);
    await rig.viewer.ready;
    await until(() => rig.viewer.state().tray === 1, 'in the tray');
    expect(rig.placed(note.id)).toBeUndefined();
  });

  test('the section round a slot is removed: the note goes to the tray, not to what now sits at its old path', async () => {
    const page = (both: boolean) => {
      const pair = `<section id="pairsec"><p>Two boxes below are filled by another site, and the column beside them.</p>
        <div id="pair" style="display:flex;gap:20px"><div class="slot" id="sa">${ad(1)}</div>
        <p id="side">Visitors today and the gold price are listed in this side column.</p></div></section>`;
      document.body.innerHTML = `${STYLE}<main><h1>World clock</h1>${both ? pair : ''}
        <section id="story"><div class="slot" id="sc">${ad(2)}</div>
        <p>Railway companies needed one time for a whole line of stations.</p></section></main>`;
    };
    page(true);
    const note = noteOver(rectOf($('#sa iframe')));
    expect(note.anchor.box!.up.at(-1)!.id).toBe('pair');
    const kv = await seed([note]);
    // The section is gone. The story's slot now sits where the old path to the section led.
    page(false);
    const rig = await load(kv);
    await until(() => rig.viewer.state().tray === 1, 'in the tray');
    expect(rig.placed(note.id)).toBeUndefined();
  });

  test('a slot that holds its ad alone is part of the slot: removed from a scrolling box, the note stays in that box where it was', async () => {
    const page = (slot: boolean, top = 0) => {
      document.body.innerHTML = `${STYLE}<main><h1>Clocks</h1><div id="scroller" style="height:220px;overflow:auto;padding:8px">
        <p id="sp1">This box scrolls on its own. Its first line stays put inside it.</p>
        ${slot ? `<div class="slot" id="sd" style="width:600px;margin:0 0 12px">${ad(4).replace('height="250"', 'height="100"')}</div>` : ''}
        <p>Below the small box the scrolling text carries on with notes about daylight saving.</p>
        <p style="height:400px">Some countries changed their clocks twice a year, others never did.</p></div></main>`;
      $('#scroller').scrollTop = top;
    };
    page(true);
    const note = noteOver(rectOf($('#sd iframe'), 10));
    const b = note.anchor.box!;
    expect(b.n).toBe(2);
    expect(b.up.at(-1)!.id).toBe('scroller');
    const from = (el: Element) => note.anchor && el.getBoundingClientRect().bottom + scrollY;
    const gap = rectOf($('#sd iframe'), 10).y - 10 - from($('#sp1'));
    const kv = await seed([note]);
    // The slot is removed, and the box is scrolled: the note stays under the first line, in the box.
    // Its references in the box place it, as the quick rung does before the page's text is built.
    page(false, 30);
    const rig = await load(kv);
    await until(() => rig.placed(note.id)?.method === 'refs', 'placed');
    const p = rig.placed(note.id)!;
    expect(Math.abs(p.origin.y - from($('#sp1')) - gap)).toBeLessThan(3);
    expect(rig.viewer.state().tray).toBe(0);
  });

  test('the page round a slot takes another width: the note follows the slot that kept its size, as the page centres it', async () => {
    document.body.innerHTML = `${STYLE}<main><p>The article starts here, with words of the page's own above the bar.</p></main>
      <div id="bar" style="position:absolute;left:0;right:0;top:200px;height:110px;display:flex;justify-content:center;align-items:center">
      <span>Advertisement</span><div id="se" style="width:600px;height:90px">${ad(5).replace('width="300" height="250"', 'width="600" height="90"')}</div></div>`;
    const note = noteOver(rectOf($('#se iframe'), 20));
    expect(note.anchor.box!.up.at(-1)!.id).toBe('bar');
    const kv = await seed([note]);
    const at = (): number =>
      rig.placed(note.id)!.origin.x - ($('#se').getBoundingClientRect().left + scrollX);
    const rig = await load(kv);
    // In the layout it was written in, the flow of its column places it; in another, the slot.
    await until(() => /^(box|refs)$/.test(rig.placed(note.id)?.method ?? ''), 'placed');
    const x0 = at();
    await page.viewport(800, 900);
    await settle();
    expect(Math.abs(at() - x0)).toBeLessThan(2);
    await page.viewport(1000, 900);
    await settle();
    expect(Math.abs(at() - x0)).toBeLessThan(2);
  });

  test('a note written over an ad before the box chunk came in gets its box part, and comes back when the slot shows another ad', async () => {
    adPage(1);
    const frame = $('#ad-right iframe');
    const r = rectOf(frame);
    dropModel(document);
    // Described without the box chunk: an anchor on the frame with no box part.
    const d = describeInk(ctx(), r);
    expect(d.anchor.type).toBe('media');
    expect(d.anchor.box).toBeUndefined();
    const note = noteOf(d, [
      [r.x, r.y],
      [r.x + r.w, r.y + r.h],
    ]);
    const kv = await seed([note]);
    let rig = await load(kv);
    await until(() => !!rig.notes().find((n) => n.id === note.id)?.anchor.box, 'the box part');
    await settle();
    closeAll();
    // Another load: the slot shows another ad, at another address.
    adPage(7);
    rig = await load(kv);
    await until(() => onBox(rig, note.id, $('#ad-right iframe')), 'on the slot');
    expect(rig.viewer.state().tray).toBe(0);
  });

  test('a player whose timer runs and whose title changes, and which replaces its video, keeps the note', async () => {
    const player = (title: string) => `<div class="player" style="position:relative;width:480px;height:270px">
        <video style="width:480px;height:270px;background:#222;display:block"></video>
        <div class="title" style="position:absolute;top:6px;left:8px;color:#fff;font-size:22px">${title}</div>
        <div class="timer" style="position:absolute;bottom:6px;left:8px;color:#fff;font-size:22px">0:02 / 0:15</div></div>`;
    const pagex = (title: string) => {
      document.body.innerHTML = `${STYLE}<main><h1>Clocks of the world</h1><p>Tokyo time now: 12:38am</p>
        <div id="spot">${player(title)}</div><p>More videos are below this line every day.</p></main>`;
    };
    pagex("China: Weihe River's Role in Shaping Chinese Civilization");
    const note = noteOver(rectOf($('.player'), 4));
    const kv = await seed([note]);
    pagex('Ten bridges of Paris at night');
    const rig = await load(kv);
    await until(() => onBox(rig, note.id, $('video')), 'on the video');
    let t = 2;
    const tick = setInterval(() => {
      t++;
      $('.timer').textContent = `0:${String(t).padStart(2, '0')} / 0:15`;
    }, 100);
    try {
      await wait(600);
      $('#spot').innerHTML = player('A new video on lighthouses');
      await until(() => onBox(rig, note.id, $('video')), 'on the new video');
      await wait(SETTLE_MAX_MS + 500);
      expect(rig.viewer.state().tray).toBe(0);
    } finally {
      clearInterval(tick);
    }
  });

  test('a picture whose source and text change stays on its place among the cards, and a removed card goes to the tray', async () => {
    const gif = (c: string) => `/no-such/dish-${c}.png`;
    const cards = (order: number[], src: (i: number) => string) => {
      document.body.innerHTML = `${STYLE}<main><h1>Recipes</h1>${order
        .map(
          (i) =>
            `<div class="card"><img width="200" height="120" style="display:block" src="${src(i)}" alt="Dish ${i}"><h3>Recipe card ${'ABCDE'[i]} of the week</h3></div>`,
        )
        .join('')}<p>The end of the list of cards.</p></main>`;
    };
    cards([0, 1, 2, 3], (i) => gif(`A${i}`));
    const img = document.querySelectorAll('img')[2]!;
    const note = noteOver(rectOf(img, 10));
    expect(note.anchor.box!.up[0]!.tag).toBe('img');
    const kv = await seed([note]);
    // New pictures and new alt text everywhere; the cards are in another order.
    cards([3, 2, 1, 0], (i) => gif(`B${i}`));
    for (const el of document.querySelectorAll('img')) el.alt = 'Photo';
    let rig = await load(kv);
    const want = document.querySelectorAll('img')[1]!;
    await until(() => onBox(rig, note.id, want), 'on card C');
    closeAll();
    cards([0, 1, 3], (i) => gif(`C${i}`));
    for (const el of document.querySelectorAll('img')) el.alt = 'Photo';
    rig = await openViewer(kv);
    await rig.viewer.ready;
    await until(() => rig.viewer.state().tray === 1, 'in the tray');
  });

  test('a picture moved to another section, at another size, with other words round it, keeps the note by its address', async () => {
    const fig = (w: number) =>
      `<figure style="margin:0;width:${w + 8}px"><a href="#press"><img width="${w}" height="${w}" style="display:block" src="/no-such/thumb/wine-press.png/250px-wine-press.png"></a><figcaption>An early wine press.</figcaption></figure>`;
    document.body.innerHTML = `${STYLE}<main><section><h2>Origins</h2><p>Presses for wine and olives were known long before.</p></section><section><h2>The press</h2><p>He adopted the basic design of the screw press and made it his own.</p>${fig(240)}<p>The screw allowed direct pressure on a flat plane.</p></section></main>`;
    const note = noteOver(rectOf($('img'), 20));
    expect(note.anchor.box!.up[0]!.tag).toBe('img');
    const kv = await seed([note]);
    // A year later: the same picture, smaller, in the first section, between other words.
    document.body.innerHTML = `${STYLE}<main><section><h2>Origins</h2><div class="thumb">${fig(180)}</div><p>Screw presses were used across Europe for many purposes.</p></section><section><h2>The press</h2><p>The basic design was adopted and mechanised.</p></section></main>`;
    let rig = await load(kv);
    const r = $('img').getBoundingClientRect();
    const p = rig.placed(note.id)!;
    expect(p.method).toBe('media');
    expect(p.anchorBox.y).toBeCloseTo(r.top + scrollY, 0);
    expect(p.anchorBox.w).toBeCloseTo(180, 0);
    expect(rig.viewer.state().tray).toBe(0);
    // Two pictures at that address, both between other words: neither is known to be the one.
    closeAll();
    document.body.innerHTML = `${STYLE}<main><section><h2>Origins</h2><div class="thumb">${fig(180)}</div><p>Screw presses were used across Europe for many purposes.</p></section><section><h2>Later presses</h2><p>Iron frames replaced the wooden ones.</p><div class="thumb">${fig(180)}</div><p>The basic design was adopted and mechanised.</p></section></main>`;
    rig = await load(kv);
    expect(rig.placed(note.id)).toBeUndefined();
    expect(rig.viewer.state().tray).toBe(1);
  });

  test('another picture under the same file name, as a rotating ad shows, with other words round it, does not take the note', async () => {
    const ad = (c: number) =>
      `<div class="slot"><img width="300" height="250" style="display:block" src="/no-such/creative/${c}/banner_300x250.png"></div>`;
    document.body.innerHTML = `${STYLE}<main><section><h2>Roses</h2><p>Roses need sun for six hours a day and water at the roots.</p>${ad(111)}<p>Tomatoes grow best against a warm wall and like a deep soak.</p></section></main>`;
    const note = noteOver(rectOf($('img'), 20));
    expect(note.anchor.box!.up[0]!.tag).toBe('img');
    const kv = await seed([note]);
    // The words the picture sat between are gone, and another creative under the same name sits elsewhere.
    document.body.innerHTML = `${STYLE}<main><section><h2>Bulbs</h2><p>Plant tulip bulbs in the autumn, a hand deep, pointed end up.</p><aside>${ad(222)}</aside><p>Lift them once the leaves turn yellow in early summer.</p></section></main>`;
    const rig = await load(kv);
    expect(rig.placed(note.id)).toBeUndefined();
    expect(rig.viewer.state().tray).toBe(1);
  });

  test('before the page text is read, the quick rung places a note on a picture as its ladder would, and leaves a frame to the box rung', () => {
    adPage(1);
    $('main').insertAdjacentHTML(
      'beforeend',
      '<figure><img id="pic" width="300" height="200" style="display:block" src="/no-such/harbour.png"><figcaption>The harbour at dawn</figcaption></figure>',
    );
    const pic = noteOver(rectOf($('#pic'), 20));
    expect(pic.anchor.box!.up[0]!.tag).toBe('img');
    const ad = noteOver(rectOf($('#ad-right iframe')));
    expect(ad.anchor.box!.up[0]!.tag).toBe('iframe');
    dropModel(document);
    const c = ctx();
    const res = createResolver(c);
    useBox(res, c);
    // On a long page the text is read in idle slices; till then the quick rung places what it can.
    const q = res.quick!(pic.anchor, pic.frame)!;
    expect(q.method).toBe('path');
    const full = res.resolve(pic.anchor, pic.frame)!;
    expect(q.origin).toEqual(full.origin);
    expect(q.scale).toBe(full.scale);
    expect(res.quick!(ad.anchor, ad.frame)).toBeUndefined();
  });

  test('a note saved before boxes, on the words of a player, cannot be placed by its box: it goes to the tray', async () => {
    document.body.innerHTML = `${STYLE}<main><p>Tokyo time now: 12:38am</p><div class="player" style="position:relative;width:480px;height:270px">
      <video style="width:480px;height:270px;background:#222;display:block"></video>
      <div class="title" style="position:absolute;top:6px;left:8px;color:#fff;font-size:22px">China: Weihe River's Role</div></div></main>`;
    dropModel(document);
    const r = rectOf($('.title'), 0);
    const d = describeInk(ctx(), r);
    expect(d.anchor.type).toBe('text');
    const s = makeStroke(
      [
        { x: r.x, y: r.y, p: 0.5, t: 0 },
        { x: r.x + 40, y: r.y + 10, p: 0.5, t: 9 },
      ],
      d.origin,
      {
        tool: 'pen',
        color: 'ink-1',
        w: 2,
      },
    );
    const old: Note = {
      id: newId(),
      createdAt: 1,
      updatedAt: 1,
      device: 't',
      kind: 'ink',
      anchor: d.anchor,
      frame: d.frame,
      strokes: [s],
    };
    const kv = await seed([old]);
    $('.title').textContent = 'Lighthouses of the north';
    const rig = await openViewer(kv);
    await rig.viewer.ready;
    await until(() => rig.viewer.state().tray === 1, 'in the tray');
  });
});

/** The frame box an earlier version saved with a note written inside a frame (FORMAT "Frames"). */
type View = { sx: number; sy: number };
const viewOf = (doc: Document): View => ({
  sx: doc.defaultView?.scrollX ?? 0,
  sy: doc.defaultView?.scrollY ?? 0,
});
const r4 = (n: number): number => Math.round(n * 1e4) / 1e4;
/**
 * The box part of a frame element in this page, for the frame's own notes. Its first level is the
 * frame's content box, which is the frame's page; the others hold where that content box starts
 * on them. A note in the frame adds its place on it (frameAt).
 */
function frameBoxOf(ctx: AnchorContext, el: Element): BoxAnchor {
  const r = el.getBoundingClientRect();
  const v = viewOf(ctx.doc);
  const b = boxPart(ctx, el, { x: r.left + el.clientLeft + v.sx, y: r.top + el.clientTop + v.sy });
  b.up[0] = { ...b.up[0]!, x: 0, y: 0, w: el.clientWidth, h: el.clientHeight };
  return b;
}

/** A frame's box part with a note's place: o is the note origin in the frame's own document. */
function frameAt(b: BoxAnchor, o: Point, v: View): BoxAnchor {
  const px = o.x - v.sx;
  const py = o.y - v.sy;
  return {
    ...b,
    up: b.up.map((L) => ({ ...L, x: r4(L.x + px / (L.w || 1)), y: r4(L.y + py / (L.h || 1)) })),
  };
}

/** The outermost svg of an svg element. */

describe('a frame whose document the top page can read', () => {
  test('the note follows the frame’s words when a line comes above them, and stays over the frame when they are gone', async () => {
    document.body.innerHTML = `${STYLE}<main><h1>A document shown in a box</h1>
      <iframe id="doc" style="width:600px;height:200px;border:1px solid #999;display:block" src="/src/anchor/inframe.fixture.html"></iframe></main>`;
    const f = $('#doc') as HTMLIFrameElement;
    await until(() => !!f.contentDocument?.getElementById('d2'), 'the frame loaded');
    const fd = f.contentDocument!;
    const words = fd.getElementById('d2')!.getBoundingClientRect();
    const fr = f.getBoundingClientRect();
    const r = { x: fr.left + 1 + words.left + scrollX, y: fr.top + 1 + words.top + scrollY, w: 200, h: 20 };
    dropModel(document);
    const c: AnchorContext = ctx();
    c.boxed = boxed(c);
    useInFrame({ resolve: () => null, invalidate: () => {} }, c, () => {});
    const d = c.boxed!(describeInk(c, r), r);
    expect(d.anchor.box?.doc?.tag).toBe('p');
    const note = noteOf(d, [
      [r.x, r.y],
      [r.x + r.w, r.y + r.h],
    ]);
    const kv = await seed([note]);
    const rig = await load(kv);
    await until(() => !!rig.placed(note.id), 'placed');
    const y0 = rig.placed(note.id)!.origin.y;
    // A line comes at the top of the frame's document: the note moves down with the words.
    const p = fd.createElement('p');
    p.textContent = 'A line added later, at the top of the shown document.';
    fd.body.prepend(p);
    const dy = fd.getElementById('d2')!.getBoundingClientRect().top - words.top;
    expect(dy).toBeGreaterThan(10);
    await until(() => Math.abs(rig.placed(note.id)!.origin.y - y0 - dy) < 2, 'on the words');
    // The words are gone: the note stays over the frame, out of the tray.
    fd.body.innerHTML = '<p>This document was replaced. It holds a short notice and nothing else now.</p>';
    await until(() => Math.abs(rig.placed(note.id)!.origin.y - y0) < 2, 'over the frame');
    await settle();
    expect(rig.viewer.state().tray).toBe(0);
  });
});

describe('a frame note in the top page', () => {
  test('a note written in a frame that no frame can show is drawn over that frame, at its place', async () => {
    adPage(1);
    const el = $('#ad-right iframe');
    const fb = frameBoxOf(ctx(), el);
    expect(fb.up[0]).toMatchObject({ tag: 'iframe', x: 0, y: 0, w: 300, h: 250 });
    const box = frameAt(fb, { x: 30, y: 40 }, { sx: 0, sy: 0 });
    const s = makeStroke(
      [
        { x: 0, y: 0, p: 0.5, t: 0 },
        { x: 50, y: 20, p: 0.5, t: 9 },
      ],
      { x: 0, y: 0 },
      {
        tool: 'pen',
        color: 'ink-1',
        w: 2,
      },
    );
    const frameNote: Note = {
      id: newId(),
      createdAt: 1,
      updatedAt: 1,
      device: 't',
      kind: 'ink',
      anchor: {
        type: 'text',
        quote: { exact: 'Offer number 1', prefix: '', suffix: ': buy 7 widgets' },
        path: { css: 'body > p', xpath: '/html/body/p' },
        pos: { start: 0, end: 14 },
        hash: '',
        place: 'on',
        frame: { url: 'https://ads.example/x?1', path: { css: '', xpath: '(//iframe|//frame)[1]' }, box },
      },
      frame: { w: 280, h: 30, fontPx: 20, viewportW: 300 },
      strokes: [s],
    };
    const kv = await seed([frameNote]);
    adPage(7);
    const rig = await openViewer(kv);
    await rig.viewer.ready;
    // No frame shows it: the top page's frame desk says so.
    (rig.viewer as InkViewer).claim?.([]);
    await rig.cmd();
    await until(() => rig.placed(frameNote.id)?.method === 'box', 'drawn over the frame');
    const p = rig.placed(frameNote.id)!;
    const r = $('#ad-right iframe').getBoundingClientRect();
    expect(Math.abs(p.origin.x - (r.left + scrollX + 30))).toBeLessThan(2);
    expect(Math.abs(p.origin.y - (r.top + scrollY + 40))).toBeLessThan(2);
    expect(rig.viewer.state().tray).toBe(0);
    // The frame and its slot are gone for good, and the section round them is still there: the
    // note keeps its place in that section.
    const before = { ...p.origin };
    $('#ad-right').remove();
    await until(() => !!rig.placed(frameNote.id) && !$('#ad-right'), 'on the section round the slot');
    await settle();
    const q = rig.placed(frameNote.id)!;
    expect(Math.abs(q.origin.x - before.x)).toBeLessThan(2);
    expect(Math.abs(q.origin.y - before.y)).toBeLessThan(2);
    expect(rig.viewer.state().tray).toBe(0);
    // Its words are the frame's: the top page never puts it on words of its own, even when the
    // section is gone and the page shows those words.
    $('main').remove();
    document.body.insertAdjacentHTML('beforeend', '<p>Offer number 1: buy 7 widgets today</p>');
    await until(() => rig.viewer.state().tray === 1, 'in the tray once the section is gone');
  });
});

describe('notes over ad slots are the page’s, shown at once whatever the slot does', () => {
  const ROW =
    '<style>#row{display:grid;grid-template-columns:300px 100px 300px;height:250px}#left{grid-column:1}#right{grid-column:3}.slot{width:auto;margin:0}</style>';
  const frame = (id: string, w = 300, h = 250) =>
    `<iframe id="${id}" width="${w}" height="${h}" style="border:0;display:block" srcdoc="<p style='font:20px Arial'>Offer ${id}</p>"></iframe>`;
  const page = (left: string, right = frame('r-1'), moved = false) => {
    document.body.innerHTML = `${STYLE}${ROW}<main><h1>World clocks</h1>
      <p>The exact time now in your zone, kept right by an atomic clock in the lab.</p>
      <div id="row">${moved ? '' : `<div class="slot" id="left">${left}</div>`}<div class="slot" id="right">${right}</div></div>
      <p id="after">Sunrise and sunset times for every city of the world are listed below the clocks.</p>
      ${moved ? `<div class="slot" id="left">${left}</div>` : ''}</main>`;
  };
  /** The notes of the owner's test: inside, over each edge, across both slots, and on the words next to them. */
  const write = (): Note[] => {
    page(frame('l-1'));
    const l = $('#left iframe').getBoundingClientRect();
    const r = $('#right iframe').getBoundingClientRect();
    const a = $('#after').getBoundingClientRect();
    const box = (x: number, y: number, w: number, h: number): Rect => ({
      x: x + scrollX,
      y: y + scrollY,
      w,
      h,
    });
    return [
      noteOver(box(l.left + 60, l.top + 60, 120, 80)),
      noteOver(box(l.right - 70, l.top + 80, 140, 60)),
      noteOver(box(r.left - 70, r.top + 120, 140, 60)),
      noteOver(box(l.right - 40, l.top + 180, r.left - l.right + 80, 40)),
      noteOver(box(a.left + 20, a.top, 160, a.height)),
    ];
  };
  const variants: [string, () => void][] = [
    ['present', () => page(frame('l-2'))],
    [
      'after 2 s',
      () => {
        page('');
        setTimeout(() => ($('#left').innerHTML = frame('l-3')), 2000);
      },
    ],
    [
      'after 5 s',
      () => {
        page('');
        setTimeout(() => ($('#left').innerHTML = frame('l-4')), 5000);
      },
    ],
    ['never', () => page('')],
    ['another creative', () => page(`<div class="other"><section>${frame('fs-ad-9c1e')}</section></div>`)],
    ['another size', () => page(frame('l-5', 728, 90))],
    [
      'collapsed',
      () => {
        page(frame('l-6'));
        setTimeout(() => (($('#left') as HTMLElement).style.display = 'none'), 300);
      },
    ],
    ['moved', () => page(frame('l-7'), frame('r-1'), true)],
    [
      'removed',
      () => {
        page(frame('l-8'));
        setTimeout(() => $('#left').remove(), 300);
      },
    ],
  ];

  test('every note is shown with the page, never waits, moves or goes, and the tray stays empty, for every way the slot loads', async () => {
    const notes = write();
    const kv = await seed(notes);
    const ids = notes.map((n) => n.id);
    // Where each note is when the slot is as it was written: the page position to keep.
    page(frame('l-1'));
    let rig = await load(kv);
    await until(() => ids.every((id) => rig.placed(id)), 'all placed as written');
    const want = new Map(ids.map((id) => [id, rig.placed(id)!.origin]));
    const report: string[] = [];
    for (const [name, make] of variants) {
      closeAll();
      make();
      const t0 = performance.now();
      rig = await openViewer(kv);
      // The placer is read through the tools' internals, so they load at once.
      void rig.cmd();
      // When each note is first placed after the viewer starts.
      const firstAt = new Map<string, number>();
      while (firstAt.size < ids.length && performance.now() - t0 < 3000) {
        for (const id of ids) if (!firstAt.has(id) && rig.placed(id)) firstAt.set(id, performance.now() - t0);
        await wait(5);
      }
      expect([...firstAt.keys()].sort(), `${name}: all shown`).toEqual([...ids].sort());
      // Then every 50 ms for six seconds: shown, at the same page position, and never in the tray.
      let gaps = 0;
      let moved = 0;
      let tray = 0;
      for (let i = 0; i < 120; i++) {
        for (const id of ids) {
          const p = rig.placed(id);
          if (!p) gaps++;
          else if (Math.hypot(p.origin.x - want.get(id)!.x, p.origin.y - want.get(id)!.y) > 2) moved++;
        }
        if (rig.viewer.state().tray) tray++;
        await wait(50);
      }
      const times = [...firstAt.values()];
      report.push(`${name}: shown ${Math.round(Math.min(...times))} to ${Math.round(Math.max(...times))} ms`);
      expect({ name, gaps, moved, tray }).toEqual({ name, gaps: 0, moved: 0, tray: 0 });
      // The note on the page's own words and the notes over the slots come together.
      const words = firstAt.get(ids[4]!)!;
      for (const id of ids.slice(0, 4))
        expect(firstAt.get(id)! - words, `${name}: with the page note`).toBeLessThan(50);
    }
    console.log(`slot variants: ${report.join('; ')}`);
  }, 120_000);
});
