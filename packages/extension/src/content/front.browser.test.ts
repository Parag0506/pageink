/**
 * The layer stays where a person can see and reach it (./front.ts): over a modal dialog and an open
 * popover of the page, and back at once when the page removes it.
 */
import { LAYER_TAG } from 'pageink-core/brand';
import { afterEach, expect, test } from 'vitest';
import { keepFront } from './front';

let stop: (() => void) | undefined;
afterEach(() => {
  stop?.();
  stop = undefined;
  for (const e of document.querySelectorAll(LAYER_TAG)) e.remove();
  document.body.innerHTML = '';
});

/** A host as the layer makes it: shown as its contents, with a bar button fixed to the right. */
function layer(): { host: HTMLElement; button: HTMLButtonElement; taps: () => number } {
  const host = document.createElement(LAYER_TAG);
  for (const [k, v] of [
    ['all', 'initial'],
    ['display', 'contents'],
    ['pointer-events', 'none'],
  ])
    host.style.setProperty(k!, v!, 'important');
  const root = host.attachShadow({ mode: 'closed' });
  const button = document.createElement('button');
  button.textContent = 'Draw';
  button.style.cssText =
    'position:fixed;right:10px;top:200px;width:60px;height:40px;pointer-events:auto;z-index:2147483647';
  let n = 0;
  button.addEventListener('click', () => n++);
  root.append(button);
  document.documentElement.append(host);
  return { host, button, taps: () => n };
}

const centre = (b: HTMLElement) => {
  const r = b.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};
const frame = () => new Promise((r) => requestAnimationFrame(r));

test('over a modal dialog the bar is what a pointer reaches, and it is as before once the dialog closes', async () => {
  const { host, button } = layer();
  stop = keepFront(document);
  const d = document.createElement('dialog');
  d.style.cssText = 'width:100vw;height:100vh;max-width:none;max-height:none;margin:0;padding:0;border:0';
  d.textContent = 'Dialog';
  document.body.append(d);
  const c = centre(button);
  expect(document.elementFromPoint(c.x, c.y)).toBe(host);
  d.showModal();
  await frame();
  expect(document.elementFromPoint(c.x, c.y)).toBe(host);
  // Its boxes keep their places.
  expect(centre(button)).toEqual(c);
  d.close();
  await frame();
  expect(host.parentNode).toBe(document.documentElement);
  expect(host.hasAttribute('popover')).toBe(false);
  expect(host.style.display).toBe('contents');
  expect(document.elementFromPoint(c.x, c.y)).toBe(host);
});

test('over an open popover of the page the bar is what a pointer reaches', async () => {
  const { host, button } = layer();
  stop = keepFront(document);
  const p = document.createElement('div');
  p.setAttribute('popover', 'manual');
  p.style.cssText = 'inset:0;width:100vw;height:100vh;margin:0;border:0;background:#eee';
  document.body.append(p);
  p.showPopover();
  await frame();
  const c = centre(button);
  expect(document.elementFromPoint(c.x, c.y)).toBe(host);
  p.hidePopover();
  await frame();
  expect(host.hasAttribute('popover')).toBe(false);
});

test('a page that removes nodes it did not add: the layer goes back at once', async () => {
  const { host } = layer();
  stop = keepFront(document);
  host.remove();
  await frame();
  expect(host.parentNode).toBe(document.documentElement);
  // Stopped: it stays away.
  stop();
  stop = undefined;
  host.remove();
  await frame();
  expect(host.isConnected).toBe(false);
});
