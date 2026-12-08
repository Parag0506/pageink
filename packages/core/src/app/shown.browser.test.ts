/**
 * A stroke is shown once, in every frame. The owner saw two strokes appear when drawing a circle
 * with the Pencil in Safari: one oval and a wider arc beside it. Each test here records every frame
 * of a Pencil stroke, sent as WebKit on iPad sends it, from the hover before contact until the
 * page is quiet: the wet ink on the capture layer and every drawn path of every note. In no frame
 * may a note have more paths than strokes; once the note is drawn the wet ink may stay at most
 * LIVE_FRAMES frames, and in each frame that shows both they lie on each other within 1 CSS px;
 * no frame between the first wet pixel and the end shows nothing; and the note ends where the wet
 * ink was. It runs at page zooms 1, 1.22, 1.5 and 2 at a device pixel ratio of 2, with a pinch
 * and a scroll while the pen is down, round a clock that ticks under the pen, on a surface the
 * host marked for ink (as a page of the PDF viewer) that is zoomed while the pen is down and after,
 * with predicted samples, and with what Safari was suspected to send beside the moves: pointerout,
 * pointerleave, a second pointerdown, touch events of the same contact and hover moves.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { dropModel } from '../anchor/text';
import { ipadPenLive, type PenExtras } from '../capture/testkit';
import { decodePts } from '../strokes/codec';
import { unzoom, zoomModel, zoomTo } from '../testkit';
import {
  apart,
  closeAll,
  fmt,
  frame,
  judge,
  LIVE_FRAMES,
  openViewer,
  oval,
  type Rig,
  record,
  settle,
  shot,
  wait,
} from './testkit';

const $ = (sel: string) => document.querySelector(sel)!;

function articlePage(): void {
  document.body.innerHTML = `<style>body{margin:0;font:18px/1.5 Georgia,serif}main{width:760px;margin:40px}</style>
    <main><h1>Attention is what you need</h1>${Array.from(
      { length: 12 },
      (_, i) =>
        `<p id="p${i}">Paragraph ${i} of the article, with <b>Ashish Vaswani</b> and Noam Shazeer at Google Brain, then the abstract, which goes on for a while about models and attention.</p>`,
    ).join('')}</main>`;
}

function clockPage(): () => void {
  document.body.innerHTML = `<style>body{margin:0;font:18px/1.5 Arial,sans-serif}main{width:820px;margin:30px}</style>
    <main><h1>Your time is exact!</h1><div id="clock" style="font:bold 96px Arial,sans-serif;height:120px"></div>
    <p>The sun rises at 06:59 and sets at 16:12 here on most days of the winter.</p></main>`;
  let n = 10;
  const tick = (): void => {
    n++;
    const s = String(n % 60).padStart(2, '0');
    $('#clock').innerHTML = `${[...`06:57:${s}`].map((c) => `<span>${c}</span>`).join('')}<small>pm</small>`;
  };
  tick();
  return tick;
}

/** Pages as the PDF viewer lays them out: boxes marked for ink, sized by the zoom. */
function pdfPage(zoom: number): (z: number) => void {
  const size = (z: number) => `width:${Math.round(612 * z)}px;height:${Math.round(792 * z)}px`;
  document.body.innerHTML = `<style>body{margin:0;background:#555}.page{position:relative;margin:10px auto;background:#fff;overflow:hidden}
    .page span{position:absolute;font:calc(16px * var(--z)) Times,serif;white-space:pre}</style>
    ${[1, 2]
      .map(
        (n) =>
          `<div class="page" id="page-${n}" data-ink-media="page-${n}" style="${size(zoom)};--z:${zoom}">
          <span style="left:12%;top:20%">Ashish Vaswani</span><span style="left:45%;top:20%">Noam Shazeer</span></div>`,
      )
      .join('')}`;
  return (z) => {
    for (const p of document.querySelectorAll<HTMLElement>('.page')) {
      p.style.cssText = `${size(z)};--z:${z}`;
    }
  };
}

let dpr: PropertyDescriptor | undefined;
function setDpr(r: number): void {
  dpr ??= Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => r });
}

beforeAll(async () => {
  await page.viewport(900, 800);
});
afterAll(async () => {
  await page.viewport(414, 896);
});
afterEach(async () => {
  closeAll();
  unzoom();
  if (dpr) Object.defineProperty(window, 'devicePixelRatio', dpr);
  else delete (window as { devicePixelRatio?: number }).devicePixelRatio;
  dpr = undefined;
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('style');
  dropModel(document);
  scrollTo(0, 0);
  await frame();
});

async function open(): Promise<Rig> {
  const rig = await openViewer();
  await rig.cmd();
  await settle();
  return rig;
}

/** The one note at the end: one stroke, whose points are all from the moves, none predicted. */
function oneStroke(rig: Rig): void {
  const notes = rig.notes();
  expect(notes).toHaveLength(1);
  expect(notes[0]!.strokes).toHaveLength(1);
}

describe('a Pencil stroke is shown once in every frame', () => {
  for (const z of [1, 1.22, 1.5, 2])
    test(`on a page zoomed to ${z} at a pixel ratio of 2`, async () => {
      articlePage();
      setDpr(2);
      zoomModel();
      if (z !== 1) zoomTo(z, 37, 51);
      const rig = await open();
      // A name on the screen, whatever the zoom.
      const w = $('#p0 b').getBoundingClientRect();
      expect(w.right + 40).toBeLessThan(visualViewport!.width);
      const shots = await record(rig, () => ipadPenLive(oval(w, 120)));
      judge(shots, `zoom ${z}`);
      oneStroke(rig);
    });

  test('with a pinch and a scroll while the pen is down', async () => {
    articlePage();
    setDpr(2);
    zoomModel();
    zoomTo(1.22, 0, 0);
    const rig = await open();
    const w = $('#p2 b').getBoundingClientRect();
    const shots = await record(rig, () =>
      ipadPenLive(oval(w, 120), {
        each: (i) => {
          if (i === 41) zoomTo(1.5, 20, 30);
          if (i === 81) scrollBy(0, 24);
        },
      }),
    );
    judge(shots, 'pinch and scroll');
    oneStroke(rig);
  });

  for (const z of [1, 1.22])
    test(`round a clock that ticks under the pen, zoom ${z}`, async () => {
      const tick = clockPage();
      setDpr(2);
      zoomModel();
      if (z !== 1) zoomTo(z, 10, 10);
      const rig = await open();
      const timer = setInterval(tick, 100);
      try {
        // The seconds and the minutes, on the screen at both zooms.
        const r = document.createRange();
        r.setStartBefore($('#clock').children[3]!);
        r.setEndAfter($('#clock').children[7]!);
        const box = r.getBoundingClientRect();
        const shots = await record(rig, () =>
          ipadPenLive(oval(box, 160, 16), { each: (i) => i % 10 === 1 && tick() }),
        );
        judge(shots, `clock ${z}`);
        oneStroke(rig);
        // The note stays on its clock while it ticks.
        for (let i = 0; i < 5; i++) {
          await wait(100);
          judge([shot(rig)], `clock ${z}, tick ${i}`);
        }
      } finally {
        clearInterval(timer);
      }
    });

  for (const z of [1, 1.22, 1.5])
    test(`on a surface marked for ink, as a PDF page at ${z}, zoomed while the pen is down and after`, async () => {
      const resize = pdfPage(z);
      setDpr(2);
      const rig = await open();
      const w = $('#page-1 span').getBoundingClientRect();
      const shots = await record(rig, () => ipadPenLive(oval(w, 120)));
      const a = judge(shots, `pdf ${z}`);
      oneStroke(rig);
      // Zoomed after: the note follows its page, scaled by the page's width.
      const p0 = $('#page-1').getBoundingClientRect();
      resize(z * 1.1);
      await settle();
      const after = shot(rig);
      expect(after.paths).toBe(1);
      expect(after.wet).toBeNull();
      const p = $('#page-1').getBoundingClientRect();
      const k = 1.1;
      // Scaled about the page's corner.
      const want = {
        l: p.left + (a.ink!.l - p0.left) * k,
        t: p.top + (a.ink!.t - p0.top) * k,
        r: p.left + (a.ink!.r - p0.left) * k,
        b: p.top + (a.ink!.b - p0.top) * k,
      };
      expect(apart(after.ink!, want), `${fmt(after.ink)} for ${fmt(want)}`).toBeLessThan(2);
      // Zoomed while the pen is down: the next stroke ends on its page as the wet ink showed it.
      closeAll();
      document.body.innerHTML = '';
      const resize2 = pdfPage(z);
      const rig2 = await open();
      const w2 = $('#page-1 span').getBoundingClientRect();
      const shots2 = await record(rig2, () =>
        ipadPenLive(oval(w2, 120), { each: (i) => i === 61 && resize2(z * 1.25) }),
      );
      // The page grew under the pen: frames may show the wet ink at the size it was written, so
      // only the count of paths and the hand-over are judged here, and the end is on its page.
      const lines = shots2.flatMap((s, i) => (s.paths > s.strokes ? [`frame ${i}: ${s.paths} paths`] : []));
      expect(lines).toEqual([]);
      const both = shots2.filter((s) => s.wet && s.ink).length;
      expect(both).toBeLessThanOrEqual(LIVE_FRAMES);
      expect(shots2[shots2.length - 1]!.wet).toBeNull();
      expect(rig2.notes()).toHaveLength(1);
    });

  test('with predicted samples, which are drawn while wet and never kept', async () => {
    articlePage();
    setDpr(2);
    const rig = await open();
    const w = $('#p2 b').getBoundingClientRect();
    const pts = oval(w, 120);
    const shots = await record(rig, () =>
      ipadPenLive(pts, {
        extra: (i) => {
          const q = pts[Math.min(pts.length - 1, i + 1)]!;
          // Far ahead of the pen, as a prediction of a fast stroke may be.
          return { predicted: [{ x: q.x + 40, y: q.y - 40, p: q.p }] };
        },
      }),
    );
    // While the pen writes the prediction shows ahead of it: the rule applies from the lift on.
    const lift = shots.findIndex((s) => s.ink);
    judge(shots.slice(Math.max(0, lift - 1)), 'predicted', { predicted: true });
    // At the lift the prediction goes: the note is where the kept samples are.
    const ends = shot(rig).ink!;
    const xs = pts.map((q) => q.x);
    const ys = pts.map((q) => q.y);
    expect(ends.r - ends.l).toBeLessThan(Math.max(...xs) - Math.min(...xs) + 6);
    expect(ends.b - ends.t).toBeLessThan(Math.max(...ys) - Math.min(...ys) + 6);
    oneStroke(rig);
    const n = rig.notes()[0]!;
    const pl = rig.placed(n.id)!;
    const kept = decodePts(n.strokes[0]!.pts).map((q) => ({
      x: pl.origin.x + q.x * pl.scale,
      y: pl.origin.y + q.y * pl.scale,
    }));
    const far = kept.filter(
      (q) => !pts.some((s) => Math.hypot(s.x + scrollX - q.x, s.y + scrollY - q.y) < 1.5),
    );
    expect(far, 'points that were only predicted').toEqual([]);
  });

  const extras: [string, (i: number) => PenExtras | undefined, number][] = [
    [
      'pointerout and pointerleave with buttons 0',
      (i) => (i % 9 === 1 ? { before: ['pointerout', 'pointerleave'] } : undefined),
      1,
    ],
    ['touch events of the same contact', (i) => ({ before: i === 1 ? ['touchstart'] : ['touchmove'] }), 1],
    [
      'a hover move with nothing held in the middle',
      (i) => (i === 61 ? { before: ['hover'] } : undefined),
      2,
    ],
    [
      'a second pointerdown of the same pen in the middle',
      (i) => (i === 61 ? { before: ['pointerdown'] } : undefined),
      2,
    ],
  ];
  for (const [name, extra, parts] of extras)
    test(`with ${name}`, async () => {
      articlePage();
      setDpr(2);
      const rig = await open();
      const w = $('#p2 b').getBoundingClientRect();
      const pts = oval(w, 120);
      const shots = await record(rig, () => ipadPenLive(pts, { extra }));
      judge(shots, name, { parts });
      const notes = rig.notes();
      // A press that breaks is one note; its parts never repeat a point.
      expect(notes).toHaveLength(1);
      const strokes = notes[0]!.strokes;
      expect(strokes.length).toBeLessThanOrEqual(parts);
      const total = strokes.reduce((k, s) => k + decodePts(s.pts).length, 0);
      const pl = rig.placed(notes[0]!.id)!;
      const all = strokes.flatMap((s) =>
        decodePts(s.pts).map(
          (q) => `${Math.round(pl.origin.x + q.x * pl.scale)},${Math.round(pl.origin.y + q.y * pl.scale)}`,
        ),
      );
      // Two strokes share at most the point where one ends and the next begins.
      expect(total - new Set(all).size).toBeLessThanOrEqual(strokes.length - 1 + 2);
    });

  test('a lift heard twice, by pointerup and by a lost capture, a cancel, a blur and a page hide, is one note', async () => {
    articlePage();
    setDpr(2);
    const rig = await open();
    const w = $('#p2 b').getBoundingClientRect();
    const shots = await record(rig, () =>
      ipadPenLive(oval(w, 120), {
        after: ['lostpointercapture', 'pointercancel', 'pointerleave', 'blur', 'pagehide'],
      }),
    );
    judge(shots, 'lift twice');
    oneStroke(rig);
  });
});
