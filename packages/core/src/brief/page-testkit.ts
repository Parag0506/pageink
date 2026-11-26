// Test helpers for brief/ that need a page: notes written straight into a viewer,
// a classifier that names gestures by where the ink is, and pixel reads of pictures.
import { describe as describeBox, describeRange } from '../anchor/describe';
import { openViewer, type Rig, settle, until } from '../app/testkit';
import { newId } from '../hash';
import { memoryKV } from '../store/memory';
import { makeStroke } from '../strokes/stroke';
import type { InkColor, KV, Note, Rect, Sample, StrokeTool, ViewerOptions } from '../types';
import type { ClassifyNote, GestureKind, MarkGesture, MarkPart } from './types';

export type Pt = [number, number];

export async function rigOn(
  html: string,
  kv: KV = memoryKV(),
  opts: Partial<ViewerOptions> = {},
): Promise<Rig> {
  document.body.innerHTML = html;
  window.scrollTo(0, 0);
  const rig = await openViewer(kv, opts);
  await rig.cmd();
  await settle();
  return rig;
}

function bbox(s: Sample[]): Rect {
  const x0 = Math.min(...s.map((p) => p.x));
  const y0 = Math.min(...s.map((p) => p.y));
  const x1 = Math.max(...s.map((p) => p.x));
  const y1 = Math.max(...s.map((p) => p.y));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export interface InkOpts {
  tool?: StrokeTool;
  color?: InkColor;
  /** Note.updatedAt and createdAt. Default now. */
  t?: number;
  /** Write the note as if made in this frame. */
  frame?: Note['anchor']['frame'];
}

/** A note of ink with one stroke per list of page points, anchored as the tools would. Returns its id. */
export async function addInk(rig: Rig, strokes: Pt[][], o: InkOpts = {}): Promise<string> {
  const v = rig.v!;
  const tool = o.tool ?? 'pen';
  const samples = strokes.map((pts) => pts.map(([x, y]) => ({ x, y, p: 0.5, t: 0 })));
  const d = describeBox(v.ctx, bbox(samples.flat()), { tool });
  const t = o.t ?? Date.now();
  const note: Note = {
    id: newId(),
    createdAt: t,
    updatedAt: t,
    device: 'test',
    kind: 'ink',
    anchor: o.frame ? { ...d.anchor, frame: o.frame } : d.anchor,
    frame: d.frame,
    strokes: samples.map((s) => makeStroke(s, d.origin, { tool, color: o.color ?? 'ink-1', w: 3 }, { t })),
  };
  v.commit({ add: [note] }, { [note.id]: { origin: d.origin, scale: 1 } });
  if (!o.frame) await until(() => !!rig.placed(note.id), 'placed');
  return note.id;
}

/** A text mark on a range of text in an element, as the recogniser would make it. */
export async function addTextMark(
  rig: Rig,
  el: Element,
  text: string,
  style: 'underline' | 'strike' | 'highlight',
  t = Date.now(),
): Promise<string> {
  const v = rig.v!;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const i = (n as Text).data.indexOf(text);
    if (i < 0) continue;
    range.setStart(n, i);
    range.setEnd(n, i + text.length);
    break;
  }
  const d = describeRange(v.ctx, range);
  const note: Note = {
    id: newId(),
    createdAt: t,
    updatedAt: t,
    device: 'test',
    kind: 'textmark',
    anchor: d.anchor,
    frame: d.frame,
    strokes: [],
    mark: { style, color: style === 'highlight' ? 'hi-1' : 'ink-1' },
  };
  v.commit({ add: [note] }, { [note.id]: { origin: d.origin, scale: 1 } });
  await until(() => !!rig.placed(note.id), 'placed');
  return note.id;
}

/** Points of a loop round a page rect. */
export function loopRound(r: Rect, pad = 10): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i <= 32; i++) {
    const a = (i / 32) * Math.PI * 2.05;
    out.push([r.x + r.w / 2 + (r.w / 2 + pad) * Math.cos(a), r.y + r.h / 2 + (r.h / 2 + pad) * Math.sin(a)]);
  }
  return out;
}

export function straight(a: Pt, b: Pt, n = 16): Pt[] {
  return Array.from({ length: n + 1 }, (_, i) => [
    a[0] + ((b[0] - a[0]) * i) / n,
    a[1] + ((b[1] - a[1]) * i) / n,
  ]);
}

/** Wavy points like a written word. */
export function word(x: number, y: number, w = 80): Pt[] {
  return Array.from({ length: 41 }, (_, i) => [x + (i * w) / 40, y + 7 * Math.sin(i / 1.6)]);
}

export const pageRect = (el: Element): Rect => {
  const r = el.getBoundingClientRect();
  return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height };
};

/**
 * A stand-in for the classifier: the gesture comes from the first area that holds the
 * middle of the note's ink. A note in no area is a sketch. Arrows get their ends. In a
 * `split` area, the strokes whose middle is inside make one part and the rest make a
 * handwriting part, as a classifier that splits a shape from writing would.
 */
export function classifyByArea(areas: { at: Rect; kind: GestureKind; split?: boolean }[]): ClassifyNote {
  const inside = (r: Rect, x: number, y: number) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
  const middle = (pts: { x: number; y: number }[]) => ({
    x: pts.reduce((s, p) => s + p.x, 0) / pts.length,
    y: pts.reduce((s, p) => s + p.y, 0) / pts.length,
  });
  const inArea = (a: { at: Rect }, s: { x: number; y: number }[]) => inside(a.at, middle(s).x, middle(s).y);
  return (input) => {
    const pts = input.strokes.flat();
    const all = input.strokes.map((_, i) => i);
    if (!pts.length) {
      const style = input.mark ?? 'highlight';
      return [{ strokes: [], gesture: { kind: style, confidence: 0.9, rule: `textmark:${style}` } }];
    }
    const split = areas.find((a) => a.split && input.strokes.some((s) => inArea(a, s)));
    if (split && all.length > 1) {
      const inPart = all.filter((i) => inArea(split, input.strokes[i]!));
      const rest = all.filter((i) => !inPart.includes(i));
      const parts: MarkPart[] = [
        { strokes: inPart, gesture: { kind: split.kind, confidence: 0.75, rule: `test:${split.kind}` } },
      ];
      if (rest.length)
        parts.push({ strokes: rest, gesture: { kind: 'handwriting', confidence: 0.6, rule: 'test:split' } });
      return parts;
    }
    const c = middle(pts);
    const hit = areas.find((a) => inside(a.at, c.x, c.y));
    const kind = hit?.kind ?? 'sketch';
    const g: MarkGesture = { kind, confidence: 0.75, rule: `test:${kind}` };
    if (kind === 'arrow') {
      const s = input.strokes[0]!;
      g.from = { at: { x: s[0]!.x, y: s[0]!.y } };
      g.to = { at: { x: s[s.length - 1]!.x, y: s[s.length - 1]!.y } };
    }
    return [{ strokes: all, gesture: g }];
  };
}

/** The pixels of a PNG. */
export async function pixels(
  png: Blob,
): Promise<{ w: number; h: number; at(x: number, y: number): number[] }> {
  const bmp = await createImageBitmap(png);
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  const g = c.getContext('2d')!;
  g.drawImage(bmp, 0, 0);
  const data = g.getImageData(0, 0, c.width, c.height).data;
  return {
    w: c.width,
    h: c.height,
    at(x, y) {
      const i = (Math.round(y) * c.width + Math.round(x)) * 4;
      return [data[i]!, data[i + 1]!, data[i + 2]!, data[i + 3]!];
    },
  };
}

/** A solid PNG of the given size, as a screenshot stand-in. */
export async function solidPng(w: number, h: number, colour: string): Promise<Blob> {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = colour;
  g.fillRect(0, 0, w, h);
  return new Promise((res) => c.toBlob((b) => res(b!), 'image/png'));
}
