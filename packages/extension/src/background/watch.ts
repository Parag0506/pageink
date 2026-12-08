/**
 * Frames that say what they show (content/watch.ts). The top page of a tab has notes on the
 * content of some of its frames (pageink-core anchor/framed.ts) and asks to hear from them. The
 * watch script goes into every frame of the tab the extension can script, and each frame that is
 * at one of the places asked about says what it shows now and each time its document scrolls. A
 * frame the browser keeps extensions out of says nothing, and its notes go to the tray. A frame
 * given ink (`d`, by place) draws it on its own content (content/watch.ts).
 */
import type { Held } from 'pageink-core/types';
import type { Api } from '../api';

export async function watchTab(
  api: Api,
  tabId: number,
  want: string[],
  d?: Record<string, Held>,
): Promise<void> {
  const sc = api.scripting;
  if (!sc?.executeScript || !want.length) return;
  const target = { tabId, allFrames: true };
  try {
    await sc.executeScript({ target, files: ['content/watch.js'] });
    await sc.executeScript({
      target,
      func: (w: string[], h: Record<string, Held> | null) =>
        (globalThis as { __inkWatch?: (w: string[], h?: Record<string, Held> | null) => void }).__inkWatch?.(
          w,
          h,
        ),
      // Structured cloning has no undefined.
      args: [want, d ?? null],
    });
  } catch {
    // The tab went, or none of its frames can be scripted.
  }
}
