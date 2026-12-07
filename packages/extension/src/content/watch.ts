/**
 * Says what this frame shows to the top page each time its document scrolls (`{ ink: 'fc' }`,
 * ./here.ts). The background puts it into the frames of a tab whose top page has notes on a
 * frame's content (background/watch.ts) and then calls `__inkWatch` with the places of the frames
 * the top page asks about. Only those frames say anything. A plain script of its own: nothing else
 * of PageInk needs to be in the frame.
 */
import type { ToBackground } from '../messages';
import { hereNow } from './here';

const g = globalThis as {
  __inkWatch?: (want: string[]) => void;
  browser?: typeof chrome;
  chrome?: typeof chrome;
};
g.__inkWatch ??= (() => {
  const rt = (g.browser ?? g.chrome)!.runtime;
  let on = false;
  const say = (): void => {
    const m: ToBackground = { ink: 'fc', c: hereNow() };
    void Promise.resolve(rt.sendMessage(m)).catch(() => {});
  };
  return (want) => {
    if (!want.includes(hereNow().q.join('.'))) return;
    say();
    if (on) return;
    on = true;
    // The document's own scroll, not that of an element in it.
    addEventListener('scroll', (e) => e.target === document && say(), { capture: true, passive: true });
    addEventListener('resize', say);
    matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', say);
  };
})();
