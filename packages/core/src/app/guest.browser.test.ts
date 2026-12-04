/**
 * A guest viewer (ViewerOptions.guest): the viewer of a subframe. It takes ink but shows no
 * controls of its own: no bar, tip, tray, corner count or marker. Draw comes from the bar in the
 * top page, never from the site's remembered Draw, and it saves no settings. Its changes go to the
 * bar as undo steps, and the bar's Undo takes them back in the order of all changes.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { pageIdentity } from '../anchor/identity';
import { memoryKV } from '../store/memory';
import { createStore } from '../store/store';
import type { HostHooks, InkConfig, Note, PageRecord, Patch } from '../types';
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
import { SETTLE_MAX_MS } from './view';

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

  test('sends each change to the bar with the record before it and where its new note starts', async () => {
    setPage(articleHtml(4));
    const steps: { patch: Patch; before: PageRecord; known?: Record<string, unknown> }[] = [];
    const wakes: number[] = [];
    const hooks: HostHooks = {
      onStep: (patch, before, known) => void steps.push({ patch, before, known }),
      onWake: () => void wakes.push(1),
    };
    const rig = await openViewer(memoryKV(), { guest: true, frame, hooks });
    const cmd = await rig.cmd();
    cmd.setDraw(true);
    await writeOn('p1');
    await until(() => steps.length === 1, 'a step');
    const add = steps[0]!.patch.add![0]!;
    expect(add.anchor.frame).toEqual(frame);
    expect(steps[0]!.known?.[add.id]).toBeTruthy();
    expect(wakes.length).toBeGreaterThan(0);
    expect(controls(rig)).toBe(0);
  });

  test('notes it cannot place go to the bar, not to a tray of its own', async () => {
    setPage(articleHtml(4));
    const kv = memoryKV();
    const id = pageIdentity(location.href, document);
    const lost: string[][] = [];
    const note: Note = {
      id: 'gone',
      createdAt: 1,
      updatedAt: 1,
      device: 't',
      kind: 'textmark',
      anchor: {
        type: 'text',
        quote: { exact: 'words that this page never had', prefix: '', suffix: '' },
        path: { css: 'body > p', xpath: '/html/body/p[9]' },
        pos: { start: 0, end: 0 },
        hash: '',
        place: 'on',
        frame,
      },
      frame: { w: 100, h: 20, fontPx: 16, viewportW: 900 },
      strokes: [],
      mark: { style: 'highlight', color: 'hi-1' },
    };
    const store = createStore(kv);
    const rec = (await store.load(id)) ?? {
      v: 1 as const,
      key: id.key,
      urls: [],
      title: '',
      updatedAt: 1,
      notes: [],
      deleted: [],
    };
    await store.save({ ...rec, notes: [note] }, id);
    const rig = await openViewer(kv, { guest: true, frame, hooks: { onLost: (ids) => void lost.push(ids) } });
    await rig.viewer.ready;
    await until(() => lost.some((l) => l.includes('gone')), 'told the bar');
    await wait(SETTLE_MAX_MS + 500);
    expect(rig.viewer.state().tray).toBe(0);
    await rig.cmd();
    await settle();
    expect(controls(rig)).toBe(0);
  });
});

describe('undo across frames', () => {
  test("the bar's Undo and Redo follow the order of strokes in the page and in a frame", async () => {
    setPage(articleHtml(4));
    const kv = memoryKV();
    const top = await openViewer(kv);
    const tcmd = await top.cmd();
    const frameRig = await openViewer(kv, {
      guest: true,
      frame,
      hooks: { onStep: (patch, before) => tcmd.took?.(patch, before.notes) },
    });
    const fcmd = await frameRig.cmd();
    fcmd.setDraw(false);
    tcmd.setDraw(true);
    // A stroke in the top page, then one through the frame's tools (both share this test page).
    await writeOn('p1');
    await until(() => top.notes().length === 1, 'top note');
    const topNote = top.notes()[0]!.id;
    tcmd.setDraw(false);
    fcmd.setDraw(true);
    await writeOn('p3');
    await until(() => frameRig.notes().some((n) => n.anchor.frame), 'frame note');
    const frameNote = frameRig.notes().find((n) => n.anchor.frame)!.id;
    fcmd.setDraw(false);
    await until(() => top.notes().some((n) => n.id === frameNote), 'the top page has the frame note');
    expect(top.viewer.state().canUndo).toBe(true);
    // Undo takes the frame's stroke back first, then the page's.
    tcmd.undo();
    await until(() => !top.notes().some((n) => n.id === frameNote), 'frame note undone');
    expect(top.notes().some((n) => n.id === topNote)).toBe(true);
    tcmd.undo();
    await until(() => top.notes().length === 0, 'page note undone');
    // Redo in the same order.
    tcmd.redo();
    await until(() => top.notes().length === 1, 'page note back');
    expect(top.notes()[0]!.anchor.frame).toBeUndefined();
    tcmd.redo();
    await until(() => top.notes().some((n) => n.anchor.frame), 'frame note back');
    await until(() => frameRig.notes().some((n) => n.anchor.frame), 'and the frame has it');
  });
});
