/**
 * Diagnostics builds only: the line that says who writes (diag-line.ts), with the real viewer,
 * capture and live canvas. A finger with Draw on and the default choice must read as a scroll,
 * and a Pen stroke as ink with the live ink under the tip.
 */
import { NAME } from 'pageink-core/brand';
import { createProbe } from 'pageink-core/capture';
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
import { swipeAlong, touchEmulation } from '../../../core/src/capture/testkit';
import { until } from '../../../core/src/testkit';
import type { Api } from '../api';
import type { DiagRecord } from './diag';
import { type DiagLine, startLine } from './diag-line';

const saved = { v: 1, device: 'd', touchDraw: 'auto', penNeedsToggle: true, stylusSeen: false };

function fakeApi(): Api {
  return {
    runtime: { getManifest: () => ({ version: '9.9.9' }) },
    storage: {
      local: { get: async (k: string) => ({ [k]: saved }) },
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
