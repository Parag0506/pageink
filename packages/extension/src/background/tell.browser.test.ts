import { afterEach, expect, test } from 'vitest';
import { userEvent } from 'vitest/browser';
import { bigFrame, noteIn } from './tell';

afterEach(() => {
  for (const e of document.querySelectorAll('ink-note')) e.remove();
  (globalThis as { __inkTold?: boolean }).__inkTold = undefined;
  document.body.innerHTML = '';
});

test('the note shows once in a document, where the pen was, and goes at a tap', async () => {
  expect(noteIn('Allow it here.', 300, 200)).toBe(true);
  expect(noteIn('Again.', 300, 200)).toBe(false);
  const n = document.querySelectorAll('ink-note');
  expect(n).toHaveLength(1);
  const r = n[0]!.getBoundingClientRect();
  expect(Math.round(r.left)).toBe(Math.round(Math.max(8, Math.min(160, innerWidth - 288))));
  expect(Math.round(r.top)).toBe(216);
  expect(getComputedStyle(n[0]!).position).toBe('fixed');
  await userEvent.click(n[0]!);
  expect(document.querySelector('ink-note')).toBeNull();
});

test('a frame that covers at least half the window is found, a small one is not', async () => {
  document.body.innerHTML =
    '<iframe id="a" style="width:100px;height:80px;border:0"></iframe><iframe id="b" src="about:blank" style="width:100vw;height:90vh;border:0"></iframe>';
  expect(bigFrame([0])).toBeNull();
  expect(bigFrame([1])).toBe('');
});

test('never for a frame in a fixed or sticky box, a hidden one, or one mostly off the screen', () => {
  // A floating player or a bar: fixed, as large as the window.
  document.body.innerHTML =
    '<div style="position:fixed;inset:0"><iframe style="width:100vw;height:100vh;border:0"></iframe></div>';
  expect(bigFrame([0])).toBeNull();
  // A frame as large as the window that is not seen.
  document.body.innerHTML = '<iframe style="width:100vw;height:100vh;border:0;opacity:0"></iframe>';
  expect(bigFrame([0])).toBeNull();
  document.body.innerHTML = '<iframe style="width:100vw;height:100vh;border:0;visibility:hidden"></iframe>';
  expect(bigFrame([0])).toBeNull();
  // Large, but below the fold: less than half of the window shows it.
  document.body.innerHTML =
    '<div style="height:150vh"></div><iframe style="width:100vw;height:100vh;border:0;display:block"></iframe>';
  expect(bigFrame([0])).toBeNull();
  // An app frame the page shows in the window: found.
  document.body.innerHTML = '<iframe style="width:100vw;height:90vh;border:0;display:block"></iframe>';
  expect(bigFrame([0])).not.toBeNull();
});
