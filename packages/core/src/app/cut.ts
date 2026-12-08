/**
 * The eraser that cuts: a chunk of its own, which the tools load when the eraser is picked in
 * that mode, or at its first stroke. The tools find the strokes the eraser reaches, as for the
 * eraser that takes whole strokes. This cuts them where it passed and shows what is left in their
 * place while it moves. Text marks still go whole, through `hit`.
 */
import { type Pass, splitStroke } from '../strokes/erase';
import type { Patch, Point, Stroke, ViewerInternals } from '../types';

/** A stroke the eraser reached in this pass. Centres and radius are in the units of its note. */
interface Cut {
  note: string;
  s: Stroke;
  r: number;
  at: Pass[];
  /** What is left of it: itself until a centre cuts it. */
  left: Stroke[];
  /** Copies of its path with the outlines of the pieces, shown in its place. */
  shown: Element[];
}

export interface Cutter {
  /** A pass of the eraser, from one centre to the next, that reaches the stroke `s` of the note `note`. */
  add(note: string, s: Stroke, at: Pass, r: number): void;
  /** Cut again the strokes with new centres, and show their pieces in their place. */
  show(): void;
  /** The change for the pass, and the poses of the notes it changes, so they are drawn at once. */
  end(): [Patch, Record<string, { origin: Point; scale: number }>];
  /** Take the shown pieces away. */
  done(): void;
}

/**
 * `id` makes the ids of the pieces. It comes from the tools, so this chunk imports no more of the
 * code the viewer shares than the strokes need.
 */
export function cutter(
  v: Pick<ViewerInternals, 'layer' | 'placer'>,
  hit: Set<string>,
  id: () => string,
): Cutter {
  const cuts = new Map<string, Cut>();
  const dirty = new Set<Cut>();
  let hidden = -1;
  const unshow = (c: Cut): void => {
    for (const q of c.shown) q.remove();
    c.shown = [];
  };
  const cut = (): Cut[] => [...cuts.values()].filter((c) => c.left[0] !== c.s);
  return {
    add(note, s, at, r) {
      const c = cuts.get(s.id) ?? { note, s, r, at: [], left: [s], shown: [] };
      cuts.set(s.id, c);
      c.at.push(at);
      dirty.add(c);
    },
    show() {
      for (const c of dirty) {
        c.left = splitStroke(c.s, c.at, c.r, id);
        if (c.left[0] === c.s) continue;
        unshow(c);
        // The stroke's own path, copied, keeps its colour, its blend and its turn. A stroke drawn in
        // another host than the layer's own is hidden whole until the pass ends.
        const p = v.layer.root.querySelector(`path[data-stroke="${c.s.id}"]`);
        if (!p) continue;
        c.shown = c.left.map((x) => {
          const q = p.cloneNode() as SVGPathElement;
          q.setAttribute('d', x.d);
          q.removeAttribute('data-stroke');
          q.dataset.piece = c.s.id;
          q.style.removeProperty('display');
          return q;
        });
        p.after(...c.shown);
      }
      dirty.clear();
      // Strokes are only ever cut more, and text marks only added, so a new count is a change.
      const ids = [...hit, ...cut().map((c) => c.s.id)];
      if (ids.length === hidden) return;
      hidden = ids.length;
      v.layer.setHidden(ids);
    },
    end() {
      const del = [...hit];
      const add = new Map<string, Stroke[]>();
      const known: Record<string, { origin: Point; scale: number }> = {};
      for (const c of cut()) {
        del.push(c.s.id);
        add.set(c.note, [...(add.get(c.note) ?? []), ...c.left]);
        const pl = v.placer.get(c.note);
        if (pl) known[c.note] = { origin: pl.origin, scale: pl.scale };
      }
      const addStrokes = [...add].flatMap(([note, strokes]) => (strokes.length ? [{ note, strokes }] : []));
      return [addStrokes.length ? { addStrokes, del } : { del }, known];
    },
    done() {
      for (const c of cuts.values()) unshow(c);
    },
  };
}
