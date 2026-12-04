/**
 * The reach chunk: the one bar acts on a lasso selection in a frame, and PageInk keys pressed in a
 * frame act on the one bar. The bar chunk loads it in the top page once its tools are in, and in a
 * subframe with a viewer.
 *
 * - A frame tells the bar the notes its selection holds (`up`, k 'sel'). The bar shows them as
 *   the page's selection, so it offers Join, Split, Delete and Done. Those go back to that frame
 *   (`to`, k 'do'), which does them on its own notes, so each is an undo step in the true order.
 *   A selection made anywhere else ends the one in the frame.
 * - A key that the top page acts on (Escape, Undo, Redo and the tools' letters) is sent from the
 *   frame where the focus is (`up`, k 'key'). Like the top page, a frame leaves keys alone in its
 *   own text fields, and a key is the bar's only while Draw is on, Escape apart.
 */
import type { InkCommands, InkState, Tool } from 'pageink-core/types';
import type { InkViewer } from 'pageink-core/view';
import type { Api } from '../api';
import type { BarDown, BarUp, Key, Pen, ToBackground } from '../messages';

const send = (api: Api, m: ToBackground): void => void api.runtime.sendMessage(m)?.catch?.(() => {});

const TOOLS: Record<string, Tool> = { p: 'pen', h: 'hi', e: 'eraser', l: 'lasso' };

/** True when the key goes to a field of the page: a text box, a list or an editable element. */
export function editable(el: EventTarget | null | undefined): boolean {
  const e = el as HTMLElement | null;
  if (!e || e.nodeType !== 1) return false;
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
  let drawing = false;
  const cover = (on: boolean): void => send(api, { ink: 'cover', on });
  // Frame loads do not bubble.
  const onLoad = (e: Event): void => {
    const n = (e.target as Element | null)?.localName;
    if (!drawing || (n !== 'iframe' && n !== 'frame')) return;
    again();
    cover(true);
  };
  document.addEventListener('load', onLoad, true);
  /** The frame whose selection the bar shows, and that selection. */
  let frame = 0;
  let sel: string[] = [];
  const act = (a: Extract<BarDown, { k: 'do' }>['a']): void =>
    send(api, { ink: 'to', frameId: frame, m: { k: 'do', a } });
  const end = (): void => {
    if (frame) act('clear');
    frame = 0;
    sel = [];
  };
  // The bar's buttons and the keys of the top page call these. With a frame's selection shown,
  // they go to that frame.
  const own = { ...cmd };
  cmd.joinSelected = () => (frame ? act('join') : own.joinSelected());
  cmd.splitSelected = () => (frame ? act('split') : own.splitSelected());
  cmd.clearSelection = () => {
    if (frame) end();
    own.clearSelection();
  };
  cmd.deleteNotes = (ids) => {
    // Delete on the bar names the selection. A note's own Delete in the tray names that note.
    if (frame && ids.length && ids.every((id) => sel.includes(id))) {
      act('del');
      frame = 0;
      sel = [];
      own.clearSelection();
    } else own.deleteNotes(ids);
  };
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
    /** A message for the bar from frame `id`. */
    up(m: BarUp, id: number): void {
      if (m.k === 'key') key(m.key);
      else if (m.k !== 'sel') return;
      else if (m.ids.length) {
        // A selection in another frame, or in this page, ends.
        if (frame && frame !== id) act('clear');
        frame = id;
        sel = m.ids;
        cmd.showSelected?.(m.ids);
      } else if (frame === id) {
        frame = 0;
        sel = [];
        own.clearSelection();
      }
    },
    /** The page's state changed: a selection made here, or Undo, ends the frame's. */
    state(s: InkState): void {
      if (frame && s.selected !== sel) end();
      if (s.draw !== drawing) cover(s.draw);
      drawing = s.draw;
    },
    stop(): void {
      document.removeEventListener('load', onLoad, true);
      if (drawing) cover(false);
    },
  };
}

/** A subframe's side. `cmd` and `pen` are the guest's tools and the bar's pen, once there. */
export function guestReach(
  api: Api,
  cmd: () => InkCommands | undefined,
  pen: () => Pen | undefined,
  win: Window = window,
) {
  let told: string[] = [];
  const onKey = (e: KeyboardEvent): void => {
    if (!e.isTrusted) return;
    const k = keyOf(e, !!pen()?.draw, win.document);
    if (!k) return;
    // Escape stays the page's too when there is nothing of PageInk's to close.
    if (k !== 'esc' || pen()?.draw) e.preventDefault();
    send(api, { ink: 'up', m: { k: 'key', key: k } });
  };
  win.addEventListener('keydown', onKey, true);
  return {
    state(s: InkState): void {
      const now = s.selected ?? [];
      if (now === told || (!now.length && !told.length)) return;
      told = now;
      send(api, { ink: 'up', m: { k: 'sel', ids: [...now] } });
    },
    down(m: BarDown): void {
      const c = cmd();
      if (m.k !== 'do' || !c) return;
      if (m.a === 'join') c.joinSelected();
      else if (m.a === 'split') c.splitSelected();
      else if (m.a === 'del') c.deleteNotes([...told]);
      else c.clearSelection();
    },
    stop(): void {
      win.removeEventListener('keydown', onKey, true);
    },
  };
}
