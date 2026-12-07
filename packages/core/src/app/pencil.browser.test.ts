/**
 * A Pencil stroke round a clock that ticks and city clocks that change, sent the way WebKit on
 * iPad sends it: a pointerout with buttons 0 at each element the tip crosses, pressure that falls
 * to zero now and then, 240 samples a second. The stroke is written as one stroke with every
 * sample, and it stays where it was drawn, whole, while the page goes on changing and the
 * placer runs its passes.
 */
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { dropModel } from '../anchor/text';
import { ipadPen, type PenPoint } from '../capture/testkit';
import { decodePts } from '../strokes/codec';
import { closeAll, drawn, openViewer, settle, until, wait } from './testkit';

beforeAll(async () => {
  await page.viewport(900, 800);
});
afterAll(async () => {
  await page.viewport(414, 896);
});
afterEach(() => {
  closeAll();
  document.body.innerHTML = '';
  dropModel(document);
});

const $ = (sel: string) => document.querySelector(sel)!;

function clockPage(): () => void {
  document.body.innerHTML = `<style>body{margin:0;font:18px/1.5 Arial,sans-serif}main{width:820px;margin:30px}
    .c{display:inline-block;width:150px;height:64px;margin-right:8px;background:#eee;color:#222;text-decoration:none}</style>
    <main><h1>Your time is exact!</h1><div>Time in Boston, Massachusetts, United States now:</div>
    <div id="clock" style="font:bold 96px Arial,sans-serif;height:120px"></div>
    <div id="date">Sunday, December 6, 2026</div>
    <div style="margin-top:20px">${['Los Angeles', 'London', 'Paris']
      .map((c) => `<a class="c" href="#${c}"><b>${c}</b><br><span class="t"></span></a>`)
      .join('')}</div>
    <p>The sun rises at 06:59 and sets at 16:12 here on most days of the winter.</p></main>`;
  let n = 10;
  const tick = (): void => {
    n++;
    const s = String(n % 60).padStart(2, '0');
    $('#clock').innerHTML = `${[...`06:57:${s}`].map((c) => `<span>${c}</span>`).join('')}<small>pm</small>`;
    for (const t of document.querySelectorAll('.t')) t.textContent = `03:${s}pm`;
  };
  tick();
  return tick;
}

const oval = (r: DOMRect, n: number, ps: number[]): PenPoint[] =>
  Array.from({ length: n }, (_, i) => {
    const a = (i / n) * Math.PI * 2.05;
    return {
      x: r.left + r.width / 2 + (r.width / 2 + 30) * Math.cos(a),
      y: r.top + r.height / 2 + (r.height / 2 + 20) * Math.sin(a),
      p: ps[i % ps.length]!,
    };
  });

test('a Pencil oval round a ticking clock is one stroke with every sample, and stays put while the page changes', async () => {
  const tick = clockPage();
  const rig = await openViewer();
  await rig.cmd();
  await settle();
  // The page ticks on its own as well, ten times a second, as a busy page may.
  const timer = setInterval(tick, 100);
  try {
    const box = $('#clock').getBoundingClientRect();
    const pts = oval(box, 360, [0.3, 0.05, 0, 0.001, 0.01, 0, 0.6, 0.2]);
    const run = ipadPen(pts, { rate: 240, per: 2, each: (i) => i % 20 === 1 && tick() });
    expect(run.outs).toBeGreaterThan(10);
    await until(() => rig.notes().length > 0, 'the note');
    await settle();
    const notes = rig.notes();
    expect(notes).toHaveLength(1);
    const note = notes[0]!;
    expect(note.strokes).toHaveLength(1);
    // The stroke reaches round the whole oval: no piece of it went missing.
    const kept = decodePts(note.strokes[0]!.pts);
    expect(kept.length).toBeGreaterThan(20);
    const at = drawn(rig, note.id)!;
    expect(at).toBeTruthy();
    const xs = pts.map((q) => q.x + scrollX);
    const ys = pts.map((q) => q.y + scrollY);
    expect(at.x).toBeLessThan(Math.min(...xs) + 3);
    expect(at.x + at.w).toBeGreaterThan(Math.max(...xs) - 3);
    expect(at.y).toBeLessThan(Math.min(...ys) + 3);
    expect(at.y + at.h).toBeGreaterThan(Math.max(...ys) - 3);
    // One path, painted where it was drawn, through a second and a half of ticks and passes.
    const paths = () => rig.v!.layer.root.querySelectorAll(`g[data-note="${note.id}"] path`).length;
    expect(paths()).toBe(1);
    for (let i = 0; i < 15; i++) {
      await wait(100);
      const now = drawn(rig, note.id)!;
      expect(Math.abs(now.x - at.x) + Math.abs(now.y - at.y), `after ${i + 1} ticks`).toBeLessThan(1);
      expect(Math.abs(now.w - at.w) + Math.abs(now.h - at.h)).toBeLessThan(1);
      expect(paths()).toBe(1);
    }
  } finally {
    clearInterval(timer);
  }
}, 30_000);
