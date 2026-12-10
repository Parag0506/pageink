/**
 * Ink on a frame's content (FORMAT "Boxes", `s` and `th`). PageInk in a frame tells the top page
 * what the frame shows: its document's scroll and its theme (FrameContent), with each gesture made
 * there and, once the top page asks, each time that document scrolls.
 *
 * Colours: ink over a frame takes the theme of what is under it (`box.th`): the frame's own, as
 * its PageInk said, or, for a frame PageInk was not in, the frame element's own background. Such a
 * note is drawn in a part of the layer with that theme's colours when it differs from the page's.
 *
 * Content: a note written over a frame whose document can scroll is on that content (`box.s`). It
 * is drawn in a part of the layer of its own, one per frame document: a box at the frame's content
 * box that cuts what it holds, with a surface in it that the document's scroll moves. A scroll
 * moves that surface as soon as the frame says it, with no pass; a pass after the scroll stops
 * places the notes again for the tools. The note follows the frame where the page's layout moves
 * it, as any pass places it from the frame's box. Until the frame says where its content is, the
 * note is not shown; a frame that says nothing for 2 s (PageInk cannot get into it now) sends it
 * to the tray. The place of content PageInk cannot see is never guessed.
 *
 * What the note is on there: the frame describes it in its own document as the ink is written
 * (`box.s.r`, FrameRef) and places it by that, in its own drawing, each time its content changes:
 * a note shows only while what it is on is shown. The frame says where each note is (FrameContent
 * `p`), and the page places its notes there too, for the tools; a note the frame does not show is
 * hidden on the page as well, as a note in a closed section is, and never goes to the tray for it.
 * A note written before references gets them from the frame (FrameContent `n`), kept here.
 *
 * A chunk of its own, loaded with the live text, box, references and inframe chunks.
 */
import { luminance, parseRgb, themeVars } from '../render/theme';
import { frameRef } from '../store/validate';
import type {
  Anchor,
  AnchorContext,
  Described,
  FrameContent,
  FrameRef,
  Held,
  HostHooks,
  InkPart,
  Layer,
  Note,
  Patch,
  Rect,
  Resolved,
  Resolver,
  Theme,
} from '../types';
import { resolvePath } from './path';

/** How long a frame has to say where its content is before its notes go to the tray, ms. */
const WAIT = 2000;
/** Quiet after the last scroll before the notes are placed again, ms. */
const SETTLE = 150;
const SVG = 'http://www.w3.org/2000/svg';

type Memo = { scroller(el: Element): Element | null; pinned(el: Element): boolean };
/** A part of the layer: its outer boxes, the surfaces in them, and what they were set for. */
type Part = InkPart & {
  kind: 'prt';
  els: HTMLElement[];
  svgs: SVGElement[];
  off: { x: number; y: number };
  /** The frame element, the theme and the boxes' place it was set for. */
  el?: Element;
  t?: Theme;
  k?: string;
  /** An area of the page round the frame that scrolls it, and its scroll when last seated. */
  sc?: Element | null;
  s0?: { x: number; y: number };
  /** In a fixed box of the page; shown. */
  fx?: boolean;
  on?: boolean;
  /** Its frame's place, joined by dots; the drawing that frame was given, its version, and whether it holds ink. */
  q?: string;
  /** The element scroller of the frame its notes are in (FrameContent `e`): only the frame draws them. */
  e?: string;
  /** The window of the frame document it is for. */
  w?: Window;
  hs?: string;
  hv?: number;
  hk?: boolean;
  /** What the frame is given of each of its notes, by id (Held `n`). */
  n?: Map<string, NonNullable<Held['n']>[string]>;
};
/** A note's place as written to its place now: `[tx, ty, s]` (FrameContent `p`). */
type Move = [number, number, number];
const AS_WRITTEN: Move = [0, 0, 1];

/** The theme with more votes, light then dark; a tie goes to the page's own theme, as before. */
export const majority = (light: number, dark: number, page: Theme): Theme =>
  dark > light ? 'dark' : light > dark ? 'light' : page;

export function useFramed(
  resolver: Resolver,
  ctx: AnchorContext,
  refresh: () => void,
  hooks?: HostHooks,
  record?: () => { notes: Note[] },
  commit?: (p: Patch) => void,
): void {
  const doc = ctx.doc;
  const win = doc.defaultView!;
  /**
   * Notes the frame shows now, by id: the frame element, the note's origin on the page, what it is
   * on and where the frame found it. A note the page writes itself on that content (ink a lasso
   * moved there) is on what the nearest of them is on.
   */
  const shown = new Map<string, { el: Element; x: number; y: number; r: FrameRef; m: Move }>();
  /** Where the frame last placed each note, so the tools keep it there while it waits. */
  const last = new Map<string, Move>();
  /** Notes written before this page was opened that a frame laid on a view here, as a step to undo. */
  const laid = new Set<string>();
  /** Notes taken back: never given to a frame, which would lay them again. */
  const kept = new Set<string>();
  const opened = Date.now();
  /** Note ids of the notes on a frame's content, by their anchor's text, for one record. */
  let ids: { of: unknown; m: Map<string, string> } | undefined;
  const idOf = (a: Anchor): string | undefined => {
    const rec = record?.();
    if (!rec) return undefined;
    if (ids?.of !== rec) {
      // The placer may hold copies of the record's notes, so an anchor is matched by what it holds.
      ids = { of: rec, m: new Map() };
      for (const n of rec.notes) if (n.anchor.box?.s) ids.m.set(JSON.stringify(n.anchor), n.id);
    }
    return ids.m.get(JSON.stringify(a));
  };
  /**
   * Not in the document: a note placed on it is hidden, as one in a closed section is. It stays
   * drawn, cut to nothing, so the frame still gets its ink and shows it as soon as it finds it.
   */
  const away = doc.createElement('div');
  /** What each frame's PageInk said last, by the frame's window. */
  const heard = new WeakMap<Window, FrameContent>();
  /** The last thing said by a frame under each of the top page's frames, by its place. */
  const latest = new Map<number, FrameContent>();
  /** When the top page first asked a frame that has not said anything yet. */
  const asked = new WeakMap<Window, number>();
  /** Parts: one per frame document holding notes on its content, one per theme for the others. */
  const parts = new Map<unknown, Part>();
  /** A key for each scroller's part, by frame window and scroller. */
  const keys = new WeakMap<Window, Map<string, object>>();
  /** Layers whose end lets the frames go. */
  const gone = new WeakSet<Layer>();
  /** Areas of the page that scroll frames with notes on their content, followed. */
  const areas = new WeakSet<Element>();
  let settle = 0;
  /** The last version of a drawing given to a frame: from the clock, so a viewer made again on the page counts on. */
  let ver = Date.now();
  /** The notes are placed again once the scroll stops, for the tools. */
  const later = (): void => {
    win.clearTimeout(settle);
    settle = win.setTimeout(refresh, SETTLE);
  };

  const winAt = (q: number[]): Window | undefined => {
    let w: Window | undefined = win;
    // A frame of another origin throws for a place it does not have: its length says which it has.
    for (const i of q) w = w && i < w.length ? w[i] : undefined;
    return w;
  };
  const placeOf = (w: Window | null): number => {
    for (let i = 0; i < win.frames.length; i++) if (win.frames[i] === w) return i;
    return -1;
  };
  const paint = (p: Part, t: Theme): void => {
    if (p.t === t) return;
    p.t = t;
    for (const e of p.els) for (const [k, v] of Object.entries(themeVars(t))) e.style.setProperty(k, v);
  };
  /** Moves a content part's surfaces by its document's scroll. */
  const shift = (p: Part, c: FrameContent): void => {
    for (const s of p.svgs) s.style.setProperty('transform', `translate(${-c.x}px,${-c.y}px)`);
    paint(p, c.t);
  };
  /** Shows or hides the page's own drawing of a content part's notes; a selection's marks stay. */
  const own = (p: Part, on: boolean): void => {
    for (const g of [p.hi, p.pen])
      for (const n of g.children)
        if ((n as SVGElement).dataset.note) (n as SVGElement).style.visibility = on && !p.e ? '' : 'hidden';
  };
  /**
   * Gives a content part's ink to its frame, which draws it on its own content (Held), so the
   * browser moves it with that content in every frame of a scroll. The page shows its own drawing
   * until the frame says it shows this version. While a note is selected or marked, the page draws
   * it and the frame none, so a lasso move is never shown twice.
   */
  const hold = (p: Part): void => {
    if (!p.q) return;
    const vars = themeVars(p.t ?? 'light') as Record<string, string>;
    let g: Held['g'] = [];
    let i: string[] = [];
    const nn: NonNullable<Held['n']> = {};
    let sel = false;
    if (p.on && p.el?.isConnected)
      for (const [k, s] of [
        [1, p.hi],
        [0, p.pen],
      ] as const)
        for (const n of s.children) {
          if (!(n as SVGElement).dataset.note) {
            sel ||= n.childElementCount > 0;
            continue;
          }
          const one: Held['g'][number] = [k, n.getAttribute('transform') ?? ''];
          for (const e of n.querySelectorAll('path'))
            if (e.style.display !== 'none')
              one.push([
                e.style.fill.replace(/var\((--[\w-]+)\)/, (_, v: string) => vars[v] ?? ''),
                e.getAttribute('d')!,
              ]);
          const id = (n as SVGElement).dataset.note!;
          if (kept.has(id)) continue;
          const x = p.n?.get(id);
          if (x) nn[id] = x;
          if (one.length > 2) {
            g.push(one);
            i.push(id);
          }
        }
    // While a note is selected the frame draws none of them, but it is still told what each is on,
    // so it goes on finding them and the page keeps showing them where it does. So is a note the
    // page draws elsewhere for a while, as one a lasso holds and moves: the frame does not lose it,
    // so the page does not hide it under the pen. Never one the reader took back (kept).
    if (sel) g = i = [];
    const live = new Set(record?.().notes.map((x) => x.id));
    for (const [id, x] of p.n ?? []) if (live.has(id) && !kept.has(id)) nn[id] ??= x;
    const s = JSON.stringify([g, nn]);
    if (s === p.hs) return;
    p.hs = s;
    p.hk = g.length > 0;
    p.hv = ++ver;
    own(p, true);
    hooks?.onHold?.(p.q.split('.').map(Number), {
      v: p.hv,
      b: vars['--hi-blend']!,
      g,
      ...(Object.keys(nn).length ? { i, n: nn } : {}),
      ...(p.e ? { e: p.e } : {}),
    });
  };

  const watch = hooks?.onFrames?.((c) => {
    // Only numbers and a theme: anything else is no word from a frame.
    if (!Array.isArray(c?.q) || !Number.isFinite(c.x) || !Number.isFinite(c.y) || !/^(light|dark)$/.test(c.t))
      return;
    if (c.e !== undefined && (typeof c.e !== 'string' || c.e.length > 500)) c.e = undefined;
    c.r = c.r && frameRef(c.r);
    // Where the frame places its notes: a move of three numbers, or 0 while one is not shown.
    const pm = c.p;
    if (pm !== undefined) {
      if (!pm || typeof pm !== 'object') c.p = undefined;
      else
        for (const [k, v] of Object.entries(pm))
          if (v !== 0 && !(Array.isArray(v) && v.length === 3 && v.every(Number.isFinite) && v[2] > 0))
            delete pm[k];
    }
    // References the frame made for notes written before them, kept with each note. A note written
    // before this page was opened is laid on the view it shows once, as one step the bar's undo
    // takes back; without the bar's tools nothing is kept. One the reader took back never is.
    const up: Note[] = [];
    const old: Note[] = [];
    for (const [id, r] of Object.entries((c.n && typeof c.n === 'object' && c.n) || {})) {
      const ok = frameRef(r);
      const n = record?.().notes.find((x) => x.id === id);
      const b = n?.anchor.box;
      if (n && ok && b?.s && !b.s.r && !b.s.h && !laid.has(id))
        (n.createdAt < opened ? old : up).push({
          ...n,
          anchor: { ...n.anchor, box: { ...b, s: { ...b.s, r: ok } } },
        });
    }
    if (up.length) commit?.({ update: up });
    if (old.length && ctx.undoable) {
      for (const n of old) laid.add(n.id);
      ctx.undoable({ update: old });
    }
    const w = winAt(c.q);
    if (!w) return;
    const was = heard.get(w);
    heard.set(w, c);
    latest.set(c.q[0]!, c);
    for (const p of parts.values())
      if (p.w === w) {
        shift(p, c);
        // The frame draws these notes on its own content now: the page's drawing stays hidden.
        own(p, !(p.hk && c.h! >= p.hv!));
      }
    // A note shown or hidden by the frame is placed again at once, for the tools; a scroll waits.
    if (was && JSON.stringify(was.p) === JSON.stringify(c.p)) later();
    else refresh();
  });
  // A lasso move may end on a frame no ink was written on yet: the frames at the ends of the tree
  // (the documents a reader sees) say what they show, as each one would with a gesture made there.
  const go = (w: Window, q: number[]): void => {
    const n = w.length;
    if (!n && q[0]! >= 0 && !heard.has(w)) watch?.(q);
    for (let i = 0; i < n && q.length < 3; i++) go(w[i]!, [...q, i]);
  };
  ctx.frames = () => go(win, []);
  // A frame that loads another page has another document: what it said is no longer so.
  doc.addEventListener(
    'load',
    (e) => {
      const w = (e.target as HTMLIFrameElement).contentWindow;
      if (w) {
        heard.delete(w);
        asked.delete(w);
        // Its new document holds no ink yet.
        for (const p of parts.values())
          if (p.w === w) {
            p.hs = undefined;
            own(p, true);
          }
      }
    },
    true,
  );

  /** The theme a frame element's own background gives, when it paints one. */
  const bgTheme = (el: Element): Theme | undefined => {
    const rgb = parseRgb(win.getComputedStyle(el).backgroundColor);
    return rgb && rgb[3] > 0.5 ? (luminance(rgb[0], rgb[1], rgb[2]) < 0.2 ? 'dark' : 'light') : undefined;
  };
  const frameAt = (path: Parameters<typeof resolvePath>[1]): HTMLIFrameElement | undefined => {
    for (const e of resolvePath(ctx, path)) if (/^i?frame$/.test(e.localName)) return e as HTMLIFrameElement;
    return undefined;
  };

  // Writing: ink over a frame gets the theme under it, and the content's place when it can scroll.
  const boxed = ctx.boxed;
  ctx.boxed = (d0: Described, box: Rect, again?: () => Described): Described => {
    const d = boxed ? boxed(d0, box, again) : d0;
    const b = d.anchor.box;
    const el = b && frameAt(b.path);
    if (!el) return d;
    let c = latest.get(placeOf(el.contentWindow));
    // Only while it is still what that frame's document said last.
    if (c && heard.get(winAt(c.q)!) !== c) c = undefined;
    const v = win.scrollX;
    const u = win.scrollY;
    // One theme for the whole note, by vote: 49 points of the ink's box, as the owner rule takes
    // them, each with what is painted under it. Over this frame, the frame's theme as it said, else
    // its element's own background; elsewhere the first opaque background, else the page's theme.
    const n = [0, 0];
    let seen = false;
    for (let i = 0; i < 49; i++) {
      let t: Theme | undefined;
      for (const e of doc.elementsFromPoint(
        box.x - v + (box.w * ((i % 7) + 0.5)) / 7,
        box.y - u + (box.h * (((i / 7) | 0) + 0.5)) / 7,
      )) {
        t = e === el ? (c?.t ?? bgTheme(e)) : bgTheme(e);
        if (e === el && t) seen = true;
        if (t) break;
      }
      n[(t ?? ctx.layer?.()?.theme()) === 'dark' ? 1 : 0]!++;
    }
    if (!seen) return d;
    const th = majority(n[0]!, n[1]!, ctx.layer?.()?.theme() ?? 'light');
    const nb = { ...b!, th };
    // On the content only when at least half the ink is over the frame: a note that reaches from
    // the page onto a frame stays with the page, and is never cut to the frame.
    const r = el.getBoundingClientRect();
    const ow = Math.min(box.x + box.w, r.right + v) - Math.max(box.x, r.left + v);
    const oh = Math.min(box.y + box.h, r.bottom + u) - Math.max(box.y, r.top + u);
    // In an element of the frame that scrolls, the frame finds it again and draws the note in it.
    // Never for a frame in a box that stays on the screen (a floating player, a bar): the owner
    // rules of such boxes decide where its ink goes, as for any ad or player.
    let pin = false;
    for (let x: Element | null = el; x && !pin; x = x.parentElement)
      pin = /fixed|sticky/.test(win.getComputedStyle(x).position);
    if ((c?.s || c?.e) && !pin && ow > 0 && oh > 0 && 2 * ow * oh >= box.w * box.h) {
      // Ink a frame wrote says what it is on there. Ink the page writes itself on that content (ink
      // a lasso moved there) is on what the nearest note shown there is on, where that is now: so it
      // stays with the view it was made on.
      let ref = c.r;
      if (!ref) {
        const cx = box.x + box.w / 2;
        const cy = box.y + box.h / 2;
        let best = Number.POSITIVE_INFINITY;
        const live = new Set(record?.().notes.map((x) => x.id));
        for (const [id, e] of shown) {
          const dd = Math.hypot(e.x - cx, e.y - cy);
          if (e.el !== el || !live.has(id) || dd >= best) continue;
          best = dd;
          const [tx, ty, k] = e.m;
          ref = {
            a: e.r.a,
            f: { ...e.r.f, fontPx: e.r.f.fontPx * k },
            x: Math.round((tx + k * e.r.x) * 100) / 100,
            y: Math.round((ty + k * e.r.y) * 100) / 100,
          };
        }
      }
      nb.s = { q: c.q.slice(1), x: c.x, y: c.y, ...(c.e ? { e: c.e } : {}), ...(ref ? { r: ref } : {}) };
    }
    return { ...d, anchor: { ...d.anchor, box: nb } };
  };

  /** A part of the layer, made once for its key. */
  const partOf = (lay: Layer, key: unknown, el?: Element): Part => {
    let p = parts.get(key);
    if (!p) {
      const els: HTMLElement[] = [];
      const svgs: SVGElement[] = [];
      const mk = (cls: string): [HTMLElement, SVGGElement] => {
        const o = doc.createElement('div');
        const v = doc.createElementNS(SVG, 'svg');
        const g = doc.createElementNS(SVG, 'g');
        v.setAttribute('class', cls);
        v.setAttribute('aria-hidden', 'true');
        v.append(g);
        o.append(v);
        o.style.setProperty('position', 'absolute');
        els.push(o);
        svgs.push(v);
        return [o, g];
      };
      const [ho, hg] = mk('s hi');
      const [po, pg] = mk('s');
      p = { kind: 'prt', hi: hg, pen: pg, o: { x: 0, y: 0 }, els, svgs, off: { x: 0, y: 0 }, el };
      p.off = lay.part!(p, ho, po);
      parts.set(key, p);
      if (!gone.has(lay)) {
        gone.add(lay);
        // The layer goes (ink off, the viewer stopped): every frame lets go of the ink it holds.
        const d0 = lay.destroy;
        lay.destroy = () => {
          for (const q of parts.values()) {
            q.on = false;
            hold(q);
          }
          d0.call(lay);
        };
      }
      if (el) {
        const q = p;
        let due = false;
        // Each change of its drawing is given to its frame, once per animation frame.
        const mo = new MutationObserver(() => {
          if (due) return;
          due = true;
          win.requestAnimationFrame(() => {
            due = false;
            hold(q);
          });
        });
        for (const o of [hg, pg]) mo.observe(o, { subtree: true, childList: true, attributes: true });
      }
    }
    return p;
  };
  /** Sets where a part's outer boxes are, and whether they show. */
  const box = (p: Part, k: (string | number)[]): void => {
    const key = k.join();
    if (key === p.k) return;
    p.k = key;
    const [pos, x, y, w, h, vis] = k;
    for (const e of p.els) {
      const s = e.style;
      s.setProperty('position', pos as string);
      s.setProperty('left', `${x}px`);
      s.setProperty('top', `${y}px`);
      s.setProperty('width', `${w}px`);
      s.setProperty('height', `${h}px`);
      s.setProperty('overflow', w ? 'hidden' : 'visible');
      s.setProperty('visibility', vis as string);
    }
  };
  /**
   * Puts a content part's boxes on its frame's content box, where the page has it now. A pass does
   * it, and so does a change of the frame's size, right after the browser's layout and before its
   * paint, so the notes move in the frame of the change; the pass that places them again for the
   * tools comes after.
   */
  const seat = (p: Part): void => {
    const el = p.el!;
    const q = el.getBoundingClientRect();
    const f = p.fx;
    const sc = p.sc;
    box(p, [
      f ? 'fixed' : 'absolute',
      q.left + el.clientLeft + (f ? 0 : win.scrollX - p.off.x),
      q.top + el.clientTop + (f ? 0 : win.scrollY - p.off.y),
      el.clientWidth,
      el.clientHeight,
      p.on ? '' : 'hidden',
    ]);
    if (sc) p.s0 = { x: sc.scrollLeft, y: sc.scrollTop };
    for (const e of p.els) e.style.removeProperty('transform');
  };
  const sizes = new ResizeObserver((list) => {
    for (const en of list) for (const p of parts.values()) if (p.el === en.target) seat(p);
  });
  /** An area of the page that scrolls the frame moves its parts at once, as it moves the frame. */
  const follow = (sc: Element): void => {
    for (const p of parts.values())
      if (p.sc === sc)
        for (const e of p.els)
          e.style.setProperty(
            'transform',
            `translate(${p.s0!.x - sc.scrollLeft}px,${p.s0!.y - sc.scrollTop}px)`,
          );
    later();
  };

  /** The place of a note over a frame, from what the ladder or the quick rung found (r). */
  const place = (a: Anchor, r: Resolved | null, memo?: unknown): Resolved | null | undefined => {
    const b = a.box;
    const lay = ctx.layer?.();
    if (!b || !lay?.part || !/^i?frame$/.test(b.up[0]?.tag ?? '')) return r;
    // Parts of frames that left the page go with them.
    for (const [k, q] of parts)
      if (q.el && !q.el.isConnected) {
        sizes.unobserve(q.el);
        for (const e of q.els) e.remove();
        parts.delete(k);
      }
    const s = b.s;
    if (s && !s.r) {
      // Taken back by the reader (undo): kept so for good, and it waits in the tray.
      const id = laid.size || s.h ? idOf(a) : undefined;
      const back = !!id && laid.has(id);
      if (back && !s.h)
        win.setTimeout(() => {
          const n = record?.().notes.find((x) => x.id === id);
          const nb = n?.anchor.box;
          if (n && nb?.s && !nb.s.r && !nb.s.h)
            commit?.({ update: [{ ...n, anchor: { ...n.anchor, box: { ...nb, s: { ...nb.s, h: 1 } } } }] });
        });
      if (back || s.h) {
        if (id && !kept.has(id)) for (const q of parts.values()) win.requestAnimationFrame(() => hold(q));
        if (id) kept.add(id);
        return null;
      }
    }
    const el = s && frameAt(b.path);
    // On a frame's content: the quick rung, which reads no styles, leaves it to the full ladder. A
    // drawn note stays where its part puts it meanwhile.
    if (el && !memo) return undefined;
    if (!s || !el) {
      // A note over a frame, not on its content: placed as before, in the theme under it.
      const t = b.th;
      if (!r || !t || t === lay.theme() || r.part || r.pinned || r.scroller) return r;
      const p = partOf(lay, t);
      p.on = true;
      paint(p, t);
      box(p, ['absolute', -p.off.x, -p.off.y, 0, 0, '']);
      return { ...r, part: p };
    }
    const m = memo as Memo;
    const i = placeOf(el.contentWindow);
    const w = i < 0 ? undefined : winAt([i, ...s.q]);
    if (!w) return r;
    const c = heard.get(w);
    const now = win.performance.now();
    // The frame is asked once to say what it shows as it scrolls. Until it says, the note waits
    // hidden, then in the tray.
    const t0 = asked.get(w);
    if (t0 === undefined) {
      asked.set(w, now);
      watch?.([i, ...s.q]);
      if (!c) win.setTimeout(refresh, WAIT + 50);
    } else if (!c && now - t0 > WAIT) return null;
    const fixed = m.pinned(el);
    const q = el.getBoundingClientRect();
    const at = c ?? { x: s.x, y: s.y };
    const L = b.up[0]!;
    // A part for the frame's document, and one for each of its scrollers.
    let key: unknown = w;
    if (s.e) {
      let m = keys.get(w);
      if (!m) {
        m = new Map();
        keys.set(w, m);
      }
      if (!m.has(s.e)) m.set(s.e, {});
      key = m.get(s.e);
    }
    const p = partOf(lay, key, el);
    p.e = s.e;
    p.w = w;
    if (!p.k) sizes.observe(el);
    if (c) shift(p, c);
    paint(p, c?.t ?? b.th ?? lay.theme());
    p.fx = fixed;
    p.on = !!c;
    p.sc = m.scroller(el);
    p.q = [i, ...s.q].join('.');
    seat(p);
    win.requestAnimationFrame(() => hold(p));
    // Where the frame's document starts on the page now: its content box less its scroll.
    const o = {
      x: q.left + el.clientLeft + win.scrollX - at.x,
      y: q.top + el.clientTop + win.scrollY - at.y,
    };
    p.o = o;
    // Where the frame places the note by what it is on (FrameContent `p`), once it says. A frame
    // that places none (PageInk there cannot load its references) leaves it as written.
    const id = idOf(a);
    // Laid again (redo): given to the frame again.
    if (id) kept.delete(id);
    let k = (id && last.get(id)) || AS_WRITTEN;
    let hide = false;
    if (c?.p) {
      const m = id ? c.p[id] : 0;
      if (m) {
        k = m;
        last.set(id!, m);
      } else hide = true;
    }
    if (id) shown.delete(id);
    p.n ??= new Map();
    // As written: the note's place in the frame's document then, from the frame's box now.
    const tx = q.left + win.scrollX + L.x * L.w - (at.x - s.x) - o.x;
    const ty = q.top + win.scrollY + L.y * L.h - (at.y - s.y) - o.y;
    const r2 = (v: number) => Math.round(v * 100) / 100;
    // A note with no references, while the frame's box has the size written: its scroll then too.
    const same = Math.abs(q.width - L.w) < 1 && Math.abs(q.height - L.h) < 1;
    if (id) {
      p.n.set(id, {
        ...(s.r ? { r: s.r } : same ? { s: [s.x, s.y] } : {}),
        ...(b.th ? { th: b.th } : {}),
        w: [r2(tx), r2(ty)],
      });
      for (const o of parts.values()) if (o !== p) o.n?.delete(id);
    }
    const out: Resolved = {
      origin: { x: o.x + k[0] + k[2] * tx, y: o.y + k[1] + k[2] * ty },
      scale: k[2],
      box: { x: q.left + win.scrollX, y: q.top + win.scrollY, w: q.width, h: q.height },
      el: hide ? away : el,
      method: 'box',
      score: 0.6,
      part: p,
    };
    if (fixed) out.pinned = true;
    if (id && s.r && c?.p && !hide) shown.set(id, { el, ...out.origin, r: s.r, m: k });
    const sc = p.sc;
    if (sc && !areas.has(sc)) {
      areas.add(sc);
      sc.addEventListener('scroll', () => follow(sc), { passive: true });
    }
    return out;
  };
  resolver.use?.(() => (a, _f, ladder, memo) => place(a, ladder(), memo) ?? null);
  // The quick rung too, so a pass that has no document text yet does not draw such a note elsewhere.
  const quick = resolver.quick;
  if (quick) resolver.quick = (a, f, t) => place(a, quick.call(resolver, a, f, t) ?? null) ?? undefined;
}
