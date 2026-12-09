/**
 * What ink on an app frame's content is on, worked out by PageInk in that frame, in its own
 * document (FrameRef, FORMAT "Boxes" `s.r`). The top page keeps it with the note; the frame finds
 * it again each time its content changes and moves its drawing of the note there, or hides it
 * while what it is on is not shown (anchor/framed.ts on the top page, the extension's
 * content/frefs.ts in the frame).
 *
 * The same anchoring as on a page: the words under and near the ink, the block, a picture
 * (anchor/describe.ts), found by the same ladder with the same rules (anchor/resolve.ts): content
 * that is hidden holds no words, and a short quote that repeats needs its context to agree.
 */
import { PREFIX } from '../brand';
import type { AnchorContext, FrameRef, Rect } from '../types';
import { describe } from './describe';
import { createResolver } from './resolve';

/** A note's place as written to its place now: `[tx, ty, s]`, or 0 while it is not shown. */
export type Move = [number, number, number] | 0;

export interface FrameRefs {
  /** What ink over `box` (this document's space) is on. */
  ref(box: Rect): FrameRef;
  /** Where a note on `r` is now: s times its place as written, plus t. 0 when not found. */
  find(r: FrameRef): Move;
}

/** Elements of PageInk's own (its layer and the ink a frame holds) are never content. */
const ours = (el: Element): boolean => el.localName.startsWith(`${PREFIX}-`);

export function frameRefs(doc: Document): FrameRefs {
  const ctx: AnchorContext = { doc, isOurs: ours };
  const resolver = createResolver(ctx);
  return {
    ref(box) {
      // The content may have changed since the last look: its text is read again.
      resolver.invalidate();
      const d = describe(ctx, box);
      return { a: d.anchor, f: d.frame, x: d.origin.x, y: d.origin.y };
    },
    find(r) {
      resolver.invalidate();
      const f = resolver.resolve(r.a, r.f);
      if (!f) return 0;
      const s = f.scale;
      const q = (n: number) => Math.round(n * 100) / 100;
      return [q(f.origin.x - s * r.x), q(f.origin.y - s * r.y), q(s)];
    },
  };
}
