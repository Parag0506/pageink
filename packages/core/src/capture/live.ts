import { outline } from '../strokes';
import type { Sample, StrokeTool, Tool } from '../types';

export interface LiveStyle {
  tool: StrokeTool;
  color: string;
  w: number;
  /** Radius of the eraser's ring, CSS px, for the eraser. */
  r?: number;
}

interface Done {
  path: Path2D;
  style: LiveStyle;
}

interface Shown {
  tool: Tool;
  style: LiveStyle;
  pts: Sample[];
  predicted: Sample[];
}

/** Radius of the eraser ring, CSS px, when the style gives none. */
const ERASER_RING = 8;

/**
 * Paints the pointer's dot and trail: capture/pointer.ts, a chunk loaded the first time the pointer
 * is used. True while any of it still shows.
 */
let trail: typeof import('./pointer').paintTrail | undefined;

/**
 * Most backing pixels the zoom may add to one canvas. Safari refuses a canvas of more than about
 * 16.7 million. A canvas at the device pixel ratio is never made smaller than that ratio by this.
 */
const MAX_PIXELS = 16_000_000;

/**
 * The live stroke canvas. Fixed, never takes pointer events. Samples here are in document
 * space: the same samples the committed stroke is made from, so the two cannot disagree.
 *
 * The canvas covers the visual viewport, and where it really is on screen is read back with
 * getBoundingClientRect, in the client coordinates the pointer events use too. So it does not
 * matter which box `position: fixed` is laid out against. iPad Safari lays it out against the
 * layout viewport while its client coordinates follow the visual viewport: on a pinch zoomed
 * page the two differ by visualViewport.offsetLeft and offsetTop. A page that transforms
 * <html> moves fixed boxes as well. The canvas fits again when the visual viewport changes,
 * during a stroke too, and before a paint when the view or the scroll offset moved. No window
 * scroll listener: the visual viewport is followed only while something is painted. Finished
 * strokes stay painted until clear(), so a stroke does not blink out before its SVG is on screen.
 */
export class LiveCanvas {
  readonly el: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null = null;
  private done: Done[] = [];
  /** The gesture in progress, painted again when the view changes under it. */
  private shown: Shown | null = null;
  /** CSS size of the canvas, and backing pixels per CSS px. */
  private w = 0;
  private h = 0;
  private px = 1;
  /** How far a transformed ancestor puts the canvas from where fixed boxes usually go. */
  private sx = 0;
  private sy = 0;
  /** Document position of the canvas corner, and canvas CSS px per client px. */
  private ox = 0;
  private oy = 0;
  private k = 1;
  /** The view the last fit was made for. */
  private seen = '';
  /** Listening to the visual viewport: only while something is painted. */
  private vv: VisualViewport | null = null;
  private readonly onView = (): void => {
    if (this.view() !== this.seen) this.fit();
  };
  /**
   * A page that changes the style or the class of <html> may move fixed boxes with no scroll or
   * zoom, by a transform, a filter or containment. The next fit then places the canvas again.
   */
  private readonly root: MutationObserver | null;
  /** The trail of a pointer that was lifted, while it fades. */
  private glow: Sample[] | null = null;
  private raf = 0;

  constructor(
    private readonly win: Window,
    mount: ShadowRoot,
  ) {
    const doc = mount.ownerDocument;
    const el = doc.createElement('canvas');
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText =
      'position:fixed;left:0;top:0;width:0;height:0;margin:0;padding:0;border:0;pointer-events:none;z-index:2147483647;touch-action:none;';
    mount.append(el);
    this.el = el;
    const MO = (doc.defaultView as (Window & typeof globalThis) | null)?.MutationObserver;
    this.root = MO
      ? new MO(() => {
          this.seen = '';
        })
      : null;
    this.root?.observe(doc.documentElement, { attributes: true, attributeFilter: ['style', 'class'] });
  }

  /** The visual viewport and the scroll offset, as one string. Reads no layout. */
  private view(): string {
    const w = this.win;
    const v = w.visualViewport;
    return `${v ? [v.offsetLeft, v.offsetTop, v.width, v.height, v.scale] : [w.innerWidth, w.innerHeight]},${w.scrollX},${w.scrollY},${w.devicePixelRatio}`;
  }

  /** Put the canvas corner at a point in the coordinates of fixed boxes and read where it is. */
  private place(x: number, y: number): DOMRect {
    const st = this.el.style;
    st.left = `${x}px`;
    st.top = `${y}px`;
    return this.el.getBoundingClientRect();
  }

  /**
   * Cover the visual viewport at the device pixel ratio and read back where the canvas is.
   * Called at the start of a gesture and when the view changes. Paints again what is shown.
   * When the view is the same as at the last fit and <html> kept its style and class, the canvas
   * is still where it was placed, so a pen-down then sets no style and reads no layout.
   */
  fit(): void {
    const win = this.win;
    const vv = win.visualViewport;
    const view = this.view();
    this.listen(true);
    if (view === this.seen && this.ctx) {
      if (this.shown) this.paint(this.shown);
      return;
    }
    this.seen = view;
    const w = Math.ceil(vv ? vv.width : win.innerWidth) || 1;
    const h = Math.ceil(vv ? vv.height : win.innerHeight) || 1;
    // Sharp on a zoomed page too: a backing pixel per device pixel, as far as a canvas may hold.
    // The cap only limits what the zoom adds: at zoom 1 the canvas keeps the full ratio.
    const dpr = win.devicePixelRatio || 1;
    const px = Math.min(dpr * (vv?.scale || 1), Math.max(dpr, Math.sqrt(MAX_PIXELS / (w * h))));
    const st = this.el.style;
    if (w !== this.w || h !== this.h || px !== this.px || !this.ctx) {
      this.w = w;
      this.h = h;
      this.px = px;
      this.el.width = Math.max(1, Math.round(w * px));
      this.el.height = Math.max(1, Math.round(h * px));
      st.width = `${w}px`;
      st.height = `${h}px`;
      // desynchronized lets the browser show pixels without waiting for the page compositor.
      this.ctx = this.el.getContext('2d', { desynchronized: true }) ?? this.el.getContext('2d');
    }
    // The canvas in client coordinates, the space of the pointer, turned into document space
    // with the same scroll offset the samples carry.
    const x = (vv?.offsetLeft ?? 0) + this.sx;
    const y = (vv?.offsetTop ?? 0) + this.sy;
    let r = this.place(x, y);
    this.k = r.width ? w / r.width : 1;
    if (vv) {
      // Where the visual viewport is in client coordinates, whichever viewport they follow.
      // A canvas somewhere else has a transformed ancestor, so it is moved there.
      const dx = (vv.pageLeft - win.scrollX - r.left) * this.k;
      const dy = (vv.pageTop - win.scrollY - r.top) * this.k;
      if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
        this.sx += dx;
        this.sy += dy;
        r = this.place(x + dx, y + dy);
      }
    }
    this.ox = r.left + win.scrollX;
    this.oy = r.top + win.scrollY;
    if (this.shown) this.paint(this.shown);
    else {
      this.wipe();
      this.redrawDone();
    }
  }

  /** Paint the gesture in progress. predicted samples are drawn but never kept. */
  draw(tool: Tool, style: LiveStyle, pts: Sample[], predicted: Sample[]): void {
    this.shown = { tool, style, pts, predicted };
    // The highlighter mixes with the page under it as the drawn one does (render/layer.ts), so the
    // words show through in the same colour, live and after.
    this.el.style.mixBlendMode = tool === 'hi' ? 'var(--hi-blend,multiply)' : '';
    this.listen(true);
    // The view moved since the last fit, by a scroll or before its event came.
    if (this.view() !== this.seen) this.fit();
    else this.paint(this.shown);
  }

  private paint({ tool, style, pts, predicted }: Shown): void {
    const ctx = this.ctx;
    if (!ctx) return;
    this.wipe();
    this.redrawDone();
    const all = predicted.length ? pts.concat(predicted) : pts;
    if (tool === 'pointer') {
      if (!trail)
        void import('./pointer').then((m) => {
          trail = m.paintTrail;
          this.again();
        });
      else if (trail(ctx, all, performance.now(), true)) this.again();
      return;
    }
    if (!all.length) return;
    if (tool === 'eraser') {
      const p = all[all.length - 1] as Sample;
      ctx.save();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = 'rgba(128,128,128,0.9)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, style.r ?? ERASER_RING, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
      return;
    }
    if (tool === 'lasso') {
      ctx.save();
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = 'rgba(90,90,90,0.9)';
      ctx.beginPath();
      for (let i = 0; i < all.length; i++) {
        const p = all[i] as Sample;
        if (i) ctx.lineTo(p.x, p.y);
        else ctx.moveTo(p.x, p.y);
      }
      ctx.stroke();
      ctx.restore();
      return;
    }
    this.fill(new Path2D(outline(all, style)), style);
  }

  /** Keep the finished stroke painted until clear(). The pointer's trail fades by itself. */
  finish(tool: Tool, style: LiveStyle, pts: Sample[]): void {
    this.shown = null;
    if (tool === 'pen' || tool === 'hi') {
      if (pts.length) this.done.push({ path: new Path2D(outline(pts, style)), style });
    }
    if (tool === 'pointer') this.glow = pts;
    this.wipe();
    this.redrawDone();
  }

  /** Paint again in the next frame, while the pointer's trail fades. */
  private again(): void {
    this.raf ||= this.win.requestAnimationFrame(() => {
      this.raf = 0;
      if (this.shown) this.paint(this.shown);
      else {
        this.wipe();
        this.redrawDone();
      }
    });
  }

  /** Drop everything. */
  clear(): void {
    this.done = [];
    this.shown = null;
    // Nothing is wet now: no blend is left on a layer over the whole screen.
    this.el.style.mixBlendMode = '';
    this.wipe();
    this.listen(false);
  }

  remove(): void {
    this.clear();
    this.root?.disconnect();
    this.el.remove();
  }

  /** Follow the visual viewport while something is painted. A scroll shows in view() as well. */
  private listen(on: boolean): void {
    const vv = on ? this.win.visualViewport : this.vv;
    if (!vv || on === !!this.vv) return;
    this.vv = on ? vv : null;
    for (const t of ['resize', 'scroll']) {
      if (on) vv.addEventListener(t, this.onView);
      else vv.removeEventListener(t, this.onView);
    }
  }

  private fill(path: Path2D, style: LiveStyle): void {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.save();
    ctx.fillStyle = style.color;
    ctx.fill(path);
    ctx.restore();
  }

  private wipe(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.el.width, this.el.height);
    // Document space to backing pixels.
    const m = this.px * this.k;
    ctx.setTransform(m, 0, 0, m, -this.ox * m, -this.oy * m);
  }

  private redrawDone(): void {
    for (const d of this.done) this.fill(d.path, d.style);
    const ctx = this.ctx;
    if (!this.glow || !ctx) return;
    if (trail?.(ctx, this.glow, performance.now(), false)) this.again();
    else this.glow = null;
  }
}
