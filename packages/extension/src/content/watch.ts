/**
 * Says what this frame shows to the top page each time its document scrolls (`{ ink: 'fc' }`,
 * ./here.ts). The background puts it into the frames of a tab whose top page has notes on a
 * frame's content (background/watch.ts) and then calls `__inkWatch` with the places of the frames
 * the top page asks about. Only those frames say anything. A plain script of its own: nothing else
 * of PageInk needs to be in the frame.
 *
 * With the places, the top page may give a frame the ink of its notes on that frame's content
 * (Held, pageink-core anchor/framed.ts). The frame draws it on its own document, in that
 * document's space, so the browser moves it with the content in every frame of a scroll, and says
 * which version it shows; the top page then hides its own drawing of those notes.
 *
 * Notes given with what they are on (Held `n`): the frame asks for ./frefs.ts, which finds each
 * note in this document at each change of its content; the frame shows each note only where it
 * is found, hides it while it is not, and says where each is (FrameContent `p`) and the references
 * it made for notes written before them (`n`). Until that script is in, such notes are hidden.
 */
import type { Move } from 'pageink-core/anchor/frameref';
import type { FrameRef, Held } from 'pageink-core/types';
import type { ToBackground } from '../messages';
import { type Holder, holder } from './held';
import { hereNow } from './here';
import { world } from './modules';

type Watch = (want: string[], d?: Record<string, Held> | null) => void;
const g = globalThis as {
  __inkWatch?: Watch;
  browser?: typeof chrome;
  chrome?: typeof chrome;
};
g.__inkWatch ??= (() => {
  const rt = (g.browser ?? g.chrome)!.runtime;
  let on = false;
  let h: number | undefined;
  /** One for the frame's document and one for each of its scrollers, by the top page's key. */
  const holds = new Map<string, Holder>();
  /** Where the notes are, once the frame places them; empty until then. None where it cannot load the script. */
  let p: Record<string, Move> | undefined;
  let n: Record<string, FrameRef> | undefined;
  let follow: { run(): void } | undefined | null;
  const say = (): void => {
    const m: ToBackground = { ink: 'fc', c: { ...hereNow(), h, ...(p ? { p } : {}), ...(n ? { n } : {}) } };
    void Promise.resolve(rt.sendMessage(m)).catch(() => {});
  };
  const place = (): void => {
    if (p) for (const x of holds.values()) x.at(p);
  };
  return (want, all) => {
    const me = hereNow().q.join('.');
    if (!want.includes(me)) return;
    for (const [k, d] of Object.entries(all ?? {})) {
      if (k.split('|')[0] !== me) continue;
      if (!holds.has(k)) holds.set(k, holder(document));
      h = Math.max(h ?? 0, holds.get(k)!(d));
      // The diagnostics build: each drawing the top page gives, with where it says each note was
      // written, for the simulator's placing log. Numbers only.
      if (__INK_DIAG__)
        top?.postMessage(
          {
            'ink-diag-pass': 'given',
            t: Math.round(performance.now()),
            sy: scrollY,
            v: d.v,
            shown: h,
            w: Object.fromEntries(Object.entries(d.n ?? {}).map(([id, x]) => [id, x.w])),
            g: d.g.length,
          },
          __INK_DIAG_ORIGIN__,
        );
    }
    const need = world().need;
    // Where the frame can place notes by what they are on, none shows until it does.
    if (need) p ??= {};
    if (follow) follow.run();
    else if (follow === undefined && need && [...holds.values()].some((x) => Object.keys(x.notes()).length)) {
      follow = null;
      need('frefs').then(
        () => {
          const f = world().frefs;
          if (!f) return;
          follow = f.follow(
            document,
            () => Object.assign({}, ...[...holds.values()].map((x) => x.notes())),
            (id) => {
              for (const x of holds.values()) {
                const b = x.box(id);
                if (b) return b;
              }
              return undefined;
            },
            (pp, nn) => {
              p = pp;
              n = Object.keys(nn).length ? nn : undefined;
              place();
              say();
            },
          );
        },
        () => {},
      );
    }
    place();
    say();
    if (on) return;
    on = true;
    // The document's own scroll, not that of an element in it.
    addEventListener('scroll', (e) => e.target === document && say(), { capture: true, passive: true });
    addEventListener('resize', say);
    matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', say);
  };
})();
