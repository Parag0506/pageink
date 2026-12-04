/**
 * Notes on embedded boxes (anchor/box.ts): an ad slot whose frame changes on every load, a video
 * player with a running timer and a title that changes, a picture whose source changes, look-alike
 * slots and cards. The note stays on its box, never on another one, and never in the tray while the
 * part of the page that holds the box is there.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { closeAll, openViewer, type Rig, settle, until, wait } from '../app/testkit';
import { type InkViewer, SETTLE_MAX_MS } from '../app/view';
import { newId } from '../hash';
import { memoryKV } from '../store/memory';
import { emptyRecord } from '../store/patch';
import { createStore } from '../store/store';
import { makeStroke } from '../strokes/stroke';
import type { AnchorContext, BoxAnchor, Note, PageRecord, Point, Rect } from '../types';
import { boxed, boxPart, boxUnder, side } from './box';
import { describe as describeInk } from './describe';
import { pageIdentity } from './identity';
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
  const s = makeStroke(
    [
      { x: r.x, y: r.y + r.h, p: 0.5, t: 0 },
      { x: r.x + r.w / 2, y: r.y, p: 0.5, t: 10 },
      { x: r.x + r.w, y: r.y + r.h, p: 0.5, t: 20 },
    ],
    d.origin,
    { tool: 'pen', color: 'ink-1', w: 2 },
  );
  return {
    id: newId(),
    createdAt: 1,
    updatedAt: 1,
    device: 't',
    kind: 'ink',
    anchor: d.anchor,
    frame: d.frame,
    strokes: [s],
  };
}

async function seed(notes: Note[]): Promise<ReturnType<typeof memoryKV>> {
  const kv = memoryKV();
  const id = pageIdentity(location.href, document);
  const rec: PageRecord = { ...emptyRecord(id, 'seed'), notes, updatedAt: 1 };
  await createStore(kv).save(rec, id);
  return kv;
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
      expect(rig.placed(note.id)!.method).toBe('box');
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

  test('two look-alike slots: a new slot ahead of them does not take the note', async () => {
    adPage(1);
    // The second slot, with no id: only its place and the text round it tell it apart.
    const second = document.querySelectorAll('.slot')[1]!.querySelector('iframe')!;
    const note = noteOver(rectOf(second));
    expect(note.anchor.box!.post).toContain('Mulch');
    const kv = await seed([note]);
    adPage(2);
    // One more slot at the top: paths of the slots after it shift.
    $('main').insertAdjacentHTML('afterbegin', `<div class="slot">${ad(99)}</div>`);
    const rig = await load(kv);
    const want = document.querySelectorAll('.slot')[2]!.querySelector('iframe')!;
    await until(() => onBox(rig, note.id, want), 'on the same slot');
  });

  test('a slot whose words round it are gone goes to the tray, never to the other slot', async () => {
    adPage(1);
    const second = document.querySelectorAll('.slot')[1]!.querySelector('iframe')!;
    const note = noteOver(rectOf(second));
    const kv = await seed([note]);
    document.body.innerHTML = `${STYLE}<main><h1>Gardening weekly</h1>
      <p>Roses need sun for six hours a day and water at the roots in the morning.</p>
      <div class="slot" id="ad-right">${ad(3)}</div><p>A new paragraph now follows the first slot here.</p></main>`;
    const rig = await openViewer(kv);
    await rig.viewer.ready;
    await until(() => rig.viewer.state().tray === 1, 'in the tray');
    expect(rig.placed(note.id)).toBeUndefined();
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
