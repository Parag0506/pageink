/**
 * A record written with the colours and sizes the tool options added: pen colours past ink-2,
 * highlighter colours past hi-2, widths from the size choices, a text mark in a new colour, and a
 * stroke the eraser that cuts left behind. Its fields are the ones every version writes: nothing new
 * is stored. Plain data, so a test can hand it to any version's check.
 */
import type { PageRecord } from '../types';

const anchor = {
  type: 'text',
  quote: { exact: 'quoted words', prefix: 'before ', suffix: ' after' },
  path: { css: 'p:nth-of-type(1)', xpath: '/html/body/p[1]' },
  pos: { start: 0, end: 12 },
  hash: 'h',
  place: 'on',
} as const;
const frame = { w: 100, h: 20, fontPx: 16, viewportW: 1200 };

export const NEW_COLOURS: PageRecord = {
  v: 1,
  key: 'https://example.com/a',
  urls: ['https://example.com/a'],
  title: 'A page',
  updatedAt: 2000,
  deleted: [{ id: 'cut0', t: 1999 }],
  notes: [
    {
      id: 'pen1',
      createdAt: 2000,
      updatedAt: 2000,
      device: 'dev',
      kind: 'ink',
      anchor,
      frame,
      strokes: [
        // Purple at the largest pen size, and the red the second pen button has always had.
        {
          id: 'p5',
          t: 2000,
          tool: 'pen',
          color: 'ink-5',
          w: 5,
          pts: [0, 0, 50, 10, 10, 0],
          d: 'M0 0L10 1L10 4L0 3Z',
        },
        {
          id: 'p2',
          t: 2001,
          tool: 'pen',
          color: 'ink-2',
          w: 2,
          pts: [0, 0, 50, 10, 0, 0],
          d: 'M0 0L10 0L10 2L0 2Z',
        },
        // A piece the eraser that cuts left of a magenta stroke: the stroke's own fields, a new id.
        {
          id: 'cut1',
          t: 1990,
          tool: 'pen',
          color: 'ink-8',
          w: 1.5,
          pts: [0, 0, 50, 10, 0, 0],
          d: 'M0 0L10 0L10 1L0 1Z',
        },
      ],
    },
    {
      id: 'hi1',
      createdAt: 2000,
      updatedAt: 2000,
      device: 'dev',
      kind: 'ink',
      anchor,
      frame,
      strokes: [
        {
          id: 'h3',
          t: 2002,
          tool: 'hi',
          color: 'hi-3',
          w: 28,
          pts: [0, 0, 50, 10, 0, 0],
          d: 'M0 0L10 0L10 28L0 28Z',
        },
      ],
    },
    {
      id: 'mark1',
      createdAt: 2000,
      updatedAt: 2000,
      device: 'dev',
      kind: 'textmark',
      anchor,
      frame,
      strokes: [],
      mark: { style: 'highlight', color: 'hi-6' },
    },
    {
      id: 'mark2',
      createdAt: 2000,
      updatedAt: 2000,
      device: 'dev',
      kind: 'textmark',
      anchor,
      frame,
      strokes: [],
      mark: { style: 'underline', color: 'ink-4' },
    },
  ],
};
