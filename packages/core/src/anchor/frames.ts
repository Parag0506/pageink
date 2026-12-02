import type { Anchor, Note } from '../types';

/**
 * Where a frame is: its address, without the hash, and the place of its element in the parent
 * page. The place is compared by its XPath, which every browser can give (framePlace in the
 * extension). Empty when it is not known.
 */
export type FramePlace = NonNullable<Anchor['frame']>;

/** The origin of an address. Empty for one with no origin of its own: about:blank, srcdoc, data:. */
const originOf = (url: string): string => {
  try {
    const o = new URL(url).origin;
    return o === 'null' ? '' : o;
  } catch {
    return '';
  }
};

/** The address without its query and hash. */
const bare = (url: string): string => url.split(/[?#]/)[0]!;

/**
 * Which frame shows each frame note, from the frames that run a viewer now, by frame id.
 * A note goes to the first frame that matches, in this order:
 * 1. the address it was written at, in the same place in the parent page;
 * 2. that address, in another place;
 * 3. the same address but for its query or hash, in the same place;
 * 4. the same address but for its query or hash, in another place;
 * 5. another address of the same origin, in the same place.
 * Frames are taken in the order of their ids, so two frames that match alike always settle the
 * same way. A note never goes to a frame of another origin, and a loose match needs an origin of
 * its own. The note's text anchor then decides where in that frame it goes, or that it waits in
 * that frame's tray. A note no frame matches is left out of the result: the top page shows it.
 */
export function pickFrames(
  notes: readonly Note[],
  frames: ReadonlyMap<number, FramePlace>,
): Map<number, string[]> {
  const out = new Map<number, string[]>();
  const list = [...frames]
    .sort((a, b) => a[0] - b[0])
    .map(([id, f]) => ({ id, f, bare: bare(f.url), origin: originOf(f.url) }));
  for (const n of notes) {
    const a = n.anchor.frame;
    if (!a) continue;
    const origin = originOf(a.url);
    const b = bare(a.url);
    const place = a.path?.xpath;
    type Seen = (typeof list)[number];
    const at = (x: Seen): boolean => !!place && x.f.path?.xpath === place;
    const near = (x: Seen): boolean => !!origin && x.bare === b;
    const tests: ((x: Seen) => boolean)[] = [
      (x) => x.f.url === a.url && at(x),
      (x) => x.f.url === a.url,
      (x) => near(x) && at(x),
      near,
      (x) => !!origin && x.origin === origin && at(x),
    ];
    for (const t of tests) {
      const hit = list.find(t);
      if (!hit) continue;
      const ids = out.get(hit.id);
      if (ids) ids.push(n.id);
      else out.set(hit.id, [n.id]);
      break;
    }
  }
  return out;
}
