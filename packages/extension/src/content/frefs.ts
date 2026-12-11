/**
 * What ink on an app frame's content is on, in the frame (FrameRef, pageink-core
 * anchor/frameref.ts). A plain script of its own, put into a frame only when it is needed there:
 * by the frame's viewer when a pen writes in it (./loader.ts), and by the watch script when the
 * top page gives the frame notes to draw on its content (./watch.ts). It is never in the stub.
 *
 * Writing: at a pen's lift, the anchor of the ink in this document. When the content under the
 * point the pen went down on changed while it was down (the app showed another view), the note
 * belongs to what was there when the pen went down.
 *
 * Placing: each note the frame draws for the top page is found by its references each time the
 * frame's content changes (nodes added, removed or changed, a hidden attribute or a style, the
 * address's hash or history, a new size, fonts), in the observer's callback, before the browser
 * paints: a note moves with its words and hides at once when the app shows another view.
 */
import { frameRefs, type Move } from 'pageink-core/anchor/frameref';
import { PREFIX } from 'pageink-core/brand';
import { detectTheme, luminance, parseRgb } from 'pageink-core/render';
import type { FrameRef, Held, Point, Rect, Theme } from 'pageink-core/types';
import { world } from './modules';

/** Two places this close, CSS px, are the same place. */
const SAME = 2;

/** The theme painted at a point of the document's screen, else the document's own. */
function themeAt(doc: Document, x: number, y: number): Theme {
  for (const el of doc.elementsFromPoint(x, y)) {
    const c = parseRgb(doc.defaultView!.getComputedStyle(el).backgroundColor);
    if (c && c[3] > 0.5) return luminance(c[0], c[1], c[2]) < 0.2 ? 'dark' : 'light';
  }
  return detectTheme(doc);
}

/** A box round points of the screen, in the document's space at that scroll. */
const boxOf = (s: Point, pts: Point[]): Rect => {
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x: x + s.x, y: y + s.y, w: Math.max(1, Math.max(...xs) - x), h: Math.max(1, Math.max(...ys) - y) };
};

export interface Frefs {
  /** From now on, what is under each pen that goes down in `doc` is kept for `at`. */
  watch(doc: Document): void;
  /** At a pen's lift in `doc`: what the ink over these points of the screen is on, at that scroll. */
  at(doc: Document, pts: Point[], scroll: Point): FrameRef;
  /**
   * Finds the notes `notes()` lists in `doc` now and at each change of its content, and says
   * where each is (`say`). A note given without references gets them from the content under its
   * ink (`box`) once that content is shown and agrees with what the note was written on: its theme,
   * the document reaching that far and scrolling as far as it did then (`s`), and words or a block
   * under or near it. Returns a function that
   * finds them again now, and one that stops.
   */
  follow(
    doc: Document,
    notes: () => NonNullable<Held['n']>,
    box: (id: string) => Rect | undefined,
    say: (p: Record<string, Move>, n: Record<string, FrameRef>) => void,
  ): { run(): void; stop(): void };
}

/** Where the pen went down last in each document: what was under it, and the scroll then. */
const downs = new WeakMap<Document, { r: FrameRef; x: number; y: number }>();
const watched = new WeakSet<Document>();

export const frefs: Frefs = {
  watch(doc) {
    if (watched.has(doc)) return;
    watched.add(doc);
    const win = doc.defaultView!;
    const refs = frameRefs(doc);
    win.addEventListener(
      'pointerdown',
      (e) => {
        if (!e.isPrimary) return;
        const s = { x: win.scrollX, y: win.scrollY };
        const b = boxOf(s, [
          { x: e.clientX - 4, y: e.clientY - 4 },
          { x: e.clientX + 4, y: e.clientY + 4 },
        ]);
        downs.set(doc, { r: refs.ref(b), ...s });
      },
      { capture: true, passive: true },
    );
  },
  at(doc, pts, scroll) {
    const refs = frameRefs(doc);
    const d = downs.get(doc);
    downs.delete(doc);
    if (d) {
      const m = refs.find(d.r);
      // The words the pen went down on are gone or moved: another view came while it was down.
      if (!m || Math.abs(m[0] + (m[2] - 1) * d.r.x) > SAME || Math.abs(m[1] + (m[2] - 1) * d.r.y) > SAME)
        return { ...d.r, x: d.r.x + scroll.x - d.x, y: d.r.y + scroll.y - d.y };
    }
    return refs.ref(boxOf(scroll, pts));
  },
  follow(doc, notes, box, say) {
    const win = doc.defaultView!;
    const refs = frameRefs(doc);
    /** References made here for notes given without them, until the page gives them back. */
    const made = new Map<string, FrameRef>();
    let said = '';
    let waiting = false;
    const run = (why?: string): void => {
      const p: Record<string, Move> = {};
      const n: Record<string, FrameRef> = {};
      waiting = false;
      for (const [id, x] of Object.entries(notes())) {
        let r = x.r ?? made.get(id);
        if (x.r) made.delete(id);
        if (!r) {
          const b = box(id);
          const se = doc.scrollingElement ?? doc.documentElement;
          const cx = b ? b.x + b.w / 2 - win.scrollX : 0;
          const cy = b ? b.y + b.h / 2 - win.scrollY : 0;
          // Only on the screen, where what is painted under it can be read.
          const seen = cx >= 0 && cy >= 0 && cx < win.innerWidth && cy < win.innerHeight;
          // Written at the scroll `s` of a frame of this size: a view that cannot scroll so far is another one.
          const o = x.s ?? [0, 0];
          const far =
            o[0] <= se.scrollWidth - se.clientWidth + SAME &&
            o[1] <= se.scrollHeight - se.clientHeight + SAME;
          if (b && seen && far && b.x + b.w <= se.scrollWidth + SAME && b.y + b.h <= se.scrollHeight + SAME) {
            const t = themeAt(doc, cx, cy);
            const c = refs.ref(b);
            if ((!x.th || x.th === t) && c.a.type !== 'viewport') {
              made.set(id, c);
              r = c;
            }
          }
          waiting ||= !r;
        }
        if (r && !x.r) n[id] = r;
        p[id] = r ? refs.find(r) : 0;
      }
      const s = JSON.stringify([p, n]);
      if (__INK_DIAG__) {
        // The diagnostics build: each pass, with what started it and the scroll as each reading
        // gives it, for the simulator's placing log. Numbers only.
        const v = win.visualViewport;
        const se = doc.scrollingElement ?? doc.documentElement;
        win.top?.postMessage(
          {
            'ink-diag-pass': why ?? 'told',
            t: Math.round(win.performance.now()),
            sy: win.scrollY,
            st: se.scrollTop,
            vo: v?.offsetTop,
            vp: v?.pageTop,
            dt: doc.documentElement.getBoundingClientRect().top,
            p,
            same: s === said,
          },
          __INK_DIAG_ORIGIN__,
        );
      }
      if (s === said) return;
      said = s;
      say(p, n);
    };
    const ours = (m: MutationRecord): boolean => {
      const t = m.target as Element;
      if (t.localName?.startsWith(`${PREFIX}-`) || t.parentElement?.localName.startsWith(`${PREFIX}-`))
        return true;
      if (m.type !== 'childList') return false;
      return [...m.addedNodes, ...m.removedNodes].every((x) =>
        (x as Element).localName?.startsWith(`${PREFIX}-`),
      );
    };
    // The observers of the document's own window, so their callbacks come in its frames.
    const W = (doc === document ? globalThis : win) as typeof globalThis;
    const mo = new W.MutationObserver((list) => {
      if (!list.every(ours)) __INK_DIAG__ ? run('nodes') : run();
    });
    mo.observe(doc, { childList: true, subtree: true, attributes: true, characterData: true });
    const ro = new W.ResizeObserver(() => (__INK_DIAG__ ? run('size') : run()));
    for (const el of [doc.documentElement, doc.body]) if (el) ro.observe(el);
    // A note written before references waits for its content to come into view.
    const scrolled = (): void => {
      if (waiting) __INK_DIAG__ ? run('scroll') : run();
      // The diagnostics build, when the simulator page asks: a pass at each scroll, so one comes
      // while the document bounces past its end.
      else if (__INK_DIAG__ && (win as { __inkForce?: boolean }).__inkForce) run('forced');
    };
    // In the diagnostics build, each with what started its pass.
    const evs: [EventTarget, string, () => void][] = __INK_DIAG__
      ? [
          [win, 'hashchange', () => run('hash')],
          [win, 'popstate', () => run('history')],
          [win, 'resize', () => run('resize')],
          [win, 'scroll', scrolled],
          [doc.fonts, 'loadingdone', () => run('fonts')],
        ]
      : [
          [win, 'hashchange', run],
          [win, 'popstate', run],
          [win, 'resize', run],
          [win, 'scroll', scrolled],
          [doc.fonts, 'loadingdone', run],
        ];
    for (const [t, k, f] of evs) t.addEventListener(k, f, { passive: true });
    if (__INK_DIAG__)
      win.addEventListener('message', (e) => {
        if (e.origin === __INK_DIAG_ORIGIN__ && (e.data as Record<string, unknown>)?.['ink-diag-force'])
          (win as { __inkForce?: boolean }).__inkForce = true;
      });
    __INK_DIAG__ ? run('start') : run();
    return {
      run,
      stop() {
        mo.disconnect();
        ro.disconnect();
        for (const [t, k, f] of evs) t.removeEventListener(k, f);
      },
    };
  },
};

world().frefs ??= frefs;
