/**
 * A surface the host marked for ink (data-ink-media), as a page of the PDF viewer, is drawn by the
 * host on a canvas that covers it, and drawn again at every zoom. It is the page's own content: the
 * host says it is what the page shows. So its zoom is the layout, and a note on it is scaled with
 * it. Before, the canvas made the surface look like a box from outside the page, as an ad is, so its
 * zoom was taken for an ad's size and the references placed the note at its written size.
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

/** Two pages of a document viewer at a zoom: each a marked surface its canvas covers. */
const pages = (zoom: number) => {
  const w = 400 * zoom;
  const h = 500 * zoom;
  const page = (n: number) =>
    `<div class="page" id="page-${n}" data-ink-media="page-${n}" style="position:relative;width:${w}px;height:${h}px;margin:10px auto">
      <canvas width="${w}" height="${h}" style="display:block;width:100%;height:100%"></canvas></div>`;
  document.body.innerHTML = `<style>body{margin:0;font:16px/1.5 sans-serif}</style>
    <div id="bar">Document toolbar</div><div id="pages">${page(1)}${page(2)}</div>`;
};

/** The host draws a page again at the new zoom: a new canvas in place of the old. */
const redraw = () => {
  for (const c of document.querySelectorAll('.page canvas')) {
    const n = document.createElement('canvas');
    n.width = c.clientWidth;
    n.height = c.clientHeight;
    n.style.cssText = 'display:block;width:100%;height:100%';
    c.replaceWith(n);
  }
};

test('a note on a surface the host marked and draws on a canvas is scaled with it when the page is zoomed', async () => {
  pages(1);
  const n = noteAt(box($('#page-2'), 100, 120, 80, 40), chunks);
  expect(n.anchor.type).toBe('media');
  expect(n.anchor.path.id).toBe('page-2');
  const kv = await seed([n]);
  const at = (p: Placed) => {
    const r = $('#page-2').getBoundingClientRect();
    return { x: Math.round(p.origin.x - r.left - scrollX), y: Math.round(p.origin.y - r.top - scrollY) };
  };
  const out: { scale: number; x: number; y: number }[] = [];
  for (const zoom of [1, 1.25]) {
    closeAll();
    pages(zoom);
    let last = new Map<string, Placed>();
    await openViewer(kv, { hooks: { onPass: (p) => (last = new Map(p.map((q) => [q.id, q]))) } });
    await until(() => last.has(n.id), 'placed');
    redraw();
    await wait(500);
    const p = last.get(n.id)!;
    out.push({ scale: Math.round(p.scale * 100) / 100, ...at(p) });
  }
  const [w, z] = out;
  expect(w!.scale).toBe(1);
  // The same point of the page, at the page's zoom.
  expect(z).toEqual({ scale: 1.25, x: Math.round(w!.x * 1.25), y: Math.round(w!.y * 1.25) });
}, 30_000);
