/**
 * Nothing PageInk adds to a page is ever under ink: not an owner, not a reference. A stroke across
 * one of its elements is anchored to the page's own content under it, as if the element were not
 * there, and stays there when the element goes and after a reload. The layer (bar, options, tray,
 * selection bar, toasts) is found by its tag; every other element carries the mark (OURS).
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { LAYER_TAG, OURS } from '../brand';
import { memoryKV } from '../store/memory';
import type { Gesture, KV } from '../types';
import { closeAll, drawnOn, openViewer, setPage, settle, textRect, until } from './testkit';

beforeAll(async () => {
  await page.viewport(1000, 800);
});
afterAll(async () => {
  await page.viewport(414, 896);
});
afterEach(() => {
  closeAll();
  scrollTo(0, 0);
});

const PAGE =
  '<style>body{margin:0;font:18px/1.6 serif}p{width:600px;margin:0 40px}</style>' +
  Array.from(
    { length: 6 },
    (_, i) => `<p id="p${i}">Paragraph ${i} of the page, with words of its own that a note can be on.</p>`,
  ).join('') +
  '<div style="height:400px"></div><div id="pic" style="margin:0 40px;width:400px;height:160px;background:#9cf"></div>' +
  Array.from(
    { length: 30 },
    (_, i) => `<p>More words ${i} after the picture, so it sits in a column of the page.</p>`,
  ).join('');

/** A box of ours fixed over the words, as the permission note or a pointer would be. */
function cover(over: DOMRect, tag: string, mark: boolean): Element {
  const e = document.createElement(tag);
  if (mark) e.setAttribute(OURS, '');
  (e as HTMLElement).style.cssText =
    `position:fixed;left:${over.left - 10}px;top:${over.top - 10}px;width:${over.width + 20}px;height:${over.height + 20}px;background:#222;z-index:5;display:block`;
  document.body.append(e);
  return e;
}

/** A pen stroke across a rect, given straight to the tools, in document space. */
function across(r: DOMRect): Gesture {
  const t = performance.now();
  const samples = Array.from({ length: 12 }, (_, i) => ({
    x: r.left + 10 + (i * (r.width - 20)) / 11,
    y: r.top + scrollY + r.height / 2 + (i % 2) * 4,
    p: 0.5,
    t: t + i * 8,
  }));
  return { tool: 'pen', pointerType: 'pen', samples, t0: t, t1: t + 88 };
}

async function writeOver(kv: KV, words: DOMRect, add?: () => void) {
  const rig = await openViewer(kv);
  const cmd = await rig.cmd();
  await settle();
  // Added after the page was first seen, as the permission note or a pointer is.
  add?.();
  await settle();
  cmd.gesture!(across(words));
  await until(() => rig.notes().length === 1, 'the note');
  await settle();
  return rig;
}

describe('our own elements are never under ink', () => {
  for (const [kind, tag] of [
    ['the permission note', 'ink-note'],
    ['a pointer or a toast of another chunk', 'ink-pointer'],
    ['a box a frame draws ink in', 'ink-held'],
  ] as const) {
    test(`a stroke across ${kind} over a picture of the page is on the picture, also once it goes and after a reload`, async () => {
      setPage(PAGE);
      const pic = () => document.getElementById('pic')!.getBoundingClientRect();
      // The picture at the foot of the window, and ours fixed to that edge over it, as the
      // permission note is.
      scrollTo(0, scrollY + pic().bottom - innerHeight + 10);
      const p0 = pic();
      let ours: Element | undefined;
      const kv = memoryKV();
      const rig = await writeOver(kv, new DOMRect(p0.left + 80, p0.top + 60, 260, 60), () => {
        ours = cover(new DOMRect(p0.left + 60, p0.top + 30, 300, innerHeight - p0.top - 50), tag, true);
        (ours as HTMLElement).style.top = '';
        (ours as HTMLElement).style.bottom = '0px';
      });
      const id = rig.notes()[0]!.id;
      // Never a reference to a box of ours, as a screen edge of a bar would be (k 4).
      expect(rig.notes()[0]!.anchor.refs?.some((f) => f.k === 4) ?? false).toBe(false);
      const on = (r: { notes(): unknown[] }) => drawnOn(r as never, id, pic(), 8);
      expect(on(rig)).toBe(true);
      // The page scrolls: the note goes with the picture, not with the fixed box of ours.
      scrollTo(0, scrollY + 120);
      await settle();
      expect(on(rig)).toBe(true);
      ours!.remove();
      await settle();
      expect(on(rig)).toBe(true);
      closeAll();
      const again = await openViewer(kv);
      await again.viewer.ready;
      await again.cmd();
      await settle();
      expect(again.viewer.state().tray).toBe(0);
      expect(on(again)).toBe(true);
    });
  }

  test('the layer with its bar shown over the words: the note is on the words', async () => {
    setPage(PAGE);
    const words = textRect(document.getElementById('p1')!, 'Paragraph 1 of the page');
    const kv = memoryKV();
    const rig = await writeOver(kv, words);
    expect(document.querySelector(LAYER_TAG)).not.toBeNull();
    expect(drawnOn(rig, rig.notes()[0]!.id, words)).toBe(true);
  });
});
