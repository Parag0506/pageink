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
  pointer('pointerdown', 'touch');
  expect(pe()).toBe('none');
  pointer('pointerdown', 'pen');
  expect(pe()).toBe('auto');
  window.dispatchEvent(new WheelEvent('wheel'));
  expect(pe()).toBe('none');
  // Stopped: nothing listens any more.
  c.stop();
  pointer('pointermove', 'pen');
  expect(document.querySelector(COVER_TAG)).toBeNull();
});
