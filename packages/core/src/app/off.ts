/**
 * The viewer for a site where ink is off. A chunk of its own: the view loads it only there.
 */
import type { InkCommands, InkState, PageIdentity, Store, ViewerOptions } from '../types';
import type { InkViewer } from './view';

/**
 * A viewer for a site where ink is off. It touches nothing. Turning the site
 * back on is its one command: it saves the setting, then builds a full viewer
 * and hands every call to it, so the page works without a reload.
 */
/**
 * The view passes its own state and its maker in, so this chunk imports nothing from it: a chunk
 * that did would make the bundler split the viewer's shared code apart.
 */
export function offViewer(
  store: Pick<Store, 'config' | 'setConfig'>,
  id: PageIdentity,
  opts: ViewerOptions,
  base: InkState,
  createInkViewer: (o: ViewerOptions) => Promise<InkViewer>,
): InkViewer {
  let st: InkState = { ...base, off: true };
  let live: InkViewer | null = null;
  let waking: Promise<InkViewer> | null = null;
  let gone = false;
  const noop = (): void => {};
  const none = async (): Promise<void> => {};
  const cmd: InkCommands = {
    setDraw: noop,
    setTool: noop,
    setColor: noop,
    setWidth: noop,
    setEraser: noop,
    undo: noop,
    redo: noop,
    place: noop,
    deleteNotes: noop,
    joinSelected: noop,
    splitSelected: noop,
    clearSelection: noop,
    clearPage: noop,
    exportImage: none,
    exportMarkdown: none,
    copyForChat: none,
    copyForAgent: none,
    print: noop,
    setSiteOff(off) {
      if (off || waking) return;
      st = { ...st, off: false };
      opts.hooks?.onState?.(st);
      waking = store
        .config()
        .then((c) => store.setConfig({ off: c.off.filter((h) => h !== id.host) }))
        .then(() => createInkViewer(opts))
        .then((v) => {
          if (gone) v.destroy();
          else live = v;
          return v;
        });
      waking.catch(() => {
        waking = null;
      });
    },
  };
  return {
    ready: Promise.resolve(),
    state: () => live?.state() ?? st,
    record: () => live?.record() ?? null,
    tools: async () => (live ? live.tools() : cmd),
    adopt: (events) => live?.adopt(events),
    reload: () => live?.reload() ?? none(),
    destroy() {
      gone = true;
      live?.destroy();
      live = null;
    },
  };
}
