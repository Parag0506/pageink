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
 */
import type { Held } from 'pageink-core/types';
import type { ToBackground } from '../messages';
import { holder } from './held';
import { hereNow } from './here';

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
  let hold: ((d: Held) => number) | undefined;
  const say = (): void => {
    const m: ToBackground = { ink: 'fc', c: { ...hereNow(), h } };
    void Promise.resolve(rt.sendMessage(m)).catch(() => {});
  };
  return (want, all) => {
    const me = hereNow().q.join('.');
    if (!want.includes(me)) return;
    const d = all?.[me];
    if (d) {
      hold ??= holder(document);
      h = hold(d);
    }
    say();
    if (on) return;
    on = true;
    // The document's own scroll, not that of an element in it.
    addEventListener('scroll', (e) => e.target === document && say(), { capture: true, passive: true });
    addEventListener('resize', say);
    matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', say);
  };
})();
