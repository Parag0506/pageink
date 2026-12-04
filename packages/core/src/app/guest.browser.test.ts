/**
 * A guest viewer (ViewerOptions.guest): the viewer of a subframe. It takes the pen but shows no
 * notes and no controls of its own: no bar, tip, tray, corner count or marker. Draw comes from the
 * bar in the top page, never from the site's remembered Draw, and it saves no settings. Each
 * gesture goes to the top page, which keeps it as a note of the page; the guest keeps the ink
 * drawn until then. The bar's Undo takes it back in the order of all changes.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { pageIdentity } from '../anchor/identity';
import { memoryKV } from '../store/memory';
import { createStore } from '../store/store';
import type { Gesture, HostHooks, InkConfig } from '../types';
import {
  articleHtml,
  closeAll,
  openViewer,
  type Rig,
  setPage,
  settle,
  stroke,
  textRect,
  until,
  wait,
} from './testkit';

beforeAll(async () => {
  await page.viewport(900, 800);
});
afterAll(async () => {
  await page.viewport(414, 896);
});
afterEach(() => {
  closeAll();
  document.body.innerHTML = '';
});

const frame = { url: location.href.split('#')[0]!, path: { css: '', xpath: '(//iframe|//frame)[1]' } };

/** Every PageInk control a viewer's layer shows on the screen: the bar, its tips, the tray, the badge and the markers. */
function controls(rig: Rig): number {
  const root = rig.v!.layer.ui.getRootNode() as ShadowRoot | Document;
  return [...root.querySelectorAll('[role="toolbar"],[role="status"],[role="dialog"],button')].filter(
    (e) => e.getClientRects().length > 0,
  ).length;
}

/** A mouse stroke over the words of a paragraph: it writes only where Draw is on. */
async function writeOn(id: string): Promise<void> {
  const r = textRect(document.getElementById(id)!, 'opens here');
  await stroke(
    [
      [r.left - 4, r.top - 6],
      [r.left + 30, r.bottom + 8],
      [r.left + 60, r.top - 4],
      [r.left + 90, r.bottom + 10],
    ],
    'mouse',
  );
}

describe('a guest viewer', () => {
  test('shows no bar and no tip, and takes Draw only from the bar, not from the site remembered on', async () => {
    setPage(articleHtml(4));
    const kv = memoryKV();
    const host = pageIdentity(location.href, document).host;
    await createStore(kv).setConfig({ drawOn: [host] } as Partial<InkConfig>);
    const rig = await openViewer(kv, { guest: true, frame });
    await rig.viewer.ready;
    await wait(300);
    expect(rig.viewer.state().draw).toBe(false);
    const cmd = await rig.cmd();
    await settle();
    expect(controls(rig)).toBe(0);
    // The bar's pen, applied here. Nothing of it is saved.
    cmd.setColor('ink-2');
    cmd.setTool('eraser');
    cmd.setDraw(true);
    cmd.setTouchDraw?.('finger');
    expect(rig.viewer.state()).toMatchObject({ draw: true, tool: 'eraser' });
    await settle();
    expect(controls(rig)).toBe(0);
    const cfg = await createStore(kv).config();
    expect(cfg.touchDraw ?? 'auto').not.toBe('finger');
    expect(cfg.drawOn).toEqual([host]);
    cmd.setDraw(false);
    expect((await createStore(kv).config()).drawOn).toEqual([host]);
  });

  test('a top page viewer still has its bar', async () => {
    setPage(articleHtml(4));
    const rig = await openViewer(memoryKV());
    await rig.cmd();
    await settle();
    expect(controls(rig)).toBeGreaterThan(0);
  });

  test('writes nothing: each gesture goes to the top page, and its ink stays drawn here until then', async () => {
    setPage(articleHtml(4));
    const sent: Gesture[] = [];
    let settle1: () => void = () => {};
    const wakes: number[] = [];
    const hooks: HostHooks = {
      onGesture: (g) => {
        sent.push(g);
        return new Promise<void>((r) => {
          settle1 = r;
        });
      },
      onWake: () => void wakes.push(1),
    };
    const rig = await openViewer(memoryKV(), { guest: true, frame, hooks });
    const cmd = await rig.cmd();
    cmd.setDraw(true);
    await writeOn('p1');
    await until(() => sent.length === 1, 'a gesture');
    expect(sent[0]!.samples.length).toBeGreaterThan(3);
    expect(sent[0]!.tool).toBe('pen');
    expect(rig.notes()).toHaveLength(0);
    // Still painted on the live canvas until the top page has it.
    const live = () => {
      const c = [...rig.v!.layer.root.querySelectorAll('canvas')].find((x) => x.width > 0);
      const d = c?.getContext('2d')?.getImageData(0, 0, c.width, c.height).data;
      return d ? d.some((v, i) => i % 4 === 3 && v > 0) : false;
    };
    expect(live()).toBe(true);
    await wait(600);
    expect(live()).toBe(true);
    settle1();
    await until(() => !live(), 'the top page has it');
    expect(wakes.length).toBeGreaterThan(0);
    expect(controls(rig)).toBe(0);
  });

  test('shows no note, not even one written at its own address by an earlier version', async () => {
    setPage(articleHtml(4));
    const kv = memoryKV();
    const id = pageIdentity(location.href, document);
    const r = textRect(document.getElementById('p1')!, 'opens here');
    const top = await openViewer(kv, { identity: id });
    const tcmd = await top.cmd();
    tcmd.setDraw(true);
    await writeOn('p1');
    await until(() => top.notes().length === 1, 'a note');
    const rig = await openViewer(kv, { guest: true, frame, identity: id });
    await rig.viewer.ready;
    await rig.cmd();
    await wait(300);
    expect(rig.v!.layer.root.querySelectorAll('g[data-note] path[data-stroke]').length).toBe(0);
    expect(r.width).toBeGreaterThan(0);
  });
});

describe('gestures from frames', () => {
  test('the top page writes them as its own notes, and Undo and Redo follow the true order', async () => {
    setPage(articleHtml(4));
    const kv = memoryKV();
    const top = await openViewer(kv);
    const tcmd = await top.cmd();
    // The frame shares this test page, so its gestures are already on the top page's screen.
    const frameRig = await openViewer(kv, {
      guest: true,
      frame,
      hooks: {
        onGesture: async (g) => tcmd.gesture?.(g),
      },
    });
    const fcmd = await frameRig.cmd();
    fcmd.setDraw(false);
    tcmd.setDraw(true);
    await writeOn('p1');
    await until(() => top.notes().length === 1, 'top note');
    const first = top.notes()[0]!.id;
    tcmd.setDraw(false);
    fcmd.setDraw(true);
    await wait(1700);
    await writeOn('p3');
    await until(() => top.notes().length === 2, 'the gesture from the frame is a note of the page');
    fcmd.setDraw(false);
    expect(top.notes().every((n) => !n.anchor.frame)).toBe(true);
    tcmd.undo();
    await until(() => top.notes().length === 1, 'the frame stroke undone first');
    expect(top.notes()[0]!.id).toBe(first);
    tcmd.undo();
    await until(() => top.notes().length === 0, 'then the page stroke');
    tcmd.redo();
    tcmd.redo();
    await until(() => top.notes().length === 2, 'both back');
  });
});
