/**
 * A note over an ad frame below an ad slot that serves a box on one load and nothing on the next:
 * the simulator's adslot.html (apple/sim/pages), phase K "Ink over ads is the page's and stays
 * put". The ink over a frame stays on that frame when the slot above it changes height.
 *
 * The block right before the frame is the row of city clocks, with the slot in between: content
 * that is not the page's own, which may change size or go, so that gap cannot be trusted. The note
 * also keeps the page's own block right after its frame in the column (refs.ts, `k` 5). When the
 * two disagree, the one whose place is over the frame, found by its exact path only, wins; when the
 * frame is not there, the nearer one whose gap holds no such content comes first. Before, the row
 * of clocks placed the note, 250 px off its frame once the slot was empty.
 */
import { afterEach, expect, test } from 'vitest';
import { closeAll, openViewer, until, wait } from '../app/testkit';
import type { Placed } from '../types';
import { dropModel } from './text';
import { $, box, chunks, noteAt, seed } from './written.testkit';

afterEach(() => {
  closeAll();
  document.body.innerHTML = '';
  dropModel(document);
});

/** The layout of adslot.html: clocks, the slot, a blank ad frame and a frame of another origin. */
const site = (ad: boolean, frames = true) => {
  document.body.innerHTML = `<style>body{font:18px/1.5 sans-serif;margin:120px 16px 20px}#slot{width:740px}iframe{border:0;display:block}</style>
  <h1>Your time is exact</h1><p id="clock">01:31:01 pm</p><div class="clocks"><div>Los Angeles 10:31am</div><div>Tokyo 03:31am</div></div>
  <div id="slot">${ad ? '<iframe title="Advertisement" style="width:300px;height:250px"></iframe>' : ''}</div>
  ${frames ? '<iframe id="blank" title="blank ad" style="width:300px;height:120px;margin-top:16px"></iframe>' : ''}
  ${frames ? '<iframe id="nest" title="nested ad" style="width:300px;height:150px;margin-top:16px"></iframe>' : ''}
  <p id="after">Popular time zones and the cities in them, and the time in each of them now.</p>`;
};

test('a note over an ad frame stays on that frame when the ad slot above it is empty on the next load', async () => {
  site(true);
  const nest = noteAt(box($('#nest'), 100, 40, 112, 52), chunks);
  const blank = noteAt(box($('#blank'), 100, 40, 112, 52), chunks);
  const words = noteAt(box($('#after'), 40, 2, 120, 18));
  const kv = await seed([nest, blank, words]);
  const load = async (ad: boolean) => {
    closeAll();
    site(ad);
    let last = new Map<string, Placed>();
    await openViewer(kv, { hooks: { onPass: (p) => (last = new Map(p.map((q) => [q.id, q]))) } });
    await until(() => last.has(nest.id) && last.has(blank.id), 'placed');
    await wait(1000);
    const top = (id: string) => Math.round($(id).getBoundingClientRect().top + scrollY);
    // Where each note is, from the top of its frame.
    return {
      nest: Math.round(last.get(nest.id)!.origin.y) - top('#nest'),
      blank: Math.round(last.get(blank.id)!.origin.y) - top('#blank'),
    };
  };
  const written = await load(true);
  const empty = await load(false);
  expect(empty, `with the ad ${JSON.stringify(written)}`).toEqual(written);
}, 30_000);

test('a note over an ad frame that never comes keeps its place by the page own block after it, whatever the slot above holds', async () => {
  site(true);
  const nest = noteAt(box($('#nest'), 100, 40, 112, 52), chunks);
  const words = noteAt(box($('#after'), 40, 2, 120, 18));
  expect(nest.anchor.refs!.map((f) => [document.querySelector(f.css), f.k])).toEqual([
    [$('#after'), 5],
    [$('.clocks'), 1],
    [document.body, 2],
  ]);
  const kv = await seed([nest, words]);
  const top = () => Math.round($('#after').getBoundingClientRect().top + scrollY);
  const out: number[] = [];
  for (const ad of [true, false]) {
    closeAll();
    site(ad, ad);
    let last = new Map<string, Placed>();
    await openViewer(kv, { hooks: { onPass: (p) => (last = new Map(p.map((q) => [q.id, q]))) } });
    await until(() => last.has(nest.id), 'placed');
    await wait(500);
    out.push(Math.round(last.get(nest.id)!.origin.y) - top());
  }
  site(true);
  const written = Math.round(nest.anchor.refs![0]!.y!);
  expect(out).toEqual([written, written]);
}, 30_000);
