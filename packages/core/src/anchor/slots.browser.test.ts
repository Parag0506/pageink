/**
 * A note over an ad frame below an ad slot that serves a box on one load and nothing on the next:
 * the simulator's adslot.html (apple/sim/pages), phase K "Ink over ads is the page's and stays
 * put". That test wants the ink over a frame to stay on that frame when the slot above it changes
 * height.
 *
 * Known fault, kept as a test (test.fails) until it is fixed or the rule is changed. What each
 * engine shows today: the note gets references when it is written (refs.ts pick()). The block
 * right before its frame is passed over (another frame, and the slot, which holds only an ad),
 * so the block before is the row of city clocks above the slot, with the slot's 250 px in its
 * offset. On the next load the anchor is found on the frame, which is not the page's own, so
 * refs.ts place() lets the references place the note: it stays 250 px below the frame once the
 * slot is empty. In the simulator the same is seen for the frame two deep: its ink stays where it
 * was written on 1 to 3 of the 4 loads of each of 6 runs, and follows the frame on the others.
 * Here it stays on every load. Whether the note should follow its
 * frame, as phase K wants, or keep its place by the page's own content, is a rule to decide.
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
const site = (ad: boolean) => {
  document.body.innerHTML = `<style>body{font:18px/1.5 sans-serif;margin:120px 16px 20px}#slot{width:740px}iframe{border:0;display:block}</style>
  <h1>Your time is exact</h1><p id="clock">01:31:01 pm</p><div class="clocks"><div>Los Angeles 10:31am</div><div>Tokyo 03:31am</div></div>
  <div id="slot">${ad ? '<iframe title="Advertisement" style="width:300px;height:250px"></iframe>' : ''}</div>
  <iframe id="blank" title="blank ad" style="width:300px;height:120px;margin-top:16px"></iframe>
  <iframe id="nest" title="nested ad" style="width:300px;height:150px;margin-top:16px"></iframe>
  <p id="after">Popular time zones and the cities in them, and the time in each of them now.</p>`;
};

test.fails('a note over an ad frame stays on that frame when the ad slot above it is empty on the next load', async () => {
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
