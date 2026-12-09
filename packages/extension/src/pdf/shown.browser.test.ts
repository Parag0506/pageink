/**
 * The PDF viewer in every engine, WebKit included: a Pencil stroke on a page is shown once in
 * every frame (core/src/app/testkit.ts, judge). The owner saw an oval and a second, wider arc
 * beside it on an arXiv PDF at 122% in Safari on iPad. The viewer here is the real one: PDF.js
 * draws the pages and their text layers, the page boxes are the surfaces marked for ink, and the
 * ink viewer runs over them as the viewer page sets it up. Strokes at 100%, 122%, 150% and 200%
 * at a pixel ratio of 2, a zoom while the pen is down, a zoom and a scroll after, and a page that
 * is drawn again at its new scale while the ink is wet.
 */
import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy } from 'pdfjs-dist';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import {
  apart,
  closeAll,
  dragAndRecord,
  fmt,
  frame,
  inkOf,
  judge,
  judgeMove,
  LIVE_FRAMES,
  lassoBox,
  moveOff,
  openViewer,
  oval,
  type Rig,
  record,
  settle,
  shot,
  until,
} from '../../../core/src/app/testkit';
import { ipadPenLive } from '../../../core/src/capture/testkit';
import '../../entrypoints/pdf/style.css';
import './compat';
import { createPdfView, type PdfView } from './view';

/** A PDF of two Letter pages of Times text, written by hand. */
function makePdf(): Uint8Array {
  const objs: string[] = [];
  const add = (b: string) => objs.push(b);
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add('<< /Type /Pages /Kids [4 0 R 6 0 R] /Count 2 >>');
  add('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman /Encoding /WinAnsiEncoding >>');
  for (const n of [1, 2]) {
    const lines = [
      'Attention Is All You Need',
      'Ashish Vaswani     Noam Shazeer     Niki Parmar     Jakob Uszkoreit',
      'Google Brain     Google Brain     Google Research     Google Research',
      `The dominant sequence transduction models, page ${n}, are based on complex`,
      'recurrent or convolutional neural networks that include an encoder.',
    ];
    const body = ['BT /F1 14 Tf 72 700 Td 18 TL', ...lines.map((l) => `(${l}) '`), 'ET'].join('\n');
    add(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objs.length + 2} 0 R >>`,
    );
    add(`<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
  }
  let out = '%PDF-1.4\n';
  const offs: number[] = [];
  objs.forEach((b, i) => {
    offs.push(out.length);
    out += `${i + 1} 0 obj\n${b}\nendobj\n`;
  });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

let worker: Worker;
let pdf: PDFDocumentProxy;
let view: PdfView | null = null;
let dpr: PropertyDescriptor | undefined;

beforeAll(async () => {
  await page.viewport(1000, 900);
  worker = new Worker(new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url), { type: 'module' });
  GlobalWorkerOptions.workerPort = worker;
  pdf = await getDocument({ data: makePdf(), isOffscreenCanvasSupported: false }).promise;
});
afterAll(async () => {
  await pdf?.loadingTask.destroy();
  worker?.terminate();
  await page.viewport(414, 896);
});
afterEach(async () => {
  closeAll();
  view?.destroy();
  view = null;
  if (dpr) Object.defineProperty(window, 'devicePixelRatio', dpr);
  dpr = undefined;
  document.documentElement.classList.remove('has-doc');
  document.body.innerHTML = '';
  scrollTo(0, 0);
  await frame();
});

/** The viewer page as app.ts sets it up: the page list, PDF.js pages, the ink viewer over them. */
async function openPdf(zoom: number): Promise<Rig> {
  dpr = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
  Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => 2 });
  document.body.innerHTML = '<main id="pages"></main>';
  document.documentElement.classList.add('has-doc');
  view = await createPdfView({ doc: document, list: document.getElementById('pages')!, pdf, inset: () => 0 });
  view.setZoom(zoom);
  await view.ensureText([1, 2]);
  await view.idle();
  const rig = await openViewer(undefined, {
    ignore: (el) => !el.closest('.page'),
    config: { theme: 'light' },
  });
  await rig.cmd();
  await settle();
  return rig;
}

/** A name in the text layer of page 1. */
function word(text: string): DOMRect {
  const r0 = find(text);
  // Scrolled so the words and room round them are on the screen, as a reader would.
  scrollBy(r0.left - 80, r0.top - 200);
  return find(text);
}

function find(text: string): DOMRect {
  const span = [...document.querySelectorAll('#ink-pdf-page-1 .textLayer span')].find((s) =>
    s.textContent?.includes(text),
  );
  if (!span)
    throw new Error(
      `no ${text} in the text layer: ${document.querySelector('#ink-pdf-page-1')?.innerHTML.slice(0, 600)}`,
    );
  const r = document.createRange();
  const t = span.firstChild!;
  const i = t.textContent!.indexOf(text);
  r.setStart(t, i);
  r.setEnd(t, i + text.length);
  return r.getBoundingClientRect();
}

for (const z of [1, 1.22, 1.5, 2])
  test(`at ${Math.round(z * 100)}%, a Pencil oval on a page is shown once in every frame, and follows a zoom and a scroll`, async () => {
    const rig = await openPdf(z);
    const w = word('Ashish Vaswani');
    expect(w.right + 40).toBeLessThan(innerWidth);
    const shots = await record(rig, () => ipadPenLive(oval(w, 120, 20)));
    const a = judge(shots, `pdf ${z}`);
    expect(rig.notes()).toHaveLength(1);
    expect(rig.notes()[0]!.anchor.type).toBe('media');
    // Zoomed by a step and scrolled: one path, no wet ink, on its words.
    const p0 = document.getElementById('ink-pdf-page-1')!.getBoundingClientRect();
    view!.setZoom(z * 1.1, { x: 0, y: 0 });
    await view!.idle();
    await settle();
    scrollBy(0, 40);
    await settle();
    await frame();
    const s = shot(rig);
    expect(s.paths).toBe(1);
    expect(s.wet).toBeNull();
    const p = document.getElementById('ink-pdf-page-1')!.getBoundingClientRect();
    const k = p.width / p0.width;
    const want = {
      l: p.left + (a.ink!.l - p0.left) * k,
      t: p.top + (a.ink!.t - p0.top) * k,
      r: p.left + (a.ink!.r - p0.left) * k,
      b: p.top + (a.ink!.b - p0.top) * k,
    };
    expect(apart(s.ink!, want), `${fmt(s.ink)} for ${fmt(want)}`).toBeLessThan(2);
  });

test('at 122%, a zoom while the pen is down and the page drawn again at its new scale: never two paths, no wet ink left', async () => {
  const rig = await openPdf(1.22);
  const w = word('Ashish Vaswani');
  const shots = await record(rig, () =>
    ipadPenLive(oval(w, 120, 20), { each: (i) => i === 61 && view!.setZoom(1.5, { x: 0, y: 0 }) }),
  );
  await view!.idle();
  await settle();
  for (let i = 0; i < 6; i++) {
    await frame();
    shots.push(shot(rig));
  }
  const lines = shots.flatMap((s, i) => (s.paths > s.strokes ? [`frame ${i}: ${s.paths} paths`] : []));
  expect(lines).toEqual([]);
  expect(shots.filter((s) => s.wet && s.ink).length).toBeLessThanOrEqual(LIVE_FRAMES);
  expect(shots[shots.length - 1]!.wet).toBeNull();
  expect(rig.notes()).toHaveLength(1);
});

test('at 122%, the page canvas drawn again while the pen writes keeps the stroke shown once', async () => {
  const rig = await openPdf(1.22);
  const w = word('Noam Shazeer');
  // Zoomed out and back in the same task: the canvas is drawn again at the same scale under the pen.
  const shots = await record(rig, () =>
    ipadPenLive(oval(w, 120, 20), {
      each: (i) => {
        if (i % 30 === 1) {
          view!.setZoom(1.2);
          view!.setZoom(1.22);
        }
      },
    }),
  );
  judge(shots, 'redrawn');
  await until(() => shot(rig).paths === 1, 'one path');
});

test('at 122%, a lasso selection on a page follows the Pencil in every frame and across the page edge, and stays where it was dropped', async () => {
  const rig = await openPdf(1.22);
  const w = word('Ashish Vaswani');
  await ipadPenLive(oval(w, 80, 14));
  await until(() => rig.notes().length === 1, 'the note');
  await settle();
  const n = rig.notes()[0]!;
  const strokes = new Set(n.strokes.map((s) => s.id));
  const box = inkOf(rig, strokes)!;
  (await rig.cmd()).setTool('lasso');
  await lassoBox(rig, box);
  const from: [number, number] = [(box.l + box.r) / 2, (box.t + box.b) / 2];
  // Down past the bottom of page 1 onto page 2.
  const p1 = document.getElementById('ink-pdf-page-1')!.getBoundingClientRect();
  const dy = Math.min(innerHeight - 60, p1.bottom + 40) - from[1];
  const r = await dragAndRecord(rig, strokes, from, 60, dy);
  const lines = judgeMove(r, from);
  expect(lines.slice(0, 6), `${lines.length} bad frames`).toEqual([]);
  await settle();
  const end = r.pts[r.pts.length - 1]!;
  expect(
    moveOff(
      inkOf(
        rig,
        rig.notes()[0]!.strokes.reduce((s, k) => s.add(k.id), new Set<string>()),
      ),
      r.ink0,
      from,
      end,
    ),
  ).toBeLessThanOrEqual(1);
});
