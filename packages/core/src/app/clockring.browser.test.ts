/**
 * The ring round the big clock of the clock site's lab copy (apple/sim/pages/clockads.html) is
 * where it was written on every later load. The simulator's owner strokes check read a move of 2.3
 * to 2.4 pt on each load: the note is found by its words first and placed by its references about
 * 1 s in, once the clock's script has rebuilt its digits and they are no longer the page's own. Its
 * placing log showed the same origin, 122.8,106, from both steps and when written, and the ring's
 * ink box the same to the pixel: the check measured the centre of the ink pixels, which changes with
 * the digits under the ring. Here the page is the lab copy's own markup and style, the clock ticks as
 * its script does, a Pencil ring is written round the clock, and the page is loaded again three
 * times: fresh nodes, the viewer anew, the digits rebuilt. Both steps place it at the written origin.
 */
/// <reference types="vite/client" />
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import html from '../../../../apple/sim/pages/clockads.html?raw';
import { dropModel } from '../anchor/text';
import { ipadPenLive, type PenPoint } from '../capture/testkit';
import { memoryKV } from '../store/memory';
import { closeAll, frame, openViewer, type Rig, settle, until, wait } from './testkit';

beforeAll(async () => {
  await page.viewport(820, 1000);
});
afterAll(async () => {
  await page.viewport(414, 896);
});
afterEach(() => {
  closeAll();
  document.head.querySelector('#clockads')?.remove();
  document.body.innerHTML = '';
  dropModel(document);
});

const style = html.slice(html.indexOf('<style>') + 7, html.indexOf('</style>'));
const body = html.slice(html.indexOf('<body>') + 6, html.indexOf('<script'));
const $ = (s: string) => document.querySelector(s)!;

/** A load of the lab copy: its markup as served, with the clock as the page's first tick left it. */
function load(t: number): void {
  if (!document.getElementById('clockads')) {
    const s = document.createElement('style');
    s.id = 'clockads';
    s.textContent = style.replace(/\bbody\b/, 'body.lab');
    document.head.append(s);
  }
  document.body.className = 'lab';
  document.body.innerHTML = body.replace('09:19:02', clock(t));
}
const clock = (t: number): string =>
  `09:${String(19 + Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
/** The clock's script: it rebuilds the digits every second. */
const tick = (t: number): void => {
  $('#clock').innerHTML = `${clock(t)}<small>am</small>`;
};

const ring = (r: DOMRect): PenPoint[] =>
  Array.from({ length: 120 }, (_, i) => {
    const a = (i / 120) * Math.PI * 2.05;
    return {
      x: r.left + r.width / 2 + (r.width / 2 + 14) * Math.cos(a),
      y: r.top + r.height / 2 + (r.height / 2 + 10) * Math.sin(a),
      p: 0.5,
    };
  });

// The layer's shadow root is closed, and a load without the tools has no internals to read: the
// test keeps the root as it is made.
let root: ShadowRoot | null = null;
const attach = Element.prototype.attachShadow;
Element.prototype.attachShadow = function (init: ShadowRootInit) {
  const r = attach.call(this, init);
  if (this.localName === 'ink-layer') root = r;
  return r;
};

function inkBox(_rig: Rig): DOMRect | null {
  const p = root?.querySelector('g[data-note] path');
  const r = p?.getBoundingClientRect();
  return r && r.width > 0 ? r : null;
}

test('the ring round the big clock is where it was written on every later load: found by its words, then placed by its references once the script rebuilt the digits, at the same origin', async () => {
  const kv = memoryKV();
  let t = 2;
  load(t);
  let rig = await openViewer(kv);
  await rig.cmd();
  await settle();
  // The clock ticks a few times before the reader writes, so its digits are the script's.
  for (let i = 0; i < 3; i++) {
    tick(++t);
    await wait(60);
  }
  await settle();
  const c = $('#clock').getBoundingClientRect();
  const r = document.createRange();
  r.selectNodeContents($('#clock'));
  await ipadPenLive(ring(r.getBoundingClientRect()), { each: (i) => i % 40 === 1 && tick(++t) });
  await until(() => rig.notes().length === 1, 'the note');
  await settle();
  for (let i = 0; i < 4; i++) {
    tick(++t);
    await wait(60);
  }
  await settle();
  const id = rig.notes()[0]!.id;
  const w = rig.placed(id)!;
  // Written over digits the script built: its references place it, as in the simulator.
  expect(w.method).toBe('refs');
  const written = inkBox(rig)!;
  const at = (b: DOMRect) => [b.left - c.left, b.top - c.top];
  const w0 = at(written);
  const off = (b: DOMRect | null) =>
    b ? Math.max(Math.abs(at(b)[0]! - w0[0]!), Math.abs(at(b)[1]! - w0[1]!)) : Number.NaN;
  const apart = (o: { x: number; y: number }) =>
    Math.max(Math.abs(o.x - w.origin.x), Math.abs(o.y - w.origin.y));
  const seen: string[] = [];
  for (let n = 1; n <= 3; n++) {
    closeAll();
    t += 7;
    load(t);
    rig = await openViewer(kv);
    await rig.viewer.ready;
    await settle();
    const first = inkBox(rig);
    await rig.cmd();
    await settle();
    // Before the script rebuilds the digits they are the page's own: its words place it.
    const p1 = rig.placed(id)!;
    // The script rebuilds them, then goes on ticking: its references place it.
    for (let i = 0; i < 4; i++) {
      tick(++t);
      await wait(60);
      await frame();
    }
    await settle();
    const p2 = rig.placed(id)!;
    const last = inkBox(rig);
    seen.push(
      `load ${n}: ${p1.method} at ${apart(p1.origin).toFixed(2)} px, then ${p2.method} at ${apart(p2.origin).toFixed(2)} px; ink ${off(first).toFixed(1)} then ${off(last).toFixed(1)} px`,
    );
    const msg = seen.join('; ');
    expect(p1.method, msg).not.toBe('refs');
    expect(p2.method, msg).toBe('refs');
    expect(apart(p1.origin), msg).toBeLessThanOrEqual(0.5);
    expect(apart(p2.origin), msg).toBeLessThanOrEqual(0.5);
    expect(off(first), msg).toBeLessThanOrEqual(1);
    expect(off(last), msg).toBeLessThanOrEqual(1);
  }
});
