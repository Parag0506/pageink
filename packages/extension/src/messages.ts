/**
 * Messages between the parts of the extension. Every message has an `ink`
 * field so foreign messages are ignored cheaply.
 */
import type {
  ElementPath,
  FrameContent,
  Gesture,
  Held,
  InkColor,
  PointerKind,
  SyncReport,
  Tool,
  TouchDraw,
} from 'pageink-core/types';
import type { Dest, Problem, ProviderId } from './connect/dest';
import type { AuthDetail } from './connect/explain';

/** Sent to content scripts. */
export type ToContent =
  /** Toggle draw, or set it when `on` is given. Sent to the top frame only. */
  | { ink: 'draw'; on?: boolean }
  /**
   * Load the viewer in a subframe, as the agent build does on load. To the top frame with `t`: load
   * the tools, so the one bar shows, because a pen wrote in a frame.
   */
  | { ink: 'wake'; t?: 1 }
  /** Ask the top frame for its state. Reply: StateReply. */
  | { ink: 'state' }
  /** Ask the frame that holds the frame element with this id for its path. Reply: ElementPath. */
  | { ink: 'framePath'; frameId: number }
  /** Ink switched on or off for this site, from the popup. Sent to every frame. */
  | { ink: 'site'; on: boolean }
  /** From the popup, to a PDF in the browser's own viewer: open it in the extension's viewer. */
  | { ink: 'pdf-open' }
  /**
   * To the top frame: subframe `id` runs a viewer at this address and place, or is gone when they
   * are left out. Reply: the ids of the notes that frame shows (FrameReply).
   */
  | { ink: 'frame'; id: number; url?: string; path?: ElementPath; lost?: string[] }
  /** To a subframe, from the top frame: the notes it shows now. */
  | { ink: 'claims'; ids: string[] }
  /** To the top frame, from subframe `id`: a message for the one bar. Reply: what it asks for. */
  | { ink: 'up'; id: number; m: BarUp }
  /** To every frame, from the top frame's bar. */
  | { ink: 'down'; m: BarDown }
  /** To every frame: a pen or a mouse went on into another frame at wall clock time `t` (Capture.away). */
  | { ink: 'here'; k: PointerKind; t: number }
  /** To the top frame, from a frame it asked about: what that frame shows now (content/watch.ts). */
  | { ink: 'fc'; c: FrameContent };

/** The pen as the one bar chose it. Every frame writes with it. */
export interface Pen {
  draw: boolean;
  tool: Tool;
  color: InkColor;
  touchDraw?: TouchDraw;
}

/** From a subframe to the bar in the top page. */
export type BarUp =
  /** Reply: Pen, or undefined while the top page has no bar. */
  | { k: 'pen' }
  /**
   * A gesture the reader made in the frame: ink, the eraser or the lasso, on the frame's screen.
   * `p`: the frame's place among its parent's frames, then its parent's, from the top page down.
   * `o`: the frame's performance.timeOrigin, which puts the gesture's times on the top page's clock.
   * The top page makes it on its own page over the frame. Reply: true once it has.
   */
  | { k: 'ink'; g: Gesture; p: number[]; o: number }
  /** A PageInk key pressed while the focus is in the frame (Key). */
  | { k: 'key'; key: Key };

/** A key the bar acts on: Escape, Undo, Redo, or a tool's letter. */
export type Key = 'esc' | 'undo' | 'redo' | 'p' | 'h' | 'e' | 'l';

/** From the bar in the top page to every frame. */
export type BarDown = { k: 'pen'; s: Pen };

export interface StateReply {
  loaded: boolean;
  off: boolean;
  draw: boolean;
  notes: number;
}

/** Sent to the background. */
export type ToBackground =
  /** From a subframe. Reply: TopReply. */
  | { ink: 'top' }
  /**
   * Safari: from the PDF chunk in the top frame of a PDF address, the PDF's bytes as base64, kept
   * for that tab, which then opens the viewer page in place of the PDF (handoff.ts). A large PDF
   * comes in `parts` messages, part 0 first; without them the one message is all of it.
   */
  | { ink: 'pdfKeep'; url: string; data: string; part?: number; parts?: number }
  /**
   * Safari: from the viewer page at the top of the same tab. Reply: the base64 kept for url, or
   * undefined. With `part`, that part and the count: { data, parts }, or undefined while the
   * PDF is not all kept.
   */
  | { ink: 'pdfTake'; url: string; part?: number }
  /** From a subframe. Relayed to every frame of the tab. Reply: ElementPath or undefined. */
  | { ink: 'framePath'; frameId: number }
  /** From the top frame in the agent build. Relays `wake` to every frame. */
  | { ink: 'wakeFrames' }
  /**
   * From a subframe with a viewer: where it is, or, with no address, that it is gone. Relayed to
   * the top frame with the sender's frame id. Reply: FrameReply.
   */
  | { ink: 'frame'; url?: string; path?: ElementPath; lost?: string[] }
  /** From the top frame: relays `claims` to the subframe with this id. */
  | { ink: 'claims'; frameId: number; ids: string[] }
  /** From a subframe: relayed to the top frame's bar as `up`, with the sender's frame id. */
  | { ink: 'up'; m: BarUp }
  /** From the top frame's bar: relayed to every frame of the tab. */
  | { ink: 'down'; m: BarDown }
  /**
   * From any frame: a pen or a mouse (`k`) that went down in another frame is here since wall clock
   * time `t`. Relayed to every frame of the tab, where a stroke of that kind still open ends. Pointer
   * ids differ from one process to another, so the kind names it. With no `k`, from a frame whose
   * tools just came in. Reply: the last such word in the tab, if any.
   */
  | { ink: 'here'; k?: PointerKind; t?: number }
  /**
   * From the top frame: the frames at these places (their paths joined by dots) say what they show
   * from now on, each time their document scrolls (background/watch.ts). `d`: the ink some of them
   * draw on their own content, by place.
   */
  | { ink: 'watch'; w: string[]; d?: Record<string, Held> }
  /** From a frame the top frame asked about: what it shows now. Relayed to the top frame. */
  | { ink: 'fc'; c: FrameContent }
  /** From the top frame's bar: where the frame at this path starts on the top page's screen. Reply: Point. */
  | { ink: 'offset'; p: number[] }
  /**
   * From the top frame when Draw turns on or off, or a frame loads while it is on: frames with no
   * PageInk inside are covered while it is on (background/cover.ts). 'light': Draw is off and a pen
   * was seen in the tab, so the covers take only the pen. Reply: how many.
   */
  | { ink: 'cover'; on: boolean | 'light' }
  /**
   * From the top frame's bar when the focus goes into a frame: the frames that have it and no
   * PageInk keys yet get them (background/cover.ts keysIn). `draw`: Draw is on now.
   */
  | { ink: 'keys'; draw: boolean }
  /** From a subframe where a pen wrote: the top frame loads its tools, so the one bar shows. */
  | { ink: 'barUp' }
  /** Reply: data URL or undefined. */
  | { ink: 'capture' }
  /** From the popup. */
  | { ink: 'draw'; tabId: number; on?: boolean }
  /** From the top frame when its note count changes. Sets the action badge. */
  | { ink: 'badge'; n: number }
  /** From the options page and the popup when they open. A full two-way sync. Reply: SyncReply. */
  | { ink: 'sync' }
  /** From the popup and the options page. Reply: Attention. Also refreshes the action badge. */
  | { ink: 'attention' }
  /** From a page after the reader granted folder access again. Reply: SyncReply. */
  | { ink: 'reconnected' }
  /** What the reader did with the backup prompt. Reply: Attention. */
  | { ink: 'nudge'; act: 'dismiss' | 'export' | 'chosen' }
  /** From a content script: inject these modules into its frame. Answered in background/register.ts. */
  | { ink: 'inject'; files: string[] }
  /** Diagnostics builds only: a stroke record from the PDF viewer. Answered in background/diag-relay.ts. */
  | { ink: 'diag'; record: unknown }
  | ToPlace;

/** The connect screen's messages. Reply: PlaceReply. */
export type ToPlace =
  /** Where notes are kept now, and how it is going. */
  | { ink: 'place' }
  /** Sign in to a cloud and make it the place. `switching`: another place was in use. */
  | { ink: 'connect'; provider: ProviderId; switching?: boolean }
  /** The folder on this device was picked (the page keeps its handle). */
  | { ink: 'useFolder'; switching?: boolean }
  /** Stop using the place. Files in a cloud are removed only with removeFiles: true. */
  | { ink: 'disconnect'; removeFiles?: boolean }
  /** After a switch: also bring the pages from before the switch to the new place. */
  | { ink: 'copyAll' }
  | { ink: 'lock'; op: 'on'; password: string }
  /** Turn the lock off on purpose, from this device. Also the way out when the lock file was removed or changed. */
  | { ink: 'lock'; op: 'off' }
  /** Put the lock file back from this device, after it was removed or changed elsewhere. */
  | { ink: 'lock'; op: 'restore' }
  | { ink: 'lock'; op: 'unlock'; password?: string; code?: string }
  | { ink: 'lock'; op: 'recovery' };

export type LockStatus =
  | 'off'
  | 'on'
  | 'turning-on'
  | 'turning-off'
  | 'needs-password'
  /** This device holds the key, and the lock file is missing or not the one it knows. */
  | 'changed'
  | 'unknown';

export interface PlaceState {
  dest: Dest | null;
  /** The folder's name, in the Safari app. */
  folder?: string;
  account?: string;
  lastSync?: number;
  problem?: Problem;
  /** Files found locked by a password this device does not hold. */
  locked?: number;
  lock: LockStatus;
  /** This device holds the key, so it can show a recovery key. */
  recovery?: boolean;
  /** With lock 'changed': the lock file is gone, or it is there but not the one this device knows. */
  trouble?: 'missing' | 'changed';
  /** With lock 'changed': this device knows the lock's settings, so it can put the lock file back. */
  canRestore?: boolean;
  /** Files left alone because, while the lock is on, they are not ours. */
  refused?: number;
}

export interface PlaceReply {
  ok?: boolean;
  state?: PlaceState;
  account?: string;
  /** The Safari app finishes the sign-in in its own window. */
  pending?: boolean;
  /** With pending: the address that brings the Safari app to the front to finish it. */
  open?: string;
  report?: SyncReport;
  problem?: Problem;
  /** wrong, short, already, no-lock, bad-lock, some-locked, or a short message. */
  error?: string;
  /** A failed sign-in: what the provider said, scrubbed. Never a token or a code. */
  detail?: AuthDetail;
  lock?: LockStatus;
  /** A recovery key. */
  code?: string;
}

export interface TopReply {
  url: string;
  frameId: number;
}

export interface SyncReply {
  report?: SyncReport;
  /** "none": no folder. "permission": the folder needs a click to grant access again. */
  error?: 'none' | 'permission' | string;
}

export type FramePathReply = ElementPath | undefined;

/** The notes a subframe shows. Undefined when the top frame has no viewer to answer. */
export type FrameReply = string[] | undefined;
