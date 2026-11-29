/**
 * Diagnostics builds only: the line hears a stroke that capture turns into ink only when it
 * listens before the stub. Capture stops an inked stroke's pointer events at the stub's window
 * listeners (stopImmediatePropagation), so a window listener added after them never runs.
 * stub.main.ts starts the line first; test/diag.test.ts checks that order in the source.
 *
 * Two lines run here with the real stub, viewer and capture: one started before the stub, as
 * stub.main.ts does now, and one started after it, as it did before. Only the first hears ink.
 */
import { createProbe } from 'pageink-core/capture';
import { memoryKV } from 'pageink-core/store';
import { attachTools, resetToolSession } from 'pageink-core/tools';
import type { Note, StrokeProbe, ViewerInternals } from 'pageink-core/types';
import { createViewer } from 'pageink-core/view';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { until } from '../../../core/src/testkit';
import type { Api } from '../api';
import type { DiagRecord } from './diag';
import { type DiagLine, startLine } from './diag-line';
import type { Load, LoaderModule } from './modules';
import { startStub } from './stub';

const made = new WeakSet<Event>();
const real = (e: Event): boolean => e.isTrusted || made.has(e);

function pen(type: string, x: number, y: number): void {
  const target = document.elementFromPoint(x, y) ?? document.body;
  const e = new PointerEvent(type, {
    pointerType: 'pen',
    pointerId: 2,
    isPrimary: true,
    clientX: x,
    clientY: y,
    pressure: type === 'pointerup' ? 0 : 0.5,
    button: type === 'pointermove' ? -1 : 0,
    buttons: type === 'pointerup' ? 0 : 1,
    bubbles: true,
    cancelable: true,
    composed: true,
  });
  made.add(e);
  target.dispatchEvent(e);
}

function strokeAt(y: number): void {
  pen('pointerdown', 40, y);
  for (let i = 1; i <= 12; i++) pen('pointermove', 40 + i * 20, y + (i % 3));
  pen('pointerup', 280, y);
}

let internals: ViewerInternals | undefined;
let send: ((m: unknown) => void) | undefined;
let before: DiagLine;
let after: DiagLine;
const strokes = (): number =>
  (internals?.record().notes ?? []).reduce((n: number, note: Note) => n + note.strokes.length, 0);

const api = {
  runtime: {
    getManifest: () => ({ version: '9.9.9' }),
    onMessage: {
      addListener: (fn: (m: unknown, s: unknown, r: () => void) => void) => {
        send = (m) => fn(m, {}, () => {});
      },
    },
  },
  storage: {
    local: { get: async () => ({}) },
    onChanged: { addListener: () => {} },
  },
} as unknown as Api;

beforeAll(() => {
  document.body.style.margin = '0';
  document.body.innerHTML = `
    <p style="position:absolute;left:20px;top:60px;width:500px;font:18px/1.6 Georgia,serif">
      Rivers carry water from high ground to the sea, and they shape the land as they go.
    </p>
    <div style="height:2000px"></div>`;
  const kv = memoryKV();
  const probe = createProbe(window, (p: StrokeProbe) => {
    const r = { ...p, where: 'page', id: '', page: '', at: 0 } as DiagRecord;
    before.record(r);
    after.record(r);
  });
  const loader: LoaderModule = {
    async start(ctx) {
      return createViewer({
        kv,
        real,
        front: ctx.front,
        hooks: {
          probe,
          onState: (s) => {
            before.state(s);
            after.state(s);
          },
        },
        loadTools: async () => ({
          attachTools: (v) => {
            internals = v;
            return attachTools(v);
          },
        }),
      });
    },
    pathOf: () => ({ css: '', xpath: '' }),
  };
  const load = (async () => loader) as unknown as Load;
  before = startLine(window, api, 'new', false)!;
  startStub({ win: window, api, load, penReady: false, real });
  after = startLine(window, api, 'old', false)!;
});

afterAll(() => {
  send?.({ ink: 'site', on: false });
  resetToolSession();
  document.body.innerHTML = '';
});

test('a Pencil stroke that capture inks reaches the line started before the stub, not the one after', async () => {
  // The first stroke loads the tools and is replayed to them, so nothing stops it.
  strokeAt(300);
  await until(() => strokes() === 1, 'the first stroke adopted');
  await until(() => before.text().includes('1) pen/'), 'the first stroke on the line');

  // With the tools in, capture inks the stroke live and stops its events at the stub.
  strokeAt(400);
  await until(() => strokes() === 2, 'the second stroke as ink');
  await until(
    () => /1\) pen\/\w+ ink: a pen writes/.test(before.text()) && before.text().includes('2) pen/'),
    'the second stroke on the line before the stub',
  );
  // The line after the stub heard the replayed first stroke at most, never the live one.
  await new Promise((r) => setTimeout(r, 600));
  expect(after.text()).not.toContain('2) pen/');
});
