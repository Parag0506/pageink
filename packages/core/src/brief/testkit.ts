// Test helpers for brief/ that need no DOM: briefs, marks and targets built by hand.
import { groupAlone } from './build';
import { cropImage, viewImage } from './image';
import {
  BRIEF_FORMAT,
  BRIEF_INSTRUCTIONS,
  type InkBrief,
  type InkMark,
  type MarkGesture,
  type Target,
} from './types';

export function sampleTarget(over: Partial<Target> = {}): Target {
  return {
    why: 'inside',
    selector: '#cta',
    selector_kind: 'id',
    xpath: '/html[1]/body[1]/button[1]',
    tag: 'button',
    role: 'button',
    name: 'Get started',
    text: 'Get started',
    box: { page: { x: 100, y: 100, w: 120, h: 40 }, viewport: { x: 100, y: 100, w: 120, h: 40 } },
    style: {
      color: 'rgb(0, 0, 0)',
      background: 'rgb(255, 255, 255)',
      font: 'serif',
      size: '16px',
      weight: '400',
      line: 'normal',
      radius: '0px',
      padding: '0px',
      margin: '0px',
      display: 'block',
      border: '',
    },
    hints: { id: 'cta' },
    ...over,
  };
}

export function sampleMark(
  label: number,
  over: Partial<InkMark> = {},
  gesture?: Partial<MarkGesture>,
): InkMark {
  const x = 100 + label * 10;
  const y = 100 + label * 60;
  const m: InkMark = {
    id: `m${label}`,
    note: `note-${label}`,
    label,
    made: '2026-11-26T10:00:00.000Z',
    tool: 'pen',
    color: { name: 'ink-1', hex: '#1f2a44' },
    strokes: 1,
    box: { page: { x, y, w: 140, h: 50 }, viewport: { x, y, w: 140, h: 50 } },
    in_view: true,
    path: [
      [
        [x, y],
        [x + 140, y],
        [x + 140, y + 50],
        [x, y + 50],
        [x, y],
      ],
    ],
    gesture: { kind: 'ring', confidence: 0.75, rule: 'closed:ring', ...gesture },
    targets: [sampleTarget()],
    ...over,
  };
  if ((m.gesture.kind === 'handwriting' || m.gesture.kind === 'sketch') && !m.crop) m.crop = `crop-${m.id}`;
  return m;
}

export function sampleBrief(marks: InkMark[], over: Partial<InkBrief> = {}): InkBrief {
  return {
    format: BRIEF_FORMAT,
    instructions: BRIEF_INSTRUCTIONS,
    made: '2026-11-26T10:00:00.000Z',
    page: {
      url: 'http://localhost:5173/',
      title: 'Pricing',
      viewport: { w: 1280, h: 800 },
      scroll: { x: 0, y: 0 },
      dpr: 2,
      doc: { w: 1280, h: 3000 },
    },
    scope: { kind: 'all', left_out: 0 },
    marks,
    intents: groupAlone(marks),
    images: [
      viewImage({ sx: 0, sy: 0, vw: 1280, vh: 800 }, 2),
      ...marks.filter((m) => m.crop).map((m) => cropImage(m)),
    ],
    ...over,
  };
}
