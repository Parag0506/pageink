/**
 * Shared types for pageink-core. This file is the contract in code.
 * Every folder implements the function types declared here and imports its
 * data types from here. See docs/CONTRACT.md and docs/FORMAT.md.
 */

export const FORMAT_VERSION = 1 as const;

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * One input sample. x and y are CSS pixels in the space named where the sample
 * is used (document space unless stated). p is pressure from 0 to 1. t is in
 * milliseconds; only differences matter.
 */
export interface Sample {
  x: number;
  y: number;
  p: number;
  t: number;
}

// ---------------------------------------------------------------------------
// Record format v1 (docs/FORMAT.md)
// ---------------------------------------------------------------------------

export type StrokeTool = 'pen' | 'hi';
/** `pointer` shows a red dot with a fading trail where the pen goes, and writes nothing. */
export type Tool = StrokeTool | 'eraser' | 'lasso' | 'pointer';
/**
 * What the eraser takes. whole, the default: every stroke it touches, all of it. partial: only the
 * part of a stroke it passes over.
 */
export type EraserMode = 'partial' | 'whole';

/** Semantic colour name. Mapped to a real colour per page theme by render/. */
export type InkColor =
  | 'ink-1'
  | 'ink-2'
  | 'ink-3'
  | 'ink-4'
  | 'ink-5'
  | 'ink-6'
  | 'ink-7'
  | 'ink-8'
  | 'hi-1'
  | 'hi-2'
  | 'hi-3'
  | 'hi-4'
  | 'hi-5'
  | 'hi-6'
  | (string & {});

export interface Stroke {
  id: string;
  /** Time the stroke ended, epoch ms. */
  t: number;
  tool: StrokeTool;
  color: InkColor;
  /** Base width in note-local units. */
  w: number;
  /** Delta-encoded integer triples x, y, pressure. See FORMAT.md. */
  pts: number[];
  /** Finished outline path in note-local units. Painted as a filled path. */
  d: string;
}

export type MarkStyle = 'highlight' | 'underline' | 'strike';

export interface TextMark {
  style: MarkStyle;
  color: InkColor;
}

export interface Quote {
  exact: string;
  prefix: string;
  suffix: string;
}

export interface ElementPath {
  id?: string;
  css: string;
  xpath: string;
}

export type AnchorType = 'text' | 'block' | 'media' | 'viewport';
export type Place = 'on' | 'left' | 'right' | 'above' | 'below';

export interface Anchor {
  type: AnchorType;
  quote: Quote;
  path: ElementPath;
  pos: { start: number; end: number };
  hash: string;
  media?: { src: string; alt: string; caption: string };
  place: Place;
  scroller?: ElementPath;
  /**
   * Set when the anchor lives in an embedded frame: the frame's address and its place in the
   * parent page. `box` is the frame element in the top page and the ink's place on it, so the
   * top page can draw the note over the frame when the frame's own content cannot hold it.
   */
  frame?: { url: string; path: ElementPath; box?: BoxAnchor };
  /** Note position as a fraction of the document size when written. */
  frac?: Point;
  /** Address of the link the anchor block contains or sits in, when there is one. */
  link?: string;
  /**
   * Set once the words under the note changed while the page was open: live text, such as a
   * clock, a counter, a price or "3 minutes ago". It finds the element that holds the words
   * without them (FORMAT "Live text").
   */
  live?: LiveAnchor;
  /**
   * Set when the ink is over an embedded box whose content the page does not control: a frame,
   * a video, a canvas, a picture, or a slot or player that is mainly one of them. It finds that
   * box again without its content (FORMAT "Boxes").
   */
  box?: BoxAnchor;
  /**
   * For a note that is not on words: where it sits in the flow of the page's own content, the
   * block right before what it is on and the column round both. When the anchor is not found, or
   * is on content the page builds late or keeps changing, the first found places it (FORMAT
   * "References").
   */
  refs?: AnchorRef[];
}

/** An embedded box and the ink's place on it (FORMAT "Boxes"). */
/** One reference round a note (Anchor.refs). */
export interface AnchorRef {
  /** CSS path of the element. */
  css: string;
  /** Hash of its words, with every digit as 0. */
  h: string;
  /**
   * The note's origin less the element's top left corner, CSS px. An axis may be left out: the
   * reference tells only the other.
   */
  x?: number;
  y?: number;
  /**
   * What the reference is in the flow round the note. 1: the block right before it, y from its
   * bottom edge. 2: its column, y from its top edge, h the hash of its first words only. 3: when
   * the note's content is the first thing in its column, the page's own block right before the
   * column, y from its bottom edge. 4: the screen edge the fixed bar the note is on is pinned to,
   * which `e` names, css ":root" and h empty. 5: the page's own block right after the note's
   * content in its column, y from its top edge. 6: for a note not on words, the box (a frame, a video,
   * a canvas, an embed or an object) in the page's flow right beside its ink, on the side `e` names,
   * x from that box's near edge and y from its top edge, both in the box's size when written (`w`).
   * Left out: as written before, y from the top edge.
   */
  k?: 1 | 2 | 3 | 4 | 5 | 6;
  /**
   * For `k` 4, the point of the screen x and y are measured from: "t" or "b", its top or bottom
   * edge, then "l", "c" or "r", its left edge, its middle or its right edge. For `k` 6, "l" or "r":
   * the box is to the left or to the right of the ink.
   */
  e?: string;
  /**
   * The element's width when written, CSS px. For `k` 6, the box's: `x` and `y` scale with it. For
   * a block, an `x` over it scales with its width now, one past a side is kept from that side.
   * Left out in notes written before.
   */
  w?: number;
  /**
   * For a block (`k` 1, 3, 5 or left out), the hash of its steady words: every word it draws, but
   * those with a digit. It is found by them when the hash of its words misses because some of them
   * tick (a row of city clocks put in again each minute), unless a block of its kind beside it has
   * them too. Left out when it has none, and in notes written before.
   */
  t?: string;
  /**
   * With `k` 4, 1 when what the note is on floats: held off the screen's top and bottom edges, as
   * a player in a corner while its slot is out of view. The note is shown only while it floats.
   */
  f?: 1;
  /**
   * 1 when the note's content is itself sticky and the reference was measured from where that
   * content sits in the page's flow, not from where it stuck. Notes saved without it (034891d)
   * were measured where it stuck.
   */
  s?: 1;
}

export interface BoxAnchor {
  /** The box, then the elements round it that are mostly the box, then a stable ancestor. At most 5. */
  up: BoxLevel[];
  /** How many of `up`, from the box, are the box and its wrappers. Text is read round the last of them. */
  n: number;
  /** Text just before and just after the box and its wrappers, outside them. At most 32 characters each. */
  pre: string;
  post: string;
  /** Structural address of the box itself. */
  path: ElementPath;
  /**
   * For a frame whose document the top page can read: the words the ink is on, by the tag of the
   * element that holds them and their first characters, and the note origin less that element's
   * corner, CSS px (anchor/inframe.ts).
   */
  doc?: { tag: string; t: string; x: number; y: number };
  /**
   * For a frame whose document can scroll, and whose PageInk told the top page of it when the ink
   * was written: where that document is under the box's frame (`q`, frame places from the box's
   * frame down, empty for that frame's own document) and its scroll then, CSS px. The note is on
   * that content: it follows its scroll and is cut to the frame's box (anchor/framed.ts). `r`: what
   * the ink is on in that document, as PageInk in the frame described it, so the note shows only
   * while that content is shown (FrameRef). `h`: a note written before references whose view the
   * reader took back with undo: it waits in the tray and is never laid on a view again by itself.
   */
  s?: { q: number[]; x: number; y: number; e?: string; r?: FrameRef; h?: 1 };
  /**
   * For a frame: the theme of what was under the ink when it was written. The frame's own, as its
   * PageInk said, or for a frame PageInk was not in, its element's own background. Left out when
   * neither was known: the page's theme.
   */
  th?: Theme;
}

/**
 * What ink on a frame's content is on, in the frame's own document (BoxAnchor `s.r`): the anchor
 * PageInk in the frame described for it there (words under or near the ink, the block, a picture),
 * that anchor's frame, and where its note-local origin was in that document then, CSS px, in the
 * scroll the note was written at. The frame finds the anchor again in its own document to place
 * the note, and hides the note while it is not found.
 */
export interface FrameRef {
  a: Anchor;
  f: NoteFrame;
  x: number;
  y: number;
}

/** One element of a box anchor, with the note origin on it. */
export interface BoxLevel {
  tag: string;
  /** Its id, when the id looks stable. */
  id?: string;
  /** Note origin on this element as fractions of its width and height when written. */
  x: number;
  y: number;
  /** Its width and height when written, CSS px. */
  w: number;
  h: number;
}

/** The element of an anchor on live text (FORMAT "Live text"). */
export interface LiveAnchor {
  /** Tag of the element that holds the words: the smallest one round them (a block for a block anchor). */
  tag: string;
  /** Note origin less the element's base point (its text start, or the corner a block anchor uses), note-local units. */
  x: number;
  y: number;
  /** Text just before and just after the element, inside the nearest ancestor that holds other words. At most 32 characters each. */
  pre: string;
  post: string;
}

export interface NoteFrame {
  /** Anchor box size when written, CSS px. */
  w: number;
  h: number;
  /** Computed font size of the anchor element when written. */
  fontPx: number;
  viewportW: number;
}

export type NoteKind = 'ink' | 'textmark';

export interface Note {
  id: string;
  createdAt: number;
  updatedAt: number;
  device: string;
  kind: NoteKind;
  anchor: Anchor;
  frame: NoteFrame;
  strokes: Stroke[];
  mark?: TextMark;
  /** Small image of what was under the note. Only for viewport anchors. */
  thumb?: string;
}

export interface Tombstone {
  id: string;
  t: number;
}

export interface PageRecord {
  v: 1;
  key: string;
  urls: string[];
  title: string;
  updatedAt: number;
  notes: Note[];
  deleted: Tombstone[];
  snapshot?: { ref: string; t: number };
}

// ---------------------------------------------------------------------------
// strokes/
// ---------------------------------------------------------------------------

export interface StrokeStyle {
  tool: StrokeTool;
  color: InkColor;
  w: number;
}

/** Outline path for a list of samples, in the same units as the samples. */
export type Outline = (samples: Sample[], style: Pick<StrokeStyle, 'tool' | 'w'>) => string;
export type EncodePts = (samples: Sample[]) => number[];
/** Inverse of EncodePts up to quantisation. t is 0 on decoded samples. */
export type DecodePts = (pts: number[]) => Sample[];
/**
 * Build a stored stroke from document-space samples. The result is in
 * note-local units: (sample - origin) / scale.
 */
export type MakeStroke = (
  docSamples: Sample[],
  origin: Point,
  style: StrokeStyle,
  opts?: { scale?: number; id?: string; t?: number },
) => Stroke;
/** Copy of a stroke moved and scaled in note-local space: p' = (p + d) * scale. New id. */
export type RebaseStroke = (s: Stroke, dx: number, dy: number, scale: number) => Stroke;
/** Bounding box in note-local units, including the stroke width. */
export type StrokeBBox = (s: Stroke) => Rect;
/** True when the note-local point p is within radius of the stroke. */
export type HitStroke = (s: Stroke, p: Point, radius: number) => boolean;

// ---------------------------------------------------------------------------
// capture/
// ---------------------------------------------------------------------------

export type PointerKind = 'pen' | 'touch' | 'mouse';

export interface Gesture {
  tool: Tool;
  pointerType: PointerKind;
  /** Document-space samples, including coalesced samples. */
  samples: Sample[];
  /** performance.now() at the first and last sample. */
  t0: number;
  t1: number;
  /**
   * One part of a stroke that crossed into another document: it began with the pointer already
   * down, or ended where the pointer went on into another document.
   */
  part?: true;
  /** Set by a frame's host on a gesture made in the frame: what the frame's content was then. */
  c?: FrameContent;
}

/**
 * What PageInk in a frame tells the top page of the frame's content (anchor/framed.ts): with each
 * gesture made there and, once the top page asks, each time its content scrolls.
 */
export interface FrameContent {
  /** The frame's place among its parent's frames, then the parent's among its parent's, from the top page down. */
  q: number[];
  /** Its document's scroll, CSS px. */
  x: number;
  y: number;
  /** Its theme, as its own PageInk reads it (render/theme.ts detectTheme). */
  t: Theme;
  /** 1 when its document can scroll. */
  s?: 1;
  /** The version of the drawing it holds on its content for the top page (Held), once it shows it. */
  h?: number;
  /**
   * With a gesture: the element of its document that scrolls under at least half of the stroke
   * (not the document itself), as `left,top,scrollLeft,scrollTop,key`: where its content starts
   * in the document, its scroll, and how to find it again (`#id`, else a path of child places).
   */
  e?: string;
  /** With a gesture: what the ink is on in the frame's document (FrameRef). */
  r?: FrameRef;
  /**
   * Once it holds notes that have references, or no references yet (Held `n`): where each is now,
   * by note id. `[tx, ty, s]` takes a point of the note as written to where it is now (s times the
   * point, plus t), in the frame document's space; 0 while what it is on is not shown.
   */
  p?: Record<string, [number, number, number] | 0>;
  /** References the frame made for notes that had none, by note id, for the top page to keep. */
  n?: Record<string, FrameRef>;
}

/**
 * The ink a frame draws on its own content for the top page (anchor/framed.ts), so the browser
 * moves it with that content in every frame of a scroll. In the frame document's space. `v`: its
 * version. `g`: groups, each `[1 for the highlighter's surface, transform, [fill, path]...]`. `b`:
 * the highlighter's blend.
 */
export interface Held {
  v: number;
  /** The element scroller it is drawn in (FrameContent `e`), else the document. */
  e?: string;
  b: string;
  g: [number, string, ...[string, string][]][];
  /** The note id of each group of `g`, in order. */
  i?: string[];
  /**
   * The notes on the frame's content, by id: their references (`r`; none for a note written before
   * them), the theme they were written on (`th`), and where the note's origin was in the frame's
   * document when written (`w`), so the frame draws it where it finds it, whatever place the
   * page's own drawing has meanwhile. For a note with no references, given while the frame's box
   * has the size it had when written: the document's scroll then (`s`), so a view that cannot
   * scroll that far is not taken for the one it was written on.
   */
  n?: Record<string, { r?: FrameRef; th?: Theme; w: [number, number]; s?: [number, number] }>;
}

/**
 * What capture saw during one pen, finger or mouse gesture. It is made only for a host that
 * passes a probe, such as a device check. Counts of touch events cover the time since the
 * previous probe, so the touch that started this gesture is included whichever came first.
 */
export interface StrokeProbe {
  pointerType: PointerKind;
  tool: Tool;
  /** ink: became a stroke. tap: left to the page. cancel: stopped by a second finger or the browser. skip: never started. */
  outcome: 'ink' | 'tap' | 'cancel' | 'skip';
  /** Why a pen-down did not start a gesture. Set with outcome skip. */
  reason?: 'off' | 'ui' | 'ignored' | 'needs-toggle' | 'button';
  /** The draw toggle when the gesture began. */
  draw: boolean;
  /** The events were held by the host before capture loaded, then replayed. */
  replayed: boolean;
  /** performance.now() time of the pen-down and of the lift or cancel. */
  t0: number;
  t1: number;
  /** Samples kept for the stroke. */
  samples: number;
  /** Samples per second over the stroke. */
  rate: number;
  /** Raw pressure as the browser reported it. */
  pressure: { min: number; max: number };
  /** pointermove events, coalesced samples in them, and predicted samples painted ahead. */
  moves: number;
  coalesced: number;
  predicted: number;
  /** Stylus touchstart and touchmove events, and how many of them capture cancelled. */
  stylusTouches: number;
  stylusCancelled: number;
  /** Finger pointers that touched down while this pen was down, and how many were kept from the page. */
  fingersWhilePen: number;
  fingersBlocked: number;
  /** Window scroll at the start and at the end. */
  scroll0: { x: number; y: number };
  scroll1: { x: number; y: number };
  /** From the pen-down event to the first live paint, and to the frame after it. Null when nothing was painted. */
  firstPaintMs: number | null;
  firstFrameMs: number | null;
}

/** What capture tells a probe. createProbe (capture/probe.ts) turns it into a StrokeProbe per gesture. */
export interface Probe {
  start(kind: PointerKind, tool: Tool, t0: number, replay: boolean, draw: boolean): void;
  /** A pen-down that started no gesture. */
  skip(tool: Tool, t: number, reason: NonNullable<StrokeProbe['reason']>, draw: boolean): void;
  /** The events behind the samples just taken. */
  raw(list: readonly PointerEvent[]): void;
  /** A move with this many coalesced samples. */
  move(coalesced: number): void;
  /** A live paint with this many predicted samples. */
  paint(predicted: number): void;
  /** A finger touched down while the pen was down. kept: capture kept it from the page. */
  palm(kept: boolean): void;
  /** A stylus touch event, and whether it ended up cancelled. */
  touch(cancelled: boolean): void;
  end(outcome: 'ink' | 'tap' | 'cancel', t1: number, pts: readonly { t: number }[]): void;
}

/** Event types a Front relays. */
export type FrontType = 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel' | 'click';

/**
 * Window listeners in the capture phase that the host registered before the
 * page's own scripts ran. Some pages stop every event at the window, which no
 * listener added later can see. A Front hands those events over first.
 * Consumers also keep their own listeners and handle each event once.
 */
export interface Front {
  /** Call fn for each event of this type. Returns an unsubscribe. */
  on(type: FrontType, fn: (e: Event) => void): () => void;
}

export interface CaptureHost {
  doc: Document;
  /**
   * Gestures give each sample at its point on the screen (clientX, clientY), not in document space:
   * the viewer of a subframe (ViewerOptions.guest), whose strokes are the top page's.
   */
  screen?: boolean;
  /** Early window listeners, when the host has them. */
  front?: Front;
  /** The live canvas is mounted here. */
  mount: ShadowRoot;
  /** False when ink is switched off for this site. */
  enabled(): boolean;
  /** Draw toggle. */
  draw(): boolean;
  tool(): Tool;
  /** Style for the live preview. color is a CSS colour. */
  liveStyle(): { tool: StrokeTool; color: string; w: number };
  /** Key that lets a mouse draw while held, with the toggle off. */
  modifier: 'Alt' | 'Control' | 'Meta' | 'none';
  /** Events that hit our own bar or tray are never ink. */
  /** With the event: a press the host takes for itself, as one that holds a selection. */
  isUi(target: EventTarget | null, e?: Event): boolean;
  /** Gestures that start on an element this returns true for are never ink. They reach the page untouched. */
  ignore?(target: Element): boolean;
  /**
   * True: a pen writes only while the draw toggle is on, as a mouse does without the modifier key
   * (the modifier never lets a pen write). Default false. What a finger does is up to fingerDraws.
   */
  penNeedsToggle?: boolean;
  /**
   * True: with the draw toggle on, one finger draws and two fingers scroll and zoom. False: fingers
   * always scroll and zoom, and only the pen and the mouse draw. A host that gives no fingerDraws
   * gets true. The viewer always gives it, from the reader's choice, so there fingers scroll
   * unless the reader chose One finger writes.
   */
  fingerDraws?(): boolean;
  /** iPad Safari sent a stylus touch. Called once for each capture. */
  onStylus?(): void;
  /** Stylus touches were seen on this device before: the touch trick works and no pan guard is needed. */
  stylusKnown?: boolean;
  onStart?(g: { tool: Tool; pointerType: PointerKind; at: Point }): void;
  /** Called at most once per frame while a gesture is in progress. */
  onMove?(g: Gesture): void;
  onEnd(g: Gesture): void;
  onCancel?(): void;
  /** A pen is hovering or has touched down. */
  onPenNear?(): void;
  /**
   * The barrel button of a pen was pressed with the tip off the page (Pointer Events button 2):
   * the tools swap the pen and the eraser. With the tip on the page and the barrel button held, the
   * pen erases, as with its eraser end (button 5).
   */
  onBarrel?(): void;
  /** The live stroke was painted for the first time. t0 is the pen-down event's timeStamp. */
  onFirstPaint?(t0: number): void;
  /**
   * A pointer this document did not see go down moves here held, or lifts here: it went down in
   * another document. `kind` is its kind: pointer ids differ from one process to another. `t` is
   * when, on the wall clock (performance.timeOrigin plus the event's time). The host tells the
   * other documents of the tab (Capture.away).
   */
  onArrive?(kind: PointerKind, t: number): void;
  /**
   * Test seam. Input counts only when the browser made it (`isTrusted`). A test that
   * cannot make real input passes a function that also accepts its own events.
   */
  real?(e: Event): boolean;
  /** Counts what capture sees, for device checks. Make it with createProbe. Leave it out and nothing is counted. */
  probe?: Probe;
}

export interface Capture {
  /** Replay pointer events that were buffered before capture was loaded. */
  adopt(events: PointerEvent[]): void;
  /** Clear the live canvas. Call after the committed stroke is on screen. */
  clearLive(): void;
  /**
   * A pen or a mouse (`kind`) went on into another document at wall clock time `t`
   * (CaptureHost.onArrive). A stroke of that kind still open here, last heard before then, ends at
   * its last move and is kept.
   */
  away(kind: PointerKind, t: number): void;
  destroy(): void;
}

export type CreateCapture = (host: CaptureHost) => Capture;

// ---------------------------------------------------------------------------
// anchor/
// ---------------------------------------------------------------------------

export interface AnchorContext {
  doc: Document;
  /** Extension-only accessor for closed shadow roots. */
  shadowRootOf?(el: Element): ShadowRoot | null;
  /** True for our own layer host. It is skipped everywhere. */
  isOurs?(el: Element): boolean;
  /** The clock for the text model's slices and the quick rung's budget, in ms. Default performance.now(). */
  now?(): number;
  /**
   * Set by the box chunk (anchor/box.ts): looks again at what new ink covers, and ties it to an
   * embedded box when it is mostly over one. Absent until that chunk is in. `again` describes the
   * ink once more, for the refs chunk to leave out a box that stays on the screen.
   */
  boxed?(d: Described, box: Rect, again?: () => Described): Described;
  /**
   * Set by the refs chunk (anchor/refs.ts): told what each placing pass placed, to renew the
   * references of notes. Absent until that chunk is in.
   */
  placed?(p: readonly Placed[]): void;
  /**
   * Set by the refs chunk (anchor/refs.ts): true for an element held in a fixed box that floats,
   * as a player in a corner while its slot is out of view, not a bar. The box step never places a
   * note written in the page's flow on it.
   */
  floats?(el: Element): boolean;
  /**
   * Set by the live text chunk (anchor/live.ts): brings the document text up to date with changes
   * made in these nodes, block by block. False when it cannot, and the text is then built again.
   */
  patch?(nodes: readonly Node[]): boolean;
  /**
   * Set by the live text chunk (anchor/live.ts): true for an anchor whose words it found live, while
   * the live part is on its way to the note. The refs chunk learns no references for it.
   */
  liveTold?(a: Anchor): boolean;
  /** The viewer's layer, once made: the refs chunk builds the parts that keep notes on bars in it. */
  layer?(): Layer | null;
  /**
   * Set by the frame chunk (anchor/framed.ts): asks the page's frames that have said nothing yet
   * to say what they show, so ink moved onto a frame's content is tied to it (`boxed`).
   */
  frames?(): void;
  /** Set by the tools chunk: applies a change as a step the reader can undo. Absent until it is in. */
  undoable?(p: Patch): void;
}

export interface Described {
  anchor: Anchor;
  frame: NoteFrame;
  /** Note-local origin in document space, right now. */
  origin: Point;
}

/**
 * `live`: found by the live text rungs, with the words changed (anchor/live.ts). `box`: found as
 * the embedded box it was written on, or a box round it (anchor/box.ts).
 */
export type ResolveMethod = 'path' | 'exact' | 'fuzzy' | 'media' | 'viewport' | 'live' | 'box' | 'refs';

export interface Resolved {
  /** Note-local origin in document space. */
  origin: Point;
  /** Note-local units to CSS px. */
  scale: number;
  /** Current anchor box in document space. */
  box: Rect;
  el: Element;
  /** Present for text anchors and text marks. */
  range?: Range;
  method: ResolveMethod;
  /** Match quality from 0 to 1. */
  score: number;
  /** Inner scrolling element the anchor lives in, when there is one. */
  scroller?: Element;
  /** True when the anchor sits in fixed or sticky content. */
  pinned?: boolean;
  /** For pinned content: the part of the layer the browser keeps with it (anchor/refs.ts). */
  part?: InkPart;
  /** For a note placed by a screen edge reference (`AnchorRef` `k` 4): that edge, as `e` names it. */
  edge?: string;
  /**
   * Ancestors that clip the anchor, nearest first, below its scroller when it has one.
   * Ink is painted only inside all of them, as the anchor's own content is.
   */
  clips?: ClipEdge[];
}

/** An element that clips what it holds, on one axis or both. */
export interface ClipEdge {
  el: Element;
  x: boolean;
  y: boolean;
}

export interface Resolver {
  /** Null when the ladder finds nothing that passes the quote check. */
  resolve(anchor: Anchor, frame: NoteFrame): Resolved | null;
  /** Drop cached document text. Call after the page content changes. */
  invalidate(): void;
  /**
   * After changes made in these nodes alone: the document text brought up to date in place of
   * invalidate(). False when that cannot be done; the caller then calls invalidate().
   */
  refresh?(nodes: readonly Node[]): boolean;
  /**
   * The structural path rung alone, with the quote checked on the anchor's own block.
   * Builds no document text. Undefined when only the full ladder can decide. The full
   * ladder can still differ (a twin block elsewhere), so a caller checks later with resolve().
   * `until`: when building the block's text must stop, by the resolver's clock (`now`). Past
   * it, the full ladder decides. No limit when not given.
   */
  quick?(anchor: Anchor, frame: NoteFrame, until?: number): Resolved | undefined;
  /**
   * For an anchor resolve() cannot find: the element its path points at, when that element
   * still holds the quote but is not shown (a closed section, a hidden tab). Null otherwise.
   */
  hidden?(anchor: Anchor): Element | null;
  /** The element the anchor's path points at, unchecked. A cheap hint of where a note will be. */
  locate?(anchor: Anchor): Element | null;
  /** True when the document text is built, so resolve() builds nothing. */
  ready?(): boolean;
  /** Build the document text for about `ms`. True when it is complete. */
  prepare?(ms: number): boolean;
  /**
   * Wrap resolve() in a step. `make` gets parts of the resolver (`Parts` in anchor/resolve.ts)
   * and returns the step. The live text chunk sets it (anchor/live.ts).
   */
  use?(make: (parts: never) => ResolveStep): void;
}

/**
 * A step round resolve() (Resolver.use). `ladder` runs the ladder and returns its result, null
 * when it finds nothing. The step decides when to run it and returns the final result. `memo`
 * is the resolver's style cache.
 */
export type ResolveStep = (
  anchor: Anchor,
  frame: NoteFrame,
  ladder: () => Resolved | null,
  memo: unknown,
) => Resolved | null;

export type CreateResolver = (ctx: AnchorContext) => Resolver;

/** Choose an anchor for ink whose bounding box is `box` in document space. */
export type Describe = (ctx: AnchorContext, box: Rect, opts?: { tool?: StrokeTool }) => Described;
/** Anchor for a text range. Used for text marks. */
export type DescribeRange = (ctx: AnchorContext, range: Range) => Described;
/** Decide whether a stroke is a highlight, underline or strike on text. */
export type RecognizeTextMark = (
  ctx: AnchorContext,
  docSamples: Sample[],
  tool: StrokeTool,
) => { range: Range; style: MarkStyle } | null;

export interface PageIdentity {
  /** Normalised address or family key. This is PageRecord.key. */
  key: string;
  /** Other address keys that mean the same document (canonical link, the plain address). */
  aliases: string[];
  /** Host of the current address. */
  host: string;
  /** Every host this document can appear on (family hosts plus the current one). */
  hosts: string[];
  /** Version label inside a family, for example an arXiv "v2". */
  version?: string;
  /** The address as given. */
  url: string;
}

export type PageIdentityFn = (url: string, doc?: Document) => PageIdentity;

// ---------------------------------------------------------------------------
// render/ and place/
// ---------------------------------------------------------------------------

export type Theme = 'light' | 'dark';

export interface NotePose {
  origin: Point;
  scale: number;
  /** Draw a thin leader line to this document point (docked notes). */
  leaderTo?: Point;
  /** Points the leader passes on its way, so it runs round text rather than across it. */
  leaderVia?: Point[];
  /**
   * No free space for the note: draw a small marker in this document-space box instead. The marker
   * shows the ink at `scale` when it is tapped, hovered or pressed with a key.
   */
  marker?: Rect;
  /** Follow this inner scroller and clip to its box. */
  scroller?: Element;
  pinned?: boolean;
  /** Draw in this part of the layer, which the browser keeps with a fixed or sticky bar. */
  part?: InkPart;
  /** Document-space box the note is cut to: where its anchor content is painted. Empty hides it. */
  clip?: Rect;
  /** The anchor is in the browser's top layer (a modal dialog, an open popover): paint above it. */
  top?: boolean;
}

/**
 * A part of the ink layer that the browser itself keeps with a bar while the page scrolls, so no
 * script runs for it in a scroll: a surface fixed to the screen edge a fixed bar is pinned to, or
 * one sticky as a sticky element is (anchor/refs.ts builds them). Its groups hold the notes, in
 * coordinates from its own origin, which was at the document point `o` when last read.
 */
export interface InkPart {
  hi: SVGGElement;
  pen: SVGGElement;
  o: Point;
}

export interface Layer {
  /** Custom element attached to <html>. */
  host: HTMLElement;
  /** Closed shadow root. */
  root: ShadowRoot;
  /** Container for the bar and the tray. Children take pointer events. */
  ui: HTMLElement;
  theme(): Theme;
  setTheme(t: Theme | 'auto'): void;
  /** Real colour for a semantic colour in the current theme. */
  cssColor(c: InkColor, tool: StrokeTool): string;
  /** Create or update the drawing of an ink note. */
  drawNote(note: Note, pose: NotePose): void;
  /** Create or update a text mark from the client rects of its range, document space. */
  drawMark(
    note: Note,
    rects: Rect[],
    pose?: Pick<NotePose, 'scroller' | 'pinned' | 'clip' | 'top' | 'part'>,
  ): void;
  removeNote(id: string): void;
  clear(): void;
  /**
   * Outline these notes. With `strokes`, a note's outline holds only its strokes among them: a
   * note selected in part shows the part.
   */
  setSelected(noteIds: string[], strokes?: Iterable<string>): void;
  /** Hide or show single strokes while a gesture is in progress (eraser preview). */
  setHidden(strokeIds: string[]): void;
  /** Small badge for notes that are not attached. count 0 hides it. */
  setBadge(count: number, onOpen?: () => void): void;
  /** Hide the ink until hold(false), so notes found later show in the same paint. Writes only. */
  hold?(on: boolean): void;
  /** Stand-alone SVG of all ink inside a document rect. */
  toSVG(area: Rect): string;
  /**
   * Puts the outer elements of a part beside the fixed surfaces, the highlighter's under the pen's,
   * and gives the offset of the document surfaces, live, for parts placed in document space.
   */
  part?(p: InkPart, hi: Element, pen: Element): Point;
  destroy(): void;
}

export type CreateLayer = (doc: Document, opts?: { zIndex?: number; theme?: Theme | 'auto' }) => Layer;
/** Rasterise a stand-alone SVG. */
export type SvgToPng = (svg: string, w: number, h: number, scale?: number) => Promise<Blob>;

export interface Placed {
  id: string;
  origin: Point;
  scale: number;
  /** Ink bounding box in document space. */
  bbox: Rect;
  /** Anchor box in document space. */
  anchorBox: Rect;
  docked: boolean;
  /** Folded into a marker: `bbox` is the marker's box. */
  collapsed?: boolean;
  method: ResolveMethod;
}

export interface PlacerHost {
  doc: Document;
  resolver: Resolver;
  layer: Layer;
  /** Called after each placement pass. */
  onChange?(placed: Placed[], unplaced: Note[]): void;
  /** Called with ink timing marks for the bench. */
  onTiming?(name: string, ms: number): void;
  /** The clock for the pass budgets and timing marks, in ms. Default performance.now(). */
  now?(): number;
  /** A note is on fixed or sticky content and no part of the layer keeps it there yet. */
  onPinned?(): void;
}

export interface Placer {
  /** Replace the whole set. */
  setNotes(notes: Note[]): void;
  /** Add or update one note. `known` skips the resolve for a note just written. */
  upsert(note: Note, known?: { origin: Point; scale: number }): void;
  remove(id: string): void;
  get(id: string): Placed | undefined;
  all(): Placed[];
  /** Notes with no anchor on the page right now. */
  unplaced(): Note[];
  /**
   * Notes hidden with their content: the anchor is there but not shown (a closed section).
   * They are not in unplaced(), so they never reach the tray, and they return when it opens.
   */
  hidden?(): Note[];
  /** Notes not decided yet: they wait for the document text, built in idle slices. */
  waiting?(): number;
  /** Notes near the screen never drawn that the last pass's budget left for the next frame. */
  near?(): number;
  /** Document point to note-local point for a placed note. */
  toLocal(id: string, p: Point): Point | undefined;
  /** Run a full placement pass soon. */
  refresh(reason?: string): void;
  destroy(): void;
}

export type CreatePlacer = (host: PlacerHost) => Placer;

// ---------------------------------------------------------------------------
// notes/
// ---------------------------------------------------------------------------

/**
 * A change to a page record. Ids are never reused. Anything that changes
 * geometry (move, split, join, a cut by the eraser, undo of a delete) deletes
 * the old ids and adds copies under new ids.
 */
export interface Patch {
  add?: Note[];
  addStrokes?: { note: string; strokes: Stroke[] }[];
  /** Replace note fields other than strokes. Matched by id. */
  update?: Note[];
  /** Note ids or stroke ids. */
  del?: string[];
}

export interface GroupCandidate {
  id: string;
  /** Document space. */
  bbox: Rect;
  /** performance.now() when the note's last stroke ended. */
  lastEnd: number;
  tool: StrokeTool;
}

/** Note the new stroke joins, or null to start a new note. DESIGN 7.1. */
export type PickNote = (
  stroke: { t0: number; bbox: Rect; tool: StrokeTool },
  candidates: GroupCandidate[],
  opts?: { gapMs?: number; gapPx?: number },
) => string | null;

export interface LassoItem {
  note: string;
  stroke: string;
  /** Document space. */
  bbox: Rect;
  /** A few document-space points on the stroke, for a precise test. */
  pts?: Point[];
}

/** Strokes inside the lasso. A note is whole when all its strokes are inside. */
export type LassoSelect = (
  polygon: Point[],
  items: LassoItem[],
) => { strokes: string[]; wholeNotes: string[]; partialNotes: string[] };

export interface History {
  /**
   * Record a change that was just applied. `before` is the record before it. With `into`: when the
   * last change wrote note `into`, this one joins it as one step, as the parts of one stroke do.
   */
  record(patch: Patch, before: PageRecord, into?: string): void;
  /** Patch that reverts the last change, or null. Re-added content gets new ids. */
  undo(now: PageRecord): Patch | null;
  redo(now: PageRecord): Patch | null;
  canUndo(): boolean;
  canRedo(): boolean;
  clear(): void;
}

export type CreateHistory = (opts?: { limit?: number }) => History;

/** Move a note to a new anchor. Strokes are rebased by (dx, dy) then scaled. */
export type MoveNote = (note: Note, to: Described, shift: { dx: number; dy: number; scale: number }) => Patch;
/** Take strokes out of a note into a new note at a new anchor. */
export type SplitNote = (
  note: Note,
  strokeIds: string[],
  to: Described,
  shift: { dx: number; dy: number; scale: number },
) => Patch;

// ---------------------------------------------------------------------------
// store/
// ---------------------------------------------------------------------------

/** Minimal key-value storage. chrome.storage.local, IndexedDB or a host app. */
export interface KV {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(keys: string[]): Promise<void>;
  /** All keys that start with prefix. */
  keys(prefix: string): Promise<string[]>;
  /** Changes made by any context, including this one. */
  onChange?(cb: (changed: Record<string, unknown | undefined>) => void): () => void;
}

export interface InkConfig {
  v: 1;
  /** Random id for this install. */
  device: string;
  /** Hosts where ink is switched off. */
  off: string[];
  modifier: 'Alt' | 'Control' | 'Meta' | 'none';
  /** Block pen touches before the tools are loaded. On for iPad Safari. */
  penReady: boolean;
  /** The one-line hint after the first ink was shown. It is never shown again. */
  hinted?: boolean;
  /** Bar hides after this long without ink input. */
  barHideMs: number;
  penW: number;
  hiW: number;
  /**
   * The colours of the pen (0) and the highlighter (2), as the reader chose them in the tool's
   * options. 1 held the second pen button's up to 0.2.3 and is no longer read. Default
   * `['ink-1', 'ink-2', 'hi-1']`.
   */
  inks?: InkColor[];
  /** What the eraser takes. Default whole. */
  eraserMode?: EraserMode;
  /** Radius of the eraser, CSS px, 2 to 64. Default 8. */
  eraserR?: number;
  theme: Theme | 'auto';
  /** Name of the backup folder, when one is connected. */
  folder?: string;
  lastSync?: number;
  /** Open PDFs in the bundled viewer so they can take ink. Default true. */
  pdf?: boolean;
  /**
   * Keep draw mode on for a site once the reader has switched it on there. Default true. Where a
   * finger is how the page is scrolled and one finger would write, the bar offers it instead, so one
   * finger scrolls until the reader taps Draw.
   */
  rememberDraw?: boolean;
  /** Hosts where draw mode was left on. */
  drawOn?: string[];
  /** The pen writes only while draw mode is on. Default false. */
  penNeedsToggle?: boolean;
  /** Who draws with Draw on, on a touch screen. Default auto: fingers scroll. */
  touchDraw?: TouchDraw;
  /** iPad Safari has sent a stylus touch on this device. It keeps the pan guard down, nothing more. */
  stylusSeen?: boolean;
  /** Save a small picture with notes written on blank areas. Default true. */
  thumbs?: boolean;
  /** Keep ink written in private windows. Default false. */
  privateKeep?: boolean;
}

export interface PageSummary {
  key: string;
  hash: string;
  title: string;
  url: string;
  updatedAt: number;
  notes: number;
}

export interface Store {
  /** Record for a page identity, looking through aliases. Null when none. */
  load(id: PageIdentity): Promise<PageRecord | null>;
  /**
   * Read, merge, write. Updates the site index for every host in id.hosts.
   * Returns the merged record. An empty record removes the page from the index.
   */
  save(rec: PageRecord, id: PageIdentity): Promise<PageRecord>;
  /** Call cb when the record changes in storage (another tab, a frame, sync). */
  watch(key: string, cb: (rec: PageRecord | null) => void): () => void;
  get(key: string): Promise<PageRecord | null>;
  remove(key: string): Promise<void>;
  list(): Promise<PageSummary[]>;
  config(): Promise<InkConfig>;
  setConfig(patch: Partial<InkConfig>): Promise<InkConfig>;
}

export type CreateStore = (kv: KV) => Store;
export type EmptyRecord = (id: PageIdentity, title: string) => PageRecord;
/** FORMAT.md merge rule. Pure. */
export type Merge = (a: PageRecord, b: PageRecord) => PageRecord;
export type ApplyPatch = (rec: PageRecord, patch: Patch, now?: number) => PageRecord;

/** A folder the reader owns. Names are relative paths like "pages/abc.ink.json". */
export interface FolderIO {
  list(dir: string): Promise<{ name: string; mtime: number; size: number }[]>;
  read(name: string): Promise<string>;
  write(name: string, text: string): Promise<void>;
  remove?(name: string): Promise<void>;
  /**
   * The hash that names a page's files, when the folder names them its own way (the password
   * lock uses a keyed hash). Without it, files are named with `hashKey`.
   */
  hash?(key: string): Promise<string>;
}

export interface SyncReport {
  pulled: number;
  pushed: number;
  merged: number;
  conflictsFolded: number;
  errors: string[];
  /**
   * Files sealed with a password lock this device does not hold. They are not damaged and
   * are never written over or removed. The pages they hold wait until the lock is opened.
   */
  locked?: string[];
  /**
   * Files that are not ours while the password lock is on: plain, or sealed for another name
   * or with another key. They are never merged, written over or removed.
   */
  refused?: string[];
}

export interface SyncOptions {
  /** Only these page keys. */
  only?: string[];
  /**
   * Leave out pages that exist only on this device and last changed before this time.
   * Used after a switch to a new place, so the switch copies nothing by itself.
   */
  since?: number;
}

/** Two-way sync between the store and the folder. Safe to run at any time. */
export type SyncFolder = (store: Store, io: FolderIO, opts?: SyncOptions) => Promise<SyncReport>;
/** Zip with pages/<hash>.ink.json files. The same layout as the folder. */
export type ExportArchive = (store: Store) => Promise<Uint8Array>;
export type ImportArchive = (store: Store, zip: Uint8Array) => Promise<SyncReport>;
export type ToMarkdown = (records: PageRecord[]) => string;

// ---------------------------------------------------------------------------
// ui/ and app/
// ---------------------------------------------------------------------------

export interface InkState {
  draw: boolean;
  tool: Tool;
  color: InkColor;
  canUndo: boolean;
  canRedo: boolean;
  /** Notes on this page, placed or not. */
  notes: number;
  /** Notes waiting in the tray. */
  tray: number;
  /** Lasso selection. */
  selected: string[];
  /** Id of the tray note in "place me" mode. */
  placing?: string;
  theme: Theme;
  /** Ink is switched off for this site. */
  off: boolean;
  /** A quiet problem the bar shows, such as a save that failed. Absent when all is well. */
  warn?: string;
  /** A one-line note the bar shows until the reader does anything. */
  tip?: string;
  /** Ink is kept in memory only: a private window. Nothing is saved or synced. */
  memoryOnly?: boolean;
  /** Notes held out of place while the browser shows a translation. Not counted in `tray`. */
  held?: number;
  /** The screen takes touch. The bar then says who draws and offers the choice. */
  touch?: boolean;
  /** Who draws with Draw on, on a touch screen. Absent means auto. */
  touchDraw?: TouchDraw;
  /** With Draw on, one finger writes now. False: the pen writes and fingers scroll. */
  fingers?: boolean;
  /**
   * Width of the tool in use: the highlighter's, or the pen's for every other tool. Absent until
   * the tools are loaded.
   */
  width?: number;
  /** What the eraser takes. Absent until the tools are loaded: whole. */
  eraserMode?: EraserMode;
  /** Radius of the eraser, CSS px. Absent until the tools are loaded: 8. */
  eraserSize?: number;
  /**
   * The colours of the pen (0) and the highlighter (2) (`InkConfig.inks`). Absent until the tools
   * are loaded: `['ink-1', 'ink-2', 'hi-1']`.
   */
  inks?: InkColor[];
}

/**
 * Who draws with Draw on, on a touch screen. finger: one finger too, and two fingers scroll. auto,
 * the default, and pen, kept from older versions: the pen only, and fingers scroll and zoom.
 */
export type TouchDraw = 'auto' | 'pen' | 'finger';

export interface TrayItem {
  note: Note;
  /**
   * waiting: the page may still load it. missing: the page has settled without it.
   * translated: the browser translated the page, so its words do not match; it returns
   * when the original is shown.
   */
  state: 'waiting' | 'missing' | 'translated';
  quote: string;
  link?: string;
  thumb?: string;
  /** Relative height on the page when written, 0 to 1. */
  relY: number;
}

export interface InkCommands {
  setDraw(on: boolean): void;
  /** Who draws with Draw on, on a touch screen. Saved for every site. */
  setTouchDraw?(mode: TouchDraw): void;
  setTool(tool: Tool): void;
  /**
   * Colour of the tool in use. A colour of another family changes the tool: a highlighter colour
   * picks the highlighter, an ink colour the pen. With `slot`, the tool keeps the colour, saved for
   * every site (`InkConfig.inks`): 0 the pen, 2 the highlighter. 1, the second pen button up to
   * 0.2.3, is the pen. A slot that does not fit the colour's family is ignored.
   */
  setColor(color: InkColor, slot?: number): void;
  /** Width of the pen or the highlighter, saved for every site. A width out of range is ignored. */
  setWidth(tool: StrokeTool, w: number): void;
  /**
   * What the eraser takes and how far it reaches, saved for every site. A mode that is not one of
   * the two is ignored, and so is a size outside 2 to 64 px.
   */
  setEraser(opts: { mode?: EraserMode; size?: number }): void;
  undo(): void;
  redo(): void;
  /** Start "place me" for a tray note. The next tap on the page re-anchors it. */
  place(noteId: string | null): void;
  deleteNotes(ids: string[]): void;
  clearSelection(): void;
  clearPage(): void;
  /** Picture of the visible page with ink, saved as a file. */
  exportImage(): Promise<void>;
  /** This page's notes as Markdown, saved as a file. */
  exportMarkdown(): Promise<void>;
  /** Text of the section in view and a picture of its ink, to the clipboard. */
  copyForChat(): Promise<void>;
  /**
   * The labelled picture of the visible page and the ink brief as text, to the clipboard
   * (docs/CONTRACT.md section 7). It covers the lasso selection when there is one, and every
   * note on the page otherwise. The bar's one-line note says what was copied.
   */
  copyForAgent(): Promise<void>;
  /** Print dialog. The ink prints with the page. */
  print(): void;
  setSiteOff(off: boolean): void;
  /**
   * A gesture made in a frame of this page, in this page's document space. Ink, the eraser and the
   * lasso over a frame belong to the page the reader is on (ViewerOptions.guest).
   */
  gesture?(g: Gesture): void;
  /** A pen or a mouse went on into another document of the tab at wall clock time `t` (Capture.away). */
  away?(kind: PointerKind, t: number): void;
}

export interface UiHost {
  /** Layer.ui */
  mount: HTMLElement;
  state(): InkState;
  subscribe(cb: (s: InkState) => void): () => void;
  cmd: InkCommands;
  tray(): TrayItem[];
  cssColor(c: InkColor, tool: StrokeTool): string;
  barHideMs: number;
  /** Leave the "ink off for this site" entry out of the menu. */
  hideSiteOff?: boolean;
  /** Colours of the bar and tray. Default: the ink's theme. auto follows the reader's light or dark setting. */
  uiTheme?: Theme | 'auto';
  /** Early window listeners, so the bar works on pages that stop events at the window. */
  front?: Front;
  /** Test seam, as CaptureHost.real. Without it only events the browser made count. */
  real?(e: Event): boolean;
  /** ViewerOptions.agent. Set only in the agent build: the bar then shows the agent chip. */
  agent?: ViewerOptions['agent'];
}

export interface Ui {
  /** Show the bar and restart its hide timer. */
  wake(): void;
  /** Open the tray. With a note id, that note's row is brought into view and marked. */
  openTray(noteId?: string, byKey?: boolean): void;
  /**
   * Close the options a tool has open. Called as a stroke begins: capture stops that press, so the
   * bar never sees it.
   */
  dismiss(): void;
  destroy(): void;
}

export type CreateUi = (host: UiHost) => Ui;

/** A problem worth telling the host about. Each one is reported once. */
export interface InkWarning {
  /** save: storage refused a write. record: a stored record cannot be read and is left alone. */
  kind: 'save' | 'record';
  /** Storage key involved. */
  key: string;
  message: string;
}

/** Things only the embedding environment can do. All optional. */
export interface HostHooks {
  /** Picture of the visible tab as a data URL. */
  captureVisible?(): Promise<string | undefined>;
  /** Save a file. Default: a download link. */
  saveFile?(name: string, data: Blob): Promise<void>;
  /** Timing marks for the bench. */
  onTiming?(name: string, ms: number): void;
  /** Counts what capture sees, for device checks. Make it with createProbe from pageink-core/capture. */
  probe?: Probe;
  /** State changes, for a browser action badge or a host app. */
  onState?(s: InkState): void;
  /** Storage problems. Ink stays in memory and on the page meanwhile. */
  onWarn?(w: InkWarning): void;
  /** The tools are in. Their commands, for a host that links frames to one bar. */
  onTools?(cmd: InkCommands): void;
  /**
   * In a guest: a gesture the reader made in the frame, each sample at its point on the frame's
   * screen (clientX, clientY), so a page that scrolls under the pen plays no part. The host
   * hands it to the top page (InkCommands.gesture). The ink stays drawn in the frame until it settles.
   */
  onGesture?(g: Gesture): Promise<unknown>;
  /** In a guest: a pen or a stroke that would wake the bar. */
  onWake?(): void;
  /** A pointer that went down in another document of the tab is here (CaptureHost.onArrive). */
  onArrive?(kind: PointerKind, t: number): void;
  /** In a guest: the notes it was given that it cannot place now. */
  onLost?(ids: string[]): void;
  /**
   * After each placing pass: the notes placed, with the rung that found each, the notes hidden
   * with their element, and the notes in the tray. For diagnostics builds. `held`: the first paint
   * is held, so none of this pass's ink is painted yet (it shows with a later pass).
   */
  onPass?(placed: readonly Placed[], hidden: readonly Note[], tray: readonly Note[], held: boolean): void;
  /**
   * In the top page, once the frame chunk is in (anchor/framed.ts): `said` takes what PageInk in a
   * frame tells of its content. The host returns how the chunk asks to hear from the frame at
   * path `q` from now on, each time its content scrolls.
   */
  onFrames?(said: (c: FrameContent) => void): ((q: number[]) => void) | undefined;
  /**
   * In the top page: gives the frame at path `q` the ink to draw on its own content (Held), which
   * it then says it shows (FrameContent `h`). The host also asks it to say what it shows.
   */
  onHold?(q: number[], d: Held): void;
}

export interface ViewerOptions {
  doc?: Document;
  kv: KV;
  /** Fixed identity. Default: pageIdentity(location.href, document), tracked across in-page navigation. */
  identity?: PageIdentity;
  /**
   * Set when running inside a subframe: the notes shown are those written at this frame. New ink is
   * the page's: a frame's viewer is a guest, which hands its gestures to the top page.
   */
  frame?: { url: string; path: ElementPath };
  /**
   * A guest: a viewer in a subframe that shows no notes and no controls of its own. No bar, tips,
   * tray, badge, markers or handle. The one bar in the top page drives its tools (setDraw, setTool,
   * setColor, setTouchDraw). It writes nothing: each gesture goes to the top page
   * (HostHooks.onGesture), which keeps the ink as a note of the page over the frame's box. It
   * saves no settings.
   */
  guest?: boolean;
  /**
   * In a subframe: the ids of the frame notes the top page gave this frame (pickFrames in
   * pageink-core/anchor). The frame shows them, and the notes written at its own address and
   * place. Without it, every note written at its address. In the top document: unused.
   */
  claims?: string[];
  shadowRootOf?(el: Element): ShadowRoot | null;
  hooks?: HostHooks;
  /** Loads the tools chunk. Default: import('./tools'). */
  loadTools?: () => Promise<{ attachTools: AttachTools }>;
  /** Gestures that start on an element this returns true for are never ink. They reach the page untouched. */
  ignore?(target: Element): boolean;
  /** False (default): a pen writes with no toggle. True: the pen needs the draw toggle, like the mouse. */
  penNeedsToggle?: boolean;
  /** Leave out the "ink off for this site" menu entry and ignore config.off. */
  hideSiteOff?: boolean;
  /** Settings laid over the stored ones in memory. They are never saved. */
  config?: Partial<InkConfig>;
  /** Show a small draw handle once the page is idle, before the tools load. Default false. */
  showHandle?: boolean;
  /**
   * The screen takes touch. The bar then shows the finger button. Default: read from the browser
   * (maxTouchPoints, any-pointer: coarse).
   */
  touchScreen?: boolean;
  /**
   * A phone or a tablet, where a finger is how the page is scrolled. There draw mode left on at a
   * site where one finger would write is offered on the bar, not turned back on, so one finger
   * still scrolls. Default: read from the browser, a coarse main pointer or a phone or tablet
   * platform, whatever pointer is attached (touchFirst in app/view.ts).
   */
  touchFirst?: boolean;
  /**
   * Colours of the bar and tray, apart from the ink. Default: the ink's theme.
   * auto follows the reader's light or dark setting, for a host whose own
   * chrome does, while the ink keeps the colours for its paper.
   */
  uiTheme?: Theme | 'auto';
  /** Window listeners registered before the page's scripts. The extension stub provides them. */
  front?: Front;
  /**
   * The page is in a private window. Ink works but is kept in memory only, never saved
   * or synced, unless config.privateKeep is true.
   */
  private?: boolean;
  /**
   * Test seam, as CaptureHost.real. Without it only events the browser made count, so a
   * page script can never write, erase, undo or place.
   */
  real?(e: Event): boolean;
  /** The clock for placement and text model budgets, in ms. Default performance.now(). Tests drive it. */
  now?(): number;
  /**
   * Set only by the agent build of the extension. Absent in every other build: no agent link,
   * and no agent chip in the bar. The object stays present while the person has turned the
   * link off, and its fields change in place as the link changes:
   * - `since`: the epoch ms the link began. It is the link's start, not this page load's, so
   *   it stays the same when the page reloads. "Start fresh" moves it to now.
   * - `off`: true while the person has turned the link off. Every agent call then answers
   *   `{ off: true }`.
   * - `stop()`, `start()` and `fresh()`: the person's commands from the agent chip. They turn
   *   the link off, turn it back on, and move `since` to now. Only the person calls them.
   */
  agent?: { since: number; off?: boolean; stop?(): void; start?(): void; fresh?(): void };
}

export interface Viewer {
  /** Resolves when the first placement pass is done. */
  ready: Promise<void>;
  state(): InkState;
  /** Load the tools if needed and return the commands. */
  tools(): Promise<InkCommands>;
  /** Pointer events buffered by the stub before the tools were loaded. */
  adopt(events: PointerEvent[]): void;
  /** Re-read identity and record. Called on in-page navigation. */
  reload(): Promise<void>;
  destroy(): void;
}

export type CreateViewer = (opts: ViewerOptions) => Promise<Viewer>;

/** Internal seam between the view chunk and the tools chunk. Owned by app/. */
export interface ViewerInternals {
  opts: ViewerOptions;
  doc: Document;
  /** The page's own record and the settings: no library calls. */
  store: Omit<Store, 'get' | 'remove' | 'list'>;
  layer: Layer;
  placer: Placer;
  resolver: Resolver;
  ctx: AnchorContext;
  config: InkConfig;
  /** The screen takes touch (ViewerOptions.touchScreen, or read from the browser). */
  touch: boolean;
  /** A phone or a tablet (ViewerOptions.touchFirst, or read from the browser). */
  touchFirst: boolean;
  identity(): PageIdentity;
  record(): PageRecord;
  /**
   * True for a note of this viewer's frame (ViewerOptions.frame and claims), or of the top
   * document when there is no frame. Placed or not, with ink or not.
   */
  mine(n: Note): boolean;
  /** Apply a change, persist it, update placement. */
  commit(patch: Patch, known?: Record<string, { origin: Point; scale: number }>): void;
  setState(patch: Partial<InkState>): void;
  state(): InkState;
  subscribe(cb: (s: InkState) => void): () => void;
  tray(): TrayItem[];
  /** Called when reload() swaps in another page's record. Returns an unsubscribe. */
  onSwap?(cb: () => void): () => void;
  /** Tear the whole viewer down, for example when ink is switched off for the site. */
  destroy?(): void;
}

export type AttachTools = (v: ViewerInternals) => {
  cmd: InkCommands;
  adopt(events: PointerEvent[]): void;
  destroy(): void;
  /** Open the tray panel. Used by the badge and the page edge markers. */
  openTray?(noteId?: string, byKey?: boolean): void;
  /** Show a tip the reader did not ask for. It goes by itself after a few seconds. */
  hint(tip: string): void;
};
