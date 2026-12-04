/**
 * The reach chunk: PageInk keys pressed in a frame act on the one bar, and frames with no PageInk
 * inside are covered while Draw is on. The bar chunk loads it in the top page once its tools are
 * in, and in a subframe with a viewer.
 *
 * A key that the top page acts on (Escape, Undo, Redo and the tools' letters) is sent from the
 * frame where the focus is (`up`, k 'key'). Like the top page, a frame leaves keys alone in its
 * own text fields, and a key is the bar's only while Draw is on, Escape apart.
 */
import type { InkCommands, InkState, Tool } from 'pageink-core/types';
import type { InkViewer } from 'pageink-core/view';
import type { Api } from '../api';
import type { BarUp, Key, Pen, ToBackground } from '../messages';

const send = (api: Api, m: ToBackground): void => void api.runtime.sendMessage(m)?.catch?.(() => {});

const TOOLS: Record<string, Tool> = { p: 'pen', h: 'hi', e: 'eraser', l: 'lasso' };

/** True when the key goes to a field of the page: a text box, a list or an editable element. */
export function editable(el: EventTarget | null | undefined): boolean {
  const e = el as HTMLElement | null;
  if (e?.nodeType !== 1) return false;
  if (e.isContentEditable) return true;
  const n = e.localName;
  if (n === 'textarea' || n === 'select') return true;
  if (n !== 'input') return false;
  const t = (e as HTMLInputElement).type;
  return !['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit'].includes(t);
}

/** The element with the focus, inside shadow roots too. */
const active = (doc: Document): Element | null => {
  let a = doc.activeElement;
  while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
  return a;
};

/**
 * The bar's key for a key event in a frame, as the top page reads the same key (ui.ts onDocKey),
 * or undefined. `draw`: Draw is on.
 */
export function keyOf(e: KeyboardEvent, draw: boolean, doc: Document = document): Key | undefined {
  if (e.isComposing || editable(e.composedPath()[0]) || editable(active(doc))) return undefined;
  if (e.key === 'Escape') return 'esc';
  if (!draw) return undefined;
  const mod = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (mod && !e.altKey && k === 'z') return e.shiftKey ? 'redo' : 'undo';
  if (mod || e.altKey || !TOOLS[k]) return undefined;
  return k as Key;
}

/**
 * The top page's side. `again` sends the pen to every frame once more.
 *
 * It also has the frames with no PageInk inside covered while Draw is on (background/cover.ts),
 * and looked for again when a frame loads, as an ad does. A frame that loads then gets the pen too.
 */
export function topReach(api: Api, v: InkViewer, cmd: InkCommands, again: () => void) {
  /** The covers asked for: Draw on (true), Draw off ('light'), or none yet. */
  let sent: boolean | 'light' = false;
  // A frame the stub had missed gets it while the covers are set up: it then needs the pen too.
  const cover = (on: boolean | 'light'): void =>
    void (api.runtime.sendMessage({ ink: 'cover', on } as ToBackground) as Promise<unknown>)?.then?.(
      () => on && again(),
      () => {},
    );
  // Frame loads do not bubble. The window's blur: the focus may have gone into a frame, by a click
  // or by Tab alone, and the bar's keys work there too. The background finds which frame has it.
  const onLoad = (e: Event): void => {
    // Of the two types here, blur sorts first. A tag that ends in "frame" is an iframe or a frame.
    if (e.type < 'l') send(api, { ink: 'keys', draw: v.state().draw });
    else if (sent && (e.target as Element | null)?.localName?.endsWith('frame')) {
      again();
      cover(sent);
    }
  };
  const gone = new AbortController();
  document.addEventListener('load', onLoad, { capture: true, signal: gone.signal });
  addEventListener('blur', onLoad, { signal: gone.signal });
  const key = (k: Key): void => {
    const s = v.state();
    if (k === 'esc') {
      if (s.placing) cmd.place(null);
      else if (s.draw) cmd.setDraw(false);
    } else if (!s.draw) return;
    else if (k === 'undo') s.canUndo && cmd.undo();
    else if (k === 'redo') s.canRedo && cmd.redo();
    else cmd.setTool(TOOLS[k]!);
  };
  return {
    /** A message for the bar from a frame. */
    up(m: BarUp): void {
      if (m.k === 'key') key(m.key);
    },
    state(s: InkState): void {
      const m = s.draw || 'light';
      if (m === sent) return;
      sent = m;
      cover(m);
    },
    stop(): void {
      gone.abort();
      if (sent) cover(false);
    },
  };
}

/** A subframe's side: its keys. `pen`: the bar's pen, once there. */
export function guestKeys(api: Api, pen: () => Pen | undefined, win: Window = window) {
  const onKey = (e: KeyboardEvent): void => {
    if (!e.isTrusted) return;
    const k = keyOf(e, !!pen()?.draw, win.document);
    if (!k) return;
    // Escape stays the page's too when there is nothing of PageInk's to close.
    if (k !== 'esc' || pen()?.draw) e.preventDefault();
    send(api, { ink: 'up', m: { k: 'key', key: k } });
  };
  win.addEventListener('keydown', onKey, true);
  return { stop: () => win.removeEventListener('keydown', onKey, true) };
}
