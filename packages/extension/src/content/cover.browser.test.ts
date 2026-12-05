import { LAYER_TAG } from 'pageink-core/brand';
import { afterEach, expect, test } from 'vitest';
import { COVER_TAG, makeCover } from './cover';

afterEach(() => {
  document.body.innerHTML = '';
});

const frame = (): HTMLIFrameElement => {
  const f = document.createElement('iframe');
  f.style.cssText = 'width:300px;height:150px;border:0';
  document.body.append(f);
  return f;
};

const pointer = (type: string, pointerType: string) =>
  window.dispatchEvent(new PointerEvent(type, { pointerType, bubbles: true }));

/** A touch, by a finger ("direct") or a pen ("stylus"), as Safari reports it. */
const touchOf = (touchType: string) => {
  const e = new Event('touchstart', { bubbles: true });
  Object.defineProperty(e, 'changedTouches', { value: [{ touchType }] });
  window.dispatchEvent(e);
};

test('a cover has the layer’s tag, so PageInk looks through it to the frame', () => {
  expect(COVER_TAG).toBe(LAYER_TAG);
});

test('with Draw on a cover takes every pointer over the frame', () => {
  frame();
  const c = makeCover(window);
  expect(c.start([0])).toBe(1);
  const el = document.querySelector<HTMLElement>(COVER_TAG)!;
  expect(getComputedStyle(el).pointerEvents).toBe('auto');
  expect(el.style.touchAction).toBe('none');
  pointer('pointermove', 'mouse');
  expect(getComputedStyle(el).pointerEvents).toBe('auto');
  c.stop();
  expect(document.querySelector(COVER_TAG)).toBeNull();
});

test('a light cover steps aside for a mouse, a finger or a wheel, and comes back for a pen', () => {
  frame();
  const c = makeCover(window);
  expect(c.start([0], true)).toBe(1);
  const el = document.querySelector<HTMLElement>(COVER_TAG)!;
  const pe = () => getComputedStyle(el).pointerEvents;
  // Laid because the tools are in, mostly after a pen wrote: up at first.
  expect(pe()).toBe('auto');
  // A finger may scroll the page from it.
  expect(getComputedStyle(el).touchAction).toBe('auto');
  pointer('pointermove', 'mouse');
  expect(pe()).toBe('none');
  pointer('pointermove', 'pen');
  expect(pe()).toBe('auto');
  touchOf('direct');
  expect(pe()).toBe('none');
  touchOf('stylus');
  expect(pe()).toBe('auto');
  pointer('pointermove', 'touch');
  expect(pe()).toBe('none');
  // While PageInk writes it keeps the pen's pointer events to itself: its raw moves still come.
  pointer('pointerrawupdate', 'pen');
  expect(pe()).toBe('auto');
  window.dispatchEvent(new WheelEvent('wheel'));
  expect(pe()).toBe('none');
  // Stopped: nothing listens any more.
  c.stop();
  pointer('pointermove', 'pen');
  expect(document.querySelector(COVER_TAG)).toBeNull();
});

test('a light cover steps aside a second after the pen’s last event, so a finger reaches the frame first time', async () => {
  frame();
  const c = makeCover(window);
  c.start([0], true);
  const el = document.querySelector<HTMLElement>(COVER_TAG)!;
  const pe = () => getComputedStyle(el).pointerEvents;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  pointer('pointermove', 'pen');
  await wait(600);
  // Still writing: each pen event keeps it up for another second.
  pointer('pointermove', 'pen');
  await wait(600);
  expect(pe()).toBe('auto');
  await wait(600);
  expect(pe()).toBe('none');
  touchOf('stylus');
  expect(pe()).toBe('auto');
  c.stop();
});

test('a pen over a covered frame’s own element brings the light cover up until a mouse, a finger or a wheel', async () => {
  const f = frame();
  const c = makeCover(window);
  c.start([0], true);
  const el = document.querySelector<HTMLElement>(COVER_TAG)!;
  const pe = () => getComputedStyle(el).pointerEvents;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  await wait(1100);
  expect(pe()).toBe('none');
  // Chrome's pointerover for a mouse when what is under it changes moves nothing.
  f.dispatchEvent(new PointerEvent('pointerover', { pointerType: 'mouse', bubbles: true }));
  pointer('pointerover', 'mouse');
  expect(pe()).toBe('none');
  f.dispatchEvent(new PointerEvent('pointerover', { pointerType: 'pen', bubbles: true }));
  expect(pe()).toBe('auto');
  await wait(1100);
  expect(pe()).toBe('auto');
  touchOf('direct');
  expect(pe()).toBe('none');
  c.stop();
});

test('the frame taking the focus while the pen was the last pointer heard brings the light cover up until another pointer', async () => {
  const f = frame();
  const other = document.createElement('iframe');
  document.body.append(other);
  const c = makeCover(window);
  c.start([0], true);
  const el = document.querySelector<HTMLElement>(COVER_TAG)!;
  const pe = () => getComputedStyle(el).pointerEvents;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  await wait(1100);
  expect(pe()).toBe('none');
  // A frame with PageInk taking the focus moves nothing.
  other.focus();
  window.dispatchEvent(new Event('blur'));
  expect(pe()).toBe('none');
  f.focus();
  window.dispatchEvent(new Event('blur'));
  expect(pe()).toBe('auto');
  await wait(1100);
  expect(pe()).toBe('auto');
  // A pen that writes on the page takes the focus back from the frame.
  window.dispatchEvent(new PointerEvent('pointermove', { pointerType: 'pen', buttons: 1 }));
  expect(document.activeElement).toBe(document.body);
  pointer('pointermove', 'mouse');
  expect(pe()).toBe('none');
  // After a mouse, the frame taking the focus is the mouse's click.
  f.focus();
  window.dispatchEvent(new Event('blur'));
  expect(pe()).toBe('none');
  c.stop();
});
