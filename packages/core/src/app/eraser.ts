/**
 * The eraser: a chunk of its own, which the tools load when the eraser is picked, or at its first
 * stroke. Its samples wait for it in the gesture, so a pass that began before it was in erases
 * along all of them. It takes whole strokes, or with InkConfig.eraserMode `partial` only the part
 * it passes over (app/cut.ts). Text marks go whole. One pass is one change.
 */

import { inkReach } from '../strokes/erase';
import type {
  HitStroke,
  InkConfig,
  Note,
  Patch,
  Point,
  Rect,
  Sample,
  Stroke,
  ViewerInternals,
} from '../types';
import { type Cutter, cutter } from './cut';

/** What the tools give the eraser. Code they share comes in here, so this chunk imports none of it. */
export interface EraserHost {
  v: ViewerInternals;
  win: Window;
  config: InkConfig;
  /** The notes of the page by id, as they are now. */
  notes(): Map<string, Note>;
  /** A change the reader can undo, with the poses of notes drawn at once. */
  commit(p: Patch, known?: Record<string, { origin: Point; scale: number }>): void;
  /** Wipe the live canvas. */
  clear(): void;
  hit: HitStroke;
  /** A stroke's box, in its note's units. */
  box(s: Stroke): Rect;
  id(): string;
  timing?(name: string, ms: number): void;
}

export interface Eraser {
  /** A pen-down with the eraser. */
  begin(): void;
  /** Erase along the samples not seen yet. */
  move(samples: Sample[]): void;
  /** The lift: one change for the pass. */
  end(samples: Sample[]): void;
  cancel(): void;
}

/** Eraser reach around the pointer until the reader picks another, CSS px. Matches capture's ring. */
const ERASER_R = 8;

const inside = (r: Rect, p: Point, pad = 0): boolean =>
  p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad;

/**
 * One pass. `r` is the radius, CSS px, as it was at the pen-down. `cut` is there when the pass
 * cuts.
 */
interface Pass {
  hit: Set<string>;
  done: number;
  marks: Map<string, Rect[]>;
  byId: Map<string, Note>;
  r: number;
  cut?: Cutter;
}

export function makeEraser(h: EraserHost): Eraser {
  const { v, win, config } = h;
  let pass: Pass | null = null;
  const begin = (): Pass => {
    const hit = new Set<string>();
    pass = { hit, done: 0, marks: new Map(), byId: h.notes(), r: config.eraserR ?? ERASER_R };
    if (config.eraserMode === 'partial') pass.cut = cutter(v, hit, h.id);
    return pass;
  };

  const markRects = (n: Note): Rect[] => {
    const r = v.resolver.resolve(n.anchor, n.frame);
    if (!r?.range) return [];
    const out: Rect[] = [];
    for (const c of r.range.getClientRects()) {
      if (c.width > 0 && c.height > 0)
        out.push({ x: c.left + win.scrollX, y: c.top + win.scrollY, w: c.width, h: c.height });
    }
    return out;
  };

  /** Stroke boxes, read once: strokes never change. */
  const boxes = new WeakMap<Stroke, Rect>();

  /**
   * The eraser from sample a to sample b, in every note it comes near. A note whose box the
   * circle swept from a to b does not reach is passed over at once. Text marks and whole strokes
   * are tested at points between a and b, close enough that a thin stroke is not skipped. The
   * eraser that cuts gives the swept circle itself to the strokes whose box it reaches.
   */
  const step = (e: Pass, a: Point, b: Point): void => {
    const x0 = Math.min(a.x, b.x) - e.r;
    const x1 = Math.max(a.x, b.x) + e.r;
    const y0 = Math.min(a.y, b.y) - e.r;
    const y1 = Math.max(a.y, b.y) + e.r;
    const steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (e.r / 2)));
    let at: Point[] | null = null;
    for (const pl of v.placer.all()) {
      const q = pl.bbox;
      if (q.x > x1 || q.x + q.w < x0 || q.y > y1 || q.y + q.h < y0) continue;
      const n = e.byId.get(pl.id);
      if (!n) continue;
      const r = e.r / pl.scale;
      if (n.kind !== 'textmark' && e.cut) {
        const la = v.placer.toLocal(pl.id, a);
        const lb = v.placer.toLocal(pl.id, b);
        if (!la || !lb) continue;
        const lx0 = Math.min(la.x, lb.x) - r;
        const lx1 = Math.max(la.x, lb.x) + r;
        const ly0 = Math.min(la.y, lb.y) - r;
        const ly1 = Math.max(la.y, lb.y) + r;
        for (const s of n.strokes) {
          let sb = boxes.get(s);
          if (!sb) {
            sb = h.box(s);
            boxes.set(s, sb);
          }
          if (sb.x > lx1 || sb.x + sb.w < lx0 || sb.y > ly1 || sb.y + sb.h < ly0) continue;
          e.cut.add(n.id, s, [la, lb], r);
        }
        continue;
      }
      // The points between a and b, made for the first note that needs them.
      at ??= Array.from({ length: steps }, (_, k) => {
        const f = (k + 1) / steps;
        return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
      });
      for (let k = 0; k < steps; k++) {
        const p = at[k]!;
        if (!inside(q, p, e.r)) continue;
        if (n.kind === 'textmark') {
          if (e.hit.has(n.id)) break;
          let rs = e.marks.get(n.id);
          if (!rs) {
            rs = markRects(n);
            e.marks.set(n.id, rs);
          }
          if (rs.some((x) => inside(x, p, e.r / 2))) e.hit.add(n.id);
          continue;
        }
        const local = v.placer.toLocal(pl.id, p);
        if (!local) continue;
        for (const s of n.strokes) {
          if (e.hit.has(s.id)) continue;
          // The test reads the stroke's points. A point farther from the stroke's box than the
          // radius and the most its ink reaches is farther from its line too, so it is not asked.
          let sb = boxes.get(s);
          if (!sb) {
            sb = h.box(s);
            boxes.set(s, sb);
          }
          if (!inside(sb, local, r + inkReach(s))) continue;
          if (h.hit(s, local, r)) e.hit.add(s.id);
        }
      }
    }
  };

  const along = (e: Pass, samples: Sample[]): void => {
    const t0 = performance.now();
    const before = e.hit.size;
    for (let i = e.done; i < samples.length; i++) {
      const b = samples[i]!;
      step(e, samples[i - 1] ?? b, b);
    }
    e.done = samples.length;
    if (e.cut) e.cut.show();
    else if (e.hit.size !== before) v.layer.setHidden([...e.hit]);
    h.timing?.('erase.move', performance.now() - t0);
  };

  return {
    begin,
    move(samples) {
      along(pass ?? begin(), samples);
    },
    end(samples) {
      const e = pass ?? begin();
      pass = null;
      along(e, samples);
      // One change for the pass. The notes the eraser cut are drawn with their pieces at once.
      const [p, known] = e.cut?.end() ?? [{ del: [...e.hit] }];
      if (p.del?.length) h.commit(p, known);
      e.cut?.done();
      v.layer.setHidden([]);
      h.clear();
    },
    cancel() {
      if (!pass) return;
      v.layer.setHidden([]);
      pass.cut?.done();
      pass = null;
    },
  };
}
