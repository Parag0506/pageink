/**
 * Diagnostics builds only: the line that says who writes (diag-line.ts), with the real viewer,
 * capture and live canvas. A finger with Draw on and the default choice must read as a scroll,
 * and a Pen stroke as ink with the live ink under the tip.
 */
import { NAME } from 'pageink-core/brand';
import { createProbe } from 'pageink-core/capture';
import { CFG_KEY } from 'pageink-core/hash';
import { memoryKV } from 'pageink-core/store';
import type { StrokeProbe } from 'pageink-core/types';
import { afterAll, beforeAll, expect, test } from 'vitest';
import {
  articleHtml,
  closeAll,
  line,
  openViewer,
  setPage,
  settle,
  stroke,
  textRect,
} from '../../../core/src/app/testkit';
import {
  ipadPen,
  ipadPenLive,
  type PenPoint,
  swipeAlong,
  touchEmulation,
} from '../../../core/src/capture/testkit';
import { until } from '../../../core/src/testkit';
import type { Api } from '../api';
import type { DiagRecord } from './diag';
import { type DiagLine, STROKES_KEY, startLine } from './diag-line';

const saved = { v: 1, device: 'd', touchDraw: 'auto', penNeedsToggle: true, stylusSeen: false };

/** The extension's storage, in memory, shared by every line a test starts: one per page load. */
const stored: Record<string, unknown> = { cfg: saved };

function fakeApi(): Api {
  const pick = (k: string | string[]) =>
    Object.fromEntries(
      (Array.isArray(k) ? k : [k]).map((key) => [key, key === CFG_KEY ? saved : stored[key]]),
    );
  return {
    runtime: { getManifest: () => ({ version: '9.9.9' }) },
    storage: {
      local: {
        get: async (k: string | string[]) => pick(k),
        set: async (o: Record<string, unknown>) => {
          Object.assign(stored, o);
        },
      },
      onChanged: { addListener: () => {} },
    },
  } as unknown as Api;
}

let diag: DiagLine;
beforeAll(async () => {
  await touchEmulation(true);
  // The test runs in a frame of its own, so the line is started there.
  diag = startLine(window, fakeApi(), 'abc1234', false)!;
});
afterAll(async () => {
  closeAll();
  await touchEmulation(false);
});

test('says what decides who writes, and what a finger and the pen did with Draw on', async () => {
  setPage(articleHtml(24));
  const probe = createProbe(window, (p: StrokeProbe) =>
    diag.record({ ...p, where: 'page', id: '', page: '', at: 0 } as DiagRecord),
  );
  const rig = await openViewer(memoryKV({ cfg: saved }), {
    touchScreen: true,
    touchFirst: true,
    hooks: { probe, onState: (s) => diag.state(s) },
  });
  (await rig.cmd()).setDraw(true);
  await until(() => diag.text().includes('Draw on'), 'the line knows Draw is on');
  expect(diag.text()).toContain(
    `${NAME} 9.9.9 abc1234 | saved touchDraw=auto penNeedsToggle=on stylusSeen=off`,
  );
  expect(diag.text()).toContain('fingers scroll');

  const w = textRect(document.getElementById('p1')!, 'Paragraph 1');
  const y = w.top + w.height / 2;
  await swipeAlong([line([w.left, y], [w.right, y], 12)]);
  await until(() => diag.text().includes('1) touch/'), 'the finger on the line');
  expect(diag.text()).toMatch(/1\) touch\/\w+ (scroll|none): fingers scroll with Draw on/);

  const p = textRect(document.getElementById('p2')!, 'Paragraph 2');
  await stroke(line([p.left, p.top + p.height / 2], [p.right, p.top + p.height / 2], 40), 'pen');
  await settle();
  await until(() => diag.text().includes('1) pen/'), 'the pen on the line');
  const m = diag.text().match(/1\) pen\/\w+ ink: a pen writes, tip (\d+)\/(\d+)/);
  expect(m, diag.text()).toBeTruthy();
  const [under, read] = [Number(m![1]), Number(m![2])];
  expect(read).toBeGreaterThanOrEqual(3);
  expect(under / read).toBeGreaterThanOrEqual(0.8);
  // The touch before it moves down to second place.
  expect(diag.text()).toContain('2) touch/');
});

test('says for each stroke what the browser sent and what PageInk made of it, and keeps it over a load', async () => {
  closeAll();
  document.body.innerHTML = `<div id="clock" style="font:bold 80px sans-serif;margin:60px 40px;width:520px"></div>
    <p style="font:18px sans-serif;margin:0 40px">Time in Boston now. ${'Plain words to fill the page. '.repeat(40)}</p>`;
  let n = 0;
  const tick = () => {
    n++;
    document.getElementById('clock')!.innerHTML = [...`06:57:${String(n % 60).padStart(2, '0')}`]
      .map((c) => `<span>${c}</span>`)
      .join('');
  };
  tick();
  const probe = createProbe(window, (p: StrokeProbe) =>
    diag.record({ ...p, where: 'page', id: '', page: '', at: 0 } as DiagRecord),
  );
  const rig = await openViewer(memoryKV({ cfg: saved }), {
    hooks: { probe, onState: (s) => diag.state(s), onPass: () => diag.pass() },
  });
  (await rig.cmd()).setDraw(true);
  await settle();
  // A Pencil oval round the clock as WebKit on iPad sends it, with the clock ticking under it and
  // pressure that falls to zero now and then.
  const r = document.getElementById('clock')!.getBoundingClientRect();
  const ps = [0.4, 0.05, 0, 0.01, 0.3];
  const pts: PenPoint[] = Array.from({ length: 120 }, (_, i) => {
    const a = (i / 120) * Math.PI * 2;
    return {
      x: r.left + r.width / 2 + (r.width / 2 + 20) * Math.cos(a),
      y: r.top + r.height / 2 + (r.height / 2 + 14) * Math.sin(a),
      p: ps[i % 5]!,
    };
  });
  const run = ipadPen(pts, { rate: 240, per: 2, each: (i) => i % 16 === 1 && tick() });
  await settle();
  await until(
    () => diag.text().includes('strokes: 1) pen ') && diag.text().includes(' p.00-.40 '),
    'the stroke on the line',
  );
  const m = diag
    .text()
    .match(
      /strokes: 1\) pen ev(\d+)\/(\d+) kept(\d+) p\.00-\.40 zero(\d+) gap(\d+)ms out(\d+) cancel0 lost0 parts(\d+) page(\d+) pass(\d+)/,
    );
  expect(m, diag.text()).toBeTruthy();
  const [events = 0, samples = 0, kept = 0, zeros = 0, gap = 0, outs = 0, parts = 0, page = 0] = m!
    .slice(1, 9)
    .map((v) => Number(v));
  // The down, the moves and the lift; every sample, coalesced ones too where the engine keeps them.
  expect(events).toBe(2 + Math.ceil((pts.length - 1) / 2));
  expect(samples).toBeGreaterThanOrEqual(events);
  expect(kept).toBeGreaterThan(10);
  expect(zeros).toBeGreaterThan(0);
  // 240 samples a second: about 4 ms apart.
  expect(gap).toBeGreaterThanOrEqual(3);
  expect(gap).toBeLessThan(20);
  expect(outs).toBe(run.outs);
  expect(outs).toBeGreaterThan(3);
  // One press, one stroke: the pointerouts did not break it.
  expect(parts).toBe(1);
  expect(page).toBeGreaterThan(0);
  // The last three are kept: this stroke and the two touches of the test before.
  expect(stored[STROKES_KEY]).toHaveLength(3);
  // The next load of the page shows it too, before any touch.
  const again = startLine(window, fakeApi(), 'abc1234', false)!;
  await until(() => again.text().includes('strokes: 1) pen '), 'the kept stroke after a load');
  expect(again.text()).toContain('no touches yet');
});

test('says how the wet ink of a pen stroke handed over to its note: frames with both, how far apart, the zoom and the paths of a note', async () => {
  closeAll();
  setPage(articleHtml(12));
  const probe = createProbe(window, (p: StrokeProbe) =>
    diag.record({ ...p, where: 'page', id: '', page: '', at: 0 } as DiagRecord),
  );
  const rig = await openViewer(memoryKV({ cfg: saved }), { hooks: { probe, onState: (s) => diag.state(s) } });
  (await rig.cmd()).setDraw(true);
  await settle();
  const r = textRect(document.getElementById('p2')!, 'Paragraph 2');
  const oval = (p: number): PenPoint[] =>
    Array.from({ length: 60 }, (_, i) => {
      const a = (i / 60) * Math.PI * 2;
      return {
        x: r.left + r.width / 2 + (r.width / 2 + 16) * Math.cos(a),
        y: r.top + r.height / 2 + 18 * Math.sin(a),
        p,
      };
    });
  // The newest stroke, told by its pressure: older strokes of the file are on the line too.
  const hand = (p: string) =>
    diag
      .text()
      .match(
        new RegExp(`strokes: 1\\) pen [^|]* p${p}-${p} [^|]* wet(\\d+)f off([\\d.]+) z([\\d.]+) paths(\\d+)`),
      );
  await ipadPenLive(oval(0.4));
  await settle();
  await until(() => !!hand('.40') && rig.notes().length === 1, 'the hand-over on the line');
  const [both, off, z, paths] = hand('.40')!.slice(1, 5).map(Number);
  // A clean hand-over: a frame or two with both, on each other, one path.
  expect(both).toBeLessThanOrEqual(4);
  expect(off, diag.text()).toBeLessThanOrEqual(1);
  expect(z).toBe(1);
  expect(paths).toBe(1);

  // A note drawn twice, 30 px apart, right after its lift: the line says so.
  const root = rig.v!.layer.root;
  const seen = new Set(root.querySelectorAll('g[data-note]'));
  const watch = new MutationObserver(() => {
    for (const g of root.querySelectorAll('g[data-note]')) {
      if (seen.has(g) || g.querySelectorAll('path').length !== 1) continue;
      seen.add(g);
      const twin = g.querySelector('path')!.cloneNode() as SVGPathElement;
      twin.setAttribute('transform', 'translate(30 0)');
      g.append(twin);
    }
  });
  watch.observe(root, { childList: true, subtree: true });
  // Long enough after the first that the second is a note of its own.
  await new Promise((go) => setTimeout(go, 1700));
  try {
    await ipadPenLive(oval(0.5).map((q) => ({ ...q, y: q.y + 120 })));
    await settle();
    await until(() => (hand('.50')?.[4] ?? '1') === '2', 'the second path on the line');
    expect(rig.notes()).toHaveLength(2);
    expect(Number(hand('.50')![2])).toBeGreaterThan(20);
  } finally {
    watch.disconnect();
    // The made-up twins go, so the check that each note is drawn once sees the real layer.
    for (const t of root.querySelectorAll('path[transform="translate(30 0)"]')) t.remove();
  }
});

test('a note an app frame draws on its own content reads one path, and the page drawing it as well reads two', async () => {
  closeAll();
  setPage(articleHtml(12));
  const probe = createProbe(window, (p: StrokeProbe) =>
    diag.record({ ...p, where: 'page', id: '', page: '', at: 0 } as DiagRecord),
  );
  const rig = await openViewer(memoryKV({ cfg: saved }), { hooks: { probe, onState: (s) => diag.state(s) } });
  (await rig.cmd()).setDraw(true);
  await settle();
  const r = textRect(document.getElementById('p2')!, 'Paragraph 2');
  const oval = (p: number, dy: number): PenPoint[] =>
    Array.from({ length: 60 }, (_, i) => {
      const a = (i / 60) * Math.PI * 2;
      return {
        x: r.left + r.width / 2 + (r.width / 2 + 16) * Math.cos(a),
        y: r.top + dy + r.height / 2 + 18 * Math.sin(a),
        p,
      };
    });
  const paths = (p: string) =>
    diag
      .text()
      .match(
        new RegExp(`strokes: 1\\) pen [^|]* p${p}-${p} [^|]* wet\\d+f off[\\d.]+ z[\\d.]+ paths(\\d+)`),
      )?.[1];
  const root = rig.v!.layer.root;
  const seen = new Set(root.querySelectorAll('g[data-note]'));
  // As the frame chunk does once the app frame says it draws the note on its own content: the
  // page's drawing stays in the layer, hidden. With `twice`, the page shows a copy of it as well.
  let twice = false;
  const copies: SVGGElement[] = [];
  const watch = new MutationObserver(() => {
    for (const g of root.querySelectorAll<SVGGElement>('g[data-note]')) {
      if (seen.has(g) || !g.querySelector('path')) continue;
      seen.add(g);
      if (twice) {
        const copy = g.cloneNode(true) as SVGGElement;
        seen.add(copy);
        copies.push(copy);
        g.after(copy);
      }
      g.style.visibility = 'hidden';
    }
  });
  watch.observe(root, { childList: true, subtree: true });
  try {
    await ipadPenLive(oval(0.6, 0));
    await settle();
    await until(() => paths('.60') !== undefined, 'the hand-over on the line');
    expect(paths('.60'), diag.text()).toBe('1');
    twice = true;
    await new Promise((go) => setTimeout(go, 1700));
    await ipadPenLive(oval(0.7, 120));
    await settle();
    await until(() => paths('.70') === '2', 'the page drawing it as well reads two');
  } finally {
    watch.disconnect();
    // The made-up copies go, so the check that each note is drawn once sees the real layer.
    for (const c of copies) c.remove();
  }
});
