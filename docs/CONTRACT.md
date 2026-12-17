# PageInk: architecture and module contract

This file, `DESIGN.md`, `FORMAT.md` and `packages/core/src/types.ts` describe how the code is put
together. When they disagree, `types.ts` wins, then this file.

## 1. Layout

Each folder has one job and a small public surface. A change to one folder should not need a change in
another. A change to the shared files is a change to the contract, so it gets its own review.

| Folder                                                                    | Holds                                                                             |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `packages/core/src/types.ts`, `hash.ts`, `brand.ts`, `css.ts`, `index.ts` | Shared types, storage key helpers, the product name, style sheet helper           |
| `packages/core/src/strokes/`                                              | Outline, highlighter path, encode and decode, hit test                            |
| `packages/core/src/capture/`                                              | Pointer and touch routing, live canvas                                            |
| `packages/core/src/anchor/`                                               | Describe, resolve (the ladder), text search, text marks, page identity, live text |
| `packages/core/src/place/`                                                | Placement, scaling, docking, batching, observers                                  |
| `packages/core/src/render/`                                               | Layer, shadow root, SVG, theme mapping, badge, SVG and PNG export                 |
| `packages/core/src/ui/`                                                   | Floating bar, tray panel, menus                                                   |
| `packages/core/src/notes/`                                                | Grouping, lasso, history, move, split                                             |
| `packages/core/src/store/`                                                | Store over a KV, merge, patches, folder sync, archive, Markdown                   |
| `packages/core/src/app/`                                                  | `view.ts` and `tools.ts`: the controller that wires the folders together          |
| `packages/core/src/brief/`                                                | The ink brief for agents: gestures, intents, targets, pictures, text              |
| `packages/extension/`                                                     | Stub, loader, background, popup, options, PDF viewer page, adapters               |
| `packages/extension/src/background/register.ts`                           | Registers the viewer on hosts with ink; injects modules where asked               |
| `packages/extension/src/cloud/`                                           | Google Drive and OneDrive as a FolderIO, built alone as `cloud.js`                |
| `packages/extension/src/content/diag.ts`, `src/background/diag-relay.ts`  | Stroke records for the device check, in diagnostics builds only                   |
| `packages/embed/`                                                         | One script build of pageink-core with a pluggable store                           |
| `apple/`                                                                  | Xcode wrapper for Safari on Mac and iPad                                          |
| `testset/`                                                                | Page pairs, note generator, scorer, results                                       |
| `bench/`                                                                  | Load cost and latency harness                                                     |

Each pageink-core folder has an `index.ts` that exports exactly the names in section 3, typed with the
function types from `types.ts` (`export const describe: Describe = ...`). Extra exports are allowed.
A folder imports only from `../types`, `../hash`, its own files, npm packages already in
`package.json`, and the other folders named for it in section 3.

## 2. Rules

- TypeScript, strict. No `any` in exported signatures. No default exports in pageink-core.
- pageink-core uses no extension APIs (`chrome.*`, `browser.*`). It runs in any page.
- No network calls anywhere in `pageink-core`, `extension` or `embed`: no `fetch`, `XMLHttpRequest`,
  `WebSocket`, `EventSource`, `sendBeacon`, no remote `import()`, no remote fonts or images.
  Two exceptions, both in section 6: the PDF read, and `packages/extension/src/cloud/`, which is
  built on its own as `cloud.js` and talks only to the cloud the reader connected. Reading a file
  of the extension's own package is not a network call; the PDF viewer page does it for its data
  files only, from three folders (section 6, "PDF data files"). The PDF viewer page at the top of
  its tab, with no bytes for its PDF, may load in that tab the web address its own address names after
  `#src=`, and no other address (`e2e/netlog.ts`).
- Nothing is bundled into the product that is not MIT, BSD, ISC or Apache 2.0. Check the licence file
  before adding a dependency. Tools that only run during development may use other open source licences.
- Docs, comments and UI text: short plain sentences. No em dashes. Comments say why, not what.
- Tests sit next to the code. Pure logic: `*.test.ts` (node). Anything that needs a DOM or layout:
  `*.browser.test.ts` (real Chromium, WebKit and Firefox through Vitest browser mode). Pen and touch
  input go through `packages/core/src/capture/testkit.ts`, which is real CDP input in Chromium and the
  same events built by hand elsewhere. A test that needs the browser's own scrolling, selection or
  coalescing runs in Chromium only and says why. Extension flows: Playwright in `packages/extension/e2e/`.
- Only input the browser made counts (`isTrusted`). A page script can never write, erase, undo,
  place a note or press the bar. The stub, capture, the bar and the viewer take a `real` test seam;
  tests pass `fromTest` from the capture testkit, which accepts trusted events and the events the
  testkit built, and nothing a test builds the way a page script would. Products never set it.
- Commands, from the repo root. Use `corepack pnpm`, not a global pnpm.
  - `corepack pnpm --filter pageink-core exec vitest run src/<folder>` runs one folder's tests.
  - `corepack pnpm tc <folder> [<folder>]` typechecks and shows only those folders.
  - `corepack pnpm exec biome check --write <path>` formats and lints.
- A folder is tested alone, against fakes that implement the types.
- Every public function has a test. Every mechanism in DESIGN has a test that would fail if the
  mechanism were removed.
- Layout reads and writes are never interleaved in a loop. Read everything, then write everything.
- Nothing runs on scroll for normal pages. No timers that poll. No work on pages without ink beyond
  the stub.

## 3. Module APIs

Types are in `types.ts`. Coordinates called "document space" are CSS pixels from the document's top-left
(`clientX + scrollX`, `clientY + scrollY`). In a frame, it is that frame's document.

### strokes/  (imports: nothing)

```
outline: Outline              makeStroke: MakeStroke        rebaseStroke: RebaseStroke
encodePts: EncodePts          decodePts: DecodePts
strokeBBox: StrokeBBox        hitStroke: HitStroke
```
The pen outline has variable width from pressure. The highlighter is a flat wide band.
The pen outline is our own code. The highlighter band uses `perfect-freehand`.

### capture/  (imports: strokes)

```
createCapture: CreateCapture
```
Input rules are DESIGN 8. Listens on `window` in the capture phase. The layer never takes pointer events.
Draws the live stroke on a small canvas inside `host.mount` from raw samples, with coalesced and
predicted samples where the browser has them. Pen: always ink. Touch: ink only while `host.draw()` and
`host.fingerDraws()`, one finger draws, two fingers scroll and zoom. A finger that does not draw is
never held, so the browser scrolls and zooms natively. The first stylus touch is told to
`host.onStylus`, and `host.stylusKnown` keeps the pan guard down where stylus touches work.
Mouse: ink while `host.draw()` or while the modifier is held. A pen tap that does not move is left to
the page. A stroke that did move swallows the click that follows it. Palm touches are ignored while a
pen is down.

### anchor/  (imports: nothing)

```
createResolver: CreateResolver    describe: Describe    describeRange: DescribeRange
recognizeTextMark: RecognizeTextMark    pageIdentity: PageIdentityFn
liveStep    useLive    mask
```
`describe` and `resolve` are two halves of one mapping. For the same page state,
`resolve(describe(box).anchor).origin` equals `describe(box).origin`. Origins are in FORMAT "Units".
An element with the attribute `data-ink-media` is always anchored as `media`. This is how the PDF viewer
and host apps mark fixed surfaces. The resolver caches the document text until `invalidate()`.
`refresh(nodes)` brings it up to date after changes made in those nodes alone, block by block, once
the live text chunk has set `ctx.patch`; false means the caller calls `invalidate()`.
Resolving 200 notes on a 50,000 word page must fit in one frame budget after the first call.
`quick()` is step 1 of the ladder on a model of the anchor's own block. It builds no document text and
returns undefined when only the full ladder can decide. `prepare(ms)` builds the document text in slices,
`ready()` says when it is built, and `locate()` returns the element a path points at, unchecked.
`use(make)` wraps `resolve()` in a step (`ResolveStep`): the step gets the ladder as a function and
returns the final result. `make` receives the resolver's own `finish` and `blockFor`, so a chunk that
adds a step imports nothing from `resolve.ts` or `geom.ts`: the bundler would otherwise split the
viewer's shared code into a chunk of its own.
`live.ts` is that step for live text (FORMAT "Live text"), a chunk of its own. For a text or block
anchor it runs the ladder, then the quote with its numbers masked in the row whose words agree, then
the element the words were in. An anchor with `live` takes the masked numbers first. When the ladder
found the words by exact or approximate search in another row than the masked match, the masked
match wins when its surroundings agree better with numbers masked. Two rows that agree as well are a
guess, and a guess is null. The step keeps what it saw of each note while the
page is open. When the words under a placed note changed and a row with words round them is known, it
tells `onLive` once, with the anchor's live part. `useLive` stores that part as a note update.
Each `use` wraps the steps before it: the later step's ladder runs them.
`refs.ts` (`useRefs`; a chunk of its own that comes with the live text chunk, in the top page) places
a note by its references (`Anchor.refs`, FORMAT "References"): it adds a step round `resolve()` and
wraps `quick()`, so both give the place the first reference found gives, in the layout the note
was written in, when the anchor's own element is gone or is not the page's own. When `quick()` does
not decide and the anchor's element is there and the page's own, the full ladder runs. It wraps `ctx.boxed` to write references with new ink, and sets
`ctx.placed`, which the view calls after each pass, to renew references once per note and load,
once the page has loaded, and to give a note written over a box before the box chunk came its box
part. The view hands it the hash of words and the box chunk; with the box chunk it also sends a note
that only its references place, whose own part of the page is gone (`sectionGone`), to the tray.
In another layout than the one a note was written in (the window took another width), a note
whose box is not there (an ad the site leaves out at that width), or beside a box that is not in
its slot, is hidden and waits: not in the tray, no marker. It is back on the box when the box is,
as after turning back. Not there means its path finds nothing and only the stable element round
it places the note. In the layout it was written in, a box gone with its section still sends it
to the tray. After a width change no placed note lies mostly past the page's sides (its scroll
width): the placer moves it in (placer `pass`, the pose of a note that is not docked). A note that
only reaches over a side, as a ring round content by the side, stays with that content.
It keeps the boxes that stay on the screen and hold a frame or a video, with their last rect on the
screen: a stroke written while such a box is empty for a moment (its ad being put in again) is that
box's when the box held at least half of it and has been empty for no more than 1.2 s (ANCHORING,
"A box empty for a moment"). Never a box of ours, and never when an app's frame in the page's flow is
under the middle of the ink.
For a note on fixed or sticky content it adds `Resolved.part`: an `InkPart` it builds in the layer
through `Layer.part` (the layer from `ctx.layer`), a surface fixed to the screen edge the bar is
pinned to or one sticky as the element is, which the browser keeps with the bar while the page
scrolls (ANCHORING 8, "Bars that stay"). The placer draws such a note in it with no write while the
page scrolls, and reads it again once a scroll stops.
In `ctx.placed` it also gives a note saved before references, on a box that floats now and saved
away from that box's slot, the references new ink would get on that box, when boxes that stay on
the screen hold half of its ink there (ANCHORING 8, "Notes saved before references"). A note on a
box that floats is placed by that box, found by its path or where its screen edge puts it, and the
screen is read through `visualViewport`, so a pinched page keeps the right edge (ANCHORING 8,
"Players that float").
`box.ts` (`pageink-core/anchor/box`: `boxed`, `boxStep`, `useBox`, `frameBoxOf`, `frameAt`; not
exported from the folder's index, so it stays a chunk of its own) is the step for embedded boxes
(FORMAT "Boxes"), a chunk of its own that comes with the live
text chunk, and goes round the live text step. A box from outside the page (a frame, a video, a canvas,
an embed, an object) is found by its box alone; a picture after its own ladder, and the box decides when
the ladder found it only by the text round it and the text right round its box disagrees. In the top
page (`useBox` without a frame), a note an earlier version wrote inside a frame goes only to its frame
element (`Anchor.frame.box`) and never through the ladder: its words are the frame's. `useBox` also sets
`ctx.boxed`, the describe half: the tools pass every new anchor through it, and ink mostly over a box is
tied to it. Two candidates that agree as well are a guess, and a guess is null. The ink scales only with
a box of the same shape (within 4%), as with the page's width, a turn or a zoom. A box of another shape
or size, as a slot that serves another ad, keeps the ink at its own size and place, measured from the
nearest level that kept its width: the box, a wrapper or the stable ancestor above them. In another
layout, a box that grew or shrank evenly places its note at its new scale before the stable ancestor
does, and a note on a box in its slot is not shown while that box floats. A box of no
size, or gone while its slot is there, leaves the note shown where it was: a note never goes and comes
back while ads are swapped. The quick path rung leaves notes on boxes to this step. `frameBoxOf` and
`frameAt` remain for notes written before.

### render/  (imports: nothing)

```
createLayer: CreateLayer    svgToPng: SvgToPng
```
One host element `<ink-layer>` appended to `<html>`, closed shadow root, `pointer-events: none`,
no box (`display: contents`). The surfaces inside it are positioned from the document and carry the
highest z-index, so the highlighter can blend with the page under it. The host must stay without a box:
with one, WebKit can give it a layer of its own when a pinned or moving part of the page lies under its
corner, paint the highlighter into that layer, and the highlight then covers the words (a test reads
the screen for this, `shown()` in `src/testkit.ts`). `customElements` is not available to content
scripts, so the host is a plain unknown element. The highlighter blends so text stays readable. The
layer prints with the page. Colours are CSS variables switched by theme. `auto` reads the page background.
Styles are constructed style sheets adopted on the shadow root, and dynamic values are set through the
CSSOM, so the layer works on pages and extension pages with a strict `style-src`.

### place/  (imports: render types only; the resolver and layer are passed in)

```
createPlacer: CreatePlacer
```
DESIGN 5 promise 2 and 7.4. Text marks are drawn from `resolved.range.getClientRects()`.
Re-placement triggers are listed in DESIGN 7.4. Notes with no anchor are reported through
`unplaced()` and retried when the page changes.
A pass runs from a resize observation right after the browser's layout, never from a forced layout.
Its read budget holds back only notes not drawn yet. A drawn note is read whatever the clock says, or,
when its element only moved, moved with it and read in full in a later pass, so the first frame
painted with a new layout has every drawn note in place.
After changes to content alone, the full pass resolves only the notes they can concern and brings the
document text up to date with `refresh()`; a change that may move or hide content anywhere resolves
every note (ANCHORING 5, "What a change costs").
Until the document text is built, notes near the screen use the resolver's `quick()`; the others, and
any note `quick()` cannot decide, wait for the text, built in idle slices. `waiting()` counts them.
Once the text is ready, every quick placement is checked with `resolve()`.
A margin note leaves the place it was written in only when it would reach past a side of the page, or
when the layout is another one than it was written in and more than a fifth of its ink would lie on
text, media or controls. The ink is measured along the strokes. The box around it only says when to measure.
Each note is cut to the box its anchor's clipping ancestors leave (`Resolved.clips`, `NotePose.clip`).
A note whose content is closed, hidden or transparent is hidden with it: it is listed by `hidden()`,
never by `unplaced()`, and returns when the content shows. It counts as hidden only while
`resolver.hidden()` finds its element still holding the quote; otherwise it is unplaced.

### ui/  (imports: nothing)

```
createUi: CreateUi
```
Plain DOM inside `host.mount`. No framework. Works with pen, touch, mouse and keyboard.
Touch targets are at least 44 px on coarse pointers.
The bar's tools are the pen, the pointer, the highlighter, the eraser and the lasso. The pen, the
highlighter and the eraser, pressed again while pressed (the P, H and E keys only pick a tool), open
that tool's options in a small dialog beside the bar (`ui/opts.ts`, a chunk loaded the first time).
The pen's options set its colour with `cmd.setColor(color, 0)` and its width with `cmd.setWidth`;
the highlighter's the same with slot 2; the eraser's call `cmd.setEraser`. The pointer has none. The
pen's swatch is one colour: what the pen draws on the top page's theme. Tapping the finger button
changes nothing on the bar but that button. The dialog
shows what `state().inks`, `width`, `eraserMode` and `eraserSize` say. It closes on Escape (focus goes
back to its button), on another press on its button, on a press outside it, when the menu or the tray
opens and when the tool changes, and the bar does not hide while it is open. `Ui.dismiss()` closes it
too: the tools call it as a stroke begins, because capture stops that press and the bar never sees
it. It does nothing when no dialog is open. The bar hides after `barHideMs` and returns on `wake()`.
The bar is fixed to one edge by style rules alone, so it stays on screen through rotation and
resize. The grip moves it to another edge, and a drag is held inside the screen. The one node
outside `host.mount` is `.iu-room` (`room.ts`), an empty box beside the mount in the same shadow
root. While the bar is shown at the bottom edge it sits below the page's content and lets the
page scroll on by the height the bar covers (DESIGN 8). It is fitted from resize and
intersection observers, never on scroll, and it changes no box or style of the page.

### notes/  (imports: strokes)

```
pickNote: PickNote    lassoSelect: LassoSelect    createHistory: CreateHistory
moveNote: MoveNote    splitNote: SplitNote
```

### store/  (imports: nothing)

```
createStore: CreateStore    emptyRecord: EmptyRecord    merge: Merge    applyPatch: ApplyPatch
syncFolder: SyncFolder      exportArchive: ExportArchive    importArchive: ImportArchive
LockedError    isLocked(e)    recordText(rec)
toMarkdown: ToMarkdown      memoryKV(): KV    memoryFolder(): FolderIO
acceptRecord(raw, id)       cleanRecord(raw)    cleanConfig(raw)    safeParse(text)    withLeft(rec, from?)
storeOver(kv, opts)         viewStore(kv, opts)    BadRecordError
erasePatch(rec, only?)      erasePage(store, key, only?)    moveNotes(store, fromKey, to)
showsInk(note)              laterId(id, t)    rootOf(id)    canon(v)    sameRecord(a, b)
isRecord(v)                 indexTargets(rec)    fileName(key)    DEFAULT_CONFIG    LIMITS    ARCHIVE_LIMITS
```
`memoryKV` and `memoryFolder` are in-memory fakes for tests everywhere.
Merge, slots and the checks on stored data are in FORMAT. The store reads each record slot
through `cleanRecord` and checks that the record belongs to the page (FORMAT "Storage keys").
`acceptRecord` is the one way code outside the store takes a raw record read from storage: it
returns the clean copy when the record belongs to that identity, and null otherwise.
`cleanRecord` gives the clean record, `problem` when the value cannot be read as a record at all
(with `newer` for a record from a newer version of the format), `dropped` for each note or
tombstone it left out, and `fixed` for each part of a note it left out or read another way with the
note kept (FORMAT "Reading stored data"). `withLeft(rec, from)` adds back, as they were stored, the
notes and tombstones `cleanRecord` left out of `from`; the store's writes and the archive export use
it, so nothing it cannot read is lost. Each save writes the record the check gives back, so what is
stored always passes the check whole. `BadRecordError` is thrown only when a save would write over
a record from a newer version; the viewer then shows "Not saved: this page has ink from a newer
version. Update the extension to save here." A slot holding a value that is no record at all is
passed over and kept, and the page saves in the next free slot.
`viewStore` is the store without `get`, `remove`, `list` and `idle`, which only the library, the
background and tests use; the viewer takes it so its code stays small. `storeOver` and `createStore`
have them all.
`erasePatch` is the change behind Clear page and the library's Delete: a tombstone for every note
and stroke, with `only` to pick the notes. Clear page takes every note of the page: those over its
frames, those written inside them by an earlier version and those in the tray.
A folder's `read` throws `LockedError` for a file sealed with a password lock the device does not
hold. `syncFolder` lists such files in `SyncReport.locked`, not in `errors`, and writes nothing for
their pages. `opts.since` leaves out pages that exist only in the store and last changed before
that time (a switch to a new place copies nothing old by itself).
`showsInk` is false for an ink note with no strokes, which the merge rule can leave: such a note is
not placed, counted, listed, exported or moved.
`Store.setConfig(patch)` stores only the fields it is given, so defaults stay out of storage and a
later default still applies. A field set to undefined is removed. `config()` fills in defaults.

### brief/  (imports: strokes, notes, anchor, render)

```
classifyNote: ClassifyNote    groupIntents: GroupIntents    findTargets: FindTargets
buildBrief: BuildBrief        briefImages: BriefImages      briefText: BriefText
BRIEF_FORMAT    BRIEF_INSTRUCTIONS    BRIEF_INSTRUCTIONS_CLIPBOARD    GESTURE_KINDS    viewOf
```
Types are in `brief/types.ts`, not in `types.ts`, and the folder's `index.ts` exports them too.
`classifyNote` and `groupIntents` are pure and run in node. `findTargets` and `buildBrief` read
layout once and write nothing. This folder is a chunk of its own: the tools load it the first time
"Copy for agent" needs it, and the agent link asks for the same chunk. The view chunk never imports it.
Section 7 says what a brief holds.

### app/  (imports: every folder)

```
view.ts:   createViewer: CreateViewer
tools.ts:  attachTools: AttachTools
```
`view.ts` must not import `capture`, `ui`, `notes`, or the describe half of `anchor` statically.
They arrive with `tools.ts` through a dynamic import. This split is the lazy loading of DESIGN 5.
`anchor/live.ts`, `anchor/box.ts`, `anchor/refs.ts`, `anchor/fuzzy.ts` (the approximate search, which
the resolver takes through `useFuzzy`) and `anchor/inframe.ts` (`useInFrame`: notes on the words of a
frame the top page can read) and `anchor/framed.ts` (`useFramed`: ink over a frame in the colours
under it, and notes on a frame's content, from what PageInk in the frame says) arrive the same way,
together, the first time notes
are missing after a pass, when a note on the page is not on words or has `live`, `refs` or `frame`, or
when the tools load (so the words under a note just written are watched, and new ink gets its
references). When a shown note needs them, the first pass waits for them, so every note of the page
is placed in one first pass; a page whose notes are all on words waits for nothing. The viewer adds
their steps to the resolver and places every note again. When the first pass leaves a note not found
before they are in, the layer keeps that pass's ink hidden (`Layer.hold`) until the pass after them,
so the page's notes show in one paint. It does the same while notes near the screen wait for the next
frame because the pass's budget ran out (`Placer.near`). `app/off.ts`, the viewer of a site where ink is off, arrives only there.

A viewer with `guest` (ViewerOptions) is the viewer of a subframe. It shows no note and no control: no
bar, tip, tray, badge, marker or handle. It never turns Draw on from `drawOn`, saves no settings and
writes nothing. Its tools take the pen through the commands (`setDraw`, `setTool`, `setColor`,
`setTouchDraw`) and call `onWake` for a pen or a stroke. Each gesture, ink, the eraser or the lasso,
goes to `HostHooks.onGesture` in the frame's screen space (`clientX`, `clientY` of each sample, so a
page that scrolls under the pen plays no part); the ink stays drawn in the frame until
the promise settles. In the top page, `gesture` (InkCommands) makes the same gesture on the page,
given in the top document's space: ink over a frame is a note of the page, held by the frame's box,
and an undo step in the order of all changes. `onTools` hands a host the commands once the tools are
in. In the top document, a note an earlier version wrote inside a frame is placed over its frame when
it has `frame.box`, once the box chunk is in; others wait in the tray.

A lasso selection is moved in the top document only. The layer draws a grab area round each selected
note's outline, 16 CSS px wider on every side for a fingertip (`layer.ts`, `.grab`). A press of the
pen, a finger or the mouse inside it holds the selection (`tools.ts`, told by where the press is, so
also over a frame or a bar the press went to): capture takes it as the layer's own (`CaptureHost.isUi`
with the event) and draws nothing. While it is held the selected ink, and its outline, are drawn in
every animation frame at the pointer's travel since the press, also while the page scrolls; on the
lift it is saved once, anchored again by what is under it there, as one undo step. A press that does
not move, a pointercancel, Escape or a second finger put it back and save nothing. A press outside
the grab area starts a new lasso. When a move starts, the framed chunk asks each frame that has said
nothing yet to say what it shows (`AnchorContext.frames`, through `HostHooks.onFrames`), so ink
dropped on a frame's content is tied to that content (`box.s`) as new ink written there is.

The tools' choices, in `types.ts`:

- `InkCommands.setTool(tool)` picks a tool, with the colour that tool last had in this page session.
  The pen and the highlighter each remember their own. A page starts with the pen's colour and the
  highlighter's (`InkConfig.inks`). `pointer` shows a red dot and a trail that fades
  (`capture/pointer.ts`, a chunk loaded at its first use); its gestures write, keep and send
  nothing, in the top page or a frame.
- `InkCommands.setColor(color, slot?)` sets the colour of the tool in use. A colour of the other
  family changes the tool: a `hi-*` colour picks the highlighter, and any other colour picks the pen.
  With `slot` (0 the pen, 2 the highlighter) that tool keeps the colour, saved in `inks` for every
  site. Slot 1, the second pen button of 0.2.3 and before, is the pen's. A slot that does not fit
  the colour's family is ignored.
- `InkCommands.setWidth(tool, w)` sets the width of the pen or the highlighter. It saves `penW` or
  `hiW` for every site and updates the state. A width out of range (0.1 to 100 for the pen and 0.1
  to 200 for the highlighter, as the settings check) or a tool with no width is ignored. It never
  throws.
- `InkCommands.setEraser({ mode?, size? })` sets what the eraser takes and its radius. `mode` is
  `whole` (the default) or `partial`; `size` is the radius in CSS px, 2 to 64 (default 8; the bar
  offers 4, 8, 14, 22 and 32). It saves `eraserMode` and `eraserR` for every site. A mode that is
  not one of the two is ignored, and so is a size out of range or not a number. It never throws.
  The embed handle's `width(tool, w)` and `eraser({ mode, size })` call these two.
- `InkState.inks`, `width` (the tool in use; the pen's for the eraser and the lasso), `eraserMode`
  and `eraserSize` are there once the tools are in.

The eraser is a chunk of its own (`app/eraser.ts` with `app/cut.ts` and `strokes/erase.ts`), loaded
when it is picked or at its first stroke; a pass that began before it was in erases along all its
samples once it is. In `whole` mode every stroke within its reach goes entire, as one change
`{ del }`. In `partial` mode it cuts. The eraser's circle is swept from each sample to the next, so a
fast move takes the same ink as a slow one. The line of a stroke is cut where it comes within the
radius and the ink's reach at that point's pressure (half the width for the highlighter), between
two samples as the geometry puts it: the round end of each piece then touches the circle's edge.
The rest is kept as new strokes in the same note, with the stroke's look and time, however short,
drawn with no taper where they were cut. A text mark goes whole. One pass
is one change, `{ addStrokes, del }`, drawn at once with the notes' poses, so one undo and one redo
take it back and forth. While it moves, each cut stroke is hidden (`Layer.setHidden`) and copies of
its path with the pieces' outlines stand in its place. The radius is the one in the settings at the
pen-down. A pen's eraser end (button 5), or its barrel button (button 2) held with the tip down,
uses the same mode and size, and the ring drawn while erasing has the same radius (`LiveStyle.r`).
The barrel button pressed with the tip off the page swaps the pen and the eraser
(`CaptureHost.onBarrel`). In a frame the press goes up to the bar in the top page as a gesture with
no samples (`InkCommands.gesture`). The bar swaps the tool there and sends it to every frame, so the
bar and the frames show the same tool. Apple Pencil's double tap and squeeze reach no web page in Safari.

Wet ink is the stroke it becomes: the live canvas fills the same outline (`strokes/outline.ts`,
with no end taper) in the same colour at full strength, and the highlighter's mixes with the page
as the drawn one does. A frame's viewer takes the widths and the eraser's choices from the stored
settings as the top page's bar saves them. In an app frame the live canvas covers the frame's whole
screen, so while the pen is down wet ink shows over the app's sticky and fixed bars too. Once the
pen lifts, ink on the content passes under them. Whether ink belongs to the content or to a bar is
only known at the lift, by where most of the stroke is, so the live canvas is not cut while the
stroke is drawn (`e2e/app-frame.spec.ts`, kept as a known failure).

## 4. Storage and loading

- Keys and the index are in FORMAT "Storage keys".
- The stub is the only code on every page. It reads `idx:<hash of host>` and `cfg` in one
  `storage.local.get`. It adds window listeners in the capture phase for `pointerdown`, `pointermove`,
  `pointerup`, `pointercancel`, `click` and `dragstart`. They are added at document start so a page that
  stops events at the window cannot hide the pen from the ink. Pointer listeners cannot delay scrolling,
  and with no ink and no tools each call returns at once. Events a page script made are ignored. While
  the tools load after a pen-down, the stub cancels `dragstart`: a stroke that began on a picture or a
  link, as most ads are, would drag it, and the browser would then keep the rest of the stroke and its
  lift from the page. The first stroke over such an ad would be lost. It cancels it only while a
  pointer that writes is held and the tools are on their way; a mouse, a finger, Draw turning on with
  no stroke, and a load that failed drag as the page means. A failed load lets go of every event it
  held.
  A host in `cfg.off` gets nothing more. In the browser's own PDF viewer the stub stops and starts the
  PDF chunk. When `penReady` is on and the pen does not need the toggle, the stub also cancels stylus
  touches (`touchType` `stylus`) until the tools load, so a Pencil does not scroll or start Scribble.
  In a subframe whose bar pen has Draw on and `touchDraw` `finger`, it cancels finger touches too
  until that frame's tools load, so a finger's first stroke over an ad is not taken by a scroll.
  If the host has an index entry, the stub starts the viewer with the record the index maps the page
  address to. If the host is in `cfg.drawOn` (and `rememberDraw` is not off), it starts the viewer,
  which turns draw mode back on. On a phone or a tablet (`ViewerOptions.touchFirst`; by default a
  coarse main pointer, or an iPhone, iPad or Android platform whatever pointer is attached) with
  `touchDraw` `finger`, where one finger would write, the viewer leaves draw mode off and the bar
  offers it, so one finger still scrolls. Where fingers scroll, or on a computer, a laptop with a
  touch screen among them, draw mode comes back on. The stub reads settings raw, so a field of the wrong type counts as
  absent. The loader hands the record it read to the viewer only as the clean copy `acceptRecord`
  returns for this page; anything else is left out and read again through the store. The viewer's
  first reads of the settings, the site index and the record are answered from what the stub and the
  boot script read. The viewer waits for no write before it places the first notes: when the settings
  hold no device id yet, the store makes one, uses it at once and stores it after the reads in its
  queue (`readConfig` in `store.ts`). Pointer events seen before the tools load are buffered and handed
  to `viewer.adopt()`.
- How the code gets into the page (`build/content.ts`, `src/background/register.ts`). The viewer
  (`content/loader.js`), the tools (`content/tools.js`), the ink brief (`content/brief.js`) and the PDF
  chunk (`content/pdf.js`) are plain scripts. Each stores its exports on `globalThis.__ink` in the
  content script world, which pages cannot see, and the tools take the viewer's shared modules from
  there. The brief takes shared modules from the viewer and the tools. No content script is web
  accessible; the only web accessible file is `pdf.html`, at a per-session address in Chromium.
  - Hosts with ink: the background keeps one registered content script, `content/boot.js` then
    `content/loader.js`, at `document_start`, top frame only, matching exactly the hosts that have an
    index entry and are not in `cfg.off`. It follows `idx:` changes and `cfg.off`, and registers again
    after an install or update. `boot.js` runs first and on its own (it holds only the page identity
    and the storage keys), so its read is on its way while `loader.js` is compiled. The chunks the
    first pass waits for when a stored note needs them (`live`, `box`, `refs`, `fuzzy`, `inframe`) come
    after `loader.js` in the same script, so that pass never waits for an inject. It starts one read
    of every key the viewer's first load needs:
    the site index of each host the page can be on (a Wikipedia article is on its desktop and mobile
    hosts), the record slot this address maps to, and `cfg`. Keys storage does not hold count as
    read and empty. The stub uses that read when the index points at the same slot, and the loader
    hands all of it to the viewer, so the viewer starts after one storage trip.
  - Everywhere else: when the stub needs a module it is missing (a pen touch, the draw toggle, a frame
    woken by its top page, a PDF), it sends `{ ink: 'inject', files }` and the background injects
    those files into that frame and document with `scripting.executeScript`. A pen touch asks for the
    viewer and the tools in one request. The viewer asks for the tools through `globalThis.__ink.need`,
    and the tools ask for the brief the same way the first time "Copy for agent" needs it.
  - Safari does the same (Safari 17 or later; 4.2), the PDF chunk included: the stub runs in
    Safari's own PDF view and hands it to the bundled viewer. Two differences. The viewer page takes
    the tab's place instead of a frame on the PDF address, since on the iPad simulator a finger's
    moves never reached the extension's frame, only its taps: the PDF chunk sends the bytes as base64
    to the background (`pdfKeep`, kept per tab while the background runs) and replaces the address
    with `pdf.html#src=<address>`, which asks for them (`pdfTake`, only from the top frame of that
    tab), and loads the PDF address again when they are gone. Both ways the base64 goes in parts of
    at most 8 MiB characters (`part` of `parts`, in order, part 0 first; the viewer takes a PDF only
    once every part is kept), since one message of a 60 MB PDF never reached the viewer. The address bar then shows the
    viewer's address, so the viewer's bar shows the PDF's own address as a link, to read, open and
    copy. Notes stay keyed by the PDF's address, the one after `#src=`, so ink written in Chrome's
    frame or here is the same record. And Safari
    stops its background often, so the stub
    sends a lost inject request once more, and each start of the background registers the viewer
    again if Safari lost the registration. A scripting option a browser refuses
    (`persistAcrossSessions`, `injectImmediately`) is dropped and the call made again without it.
    No build bundles the viewer or the tools into the stub.
- Build modes. Only the release build ships; the others go to their own folders under `.output`.
  - Release (`wxt build`, `wxt zip`): no performance marks, no diagnostics, no test hooks.
  - Bench (`wxt build --mode bench`, `.output/<target>-mv3-bench`): the release code plus performance
    marks (`ink:stub-start`, `ink:stub`, `ink:boot`, `ink:inject`, `ink:view-start`, `ink:first-ink`,
    `ink:placed`, `ink:pen-first-pixel`). The bench, the timing end-to-end tests and the iPad
    simulator tests use it, because they read the marks.
  - Diagnostics (`INK_DIAG_ORIGIN=http://<this Mac>:<port>`, Safari only, `.output/diag`): capture
    reports each gesture through a probe for the device check in `apple/device`, to that one origin
    only. Strokes in the PDF viewer reach the check page through the background. The top page's
    viewer also logs what placed each note after each pass (`HostHooks.onPass`, which also says when the
    first paint holds a pass back,
    `content/diag-place.ts`): the rung (words, live text, box, media, screen), the box and why the
    ink has its size, or that the note is hidden, waiting, in the tray or gone, each time that
    changes, with a number for the load. The line at the top of the page shows the latest, and the
    check page gets the log with the gesture records (`diag:place`). The switch is a
    compile-time constant, so other builds carry none of the code; store zips, `INK_RELEASE=1` and the
    app's Release configuration refuse such a build, and a test checks the shipped builds.
  - Test (`INK_CLOUD_FAKE=1`, `.output/test-<target>-mv3`): talks to local fakes of the clouds, for the
    cloud browser tests. It cannot be zipped.
  - The no-network test scans the release, bench and diagnostics builds with the same allow-list. A
    diagnostics build may also name its one check page origin, as the target of `postMessage`.
- A private window: the viewer keeps ink in memory only, never saved or synced, unless the reader
  chose `privateKeep`. Ink already stored still shows.
- The view chunk computes the page identity, looks up the record through the index, and renders.
- Saves are read, merge, write. A second tab or a frame on the same page never overwrites.
- Frames: the stub runs in every frame, blank ones a script fills, inline (`srcdoc`), blob and data
  frames included (`match_about_blank`, `match_origin_as_fallback`). Measured in Mobile Safari on
  the iPad simulator with All Websites on Allow (`apple/sim` phase N): it runs in a frame of another
  site sandboxed with scripts only (an opaque origin), sandboxed with its own origin, not sandboxed,
  in inline, blob and written inner frames of such a frame, and in one made 2 s after load; the
  first finger stroke over each of three of them is drawn and kept, and a note on the app's content
  is where the app scrolled it, 0 pt off. A frame on a site the reader did not allow is still left
  to the cover (below). A script that rewrites a blank
  frame with `document.open()` takes its window listeners off; the stub puts them back when the
  frame's nodes are replaced. A subframe's stub does no storage read and loads nothing until a pen
  touches down there, or, while Draw is on, any pointer. Then it loads the viewer and the tools with
  the gesture kept for them, and with the bar's pen as it last heard it.
- Ink over a frame belongs to the page. A frame's viewer is a guest: it shows nothing and writes
  nothing. Each gesture goes to the top frame's bar (`{ k: 'ink', g, p }`), with its samples on the
  frame's screen and the frame's place among its parent's frames from the top down. The top frame
  adds where that frame starts on its screen (its own frame element; for an embed, which does not
  name its window, and deeper, each page on the way through the background, `{ ink: 'offset', p }`)
  and makes the gesture on the page. Frames are listed in the order they were made in, so an embed
  is the one that shows the frame's address, or the page's only embed. So the note is
  the page's, on the frame's box: it comes back on every load whichever ad the frame shows, never on
  another page that shows the same ad, and Undo, Clear page, the tray, the counts, export and the
  library cover it. The frame keeps the ink drawn and sends again, in order, until the top frame has
  it, so a first stroke made before the top frame loaded its tools is never lost. A frame reads no
  record of its own address, so a note an earlier version kept under a frame's address never shows
  in a frame; the library lists it, where it can be deleted.
- What a frame shows (`anchor/framed.ts`, the framed chunk, FORMAT "Boxes" `s` and `th`). Each
  gesture a frame hands on carries what the frame shows (`Gesture.c`, `FrameContent`,
  `content/here.ts`): its place from the top page down, its document's scroll, its theme as its own
  PageInk reads it (the first opaque background under the middle of the stroke, from the top, else
  the document's theme: an app that follows a dark system but shows its content on a white box is
  light there), and and whether its document can scroll (larger than its frame, with a viewport that
  does not hide what overflows, or scrolled). The top frame's viewer hands it to the
  framed chunk (`HostHooks.onFrames`) before the gesture is made on the page, and the chunk writes
  on the note the theme under the ink (`box.th`) and, for a document that can scroll, where that
  document is and its scroll (`box.s`), when at least half the ink is over the frame: a note that
  reaches from the page onto a frame stays with the page and is never cut to it. Over a frame PageInk is not in, the frame element's own
  background gives the theme when it paints one; with none, the page's theme stands.
  - One theme per note, by vote. The chunk takes the same 49 points of the ink's box as the owner
    rule. Each point votes with what is painted under it: over the frame, the theme the frame said
    (else its element's own background); elsewhere the first opaque background, else the page's
    theme. The larger share wins and a tie goes to the page's theme, as in 0.2.3. A loop that starts
    on a dark player and runs mostly over a white page is dark ink and stays seen; a stroke all over
    the dark player is light ink. A note with no point over the frame's own colours keeps the page's
    theme, as before. On a touch screen a stroke stays with the document it began in, so a loop
    from the frame is one gesture and all of it votes. In Chrome a pen or a mouse that crosses into
    the page makes a second part, which joins the note and keeps the theme the first part got.
- Older versions and app frame notes: 0.2.3 reads a note on a frame's content (`box.s`, `box.th`,
  and `box.s.r`) as a note on the frame's box, in the page's colours. A 0.2.3 device that saves the
  page drops `s` and `th` from the note, which then draws on the frame's box in later versions too
  (checked against 0.2.3's own store code, `store/frame-records.test.ts`). This build reads every
  note an older one wrote; a reference that fails the store's check is left out alone, and the
  note stays on the frame's content.
  - Colours: ink over content of the other theme is drawn in a part of the layer with that theme's
    colours, and the highlighter blends as it does on a page of that theme (multiply on light,
    screen on dark). A dark shell over a light app draws dark ink on the app. The live stroke in a
    frame is drawn by the frame's own layer, in the theme painted at the frame's middle when its
    viewer starts, so it is the colour the note keeps. The bar's pen and highlighter swatches show one
    solid colour each, the one the pen draws on the top page, whatever the frames show.
  - Content: a note with `box.s` is on the frame's content. It is drawn in a part of the layer of its
    own, one per frame document: a box at the frame's content box that cuts what it holds, with a
    surface in it that the document's scroll moves. The top frame asks the background
    (`{ ink: 'watch', w }`, the places of those frames), which puts `content/watch.js` into every
    frame of the tab it can script and calls it with those places; each frame at one of them sends
    `{ ink: 'fc', c }` now and each time its document scrolls, relayed to the top frame. A scroll
    moves the surface as soon as the word comes, with no pass; a pass 150 ms after the last places
    the notes again for the tools. Measured in Chromium with the app scrolling 6 px in each of its
    animation frames: the note is 2 frames behind the content while it scrolls (12 px), and exact
    once it stops. The word goes through the background, which costs those frames. When the page's
    layout changes the frame's size, its parts move right after the browser's layout, in the frame
    of the change. An area of the page that scrolls the frame moves the parts at once too. A pass
    places the note from the frame's box, never by the page's parts round it. The quick rung leaves
    such a note to the full ladder, so a drawn one stays where its part puts it.
  - Drawn by the frame (`content/held.ts`): where `content/watch.js` runs in the frame, the top frame
    also gives it the ink of its notes on that frame's content (`Held`, `HostHooks.onHold`, with
    `{ ink: 'watch', w, d }`): paths, colours of the note's theme and places in the frame
    document's space. The frame draws them in two boxes of its own at the start of its document
    (the highlighter's under the pen's, z-index at the top, no pointer events, closed shadow roots,
    rules set one by one so a policy on inline styles does not stop them), so the browser moves the
    ink with the content in every frame of a scroll or a fling. It says the version it shows in each
    `fc` word (`FrameContent.h`); the top frame then hides its own drawing of those notes and keeps
    placing them for the tools, and shows it again whenever the frame shows another version or
    none, so each note is drawn once. Each change of the drawing (a new stroke, the eraser, a move)
    goes to the frame in the next animation frame, with a newer version; a frame takes only a newer
    one. While a note is selected the top frame draws it and the frame holds nothing (it is still told what each note is on, so it goes on finding them), so a lasso
    move is never shown twice; for the two frames a change takes to reach the frame, the old and the
    new drawing may both show. The boxes go back when the app removes them or a script writes a new
    document. The viewer that stops (ink off) gives the frame nothing to hold. Ink on the frame's
    content passes under the app's own bars (see the next item). Export, Markdown and print take the notes from the top frame as before. Measured in each
    animation frame in Chromium (the extension, the real shape, `e2e/app-frame.spec.ts`): 0 px
    from its row in a scripted scroll of 240 px and in a touch fling of 1,214 px; and in Chromium,
    WebKit and Firefox (`src/content/held.browser.test.ts`): 0 px in a scripted and a smooth scroll
    of 1,500 px. A frame PageInk cannot script keeps the path above, through the background.
  - The app's own bars (`content/held.ts`). Ink on the app's content passes under the app's
    sticky and fixed bars, as the content does, in every frame of a scroll. A bar is a sticky or
    fixed box at most half the screen high with an opaque background (a colour at least half
    opaque, or an image), found where it shows along the top and bottom edges of the screen (and
    of an element that scrolls): what a point 1 px inside the edge is in, at five places across,
    and then what is right next to each bar found. A resize or the end of a transition or
    animation marks the scan dirty and asks for a read in the next animation frame. Scroll
    events ask for a read after 150 ms without another scroll event. The cut follows the opaque
    part of the bar. A narrow composer at the bottom hides only the ink under it.
    - On the document, two ways, chosen per frame and again on each change the frame follows
      (nodes, a class or a style, a resize, completed CSS motion, note placement or the end of
      scrolling), with no script per frame on either:
      - First, by the browser's own stacking (the native way). The ink stays in the document's
        flow, which the browser scrolls. Each bar's level is the z-index of the outermost stacking
        context it is in (0 for none), read as it is now. The ink's boxes go just under the lowest
        bar: at that level less 1, after the app's content in the tree; or, when the lowest bar is
        at level 0 (a sticky header with no z-index), at level 0 before the app's content (between
        `head` and `body`), where every positioned box of the app is painted over it by the order
        of the tree and the content that is not positioned under it. The app's styles are not
        touched. Taken only while no box of the app's content is painted at the bars' lowest level
        or above where the notes are: a box that forms a stacking context or is positioned, in no
        other stacking context, not itself fixed or sticky, whose box meets a note's. Such a box
        would hide the ink, so the frame takes the clip way instead. The overlap check and
        `Holder.where` use the ink host's current origin. A note revealed or moved by
        `Holder.at` is checked again in the next animation frame.
      - Else, while the app shows bars and scroll timelines run (the clip way, as built before):
        the ink's boxes are at the top level, the ink is in a box fixed to the screen whose clip
        path cuts the bars out, and a scroll timeline of the document (`ScrollTimeline`, made once,
        a range in px so it moves 1 px per px whatever the page's height) moves the ink in it as
        the content. Until the move runs, the ink's box is put where the move would put it, so a
        switch between the ways moves no ink and hides none. The bars are read, and the way
        switched, only in an animation frame, after the browser has moved that frame's scroll: in
        Chromium the move runs only from the frame after the one it is made for, so a switch made
        between two frames (a read that waited, a new drawing from the top page) left the ink
        one frame's scroll off its row while the scroll went on (98 px once in a smooth scroll).
        A read that is already in a frame (after a resize, or again after the ink's boxes moved)
        is made at once, so it waits no extra frame.
      - With no bars, the ink stays in the document at the top level, as before.
      - Boxes of the app in the top layer (a modal dialog, a popover) are over the ink on both ways,
        as over everything. A box fixed to the screen that is not a bar (a panel, a toast) is over
        the ink on the native way when its level is above the ink's, as over the content; on the
        clip way the ink is over it, as before. An absolutely placed box of the app over the notes
        at the bars' level or above (a dialog made of a box with a z-index) makes the frame take
        the clip way, the ink over it.
      - Limit of the clip way in WebKit and Firefox (WEBKIT_CLIP): the engine can move the scroll
        in a frame before the timeline that follows it, so during a fling some frames show the
        ink or the cut a frame behind the content: ink over part of a bar, ink just under it cut,
        or the ink a few px off its row. The native way has no such frame. Measured (screencast
        frames of three flings down past a header that sticks after 300 px and back, a blue stroke
        on each of 13 marked rows read against its mark): native way, no frame with ink over the
        header, none hidden, no stroke more than 1 px off, in each engine; clip way, none in
        Chromium, and in WebKit and Firefox a few frames (Firefox, two runs: a stroke 2 px and
        6 px off its mark in one frame of about 71). Mobile Safari in the simulator (phase N test07, the clip way): 0 pt over the
        header at rest, no screenshot of the flings with the note more than 1.5 pt off its mark.
        Tried for this limit, and not kept:
        - The same boxes promoted to layers of their own (`will-change`): no change.
        - The ink left in the flow, the cut moved by boxes round it that a timeline moves with the
          screen and back: in WebKit on the Mac no stroke off its mark, the cut late in 8 to 10 of
          about 20 frames; in Firefox the two moves were not always in one frame, the ink off its
          row by up to 57 px in 5 of 40 frames; in Mobile Safari the note 8.2 pt off its mark in
          18 screenshots of a fling.
        - The ink left in the flow, only the clip path moved by the timeline: no stroke off its
          mark in any engine, the cut late in some frames, and in Firefox a frame with all of the
          ink hidden now and then; in Mobile Safari the cut stayed where it was made, 258 pt of
          ink over the header at rest.
          Script reads in each frame (the hole's box against the bar, inside one animation frame and
          after it) and one-pass screenshots never showed a late frame (0 of 258 frames, 0 of 155
          pictures); only the screencast, which shows what was put on the screen, does: the fault is
          in how the engine puts its layers on the screen, not in the page's state.
      - Measured, both ways (`src/content/held.browser.test.ts`, Chromium, WebKit and Firefox,
        screencast frames): each of six cases of the sticky list (a header that sticks after
        300 px, a footer that comes in from below, a section bar let go and back, two bars that
        stack, a bar made fixed by a class, a header with a bar fixed at the bottom) with bars of
        z-index 10 and 15 (native, the ink's level 9), with bars of none (native, level 0 before
        the content) and with a positioned box of the app on the notes (clip): no step with ink
        over a bar, the cut at most 2 px off. Twelve switches between the ways at rest and 144
        frames of smooth scrolls with a switch every 8 frames: 0 px of the ink off its row, no
        picture with ink over the bar or hidden. A bar with a z-index in a box with a transform:
        by that box's level (native at 6), and the clip way when that box holds the content. Content
        with a z-index between two bars: the clip way, the ink over that content and under both
        bars. A dialog and a popover over the notes: no ink in them on either way; a panel fixed to
        the screen with z-index 100: no ink in it on the native way. A note written on a bar: 0 px
        from the bar over 360 px on each way. WebKit, 20 runs of the native cases, their flings and
        the switches, at low load: 768 fling frames on the native way with no ink over the header,
        none hidden, no stroke off its mark; 19 of 20 runs passed every test, and in one run a
        header with no z-index showed ink over it at 2 of 31 steps (about 32 px), as a section bar
        with a z-index did once in 20 runs before. Neither came back in 12 more runs of that test
        nor in 2,156 steps of probes that read the bar from the same picture. Before (the cut as
        the only way), in WebKit a fling under a header with a z-index showed ink over it.
      - Which way: the real shape's app in `e2e/app-frame.spec.ts` (a sticky header with no
        z-index, a bar at the bottom with 4, content not positioned) takes the native way at
        level 0; its app with views (header z-index 3) the native way at 2. In the simulator,
        `appframe-real.html?bars=1` (header 2, rows positioned with none) the native way at 1, and
        `?bars=1&clip=1` (header and content in a box with z-index 1) the clip way.
    - Without scroll timelines, where the document's root makes fixed boxes scroll (a transform,
      a filter, a perspective, contain or will-change on it), and in an element that scrolls: the
      ink stays in the content and goes under the bars by z-index, one less than the lowest
      z-index of 1 or more among the bars (the outermost one of each bar's boxes). Over a bar
      with no z-index of its own: as before.
    - A sticky bar counts from the start, before it sticks: the frame finds the app's sticky
      elements by their computed style (opaque, at most half the screen high, moved by the
      document's scroll). Changes to nodes, classes and styles dirty the scan, as do resize and
      completed transitions and animations. Full scans run at least 100 ms apart. If a read comes
      sooner, it can use the cached list and schedule a read in the first animation frame after
      the remaining time. Each read checks the geometry of the bars it knows. For each sticky
      bar it works out where its top is at each scroll: with
      the content up to the offset where it sticks (its place in the flow less its inset), held at
      the edge while stuck, and with the content again past the end of its box, where it lets go;
      a bar with a bottom inset the same way from below. Its place in the flow is read while it is
      not stuck, else from the bottom of what comes before it. On the clip way a pair of boxes round
      the ink takes each bar (up to 4, the nearest): the outer one cuts the bar out with a clip
      path and the scroll timeline moves it by keyframes at those offsets, the inner one moves
      back by as much, so the ink stays put. Only boxes move, so the browser runs it with the
      scroll; no script runs per frame. On the native way nothing more is needed: the browser
      paints the bar over the ink wherever it is. A class or style change by the app's scroll
      handler asks for an animation-frame read. Without scroll timelines and in an element that scrolls, the z-index
      rule above counts sticky bars that have not stuck yet too.
      Step tests read the ink, a content ruler and the bars from the same captured picture.
      Fling tests read coded row marks and the holder's way from each captured picture. A
      picture in which the app's own ruler, rows or bars do not agree with each other says
      nothing of the ink and is not judged: Firefox can show a fling before it has painted the
      content there, and WebKit's screencast now and then sends a picture with the app's content
      missing. A step takes such a picture again, at most three more times; a fling leaves it
      out, and fails when more than a quarter of its pictures are left out. A picture at a lower
      resolution than asked for (WebKit, 225 to 407 px wide for 414) is taken again before it is
      read, at most nine more times.
      Three things are checked before a picture can be left out, and fail the test: a picture
      that cannot be taken; ink moved across toward the references (red at x 256, past the block,
      or a fling stroke with no white between it and its row's mark, read along the stroke's own
      line where no bar is); and a fling picture whose mark of the way shows no colour: the mark
      takes one from the frame's ink hosts, whatever their level, so it has none only when they
      are gone. A fling stroke is measured by its middle against its row mark's
      middle, so a stroke 2 px off reads as 2 px.
      Measured as shown, the scroll going on (Chromium and Firefox, `src/content/held.browser.test.ts`,
      steps of 10 px with a scroll event every 30 ms): a header that sticks after 300 px, steps with
      ink over it 20 of 31 before, 0 after; a sticky footer bar that comes in from below, 20 of 31,
      0; a bar in a section let go at its end and coming back from the top, 35 of 102, 0; a second
      bar that stacks under the first, 20 of 31, 0; a bar the app makes fixed by a class, 20 of 31,
      0; a smooth scroll down and back to the top, 0 of 16 and 0 of 23 frames shown, the bar read
      from the same picture (before, read from the page: 12 of 16 and 14 of 21); in a list of the app (z-index rule), 20 of 31, 0. The cut-out was up to 47 px off the
      bar before (50 px for the section bar), at most 1 px after (the 2 px round each edge left
      out). The extension (`e2e/app-frame.spec.ts`, Chromium, the real shape, a header 300 px down,
      every screencast frame of a scroll of 600 px by the app's script): frames with ink over it 6
      of 102 before, 0 of 101 after. WebKit on the Mac: these lab reads of the picture are not
      sound there now; the existing step test fails on 4203d3c as well (the ink is painted where it
      was while its computed place moves), so WebKit is judged by Mobile Safari in the simulator.
    - A note written on a bar (half or more of its points over a sticky or fixed box at most half
      the screen high) is a note of that bar: the frame names it as it names an element that
      scrolls (`FrameContent.e`) and draws the note in it, so it moves with the bar.
    - Engines: Chromium and Firefox Nightly (which the tests run) have scroll timelines; a
      Firefox without them gets the z-index rule. Painted per frame while a script scrolls the
      app 6 px in each frame (screencast frames, a scratch check): Chromium and Firefox show the
      ink and its row move together; WebKit on the Mac showed the ink one step behind in some
      frames. A read of the ink's box right after a scroll made by script gives the place of the
      last frame in Chromium and Firefox until the next frame (the timeline is read at the start
      of each frame). The holder corrects the ink bounds to the current scroll for overlap checks
      and placement reports. Mobile Safari on the iPad simulator (iOS 26.5) has scroll
      timelines in the app's frame, and the ink keeps to its row there in a fling and the bounce.
    - Measured, as shown on the screen. Lab (`src/content/held.browser.test.ts`, Chromium, WebKit
      and Firefox, screencast frames): at 17 steps of a scroll that takes a note under a sticky
      header with no z-index, no ink over the header at any step (before: ink over it at 6 steps,
      up to 1,000 samples), the stroke's end at most 1 px from its row; a bar fixed to the bottom,
      200 px wide: no ink over it, ink beside it (before: 700 samples over it); a smooth scroll,
      0 px off the row in each of 60 frames; without scroll timelines, no ink over bars with a
      z-index; a list's own sticky header, none over it (before: up to 1,000); a note written on
      a sticky header, 0 px from the header over 360 px of scroll (before: no bar named). The
      extension (`e2e/app-frame.spec.ts`, Chromium, the real shape, an app with a sticky header
      and a bar at the bottom, every screencast frame): the app's script scrolls it 6 px a frame
      for 360 px, 0 of 61 frames with ink over the header (before: 8) or the bar, the ink 0.7 px
      from its row's mark at most across 20 frames; a touch fling of 515 px, 0 of 17 (before: 2);
      at rest under the bottom bar, none over it and ink beside it (before: 78 samples over it);
      a note written on the header, 0 px from the header in each of 50 frames over 400 px (before:
      it went with the content, 392 px). Mobile Safari on the iPad simulator (`apple/sim` phase N,
      `appframe-real.html?bars=1`, two runs): with the marked row under the app's sticky header at
      rest, 0 pt of ink over the header (before: 257 pt); a fling down to the top with its bounce
      and a fling up, 0 of 18 screenshots with ink over the header, the note at most 0.6 pt off
      the mark in each; a note written on the header, 0.0 pt from its place in every screenshot of
      a fling (before: gone with the content in all 18). Screenshots come about every 0.15 s there,
      so they do not count single frames, and they did not catch the old ink over the header
      during a fling either.
    - Past the top or the end (the bounce). In Mobile Safari a frame's document reads a negative
      scroll while it bounces past its top, and its boxes move with it: the scroll and the boxes
      agree, so a placement pass during the bounce finds each note where it finds it at rest.
      Measured with the diagnostics build (the frame's placing log, phase N test08 with a pass at
      each scroll): 572 passes in a fling to the top with its bounce, 20 of them at a scroll below
      0 (down to -7 px), the root's top always the scroll negated, every note found where it was
      written. A shot of the fling that followed once read the note 7.0 and 8.2 pt off its row:
      the fling had left the row's red mark partly under the app's header, so the middle of what
      was seen of the mark was lower than the mark's. With the mark 15 pt under the header, at
      rest (test10): 0.0 pt off against the row the app reports, 7.5 pt read from the cut mark.
      The test reads a mark only while it is whole. An ordinary page (bounce.html, test09): a note
      on a row and one on the sticky header through a fling past the top and past the end with
      their bounces, each on its mark in every shot.
    - On a page itself (no frame), the layer's ink on the content still shows over the page's
      own sticky header (`render/layer.browser.test.ts`, "today"). The same mechanism fits the
      layer without a change in `anchor/refs.ts`: the layer's surfaces of the document go into two
      boxes fixed to the screen (the highlighter's with its blend mode on the box itself, so it
      still blends with the page), cut by the bars, with the two scroll timelines; surfaces of
      inner scrollers, parts of bars and the top layer stay as they are; the view reads the bars
      again on the layout changes it already follows. Not built: it costs about as much as in
      `content/watch.js` (some 3 KB), and the viewer (`content/loader.js`, 121,782 B) has 187 B left
      under its released limit.
  - After a load, the note is not shown until its frame says where its content is. A frame that
    says nothing for 2 s, as one PageInk cannot get into now, sends it to the tray; it comes back
    when the frame speaks. A frame that loads another page is asked again.
  - A frame in a fixed or sticky box (a floating player, a bar, an ad that stays on the screen) is
    never an app frame: ink over it never goes on its content, and its owner rules decide.
  - Content that scrolls in an element of the frame (`box.s.e`, `FrameContent.e`). With a gesture
    the frame names the innermost element under the middle of the stroke that scrolls (not the
    document) and holds at least half of its points: where its content starts in the document, its
    scroll, and a key to find it again (`#id` when only it has that id, else its child places from
    the root, checked to still scroll). At least half the ink over the frame, as for the document,
    and the note keeps it as `s.e`, one string the store checks as text. The top page keeps a part
    for each scroller and gives the frame that part's ink with its key; it never shows its own
    drawing of such a note, as it cannot follow the element's scroll. The frame draws it inside the
    element, in a box of no size the browser scrolls with the content (at the start of the content
    of a positioned element, else after its last child), so it moves in every frame of a scroll,
    across or down, a fling included. When the app makes the element again, the ink goes into the
    new one; when no element is found by the key, or it no longer scrolls, the ink is drawn on the
    document as for content of the document itself. 0.2.3 reads such a note as one on the frame's
    box. Measured in each animation frame: 0 px off its row in a scripted scroll and a touch fling
    of 916 px of a list in the app (Chromium, the extension, the real shape); 0 px in a scripted
    and a smooth scroll of a static and a positioned list and across a row (Chromium, WebKit and
    Firefox). Nested scrollers: the innermost under at least half of the stroke.
  - What the note is on in the frame (`box.s.r`, `FrameRef`, `anchor/frameref.ts`,
    `content/frefs.ts`). An app can show views in its frame while the top page's address stays
    the same: it hides one section and shows another (the `hidden` attribute, a style), or puts new
    content in a mount in place of the old, after a change of the hash or the history in the frame,
    and scrolls to the top. A note belongs to the content it was written on. At the pen's lift
    PageInk in the frame describes the ink in its own document with the anchoring of a page (the
    words under and near it, the block, a picture) and hands it on with the gesture
    (`FrameContent.r`). The top page keeps it in the note as `s.r`: the anchor, its frame, and its
    origin in that document then. The frame finds it again by the page's ladder each time its
    content changes (nodes added, removed or changed, an attribute or a style, the hash or the
    history, the size of the window or of the document, fonts), in the observer's callback, before
    the browser paints. It moves its drawing of the note there, scaled as the words are, or hides
    it while it is not found. It says where each note is (`FrameContent.p`: `[tx, ty, s]`, the
    move from the place written to the place now, or 0), and the top page places the note there
    for the tools, and hides it with the frame. A view switched while the pen is down: the note is
    on what was under the point the pen went down on. Ink the page writes itself on that content
    (a lasso move) has no word from the frame: it is on what the nearest note the frame shows there
    is on, where that is now, so it stays with the view it was made on. The script that does this, `content/frefs.js`,
    comes only to a frame where a pen writes or that is given notes to draw; never in the stub. A
    gesture never waits for it: it goes on to the bar at the pen's lift, in the same task, with
    its reference when the script is in, else without one, and such a note is then laid on its
    content as a note written before references is. (A gesture that waited for the script was
    placed where the page had scrolled to by then: a loop from a floating player to a sticky ad.) A
    frame that can ask for it shows no note until it has placed it. Repeats follow the page's
    rules: hidden content holds no words; short words inside a line need the words round them to
    agree, so they never go to the same words in another view; a line of its own whose whole text
    is the same in another view is the same block, and the note shows on it there, as on a page.
  - A note that waits for its view is hidden, as a note in a closed section of a page is: it is not
    in the Moved notes tray, adds nothing to the tray's count or the badge and leaves no marker, so
    a switch of views never changes the tray. It stays in the page's count, the library and export.
    Only a frame that says nothing for 2 s sends its notes to the tray, as before.
  - Notes written before references (`s` with no `r`, as the build on the owner's iPad wrote them)
    never show on every view. The frame lays such a note on the content under its ink in the view
    that shows when that content agrees with what the note was written on: the ink's middle is on
    the screen, the document reaches that far, the theme painted there is the note's (`th`), and
    there are words or a block under or near it. The references it makes go to the top page, which
    keeps them in the note (`FrameContent.n`); from then on the note follows that content. Else the
    note waits, hidden, and is tried again at each change of the content and each scroll of the
    frame. No note is deleted.
    - What such a note stores cannot tell the views apart. It has the frame's place and the
      document's scroll when written (`s.x`, `s.y`), maybe the theme (`th`), and on the top page
      the frame's box with the text just outside it (`pre`, `post`), which is the same for every
      view. It holds no words of the app and no address of the view. The time it was written
      cannot be matched to a view either: nothing keeps which view showed when.
    - One thing does rule a view out. While the frame's box has the size it had when written, the
      top page gives the frame that scroll too (`Held.n[id].s`). A view that cannot scroll that
      far now (its height less the frame's is less than `s.y`) is not the one, and the note waits.
      At another size the content wraps again, so this is not checked.
    - Laid once, and undoable. A note written before this page was opened is kept on the view the
      frame laid it on (its `s.r` stored) only through the bar's tools, as one step of the bar's
      undo (`AnchorContext.undoable`, set by the tools chunk). Without the tools nothing is kept,
      and the frame may lay it on the first view that agrees, in this visit only. Undo takes it
      back: the note gets `s.h` (1), goes to the Moved notes tray, where it can be placed by hand
      or deleted, and is never laid on a view by itself again, also after a reload. Redo lays it
      back on the same view. A note written in this visit with no reference (the script was not
      in yet) is kept on its view at once, not as a step, as before.
    - Tested in Chromium, WebKit and Firefox: `anchor/framed.browser.test.ts` (laid once as an
      undo step, taken back to the tray, never laid again, also after a reload; nothing kept
      without the tools) and `content/frefs.browser.test.ts` (a view that cannot scroll as far is
      not taken). 0.2.3 reads a note with `s.h` as a note on the frame's box, as it reads any
      `s` (checked with its own store code).
  - Rotation, a window resize, a split view width, a text size change: the content's new size
    reaches the frame's observers after the browser's layout and before its paint, and the note
    is placed on its words in that frame. Measured as painted, in each frame: five width changes of an
    app frame whose words wrap again, at most 0.02 px off the words over 15 frames, none hidden
    (`content/frefs.browser.test.ts`, Chromium, WebKit and Firefox); in the extension (Chromium,
    the real shape with views, `e2e/app-frame.spec.ts`) a window 1,000 px wide made 620 px and back,
    the row moved 22 px: 0 frames off its row before and after the page gave the frame its new
    drawing, 0 px once settled. A switch to another view: hidden in all 8 frames after it (hidden
    attribute, mount, hash), and a load that starts on another view, 20 of 20 frames hidden, then
    on its row again with its view. In Mobile Safari on the iPad simulator (`apple/sim` phase N,
    `appframe-real.html?views=1`): no ink in any screenshot while another view shows or after a
    reload on it, and a turn to landscape and back leaves the note at most 1 pt off its row in
    every screenshot that had the ink and its row, and at most 0.6 pt once settled. Screenshots
    there come about every 0.3 s, so they do not count single frames.
  - Not followed: a note over a frame PageInk was not in when it was written (no `box.s`): such a note stays on the
    frame's box as before. A note over a frame in a fixed bar keeps the page's colours unless it is
    on the frame's content.
- A frame's word for the bar (`up`) that the top frame does not take: the background asks the top
  frame for its state. When ink is off for the top page's site, or the top page has no PageInk at
  all (a site the browser keeps the extension out of, as one the reader did not allow in Safari),
  no bar can take it, and the background sends that frame `{ ink: 'site', on: false }`. The frame's
  PageInk lets go of the stroke it holds and leaves the pen to the page from then on. Before, the
  frame drew the stroke and kept it on its screen for good, saved nowhere and with no bar.
- Nothing of ours is under ink. The layer's hosts and the covers are found by their tag
  (`LAYER_TAG`); every other element PageInk adds to a page carries the mark `data-ink`
  (`OURS` in `brand.ts`): the permission note, the boxes a frame draws ink in, the diagnostics
  line, the PDF offer, and any new one (a pointer, a toast). The viewer's `isOurs` takes both, so
  such an element is never an owner, a reference or an anchor of a stroke drawn across it. A test
  walks the sources for every element made with a tag of ours and checks the mark
  (`test/ours.test.ts`).
- Told what to turn on (`background/tell.ts`). When the browser keeps PageInk out of part of a
  page, a small note on the page says so in plain words, with what to turn on and where in this
  browser (Safari: Settings, Apps, Safari, Extensions, PageInk). It shows once per document, goes
  after 12 s or at a tap, takes no other input and changes nothing else. Two cases: the page itself
  is closed to PageInk while an app frame in it is open, and a pen wrote in the frame (the frame
  lets go of the stroke, as above, and the note shows where the pen was); and Draw turns on in a
  page with an app frame PageInk cannot get into: seen (not hidden, not see through), not in a
  fixed or sticky box (never a floating player, a bar or an ad that stays on the screen), and showing
  over at least half the window (the note shows by
  the right edge, where the bar is, and names the frame's host). Ink off for a site, the person's
  own choice, says nothing. With Draw off nothing shows unless a pen wrote. Where Safari asks each
  time and nothing of PageInk runs on the page, only the popup can say it.
- The layer in front (`content/front.ts`, the front chunk, which the top page's viewer asks for when
  it starts). A page that removes nodes it did not add takes the layer's host with it: it goes back
  at once. While a modal dialog or a popover of the page is open in the browser's top layer, the
  host is shown in the top layer too, after the page's own, as a manual popover, a box of no size at
  the start of the document so its surfaces keep their places; for a modal dialog it is put inside
  the dialog, so the dialog does not make the bar inert. Once they close, the host is as before.
  Tested in Chromium, WebKit and Firefox (`src/content/front.browser.test.ts`) and with the
  extension on the real shape (`e2e/app-frame.spec.ts`): a tap on the bar's Draw button works over
  the shell's modal dialog and over its popover.
- A stroke that crosses the edge of a frame (`capture/capture.ts`). Measured with synthetic pen,
  mouse and touch input: in Chrome (the full browser) a pen or a mouse held down goes to whichever
  document is under it, a frame of another process or the page round it, and the document it left
  is told nothing, neither the pointer leaving nor the lift. Pointer capture taken at pointerdown
  does not keep it. The headless shell build of Chromium, Firefox and WebKit keep it in the document
  it went down in, as they do a finger everywhere. Whether a real pen in Chrome does one or the other
  is not known, so both are handled. A stroke stays open until its own lift, however long the pointer
  is held still. A pen or a mouse that moves with a button held into a document that did not see it
  go down starts a part there; in a document whose tools are not in, the stub takes that first held
  move of a pen as its pen-down. At its second held move (Chrome sends one held move just before a
  pointerdown), or at a lift it did not see go down, that document tells the others:
  `{ ink: 'here', k, t }` goes through the background to every frame of the tab, `k` the pointer's
  kind (pen or mouse: pointer ids differ from one process to another) and `t` on the wall clock
  (`performance.timeOrigin` plus the event's time). A frame with a pen or mouse stroke of that kind
  still open, last heard before `t`, ends it at its last move and keeps it (`Capture.away`); a frame
  whose tools come later asks the background for the last word. A stroke also ends at its last move
  when its pointer moves over a frame element of its own document, when its pen or mouse moves with
  nothing held, when another pen or mouse goes down (that one starts its own stroke), and when the
  window loses the focus. A pointer going out of the window ends nothing. A `pointercancel` drops
  the stroke. Each part goes to the top page, where they join into one note: a frame sends its
  `performance.timeOrigin` with each gesture (`o`), so the top page dates each part when it was
  made, not when it came, and parts that come a second or more apart still join. A part that began
  held or ended where the pointer went on (`Gesture.part`) and that follows its other part within
  50 ms joins that part's undo step, so one Undo takes the whole stroke. A lasso that crosses a
  frame's edge comes in parts the same way. The top page puts parts that follow each other within
  50 ms back together in time order, whatever order they came in, and selects what the whole loop
  goes round. When the same
  pointer next goes down there, an open stroke that moved ends at its last move; one that never
  moved is the held move Chrome may send just before a pointerdown, and is dropped. A subframe hands
  each sample on as its point on the frame's screen (`clientX`, `clientY`), so a frame whose page
  scrolls under the pen still gives the points the pen went through. While the stub holds a pen
  stroke for the tools, it stops a drag and a text selection there, which would otherwise scroll the
  boxes round the frame. It holds strokes only while the tools load: Draw turned on or off later,
  from the popup, holds nothing, and a mouse selects text and drags as usual.
- A frame no extension gets into (an error page, another extension's page, a frame on a site the
  reader did not allow in Safari, a blank frame in a Safari before 18.4) never takes a pen stroke
  once the top page has its tools, nor any stroke while Draw is on. When the tools load, when Draw
  turns on or off, and when a frame loads, the top frame asks the background
  (`{ ink: 'cover', on }`, `on` true with Draw on and `'light'` with Draw off), which asks every frame
  where it is (`scripting.executeScript` into all frames). A frame where the stub runs answers with
  its place and how many frames it holds; one the browser keeps extensions out of gives no answer.
  The page that holds silent frames gets a clear cover over each, at least 24 px each way
  (`content/cover.js`, a plain script of 1.9 KB). A stroke on a cover is a stroke on that page, over
  the frame's box. A cover paints a clear gradient: Chrome sends a pointer to a frame of another
  process by what is painted over it, and a cover that painted nothing was passed by once the frame
  went to a new page. With Draw on a cover takes every pointer. With Draw off it is light: it takes the
  pen, and steps aside (`pointer-events: none`) at the first mouse, finger or wheel event on that
  page or on it, and one second after the pen's last event, so a mouse moves, clicks and scrolls in
  the frame and a finger taps and scrolls as without PageInk, the first time. A pen on that page
  puts it back. While that page's PageInk writes it keeps the pen's pointer events to itself, so the
  cover hears the pen by `pointerrawupdate` (Chrome, Edge, Firefox) and by touches whose `touchType`
  is `stylus` (Safari). A pen that goes down on such a frame more than a second after it was last
  heard reaches the frame. Measured with synthetic pen, mouse and touch input: in Chrome (the full
  browser) the page round a frame of another process hears nothing while a pointer hovers or moves
  over the frame, a pen too, and when the pointer goes down there its window loses the focus to the
  frame element, for a pen, a mouse and a finger alike. The headless shell build of Chromium tells it
  a `pointerover` on the frame element with the pointer's kind, a pen's at its hover. Firefox tells
  it that for a mouse and a finger, and WebKit for a mouse; a finger's tap in WebKit tells it nothing,
  not even the focus. No engine lets a page send a finger through a cover and keep a pen. So a cover
  comes up when a pen's `pointerover` lands on a covered frame element, or when a covered frame
  takes the focus while a pen was the last pointer heard, and then stays up until a mouse, a finger
  or a wheel is heard. A pen that writes on that page takes the focus back from a covered frame, as
  a click would without PageInk, so the frame takes it again at the next pen. In Chrome and Edge a
  pen long unheard then loses its first stroke on such a frame, and none after it however long it
  waits. The cost: a finger that taps the frame after the pen, with no finger or mouse on the page
  between, reaches the frame at its first tap, and its next tap there is taken by the cover, which
  steps aside. Firefox and Safari were not measured with a pen. If Safari on an iPad tells the
  page of a Pencil's touch on a frame as little as WebKit told it of a finger's, a Pencil that does
  not hover and starts a stroke on such a frame more than a second after it was last heard reaches
  only the frame, each time, until it is heard on the page: the stroke draws nothing, and the frame
  takes it as touches. Nothing loads in a frame for a cover,
  and no frame's PageInk wakes.
- Frames too small to write in (under 24 px either way, as a tracking pixel) or hidden load nothing,
  and no frame loads anything when Draw turns on.
- Live text (`content/live.js`, `anchor/live.ts`), boxes (`content/box.js`, `anchor/box.ts`) and
  references (`content/refs.js`, `anchor/refs.ts`): the viewer asks for them through `need`, as it asks
  for the tools, the first time notes are missing after a pass, when a note is not on words or has
  `live`, `refs` or `frame`, or when the tools load. A page whose notes are
  all on words and found by them, and where nobody writes, never loads them, unless a note is on
  fixed or sticky content (`PlacerHost.onPinned`). The refs chunk stays
  under 17,820 B in core and 17,885 B as `content/refs.js`: new and unreleased, its limit was set once
  more to what the finished mechanism measures, plus a little, after it took on notes over content a
  script builds before the page is first seen, joined strokes, rows, bars and scrolling areas,
  notes on live text left to the live step, with that step's element held to the anchor's rule, and
  the block before the column for content first in its column, the screen edge a fixed bar is
  pinned to, the block after the content, a surface the host marked for ink as the page's own,
  what the parser puts in as the page's own, since the chunk can come while the page parses, the
  parts of the layer that keep notes on bars that stay on the screen, the tray step and box parts
  it took over from the viewer, a note on a player that floats in a corner, shown only while
  it floats, what tells a floating box from a bar, a stroke described again when most of it is off
  a box that stays on the screen, a banner sticky at the bottom with its notes saved before, and a
  note saved before references on a player while it floated, given the references of new ink, a
  note on a floating player placed by the player, the screen read through the visual viewport, and
  a note on a bar hidden while a transform slides the bar off the screen, and the box beside a note
  not on words kept as a reference that places it in another layout.
  The box chunk stays under 7,457 B in core and 7,488 B as `content/box.js`.
  The approximate search
  (`content/fuzzy.js`, `anchor/fuzzy.ts`) comes with them. It left the viewer to make room, and stays
  under 3,160 B in core and 3,210 B as `content/fuzzy.js`. So do the words in a frame
  (`content/inframe.js`, `anchor/inframe.ts`), under 1,640 B in core and 1,720 B as a script: new and
  unreleased, its limit was set once to what it measures, plus a little.
- One bar per tab (`content/bar.js`). Only the top frame shows PageInk controls and notes. The bar
  chunk links the frames through the background, with `runtime.sendMessage` from a frame and
  `tabs.sendMessage` with a `frameId` from the background, which Safari has too:
  - `{ ink: 'down', m: { k: 'pen', s } }`: from the top frame's bar, relayed to every frame of the tab
    each time Draw, the tool, the colour or who writes on a touch screen changes, and again when a
    frame loads while Draw is on. Each frame's stub keeps it.
  - `{ ink: 'up', m }`, relayed to the top frame as `{ ink: 'up', id, m }` with the sender's frame id:
    `{ k: 'pen' }` asks for the pen when a frame's viewer starts (reply: the pen, or nothing while the
    top frame has no bar); `{ k: 'ink', g, p }` is a gesture (reply: true once the page has it);
    `{ k: 'key', key }` is a PageInk key pressed with the focus in the frame (`content/reach.js`):
    Escape, Undo, Redo and the tools' letters, read as the top page reads them, never in the frame's
    own text fields.
  - `{ ink: 'keys', draw }` when the focus may have gone into a frame: from the top frame's bar at the
    window's blur, and from a frame with keys when the focus leaves it. A frame the focus reached by
    Tab alone loaded nothing and hears no key. The background asks every frame whether it has the
    focus (`document.hasFocus()`, a few times over 0.4 s, as a frame in another process says so a
    moment after the top page's blur). Each that has it, has the stub and has no keys yet gets
    `content/reach.js` and its keys (`startKeys`), with the pen from the bar's `down` messages.
    A frame whose focus left before its keys were in asks again at once. When Draw turns on, the
    background looks once, so a frame that had the focus before gets keys with no blur. Nothing
    else loads, and Draw on wakes no frame.
  - `{ ink: 'barUp' }` from a frame where a pen wrote: the background sends `{ ink: 'wake', t: 1 }` to
    the top frame, whose stub loads the tools, so the bar shows. It never turns Draw on.
- The viewer of a site where ink is off (`content/off.js`, `app/off.ts`) loads only there.

## 4.1 Settings

`cfg` holds `InkConfig` (`types.ts`). Only fields that differ from the defaults are stored.

| Field            | Default                    | Meaning                                                                   |
| ---------------- | -------------------------- | ------------------------------------------------------------------------- |
| `device`         | random                     | Id of this install, made on the first read                                |
| `off`            | `[]`                       | Hosts where ink is switched off                                           |
| `modifier`       | `Alt`                      | Key that makes a mouse draw: `Alt`, `Control`, `Meta` or `none`           |
| `penReady`       | build                      | Hold stylus touches back before the tools load. On for iPad Safari        |
| `penNeedsToggle` | false                      | The pen writes only while draw mode is on                                 |
| `rememberDraw`   | true                       | Keep draw mode on for a site once the reader switched it on there         |
| `drawOn`         | `[]`                       | Hosts where draw mode was left on                                         |
| `touchDraw`      | `auto`                     | Fingers with Draw on: `finger`, one finger writes. Any other: they scroll |
| `stylusSeen`     | unset                      | iPad Safari sent a stylus touch on this device. For the pan guard only    |
| `barHideMs`      | 4000                       | The bar hides after this long without ink input                           |
| `penW`, `hiW`    | 2, 14                      | Pen and highlighter widths                                                |
| `inks`           | `['ink-1','ink-2','hi-1']` | Colours of the pen (0) and the highlighter (2); 1 is no longer read       |
| `eraserMode`     | `whole`                    | `whole`: whole strokes. `partial`: the part the eraser passes over        |
| `eraserR`        | 8                          | Eraser radius in CSS px, 2 to 64                                          |
| `theme`          | `auto`                     | `auto`, `light` or `dark`                                                 |
| `thumbs`         | true                       | Save a small picture with notes written on blank areas                    |
| `privateKeep`    | false                      | Keep ink written in private windows                                       |
| `hinted`         | unset                      | The one-time hint after the first ink was shown                           |
| `pdf`            | true                       | Open PDFs in the bundled viewer (extension only)                          |
| `folder`         | unset                      | Name of the connected backup folder (the place itself is `dest`)          |
| `lastSync`       | unset                      | Time of the last folder sync                                              |

Every field is checked on read (`cleanConfig`). A field that fails is left out and its default applies.

## 4.2 Platform notes: Safari and the scripting API

What Safari supports, as checked in November 2026. iOS and iPadOS carry the same Safari version
number as the system. MDN's compatibility data lists Safari on iOS as the same as on macOS for
every `scripting` entry.

| What the extension uses                                                                                     | Safari                               | Source   |
| ----------------------------------------------------------------------------------------------------------- | ------------------------------------ | -------- |
| `scripting.executeScript` with `files`, `target.frameIds`, a service worker background                      | 15.4                                 | [1], [2] |
| `registerContentScripts`, `getRegisteredContentScripts`, `updateContentScripts`, `unregisterContentScripts` | 16.4                                 | [1], [3] |
| `persistAcrossSessions` (on by default; scripts kept in Safari's own store)                                 | 16.4                                 | [1], [4] |
| `world` in registered scripts and in `executeScript`                                                        | 16.4, 15.4                           | [1]      |
| `unregisterContentScripts` really removes the script                                                        | 17.4                                 | [5]      |
| `target.documentIds` and `sender.documentId`                                                                | 18.4                                 | [1], [6] |
| `injectImmediately`                                                                                         | accepted; scripts always run at once | [1], [7] |

- The extension needs nothing newer than Safari 17, the floor the app already has (iOS 17,
  macOS 14). On 17.0 to 17.3 a host whose ink is all deleted may still get the viewer at
  document start, because unregistering did not take effect there [5]; the viewer then finds no
  ink and shows nothing. Before 18.4 the background
  targets the frame by `frameId`, as it does in Firefox.
- The background on iOS must be non-persistent, and Safari unloads it when the reader is not using
  the extension [8]; WebKit's current code waits 30 seconds. Registered scripts are kept by Safari
  itself, not by the background, so the viewer still comes on hosts with ink while the background
  sleeps. A message from a content script wakes the background. Open WebKit bugs report messages
  that did not wake it on iOS 17 [9] or were dropped while it loaded (fixed in 2026) [10]; the stub
  therefore sends a lost inject request once more.
- `runtime.onInstalled` does not mean "just installed" in Safari. WebKit decides the reason each
  time it loads the extension [14]: "update" when the version or the bundle changed; "install"
  when nothing changed and the extension is loaded while the browser already runs (turned on, or
  off and on, or loaded again); and no installed event, only `onStartup`, when it is loaded in
  the first seconds of the browser's life. An Apple engineer says the same of turning an
  extension off and on [15]. So a reader who turns the extension on in Settings and then opens Safari gets no
  installed event, and a later load sends "install" again. The first-run guide therefore keeps
  its own flag and checks it at each start (section 6, "First-run guide").
- Site access on Ask: content scripts in the manifest do not run on a site until the reader allows
  it [11], and `executeScript` and registered scripts need the same access. The stub never runs on
  such a site, so the popup and the app say what to tap (section 6, "Site access").
- `import()` in a Safari content script is still not documented to work [12]. Nothing in the page
  code uses it: modules are plain scripts that the background registers or injects.
- Safari before 18.4 does not inject into `about:blank` and `srcdoc` frames, with `executeScript`
  either [13]. Safari 18.4 added `match_about_blank` and `match_origin_as_fallback` [6], [11].
  Before it, such frames are covered by the page round them while Draw is on. The two keys do not
  stop the extension from loading in Safari 17 to 18.3: Apple says Safari ignores manifest keys it does not support
  [16]. WebKit's public manifest reader takes each key by name and has no error for one it does not
  know. It read `match_about_blank` before the change that made both keys work, and
  `match_origin_as_fallback` came with that change [17]. Safari's own code before 18.4 is not public,
  so for those versions Apple's statement is the source. No iOS simulator older than 18.4 was at hand.

What the iPad simulator showed (iOS 26.5, `apple/sim`, phase H): the registered viewer ran at
document start on every load of a page with ink, after Safari was quit and after the simulator
rebooted, and draw mode on a site without ink injected the viewer and the tools on request.
Phase B: with the extension turned on in Settings while Safari was closed, the first start of
Safari opened the guide as a tab behind the page in front. After Safari was quit and opened
several times and Clear History had closed every tab, no guide tab came back.

[1] MDN browser compatibility data, `webextensions/api/scripting.json`,
https://github.com/mdn/browser-compat-data/blob/main/webextensions/api/scripting.json.
[2] WebKit, "New WebKit Features in Safari 15.4", https://webkit.org/blog/12445/new-webkit-features-in-safari-15-4/.
[3] WebKit, "WebKit Features in Safari 16.4", https://webkit.org/blog/13966/webkit-features-in-safari-16-4/.
[4] WebKit bug 265899, https://bugs.webkit.org/show_bug.cgi?id=265899.
[5] WebKit, "WebKit Features in Safari 17.4", https://webkit.org/blog/15063/webkit-features-in-safari-17-4/.
[6] WebKit, "WebKit Features in Safari 18.4", https://webkit.org/blog/16574/webkit-features-in-safari-18-4/.
[7] WebKit bug 261765, https://bugs.webkit.org/show_bug.cgi?id=261765.
[8] Apple, "Optimizing your web extension for Safari",
https://developer.apple.com/documentation/safariservices/optimizing-your-web-extension-for-safari.
[9] WebKit bug 263113, https://bugs.webkit.org/show_bug.cgi?id=263113.
[10] WebKit bug 317981, https://bugs.webkit.org/show_bug.cgi?id=317981.
[11] MDN browser compatibility data, `webextensions/manifest/content_scripts.json`,
https://github.com/mdn/browser-compat-data/blob/main/webextensions/manifest/content_scripts.json.
[12] Apple Developer Forums thread 768182, https://developer.apple.com/forums/thread/768182.
[13] WebKit bug 263817, https://bugs.webkit.org/show_bug.cgi?id=263817.
[14] WebKit source, `determineInstallReasonDuringLoad` in
https://github.com/WebKit/WebKit/blob/main/Source/WebKit/UIProcess/Extensions/Cocoa/WebExtensionContextCocoa.mm,
and `freshlyCreatedTimeout` (5 seconds) in `WebExtensionController.cpp` beside it. Safari's own
code is not public, so this is read from WebKit and from what the simulator showed, above.
[15] Apple Developer Forums thread 679429, https://developer.apple.com/forums/thread/679429.
[16] Apple, "Assessing your Safari web extension's browser compatibility",
https://developer.apple.com/documentation/safariservices/assessing-your-safari-web-extension-s-browser-compatibility.
[17] WebKit commit 8f690ea, "Add support for match_about_blank and match_origin_as_fallback", WebKit bug 275622,
https://github.com/WebKit/WebKit/commit/8f690ea0194be50ad844294dcd88df0224b270cd.

## 5. Budgets (DESIGN 11)

| Budget                                       | Limit                                                                                                                             | Measured                                                                |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Stub main-thread time on a page with no ink  | under 5 ms                                                                                                                        | `docs/RESULTS.md`                                                       |
| Stub size, minified, every browser           | at most 3,072 B (`test/stub-size.test.ts`)                                                                                        | 3,015 B in Chrome, 3,071 B in Safari                                    |
| First read (`content/boot.js`)               | under 7,300 B (`test/stub-size.test.ts`)                                                                                          | 7,105 B, every browser                                                  |
| Viewer (`content/loader.js`), minified       | under 121,969 B (`test/stub-size.test.ts`)                                                                                        | 121,782 B in Chrome                                                     |
| Tools (`content/tools.js`), minified         | under 91,327 B (`test/stub-size.test.ts`)                                                                                         | 90,484 B in Chrome                                                      |
| Ink brief (`content/brief.js`), minified     | under 66,666 B (`test/stub-size.test.ts`)                                                                                         | 65,271 B in Chrome                                                      |
| Reach into frames (`content/reach.js`)       | under 1,800 B (`test/stub-size.test.ts`)                                                                                          | 1,786 B in Chrome                                                       |
| Covers (`content/cover.js`), minified        | under 1,880 B (`test/stub-size.test.ts`)                                                                                          | 1,869 B in Chrome                                                       |
| Live text (`content/live.js`), minified      | under 8,206 B (`test/stub-size.test.ts`)                                                                                          | 8,174 B in Chrome                                                       |
| Boxes (`content/box.js`), minified           | under 7,488 B (`test/stub-size.test.ts`)                                                                                          | 7,477 B in Chrome                                                       |
| One bar (`content/bar.js`), minified         | under 3,000 B (`test/stub-size.test.ts`)                                                                                          | 2,984 B in Chrome                                                       |
| Frame content (`content/framed.js`)          | under 8,530 B (`test/stub-size.test.ts`)                                                                                          | 8,524 B in Chrome                                                       |
| Frame watch (`content/watch.js`), minified   | under 15,610 B (`test/stub-size.test.ts`)                                                                                         | 15,590 B in Chrome                                                      |
| Frame references (`content/frefs.js`)        | under 42,750 B (`test/stub-size.test.ts`)                                                                                         | 42,726 B in Chrome                                                      |
| Layer in front (`content/front.js`)          | under 1,430 B (`test/stub-size.test.ts`)                                                                                          | 1,406 B in Chrome                                                       |
| Share (`content/share.js`), minified         | under 3,660 B (`test/stub-size.test.ts`)                                                                                          | 3,640 B in Chrome                                                       |
| Tool options (`content/opts.js`), minified   | under 5,290 B (`test/stub-size.test.ts`)                                                                                          | 5,262 B in Chrome                                                       |
| Eraser (`content/eraser.js`), minified       | under 5,850 B (`test/stub-size.test.ts`)                                                                                          | 5,826 B in Chrome                                                       |
| Pointer (`content/pointer.js`)               | under 830 B (`test/stub-size.test.ts`)                                                                                            | 812 B in Chrome                                                         |
| Notes as Markdown (`content/md.js`)          | under 1,120 B (`test/stub-size.test.ts`)                                                                                          | 1,096 B in Chrome                                                       |
| Site off viewer (`content/off.js`), minified | under 900 B (`test/stub-size.test.ts`)                                                                                            | 772 B in Chrome                                                         |
| Ink visible after its anchor content exists  | within 50 ms, when the page's first layout allows                                                                                 | `docs/RESULTS.md`, with the page's own time to first paint it           |
| Ink visible after its content's first paint  | same frame, or within one frame (16.7 ms), in every case                                                                          | `docs/RESULTS.md`                                                       |
| Script on scroll, normal pages               | none                                                                                                                              | `docs/RESULTS.md`                                                       |
| Long task caused by ink, 200 notes           | none over 50 ms that would be within it without its ink part, or with over 50 ms of ink; ink part of any one task at most 16.7 ms | `docs/RESULTS.md`, beside the page's longest task without the extension |

Sizes are of the release builds. The bench build adds the performance marks: its stub is 3,364 B.
The frame references (`content/frefs.js`) carry the page's anchoring (describe and the ladder) for
an app frame: they come only to a frame where a pen writes or that is given notes to draw on its
content, never with the stub, and never to the top page, which has that code in the viewer.
The PDF chunk (`content/pdf.js`, in every build) is 3,292 B, and 2,514 B in Safari, which opens the viewer at the top of the tab instead of in a frame. The share chunk holds what the tools do
now and then: the page's picture, files, the clipboard for chat and a note's thumbnail. The tools
load it the first time one of these is used, never for a stroke. The tool options, the eraser and
notes as Markdown are chunks the tools load the same way: the options the first time a tool button is
pressed again, the eraser when it is picked or at its first stroke, Markdown at the first save. The
library's own view bundle has its
budget in `packages/core/src/app/size.test.ts`.

## 6. Decisions that fill gaps in DESIGN

- **PDF bytes.** A content script on a PDF address re-reads that same address once and hands the bytes
  to the bundled viewer in a frame. Outside `cloud.js` this is the only network read in the product. It
  is listed in `network-allow.json` by file and exact count, and the no-network test checks that its address is the page's own. Local PDF files are opened from the viewer page with a file picker.
  When a PDF stays in the browser's own viewer (the setting is off, or the read failed), the
  popup finds it with `scripting.executeScript` (the document's type, and whether the viewer's
  frame is there), says so, and its **Open in** button sends `{ ink: 'pdf-open' }` to the top
  frame, where the PDF chunk opens the viewer. Firefox runs no content script in its own PDF
  viewer, so there a PDF opens from **Open a PDF**.
- **PDF data files.** The cmaps, the Foxit standard fonts and the image decoders ship as the files
  pdfjs-dist has, unchanged, under `pdf/cmaps/`, `pdf/standard_fonts/` and `pdf/wasm/`. No data
  ships as base64 text. The viewer page reads them with `fetch` from its own origin, which is the
  extension's package, and from those three folders only (`src/pdf/pdfjs.ts`). The extension page
  policy has `connect-src 'self'` for this. Chrome and Firefox were seen to allow such a read
  without it; it is there so the policy says what the page does. The read is built on the page's own
  address, `fetch(new URL(path, location.href))`: on the iPad simulator, Safari refused the same
  read built on `location.origin` ("Load failed"), while the read built on the page's address loaded
  the file, so the character maps did not load there (the standard fonts go through the same
  read). The no-network test checks
  the one call is `fetch(new URL(path, location.href))` (or `location.origin`) with a path in one of
  the folders, which starts at the package's root, and the browser tests
  fail on any other read of the package. `web_accessible_resources` stays `pdf.html` alone: an
  extension page reads its own files without it.
- **Image decoders.** Chrome, Edge and Firefox decode JPEG 2000, JBIG2 and CCITT fax images with
  the WebAssembly decoders of PDF.js (`openjpeg.wasm`, `jbig2.wasm`). Their extension page policy
  adds `'wasm-unsafe-eval'` to `script-src`, which Manifest V3 allows there; nothing else changes
  in the policy, and code still comes from the package only. Their builds leave out the plain script
  copies of the decoders and remove PDF.js's import of them. PDF.js would also compile PostScript
  functions inside a PDF into WebAssembly; the build keeps those on its plain interpreter, so the
  only WebAssembly that runs is the two decoders. Safari keeps the plain script decoders, unchanged
  from pdfjs-dist, and no `'wasm-unsafe-eval'`: WebKit bug 290153 refused WebAssembly in Safari web
  extensions on Safari 18 even with the keyword, and the app supports Safari from 17.
- **Print is the PDF export.** The layer prints with the page.
- **Thumbnails** for viewport anchors come from the `captureVisible` hook.
- **In-page navigation** is detected in the content script (Navigation API, `popstate`, `hashchange`,
  and an address check after DOM changes). No extra permission.
- **Firefox** has no folder picker. It syncs with a cloud, or by importing and exporting the
  archive. Firefox for Android has no sign-in window, so it has the archive only.
- **Site access.** Without access to all sites the stub never runs, so the pen cannot write and the
  page cannot say why. The popup checks `permissions.contains` for all sites and for its tab's site
  and shows one line that calls `permissions.request` from the reader's tap (`src/ui/access.ts`). On
  Safari the background also tells the app (`{ op: "access" }`, NATIVE_PROTOCOL.md), whose setup
  screen shows the step as done or not.
- **First-run guide.** The short guide (`options.html#welcome`) opens once per install
  (`src/background/first-run.ts`). A flag in storage, `welcomed`, is written before the tab is
  opened, so no later start, update, re-enable or second installed event can open it again. If
  storage cannot be read or written, nothing opens. An installed event with reason "install"
  opens it; any other reason sets the flag and opens nothing. In Safari each start of the
  background also reads the flag and, when it is not set, waits two seconds for an installed
  event and then opens the guide itself, because Safari may send no event at all (4.2). The guide
  never covers a page in use: in Chrome, Edge and Firefox the event comes as the reader adds the
  extension, so it opens in front; in Safari it opens in front only when the tab in front is
  blank, and otherwise as a background tab. A tab whose address Safari hides counts as a page.
- **Clouds.** The reader's own Google Drive or OneDrive, with no server of ours. All cloud network
  code is in `packages/extension/src/cloud/`, built as `cloud.js`, loaded by the background for a
  reader who connects a cloud. Chrome and Edge service workers may not use `import()` (checked),
  so there the file is read at worker start and only defines functions; Firefox adds it when
  first needed; Safari has none and asks its app (NATIVE_PROTOCOL.md). The no-network test pins
  every call and address in it to five hosts, and `connect-src` allows only the cloud hosts.
  Sign-in uses `identity.launchWebAuthFlow`, asked for at the click on Chrome and Edge.
- **One place at a time.** A folder, the Safari app, or one cloud (`dest` in storage). A switch
  leaves the old place's files alone and copies only what changes from then on, until the reader
  chooses "Copy my notes to the new place". Disconnect keeps the files unless the reader says yes
  twice.
- **Password lock.** Optional, for any place. Files are sealed on the device (FORMAT.md,
  "Password lock"). The key stays on each device, in the background's own IndexedDB, out of
  reach of content scripts.
- **Text marks** have no strokes. They are drawn fresh from the text range on every placement.
- **Grouping** joins strokes of the same tool only. A pen stroke never joins a highlighter note.
- **Pen dots.** A quick pen tap on plain content leaves a dot, so the dots on letters work. A tap on a
  link, a control or anything with a pointer cursor leaves no ink and goes to the page.
- **Fonts in the PDF viewer.** Only the permissively licensed fonts that PDF.js ships are bundled.
  Other fonts fall back to the system's. A test checks that no third-party GPL file is in a build.
- **Deleting a page in the Safari app** records its note and stroke ids as deleted, each with a time
  never older than the newest stroke of its note, and keeps the later time when an id is already
  there. Removing only the file would not last, because the next sync would write it back.
- **Clear page** in the toolbar removes all ink on the page for good, after a confirm step. It is
  not an undo step, and the undo steps before it go too. In a frame it clears that frame's notes.

## 7. Ink brief

An agent working on a page can read what the person drew there. The ink brief is how. It is
JSON plus pictures, in the format `pageink.brief/1`. The types are in
`packages/core/src/brief/types.ts`, and when this section and that file disagree, the file wins.

### What a brief holds

- The page: its address with secrets taken out (FORMAT "Addresses"), title, viewport, scroll,
  device pixel ratio and document size. In a frame, the frame's address too.
- The scope: notes made or changed since the agent link began (a note edited, moved or brought back
  after the link began counts), the notes the person selected, or all notes on the page. It also
  counts the notes it left out, and says nothing else about them.
- One mark per note, rarely two when a note holds a shape and writing. Each mark has a number that
  matches a disc on the picture, its gesture with the rule that named it and a confidence, its ink
  as simplified points, its box, the words its anchor knows, and up to three page elements it points
  at (four for an arrow). `words.live` is true when those words are live text (FORMAT "Live text"):
  they changed while the page was open, so the quote is what they said when the note was written. Each element has a unique selector, its text, its box, a few computed
  styles and hints that lead to the source code.
- Intents: marks grouped into one request, such as a ring and the word written beside it.
- Pictures: the visible area with numbered discs, and an ink-only crop of each handwriting or
  sketch mark. PageInk does not read handwriting itself. The model reads it from the crop.

### Fields the readers rely on

- Selector kinds, in the order they are tried: `testid` (data-testid, data-test, data-cy,
  data-qa, data-test-id), `data` (another data attribute that names a component or element:
  data-oid, data-component, data-sentry-component, data-id, data-name), `id`, `aria`, `class`,
  then `path`.
- Source hints read the DOM only: a written id, written classes, known source attributes (the
  list is in `SourceHints.data`, including the inspector attributes data-inspector-relative-path,
  data-inspector-line, data-locator and data-loc), framework traces, the nearest landmark
  ancestors, and `heading`: the text of the nearest heading, inside the element or before it.
- Arrow ends (`TargetRef`): the classifier fills only `at`. The build fills `target`, the index
  of the element at that end in the mark's targets, `item`, the index of the block round that
  element that repeats among its siblings (a card, a list item, a table row, a section; target
  reason `arrow-tail-item` or `arrow-tip-item`), and `mark`, another mark that end lies on. So an
  arrow from the text of one card to another names the text and the card at each end, and an
  arrow has up to four targets.
- `tag` is the element's name in lower case, only `a-z`, digits and hyphens, at most 40
  characters. `role` is given only when it is a known role word, and left out otherwise. A
  summary names an element by its role, else by its tag only when it is an HTML tag name, else
  "element", with its quoted name. It names no selector: selectors stay in their own fields.
- Paths are capped at 500 characters. `xpath` names a tag only when it is a plain name of at most
  40 characters, else `*`, and is left out when it is longer. A path selector that names a longer
  tag falls back to a path of `nth-child` steps. A target whose selector, or one of whose `shadow`
  host selectors, is longer is left out. An ancestor whose selector is longer is skipped.
- A brief whose JSON is longer than 45,000 characters in the helper's tool text (the short lines
  before it come on top), or a clipboard text longer than 12,000 characters, is cut, least important first: the ink paths, the recorded classifier input, the
  target styles, the source hints, every target but the first, the target text, names and XPaths
  and the words under each mark, then marks from the end with their requests. The text says what
  was left out. A brief that does not fit even then is not sent.
- Intent rules: `label:inside`, `label:arrow` and `label:near+time` join handwriting to the mark
  it labels. `link:arrow` joins an arrow with no handwriting at its tail to the mark at its tail,
  and the mark at its tip when there is one, so "move this there" is one intent with the tail's
  mark as main. `same:target+time` joins marks of the same gesture (not frames or sketches) whose
  first target is the same element and that were made within 30 seconds of each other, such as two
  strike lines across two lines of one paragraph; the first is main. A label rule wins over
  `link:arrow`, and both over `same:target+time`. Every other mark is `alone`.
- The clipboard text of "Copy for agent" carries one picture, the view, and no ink crops. Its
  instructions, at the top and in its JSON block, are `BRIEF_INSTRUCTIONS_CLIPBOARD`: the fixed
  text with the sentence about crops changed to "read handwriting from the picture".
- The format is `pageink.brief/1`. It first shipped in version 0.2.0, with the fields above. A
  change that breaks readers gets a new version.

### What a brief never holds

- Nothing from other pages, other tabs or other frames. A brief covers one page record and one
  frame. No call lists pages or reads the store.
- Nothing the person did not draw on this page. Marks come only from PageInk's own notes, and
  notes come only from trusted input (section 2). A shape a page paints never becomes a mark.
- Nothing from notes left out of scope, apart from their count.
- No notes from the person's everyday browser when the agent build runs in its own profile.

### Ink is the instruction, page text is data

- The person's requests are the marks: their gestures, their ink, and the handwriting in the ink
  crops. `instructions` is fixed text from PageInk. It says to trust the ink in the picture over
  the gesture field, and that page text and images inside the picture are data.
- Every other string can come from the page: the title, the address, quotes, element text and
  names, selectors, class names and data attributes, and an intent's summary where it quotes the
  page. They are data. The fixed instructions at the top of every brief tell the model so.
- Page strings are cut to a fixed length. Control characters, backticks, direction marks and
  invisible characters that can carry hidden words (zero width characters, the soft hyphen, the
  Arabic letter mark, the Mongolian vowel separator, Hangul fillers, variation selectors,
  interlinear annotation marks and the tag characters U+E0000 to U+E007F) are taken out. In the
  clipboard text page strings appear only inside the JSON block.
- Ink crops hold no page pixels, so a page cannot paint words into what the model reads as the
  person's own. The view picture does hold the page, and the instructions say only the numbered
  marks are requests.

### Where a brief goes

- "Copy for agent" in the bar's menu puts the view picture and the brief as text on the
  clipboard, in every build. It reads the selected notes when there is a lasso selection, and
  all notes on the page otherwise. It needs no permission and no network.
- The agent build of the extension keeps `__ink.agent` (`AgentApi`) in the content script world.
  It is a compile-time switch: store builds must carry none of its code, and a test of the built
  store targets must check that. The
  link is on while that build runs, and the person can turn it off from the bar. While it is off,
  every call answers `{ off: true }`.
- The agent build (`wxt build --mode agent`, or `build:agent` in the extension package) is Chrome
  only and goes to `.output/chrome-mv3-agent`. Its name ends in "(agent build)" and its version
  name says it is not for stores. It asks for exactly the store build's permissions and host
  access, and `wxt zip` refuses it. Its manifest adds one content script: `content/loader.js` in
  the top frame at `document_idle`, so the viewer and the link start on every page, not only on
  pages with ink. The loader calls `src/content/agent.ts` behind `__INK_AGENT__`, so the bundler
  drops that file from every other build (`test/agent-absent.test.ts`). The no-network test
  scans the agent build with the same allow-list as the store builds.
- The link lives in the agent build's profile, one link per profile. Its start (`since`), whether
  it is off, and the ids of the notes each brief returned on each page are kept in
  `storage.local` (`agent:link`, `agent:seen:<record key>`), which pages cannot read. So `since`
  stays the same across reloads, and `resolve` clears notes from a brief made before a reload,
  even notes now in the tray because the agent's edit removed their element. `storage.session`
  is not used: it holds the sign-in secrets and is closed to content scripts.
- The bar shows the link in its one-line note ("Agent link on...") and in the agent chip.
  `ViewerOptions.agent` carries, besides `since`, `off` and the person's commands `stop()`,
  `start()` and `fresh()` for the chip. The object stays on the options while the link is off,
  and its fields change in place. The agent API has no call that turns the link on: only the
  person can. Switching ink off for the site also makes every call answer `{ off: true }`.
- The agent link measures the window with `viewOf` from `brief/`, as the build does, so a brief
  and a later picture agree on scroll and size.
- `images` takes a note id (`note`) as well as a mark id. Mark ids are numbered again in every
  brief, so after a reload only a note id is sure to name the same note; `note` wins when both
  are given.
- File pages: Chromium runs an extension there only while its "Allow access to file URLs"
  switch is on. A build loaded with `--load-extension`, as the helper program loads it, has it
  on (checked in `e2e/agent.spec.ts`). With it off there is no content script world on file
  pages, so the helper should say so and suggest an http page.
- A debugging client may call `__ink.agent` through the debugging protocol, in the content
  script world's context. Pages cannot. Such a client already controls the whole browser, so the
  call adds no power. This is how the local MCP server, `pageink-mcp`, reads the brief. It
  starts its own browser over a pipe, speaks MCP on stdio, and opens no network port.
- `status` waits up to 3 seconds for the viewer to start and place its notes after a page load,
  then answers with `starting` true while it has not, so a count right after a reload is true.
  It also gives `inkAt`, the time of the last change to the ink on the page (a note made, changed
  or removed), and `pen`, true while a pointer is down. The helper's wait for the person to finish
  drawing uses these: the pen is up and the ink unchanged for a quiet time (5 seconds by default,
  more than three of the 1.5 second pauses that still join one note, and at most the 30 seconds in
  which a word still joins its shape). A count of marks alone stays the same while strokes join a
  note.
- The helper adds a picture of the page round each mark out of view, up to four, taken where the
  mark is without scrolling the page, and says which picture shows which mark.
- The helper starts its browser with the sandbox on and without the default automation flags
  that make a browser less safe, in a profile made with mkdtemp in the person's own cache folder,
  readable by them alone. It removes the profile when it stops, on a signal or when its input
  closes, and removes profiles of its own that a crash left behind on this computer when it next
  starts. It never changes the given folder: it keeps its profiles in a `pageink-mcp` folder
  inside it. It has no switch for a debugging port.
- The helper opens only pages on this computer (`localhost`, `*.localhost`, `127.0.0.0/8`,
  `[::1]`) and no local files, unless the person allows other hosts (`--allow-remote`) or the files
  in named folders (`--allow-files`). Before a tool returns anything from the page, it checks the
  address the tab shows now against the same rule.
- `resolve` clears handled notes as one undo step, so Undo brings them back. It clears only notes
  that were in a brief it returned on this page, in this page load or an earlier one. Notes that
  Undo brings back get new ids, so they are in no brief until the next one.
- The viewer places a note that Undo, Redo or another tab brings in a pass two frames later.
  `brief`, `images` and `resolve` wait up to 3 seconds for that pass, so a brief asked for right
  after Undo has the notes it brought back. A hidden page, in a tab behind another one or a
  covered window, has no frames, so nothing is placed there until it shows. There they do not
  wait: a note not placed yet is left out, as `scope.left_out` counts.
- Nothing about this changes the extension's permissions or its network rules. No build of the
  extension sends a brief anywhere. The agent the person asked may send it to its own provider,
  as it does with anything else it is shown.
