/**
 * Words in a frame (ANCHORING 8, "Frames"). A note over a frame follows the frame's own words only
 * when the frame's document can be read: same origin, loaded from an address (not blank or filled
 * by script), with words under the ink. Ink over any other frame follows the page round the frame,
 * by the box step. The frame's PageInk shows and saves nothing: the top page reads the frame's
 * document itself, writes which words the ink is on in the box part (`box.doc`, FORMAT "Boxes"), and
 * places the note on those words. When they cannot be found again, the box step's place stands: the
 * note stays over the frame's place in the page, out of the tray.
 *
 * A chunk of its own, loaded with the live text, box and references chunks.
 */
import type { Anchor, AnchorContext, BoxAnchor, Described, Point, Rect, Resolved, Resolver } from '../types';
import { resolvePath } from './path';

/** Characters of the words kept to find them again. */
const WORDS = 48;

const norm = (s: string | null): string => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, WORDS);

/** The document of a frame the top page can read and whose words it may follow, or null. */
function readable(el: Element | null | undefined): Document | null {
  if (el?.localName !== 'iframe' || el.hasAttribute('srcdoc')) return null;
  let d: Document | null = null;
  try {
    d = (el as HTMLIFrameElement).contentDocument;
  } catch {
    return null;
  }
  return d && /^https?:/.test(d.URL) && d.body ? d : null;
}

/** Where the frame's content starts on the screen. */
const inner = (f: Element): [number, number] => {
  const r = f.getBoundingClientRect();
  return [r.left + f.clientLeft, r.top + f.clientTop];
};

/** The words part for ink whose middle is at c and whose note origin is at o (client space), over the frame f. */
function wordsAt(f: Element, d: Document, c: Point, o: Point): BoxAnchor['doc'] {
  const [fx, fy] = inner(f);
  for (let e = d.elementFromPoint(c.x - fx, c.y - fy); e && e !== d.body; e = e.parentElement) {
    const t = norm(e.textContent);
    // Words of their own, and only one such element in the document: stable words to find again.
    if (t.split(' ').length < 3 || !find(d, e.localName, t)) continue;
    const r = e.getBoundingClientRect();
    return {
      tag: e.localName,
      t,
      x: Math.round((o.x - fx - r.left) * 10) / 10,
      y: Math.round((o.y - fy - r.top) * 10) / 10,
    };
  }
  return undefined;
}

/** The one element with this tag whose words start so. Null when none, or when more than one do. */
function find(d: Document, tag: string, t: string): Element | null {
  let hit: Element | null = null;
  for (const e of d.getElementsByTagName(tag)) {
    if (!norm(e.textContent).startsWith(t)) continue;
    if (hit) return null;
    hit = e;
  }
  return hit;
}

/**
 * Adds the words in a frame to a viewer: the describe half wraps `boxed`, the step goes round the
 * resolver. `refresh` asks for a pass when a frame's words may have moved.
 */
export function useInFrame(resolver: Resolver, ctx: AnchorContext, refresh: () => void): void {
  const boxed = ctx.boxed;
  ctx.boxed = (d0: Described, box: Rect, again?: () => Described): Described => {
    const d = boxed ? boxed(d0, box, again) : d0;
    const b = d.anchor.box;
    const f = b && resolvePath(ctx, b.path).next().value;
    const fd = readable(f);
    const v = ctx.doc.defaultView;
    const doc =
      fd &&
      v &&
      wordsAt(
        f!,
        fd,
        { x: box.x + box.w / 2 - v.scrollX, y: box.y + box.h / 2 - v.scrollY },
        { x: d.origin.x - v.scrollX, y: d.origin.y - v.scrollY },
      );
    return doc ? { ...d, anchor: { ...d.anchor, box: { ...b!, doc } } } : d;
  };
  // Frames whose words are watched: a change in one asks for a pass.
  const seen = new WeakSet<Document>();
  /** The place on the frame's words, for a note the steps placed (by its box or its references). */
  const onWords = <R extends Resolved | null | undefined>(a: Anchor, r: R): R => {
    const w = a.box?.doc;
    const f = w && r && resolvePath(ctx, a.box!.path).next().value;
    const fd = readable(f);
    if (!fd) return r;
    if (!seen.has(fd)) {
      seen.add(fd);
      new MutationObserver(refresh).observe(fd.documentElement, {
        childList: true,
        subtree: true,
        characterData: true,
      });
    }
    const e = find(fd, w!.tag, w!.t);
    if (!e) return r;
    const [fx, fy] = inner(f!);
    const q = e.getBoundingClientRect();
    const v = ctx.doc.defaultView!;
    return {
      ...r!,
      origin: { x: fx + q.left + w!.x + v.scrollX, y: fy + q.top + w!.y + v.scrollY },
      scale: 1,
    };
  };
  resolver.use?.(() => (a, _f, ladder) => onWords(a, ladder()));
  // The quick rung too, so a pass that has no document text yet puts the note on the same words.
  const quick = resolver.quick;
  if (quick) resolver.quick = (a, f, t) => onWords(a, quick.call(resolver, a, f, t));
}
