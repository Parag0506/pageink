// The anchor chosen when a note is written: the page's own content nearest the ink, in the note's
// own column, not a list a script builds in another column (ANCHORING 2).
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { boxed } from '../anchor/box';
import { describe as describeInk } from '../anchor/describe';
import { pageIdentity } from '../anchor/identity';
import { dropModel } from '../anchor/text';
import { newId } from '../hash';
import { memoryKV } from '../store/memory';
import { emptyRecord } from '../store/patch';
import { createStore } from '../store/store';
import { makeStroke } from '../strokes/stroke';
import type { AnchorContext, Note, PageRecord, Rect } from '../types';
import { closeAll, openViewer, settle, until } from './testkit';

beforeAll(async () => {
  await page.viewport(1100, 900);
});
afterAll(async () => {
  await page.viewport(414, 896);
});
afterEach(() => {
  closeAll();
  document.body.innerHTML = '';
  dropModel(document);
});

const ctx = (): AnchorContext => ({ doc: document, isOurs: (e: Element) => e.localName === 'ink-layer' });

/** A news article: a column with an in-text ad, and a rail whose most viewed list a script builds, other each load. */
function article(load: number): void {
  const items = [
    'Rates rise again',
    'A storm on the coast',
    'The cup final',
    'New rail line opens',
    'Prices at the pump',
  ];
  const list = items
    .map((_, i) => items[(i + load) % items.length])
    .map(
      (t, i) =>
        `<li style="height:${40 + ((i + load) % 3) * 30}px">${t}: the story readers opened most today</li>`,
    )
    .join('');
  document.body.innerHTML = `<style>body{margin:0;font:17px/1.6 Georgia,serif}
    #wrap{display:flex;gap:40px;margin:20px}#col{width:640px}#rail{width:300px;font-size:14px}
    #ad{width:300px;height:250px;margin:0 0 16px;background:#eee}</style>
    <div id="wrap"><article id="col"><h1>Harbour towns keep their clocks</h1>
    <p>Harbour towns kept their own time until the railways came, and each set its clocks by the sun at noon.</p>
    <p>Railway companies needed one time for a whole line, so the stations set their clocks by a single signal.</p>
    <div id="ad"><iframe width="300" height="250" style="border:0;display:block" srcdoc="<p>Offer ${load}</p>"></iframe></div>
    <p>The change was not welcome everywhere. Some towns kept two clocks on the same tower for years.</p>
    <p>Telegraph lines carried the time signal each day at the same hour, and watchmakers set their shops by it.</p>
    </article><aside id="rail"><h2>Most viewed</h2><ol id="mv"></ol></aside></div>`;
  // The list comes late, from a script.
  document.getElementById('mv')!.innerHTML = list;
}

function inkAt(r: Rect): Note {
  dropModel(document);
  const c = ctx();
  c.boxed = boxed(c);
  const d = c.boxed(describeInk(c, r), r);
  const s = makeStroke(
    [
      { x: r.x, y: r.y, p: 0.5, t: 0 },
      { x: r.x + r.w, y: r.y + r.h, p: 0.5, t: 10 },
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

test('a note in the gutter beside an in-text ad is tied to the article, not to the rail’s list, and comes back in place', async () => {
  article(0);
  const ad = document.getElementById('ad')!.getBoundingClientRect();
  // Right of the ad, inside the article's column, level with the ad's middle.
  const r: Rect = { x: ad.right + 60 + scrollX, y: ad.top + 100 + scrollY, w: 120, h: 40 };
  const note = inkAt(r);
  const rail = document.getElementById('rail')!;
  const on = [...document.querySelectorAll(note.anchor.path.css)][0];
  expect(on && rail.contains(on)).toBeFalsy();
  expect(document.getElementById('col')!.contains(on ?? null)).toBe(true);
  const kv = memoryKV();
  const id = pageIdentity(location.href, document);
  const rec: PageRecord = { ...emptyRecord(id, 'seed'), notes: [note], updatedAt: 1 };
  await createStore(kv).save(rec, id);
  // Another load: the list holds other stories in another order.
  article(2);
  const rig = await openViewer(kv);
  await rig.viewer.ready;
  await settle();
  await rig.cmd();
  await until(() => !!rig.placed(note.id), 'placed');
  const o = rig.placed(note.id)!.bbox;
  expect(Math.abs(o.y - r.y)).toBeLessThan(3);
  expect(Math.abs(o.x - r.x)).toBeLessThan(3);
});
