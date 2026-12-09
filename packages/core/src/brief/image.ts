/**
 * The pictures of a brief. The view is the visible area with a numbered disc per mark,
 * placed so no disc covers ink or another disc. Page pixels come only from a
 * screenshot: the one passed in, else the host's capture hook. Without one, a page
 * cannot paint itself, so the view shows the ink and the outlines of the targets on a
 * plain background. An ink crop is one mark's own strokes on white, with no page
 * pixels, so page text cannot mix into what is read as the person's words.
 */
import { svgToPng } from '../render/png';
import { realColor } from '../render/theme';
import { decodePts } from '../strokes/codec';
import { strokeBBox } from '../strokes/stroke';
import type { Note, Placed, Rect, Theme, ViewerInternals } from '../types';
import type {
  AgentPicture,
  BriefImage,
  BriefImageOptions,
  BriefImages,
  BriefPicture,
  InkBrief,
  InkMark,
} from './types';

/** Longest side of the view and of page crops, image px. */
export const VIEW_MAX = 1568;
/** Longest side of an ink crop, image px. */
export const CROP_MAX = 512;
/** Space round the ink in a crop, CSS px. */
export const CROP_PAD = 16;
/** Image px per CSS px of an ink crop, before the cap. */
export const CROP_SCALE = 2;
/** Space round a mark in a page crop, CSS px. */
export const PAGE_CROP_PAD = 48;
/** Radius of a numbered disc, CSS px. */
export const DISC_R = 11;
/** Space kept between a disc and ink, CSS px. */
const DISC_GAP = 3;

const SVG_NS = 'http://www.w3.org/2000/svg';
const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const area = (r: Rect): number => Math.max(0, r.w) * Math.max(0, r.h);

function intersect(a: Rect, b: Rect): Rect {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  return {
    x,
    y,
    w: Math.max(0, Math.min(a.x + a.w, b.x + b.w) - x),
    h: Math.max(0, Math.min(a.y + a.h, b.y + b.h) - y),
  };
}

const padRect = (r: Rect, p: number): Rect => ({
  x: Math.round(r.x - p),
  y: Math.round(r.y - p),
  w: Math.round(r.w + 2 * p),
  h: Math.round(r.h + 2 * p),
});

// ---- descriptions ---------------------------------------------------------------

/** The view's description: the visible area at the device pixel ratio, capped. */
export function viewImage(view: { sx: number; sy: number; vw: number; vh: number }, dpr: number): BriefImage {
  const covers = {
    x: Math.round(view.sx),
    y: Math.round(view.sy),
    w: Math.round(view.vw),
    h: Math.round(view.vh),
  };
  const scale = round3(Math.min(dpr || 1, VIEW_MAX / Math.max(1, covers.w, covers.h)));
  return { id: 'view', kind: 'view-annotated', covers, scale, labels: true };
}

/** An ink crop's description: the mark's box with space round it, at 2x, capped. */
export function cropImage(m: InkMark): BriefImage {
  const covers = padRect(m.box.page, CROP_PAD);
  const scale = round3(Math.min(CROP_SCALE, CROP_MAX / Math.max(1, covers.w, covers.h)));
  return { id: m.crop ?? `crop-${m.id}`, kind: 'ink-crop', mark: m.id, covers, scale, labels: false };
}

/** A page crop's description: the page round one mark, cut to the visible area when it is in view. */
export function pageCropImage(m: InkMark, brief: InkBrief): BriefImage {
  let covers = padRect(m.box.page, PAGE_CROP_PAD);
  const view = brief.images.find((i) => i.kind === 'view-annotated')?.covers ?? {
    x: brief.page.scroll.x,
    y: brief.page.scroll.y,
    w: brief.page.viewport.w,
    h: brief.page.viewport.h,
  };
  if (m.in_view) {
    const cut = intersect(covers, view);
    if (area(cut) > 0) covers = cut;
  }
  const scale = round3(Math.min(brief.page.dpr || 1, VIEW_MAX / Math.max(1, covers.w, covers.h)));
  return { id: `page-crop-${m.id}`, kind: 'page-crop', mark: m.id, covers, scale, labels: false };
}

// ---- which strokes make each mark ----------------------------------------------

interface Part {
  mark: string;
  note: string;
  strokes: string[];
}

const partsByBrief = new WeakMap<InkBrief, Map<string, Part>>();

/** Remember which strokes made each mark. Kept beside the brief, never in its JSON. */
export function rememberParts(brief: InkBrief, parts: Part[]): void {
  partsByBrief.set(brief, new Map(parts.map((p) => [p.mark, p])));
}

/** A stroke's box in whole page px, where its note is placed. */
export function docBox(s: Note['strokes'][number], pl: Pick<Placed, 'origin' | 'scale'>): Rect {
  const b = strokeBBox(s);
  return {
    x: pl.origin.x + b.x * pl.scale,
    y: pl.origin.y + b.y * pl.scale,
    w: b.w * pl.scale,
    h: b.h * pl.scale,
  };
}

/** The strokes of a mark. A brief that came back as JSON has no memory: its box picks them. */
function strokesOf(
  v: ViewerInternals,
  brief: InkBrief,
  m: InkMark,
): { note: Note; pl: Placed; ids: Set<string> } | null {
  const note = v.record().notes.find((n) => n.id === m.note);
  const pl = note ? v.placer.get(note.id) : undefined;
  if (!note || !pl) return null;
  const known = partsByBrief.get(brief)?.get(m.id);
  if (known && known.note === note.id) return { note, pl, ids: new Set(known.strokes) };
  const box = padRect(m.box.page, 2);
  const ids = note.strokes.filter((s) => area(intersect(docBox(s, pl), box)) > 0).map((s) => s.id);
  return { note, pl, ids: new Set(ids) };
}

// ---- label placement ------------------------------------------------------------

/** Where a mark's disc goes: its centre in the picture, CSS px from the picture's top left. */
export interface LabelSpot {
  mark: string;
  label: number;
  x: number;
  y: number;
  r: number;
}

interface Seg {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  half: number;
}

function segDist(px: number, py: number, s: Seg): number {
  const dx = s.bx - s.ax;
  const dy = s.by - s.ay;
  const L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, ((px - s.ax) * dx + (py - s.ay) * dy) / L2)) : 0;
  return Math.hypot(s.ax + t * dx - px, s.ay + t * dy - py);
}

/** The ink of every mark as segments, picture px. A text mark has no path: its box edges stand in. */
function inkSegments(marks: InkMark[], area0: Rect): Seg[] {
  const out: Seg[] = [];
  for (const m of marks) {
    const half = m.tool === 'hi' ? 8 : 3;
    if (m.path.length) {
      for (const st of m.path) {
        if (st.length === 1) {
          const [x, y] = st[0]!;
          out.push({ ax: x - area0.x, ay: y - area0.y, bx: x - area0.x, by: y - area0.y, half });
        }
        for (let i = 1; i < st.length; i++) {
          const [ax, ay] = st[i - 1]!;
          const [bx, by] = st[i]!;
          out.push({ ax: ax - area0.x, ay: ay - area0.y, bx: bx - area0.x, by: by - area0.y, half });
        }
      }
      continue;
    }
    const b = m.box.page;
    const x0 = b.x - area0.x;
    const y0 = b.y - area0.y;
    const x1 = x0 + b.w;
    const y1 = y0 + b.h;
    // A text mark covers its whole box: cross it so a disc inside it is caught too.
    for (const [ax, ay, bx, by] of [
      [x0, y0, x1, y0],
      [x1, y0, x1, y1],
      [x1, y1, x0, y1],
      [x0, y1, x0, y0],
      [x0, y0, x1, y1],
      [x1, y0, x0, y1],
    ] as const)
      out.push({ ax, ay, bx, by, half: 1 });
  }
  return out;
}

/**
 * Discs for the marks in a picture of `area0` (page px): one per mark that shows in it,
 * next to the top left of its box where there is room, never on ink, never on another
 * disc, and inside the picture. When nothing fits, the spot that covers least.
 */
export function placeLabels(marks: InkMark[], area0: Rect, r = DISC_R): LabelSpot[] {
  const segs = inkSegments(marks, area0);
  const spots: LabelSpot[] = [];
  const W = area0.w;
  const H = area0.h;
  const cost = (x: number, y: number): number => {
    let c = 0;
    if (x < r || y < r || x > W - r || y > H - r) c += 100;
    for (const s of spots) if (Math.hypot(s.x - x, s.y - y) < 2 * r + 2) c += 50;
    for (const s of segs) if (segDist(x, y, s) < r + s.half + DISC_GAP) c += 1;
    return c;
  };
  for (const m of [...marks].sort((a, b) => a.label - b.label)) {
    const b = m.box.page;
    const x0 = b.x - area0.x;
    const y0 = b.y - area0.y;
    if (x0 + b.w < 0 || y0 + b.h < 0 || x0 > W || y0 > H) continue;
    const x1 = x0 + b.w;
    const y1 = y0 + b.h;
    let best: { x: number; y: number; c: number } | null = null;
    for (let k = 0; k < 6 && !(best && best.c === 0); k++) {
      const e = r + 2 + k * (r + 4);
      const cx = (x0 + x1) / 2;
      const cy = (y0 + y1) / 2;
      const tries: [number, number][] = [
        [x0 - e, y0 - e],
        [x0 + r, y0 - e],
        [x1 + e, y0 - e],
        [x0 - e, y0 + r],
        [x0 - e, y1 + e],
        [x1 + e, y1 + e],
        [cx, y0 - e],
        [cx, y1 + e],
        [x0 - e, cy],
        [x1 + e, cy],
      ];
      for (const [tx, ty] of tries) {
        const x = Math.min(W - r, Math.max(r, tx));
        const y = Math.min(H - r, Math.max(r, ty));
        const c = cost(x, y);
        if (!best || c < best.c) best = { x, y, c };
        if (c === 0) break;
      }
    }
    if (best) spots.push({ mark: m.id, label: m.label, x: Math.round(best.x), y: Math.round(best.y), r });
  }
  return spots;
}

// ---- drawing --------------------------------------------------------------------

/** Decode a data URL without any network API. */
function dataUrlBlob(url: string): Blob | null {
  const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(url);
  if (!m) return null;
  const type = m[1] ?? 'application/octet-stream';
  if (!m[2]) return new Blob([decodeURIComponent(m[3] ?? '')], { type });
  return base64ToBlob(m[3] ?? '', type);
}

/** A base64 string as a Blob. */
export function base64ToBlob(b64: string, type = 'image/png'): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

/** A Blob as base64 with no "data:" prefix. */
export async function blobToBase64(b: Blob): Promise<string> {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** A picture as plain JSON, for the agent API and anything else that crosses a process border. */
export async function toAgentPicture(p: BriefPicture): Promise<AgentPicture> {
  return { image: p.image, png: await blobToBase64(p.png) };
}

async function bitmapOf(b: Blob): Promise<ImageBitmap | null> {
  try {
    return await createImageBitmap(b);
  } catch {
    return null;
  }
}

function canvasFor(doc: Document, img: BriefImage): { c: HTMLCanvasElement; g: CanvasRenderingContext2D } {
  const c = doc.createElement('canvas');
  c.width = Math.max(1, Math.round(img.covers.w * img.scale));
  c.height = Math.max(1, Math.round(img.covers.h * img.scale));
  const g = c.getContext('2d');
  if (!g) throw new Error('No 2D canvas.');
  g.scale(img.scale, img.scale);
  return { c, g };
}

const toPng = (c: HTMLCanvasElement): Promise<Blob> =>
  new Promise((res, rej) =>
    c.toBlob((b) => (b ? res(b) : rej(new Error('PNG encoding failed.'))), 'image/png'),
  );

/** Plain background for pictures with no page pixels: light paper, or dark when the ink is light. */
const paper = (t: Theme): string => (t === 'dark' ? '#202124' : '#ffffff');

/** All ink in an area, from the layer, drawn at the picture's scale. */
async function drawLayerInk(v: ViewerInternals, g: CanvasRenderingContext2D, img: BriefImage): Promise<void> {
  const { covers, scale } = img;
  const png = await svgToPng(v.layer.toSVG(covers), covers.w, covers.h, scale).catch(() => null);
  const bmp = png ? await bitmapOf(png) : null;
  if (bmp) g.drawImage(bmp, 0, 0, covers.w, covers.h);
}

/** Dashed outlines of target boxes, page px, so a picture with no page still shows where they are. */
function drawOutlines(g: CanvasRenderingContext2D, marks: InkMark[], covers: Rect): void {
  g.save();
  g.lineWidth = 1;
  g.setLineDash([4, 3]);
  g.strokeStyle = '#8a8f98';
  for (const m of marks)
    for (const t of m.targets) {
      const b = t.box.page;
      g.strokeRect(b.x - covers.x + 0.5, b.y - covers.y + 0.5, Math.max(0, b.w - 1), Math.max(0, b.h - 1));
    }
  g.restore();
}

function lightColour(hex: string): boolean {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  if (!Number.isFinite(n)) return false;
  const r = (n >> 16) & 255;
  const gr = (n >> 8) & 255;
  const b = n & 255;
  return 0.299 * r + 0.587 * gr + 0.114 * b > 170;
}

function drawDiscs(g: CanvasRenderingContext2D, spots: LabelSpot[], marks: InkMark[]): void {
  for (const s of spots) {
    const m = marks.find((x) => x.id === s.mark);
    const fill = m?.color.hex ?? '#1f2a44';
    g.beginPath();
    g.arc(s.x, s.y, s.r, 0, Math.PI * 2);
    g.fillStyle = fill;
    g.fill();
    g.lineWidth = 2;
    g.strokeStyle = '#ffffff';
    g.stroke();
    g.fillStyle = lightColour(fill) ? '#1b1b1b' : '#ffffff';
    g.font = `bold ${s.label > 99 ? 9 : s.label > 9 ? 11 : 13}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(String(s.label), s.x, s.y + 0.5);
  }
}

/** The screenshot to draw from, when it shows exactly the visible area. */
async function shotFor(v: ViewerInternals, brief: InkBrief, given?: Blob): Promise<ImageBitmap | null> {
  let blob = given ?? null;
  if (!blob) {
    const url = await v.opts.hooks?.captureVisible?.().catch(() => undefined);
    blob = url ? dataUrlBlob(url) : null;
  }
  const bmp = blob ? await bitmapOf(blob) : null;
  if (!bmp) return null;
  // A tab screenshot taken for a brief made in a frame shows more than the frame. Then it is not used.
  const { w, h } = brief.page.viewport;
  const k = bmp.width / Math.max(1, w);
  if (Math.abs(bmp.height - k * h) > Math.max(4, 0.03 * bmp.height)) return null;
  return bmp;
}

async function renderView(
  v: ViewerInternals,
  brief: InkBrief,
  img: BriefImage,
  shot: ImageBitmap | null,
): Promise<Blob> {
  const { c, g } = canvasFor(v.doc, img);
  const { covers } = img;
  const shown = brief.marks.filter((m) => m.in_view);
  if (shot) g.drawImage(shot, 0, 0, covers.w, covers.h);
  else {
    g.fillStyle = paper(v.layer.theme());
    g.fillRect(0, 0, covers.w, covers.h);
    drawOutlines(g, shown, covers);
    await drawLayerInk(v, g, img);
  }
  drawDiscs(g, placeLabels(shown, covers), shown);
  return toPng(c);
}

async function renderPageCrop(
  v: ViewerInternals,
  brief: InkBrief,
  m: InkMark,
  img: BriefImage,
  shot: ImageBitmap | null,
): Promise<Blob> {
  const { c, g } = canvasFor(v.doc, img);
  const { covers } = img;
  const view = {
    x: brief.page.scroll.x,
    y: brief.page.scroll.y,
    w: brief.page.viewport.w,
    h: brief.page.viewport.h,
  };
  const fits = covers.x >= view.x && covers.y >= view.y && covers.x + covers.w <= view.x + view.w + 1;
  if (shot && m.in_view && fits && covers.y + covers.h <= view.y + view.h + 1) {
    const k = shot.width / Math.max(1, view.w);
    g.drawImage(
      shot,
      (covers.x - view.x) * k,
      (covers.y - view.y) * k,
      covers.w * k,
      covers.h * k,
      0,
      0,
      covers.w,
      covers.h,
    );
  } else {
    g.fillStyle = paper(v.layer.theme());
    g.fillRect(0, 0, covers.w, covers.h);
    drawOutlines(g, [m], covers);
    await drawLayerInk(v, g, img);
  }
  return toPng(c);
}

const esc = (s: string): string => s.replace(/[<>&"]/g, (ch) => `&#${ch.charCodeAt(0)};`);

async function renderInkCrop(
  v: ViewerInternals,
  brief: InkBrief,
  m: InkMark,
  img: BriefImage,
): Promise<Blob> {
  const { covers, scale } = img;
  const found = strokesOf(v, brief, m);
  const strokes = found ? found.note.strokes.filter((s) => found.ids.has(s.id)) : [];
  if (!strokes.length || !found) {
    // A text mark has no strokes of its own. Its drawing from the layer is still ink only.
    const { c, g } = canvasFor(v.doc, img);
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, covers.w, covers.h);
    await drawLayerInk(v, g, img);
    return toPng(c);
  }
  const { origin, scale: k } = found.pl;
  // Always the light palette: dark-theme ink is light and would vanish on white.
  const paths = (tool: 'pen' | 'hi'): string =>
    strokes
      .filter((s) => s.tool === tool)
      .map((s) => `<path fill="${esc(realColor('light', s.color, s.tool))}" d="${esc(s.d || dotPath(s))}"/>`)
      .join('');
  const tf = `translate(${origin.x} ${origin.y}) scale(${k})`;
  const svg =
    `<svg xmlns="${SVG_NS}" width="${covers.w}" height="${covers.h}" viewBox="${covers.x} ${covers.y} ${covers.w} ${covers.h}">` +
    `<rect x="${covers.x}" y="${covers.y}" width="${covers.w}" height="${covers.h}" fill="#ffffff"/>` +
    `<g transform="${tf}"><g style="mix-blend-mode:multiply">${paths('hi')}</g>${paths('pen')}</g></svg>`;
  return svgToPng(svg, covers.w, covers.h, scale);
}

/** A stroke with no outline: a small square per point, so it still shows. */
function dotPath(s: Note['strokes'][number]): string {
  const r = Math.max(0.5, s.w / 2);
  return decodePts(s.pts)
    .map((p) => `M${p.x - r} ${p.y - r}h${2 * r}v${2 * r}h${-2 * r}Z`)
    .join('');
}

/** BriefImages: the pictures asked for, in the order asked. Unknown ids are skipped. */
export const briefImages: BriefImages = async (v, brief, opts: BriefImageOptions = {}) => {
  const ids = opts.ids ?? brief.images.map((i) => i.id);
  const needsShot = ids.some((id) => id === 'view' || id.startsWith('page-crop-'));
  const shot = needsShot ? await shotFor(v, brief, opts.shot) : null;
  const out: BriefPicture[] = [];
  for (const id of ids) {
    if (typeof id !== 'string') continue;
    const listed = brief.images.find((i) => i.id === id);
    if (id === 'view') {
      const img =
        listed ??
        viewImage(
          {
            sx: brief.page.scroll.x,
            sy: brief.page.scroll.y,
            vw: brief.page.viewport.w,
            vh: brief.page.viewport.h,
          },
          brief.page.dpr,
        );
      out.push({ image: img, png: await renderView(v, brief, img, shot) });
      continue;
    }
    const pc = /^page-crop-(m\d+)$/.exec(id);
    if (pc) {
      const m = brief.marks.find((x) => x.id === pc[1]);
      if (!m) continue;
      const img = pageCropImage(m, brief);
      out.push({ image: img, png: await renderPageCrop(v, brief, m, img, shot) });
      continue;
    }
    const cr = /^crop-(m\d+)$/.exec(id);
    if (cr) {
      const m = brief.marks.find((x) => x.id === cr[1]);
      if (!m) continue;
      const img = listed ?? cropImage(m);
      out.push({ image: img, png: await renderInkCrop(v, brief, m, img) });
    }
  }
  return out;
};
