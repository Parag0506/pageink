/**
 * A drawn note stays painted while the page rebuilds what it is on with the same words. A note
 * whose words are truly gone, even for a moment, is not drawn over what took their place: it goes,
 * and comes back with its words. A note beside the words stays, held by the page round it.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { dropModel } from '../anchor/text';
import { $, article, box, chunks, gaps, noteAt, STYLE, seed } from '../anchor/written.testkit';
import { closeAll, drawn, openViewer, settle, until, wait } from '../app/testkit';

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

describe('a drawn note stays painted', () => {
  test('words replaced by a placeholder for a moment and put back: the notes on them and beside them never leave the screen', async () => {
    article();
    const onWords = noteAt(box($('#b'), 40, 2, 120, 18));
    const beside = noteAt(box($('#b'), -100, 0, 60, 24));
    const kv = await seed([onWords, beside]);
    const rig = await openViewer(kv);
    await rig.viewer.ready;
    await rig.cmd();
    await settle();
    const ids = [onWords.id, beside.id];
    await until(() => ids.every((id) => drawn(rig, id)), 'both drawn');
    const text = $('#b').textContent!;
    // A script shows a loading line in place of the words, then the same words again, twice.
    setTimeout(() => ($('#b').textContent = 'Loading…'), 100);
    setTimeout(() => ($('#b').textContent = text), 250);
    setTimeout(() => ($('#b').textContent = 'Loading…'), 600);
    setTimeout(() => ($('#b').textContent = text), 640);
    const g = await gaps(rig, ids, 1200);
    expect(g).toEqual({ [onWords.id]: 0, [beside.id]: 0 });
  });

  test('the element is replaced by a new one that shows a loading line, then by another with the same words: the note beside never leaves, the note on the words comes back with them', async () => {
    article();
    const onWords = noteAt(box($('#b'), 40, 2, 120, 18));
    const beside = noteAt(box($('#b'), -100, 0, 60, 24), chunks);
    const kv = await seed([onWords, beside]);
    const rig = await openViewer(kv);
    await rig.viewer.ready;
    await rig.cmd();
    await settle();
    const ids = [onWords.id, beside.id];
    await until(() => ids.every((id) => drawn(rig, id)), 'both drawn');
    const text = $('#b').textContent!;
    const swap = (t: string) => {
      const p = document.createElement('p');
      p.id = 'b';
      p.textContent = t;
      $('#b').replaceWith(p);
    };
    setTimeout(() => swap('Loading…'), 100);
    setTimeout(() => swap(text), 300);
    const g = await gaps(rig, ids, 900);
    expect(g[beside.id]).toBe(0);
    expect(drawn(rig, onWords.id)).toBeTruthy();
  });

  test('a clock whose digits are rebuilt every second, from the load on: the circles round it never leave the screen', async () => {
    const clockPage = (t: string) => {
      document.body.innerHTML = `${STYLE}<main><h1>Time now</h1><p>Your time is exact. The difference from the clock is 0.1 seconds.</p>
        <div id="c0"><time id="clock">${t}</time></div><p id="loc">Time in Boston, Massachusetts, United States now:</p>
        <p>Sunrise 7:01am, sunset 4:12pm, day length 9 hours 11 minutes.</p></main>`;
    };
    const digits = (d: Date) =>
      [d.getHours(), d.getMinutes(), d.getSeconds()]
        .map((n) => `<span>${String(n).padStart(2, '0')}</span>`)
        .join('<span>:</span>');
    clockPage(digits(new Date(2026, 0, 1, 8, 3, 44)));
    const c = $('#clock');
    const a = noteAt(box(c, 10, 0, 60, c.getBoundingClientRect().height));
    const b = noteAt(box(c, 30, 0, 50, c.getBoundingClientRect().height));
    const kv = await seed([a, b]);
    const ids = [a.id, b.id];
    let tick = 0;
    for (let round = 0; round < 3; round++) {
      closeAll();
      clockPage(digits(new Date(2026, 0, 1, 9, 10, 10 + round)));
      const timer = setInterval(() => {
        $('#clock').innerHTML = digits(new Date(2026, 0, 1, 9, 10, 20 + tick++));
      }, 250);
      const rig = await openViewer(kv);
      void rig.cmd();
      await until(() => ids.every((id) => drawn(rig, id)), 'both drawn');
      const g = await gaps(rig, ids, 2500);
      clearInterval(timer);
      expect({ round, ...g }).toEqual({ round, [a.id]: 0, [b.id]: 0 });
    }
  });

  test('the section a note is drawn on goes: the note goes with it, to the tray', async () => {
    article();
    const n = noteAt(box($('#b'), 40, 2, 120, 18));
    const kv = await seed([n]);
    const rig = await openViewer(kv);
    await rig.viewer.ready;
    await rig.cmd();
    await settle();
    await until(() => !!drawn(rig, n.id), 'drawn');
    // The section goes, with the words round the note.
    for (const p of document.querySelectorAll('main p')) p.remove();
    await until(() => !drawn(rig, n.id), 'gone with its words');
    await settle();
    expect(rig.viewer.state().tray).toBe(1);
  });

  test('the element hides: the note hides with it and comes back with it', async () => {
    article();
    const n = noteAt(box($('#b'), 40, 2, 120, 18));
    const kv = await seed([n]);
    const rig = await openViewer(kv);
    await rig.viewer.ready;
    await rig.cmd();
    await settle();
    await until(() => !!drawn(rig, n.id), 'drawn');
    $('#b').style.visibility = 'hidden';
    await until(() => !drawn(rig, n.id), 'hidden with its words');
    $('#b').style.visibility = '';
    await until(() => !!drawn(rig, n.id), 'back');
    await wait(50);
    expect(rig.viewer.state().tray).toBe(0);
  });
});
