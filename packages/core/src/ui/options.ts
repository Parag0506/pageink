import type { EraserMode, InkColor, StrokeTool } from '../types';

/** The tools that have a dialog of options: the pen and the marker, and the eraser. */
export type OptTool = StrokeTool | 'eraser';

// What the options dialog of a tool offers. The sizes are the same width the settings keep for
// the tool, so a size set here is the one the options page shows.
export const TOOL_NAME: Record<OptTool, string> = { pen: 'Pen', hi: 'Marker', eraser: 'Eraser' };

/** What the eraser takes: the part it passes over, or the whole stroke. */
export const ERASER_MODES: [EraserMode, string][] = [
  ['partial', 'Partial'],
  ['whole', 'Whole stroke'],
];

export const SIZES: Record<StrokeTool, number[]> = {
  pen: [1, 1.5, 2, 3, 5],
  hi: [8, 11, 14, 20, 28],
};

const INK = ['Navy', 'Red', 'Blue', 'Green', 'Purple', 'Orange', 'Brown', 'Magenta'];
const HI = ['Yellow', 'Green', 'Pink', 'Blue', 'Orange', 'Purple'];

/** The colours of a tool, each with its name. */
export const coloursOf = (t: StrokeTool): [InkColor, string][] =>
  (t === 'hi' ? HI : INK).map((n, i) => [`${t === 'hi' ? 'hi' : 'ink'}-${i + 1}`, n]);

const NS = 'http://www.w3.org/2000/svg';

const put = (el: Element, a: Record<string, string | number>): void => {
  for (const k in a) el.setAttribute(k, String(a[k]));
};

/**
 * A line as thick as the size says, in the text colour, so it follows the theme and forced colours.
 * The marker's is halved to fit, and flat ended and faint like it.
 */
export function sizeSample(doc: Document, tool: StrokeTool, w: number): SVGSVGElement {
  const svg = doc.createElementNS(NS, 'svg');
  put(svg, {
    width: 28,
    height: 28,
    viewBox: '0 0 28 28',
    class: 'sm',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  const l = doc.createElementNS(NS, 'line');
  const hi = tool === 'hi';
  put(l, {
    x1: 4,
    x2: 24,
    y1: 14,
    y2: 14,
    stroke: 'currentColor',
    'stroke-width': hi ? w / 2 : w,
    'stroke-linecap': hi ? 'butt' : 'round',
    'stroke-opacity': hi ? 0.55 : 1,
  });
  svg.append(l);
  return svg;
}

/**
 * A circle for the eraser's radius, drawn at 0.4 of it so the largest preset still fits the box, in
 * the text colour like the line samples. The smallest keeps a radius a line can show.
 */
export function eraserSample(doc: Document, r: number): SVGSVGElement {
  const svg = doc.createElementNS(NS, 'svg');
  put(svg, {
    width: 28,
    height: 28,
    viewBox: '0 0 28 28',
    class: 'sm',
    'aria-hidden': 'true',
    focusable: 'false',
  });
  const c = doc.createElementNS(NS, 'circle');
  put(c, {
    cx: 14,
    cy: 14,
    r: Math.max(2, r * 0.4),
    stroke: 'currentColor',
    'stroke-width': 1.6,
  });
  svg.append(c);
  return svg;
}
