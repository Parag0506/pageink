// The view chunk must stay small and must not pull in the tools (CONTRACT 3, DESIGN 5).
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build, type Rolldown } from 'vite';
import { describe, expect, test } from 'vitest';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * Minified size budgets in bytes, set a little above what the chunks weighed when measured:
 * view 106,328 B, split view 110,901 B, tools 79,433 B. The view carries the quick path rung,
 * which places notes from their own block, the document text built in slices once the parser
 * is done, placement of notes as the page arrives, the clipping and hiding of notes in sections
 * that close, clip-path shapes, the top layer host for dialogs and popovers, translated pages
 * and private windows, and the store's deep checks of stored records, key checks and overflow
 * slots. The tools add the page drag rules, draw mode kept per site, the one-time hint and the
 * picture export. Docking added about 8.9 KB to the view: the search for free space around a
 * margin note, leaders that go round text, and the marker and popover for a note with no room.
 * Moving a just written note by as much as its anchor moved before the first pass added about
 * 0.2 KB: view 107,003 B, split view 111,604 B. Taking credentials out of addresses by value
 * (web tokens, random values under secret names) and the signed link names, and naming files the
 * folder's own way for the password lock, added about 1.0 KB: view 107,990 B, split view 112,571 B.
 * A docking read that skips content a closed section hides and stops at the end of its slice,
 * markers drawn from the pass's own measure, and settings read without waiting for a new device
 * id to be stored added 0.8 KB: view 108,776 B, split view 113,357 B. Both limits rose by that.
 * Taking on a device id another tab stored first: view 108,914 B, split view 113,500 B.
 * Leaving notes off the screen out of a frame pass, so the first paint waits only for the first
 * screen, and deciding a first-screen note in that frame when the page text builds in time, added
 * about 0.6 KB: view 109,035 B to 109,610 B, split view 113,625 B to 114,196 B. Both limits rose by that.
 * Keeping where anchors lie across passes, so a pass over a long backlog reads only the boxes its
 * budget allows, added 0.5 KB: view 110,125 B, split view 114,702 B. Both limits rose by that.
 * Reading a short page's whole text before its first-screen notes are placed: view 110,215 B, split
 * view 114,794 B. Both limits rose by that. Reading the page's colours in the first placement until
 * the page has painted, and checking a record without naming its fields unless one fails: view
 * 110,581 B, split view 115,161 B. Both limits rose by that. They stood at 110,607 B and
 * 115,186 B before the resolver learnt to end at the block a margin note was described on, when
 * that block is built from smaller blocks that repeat: view 110,894 B, split view 115,481 B.
 * The limits rose by 287 B and 295 B. Measuring the ink of a margin note where its box reaches
 * content, and leaving a note alone in the layout it was written in: view 111,372 B, split view
 * 115,965 B. The limits rose by the growth, 478 B and 484 B. A note deleted while it waits in the
 * tray leaving the tray at once: view 111,450 B, split view 116,197 B. The limits rose by the
 * growth, 78 B and 232 B. On a pinch zoomed page, the badge and the bar kept on the screen at
 * their own size, and notes pinned to fixed elements drawn on them: view 112,491 B, split view
 * 117,254 B. The limits rose by the growth, 1,041 B and 1,057 B. On a touch screen, draw mode
 * left on at a site offered on the bar instead of turned back on: view 112,770 B, split view
 * 117,533 B. The limits rose by the growth, 279 B and 279 B. Who writes on a touch screen, in the
 * state, and Draw left on coming back where only the pen writes: view 113,256 B, split view
 * 118,044 B. The limits rose by the growth, 486 B and 511 B. Draw left on coming back on a touch
 * laptop used with a mouse, since only a finger as the main pointer gets the offer: view 113,394 B,
 * split view 118,171 B. The limits rose by the growth, 138 B and 127 B. A phone or a tablet known
 * by its platform too, whatever pointer is attached: view 113,645 B, split view 118,422 B. The
 * limits rose by the growth, 251 B and 251 B. Tips that name no pen where none was used: view
 * 113,727 B, split view 118,504 B. The limits rose by the growth, 82 B and 82 B. Moved note
 * markers and the Draw handle no longer faded, so they stand out at 3:1: view 113,655 B, split
 * view 118,432 B. The limits did not change. Moved note markers that turn the selection colour
 * when pointed at or focused: view 113,687 B, split view 118,464 B. The limits did not change.
 * A finger that writes with Draw on only where the reader chose "One finger writes", with nothing
 * kept about a pen but a stylus touch: view 113,479 B, split view 118,264 B. The limits did not
 * change. The tip that says fingers scroll naming the bar's Finger button: view 113,492 B, split
 * view 118,277 B. The limits did not change. The tip pointing at the finger icon on the bar: view
 * 113,507 B, split view 118,292 B. The limits did not change. Moved notes that get their badge and
 * markers on a page that never goes quiet: view 113,575 B, split view 118,357 B. The limits did not
 * change. Frame notes that no frame shows waiting in the top page's tray, and a frame showing the
 * notes the top page gives it: view 113,809 B, split view 118,571 B. The limits did not change.
 * A subframe's viewer as a guest with no controls of its own, frame notes drawn over their frame by
 * the top page, the box chunk loaded with the live text chunk, resolver steps that wrap each other,
 * the check of a box part, and notes on boxes that never dock: view 113,696 B, split view 118,537 B.
 * To make room, the viewer of a site where ink is off went to a chunk of its own (app/off.ts, 703 B).
 * The limits did not change. Placing by references moved to the refs chunk, the first pass waits for
 * the chunks a page's notes need, and the second's hold on a note not found went: view 113,829 B,
 * split view 118,666 B. To make room, the placer keeps the elements it watches in sets, swaps its
 * map of clip owners instead of copying it, and checks its own hosts once. The limits did not change.
 * The approximate search went to a chunk of its own (anchor/fuzzy.ts, FUZZY_BUDGET), with the first
 * paint hidden until it is in when a note is not found: view 111,210 B, split view 116,089 B.
 * Where a box sits in the text and the text round it, moved from the box chunk to the text model
 * so the box chunk has room, and a note whose part of the page is gone sent to the tray: view
 * 111,524 B, split view 117,086 B. Words in a frame loaded with the chunks, a note written before the
 * box chunk given its box part, and the part of a box left visible moved from the tools to the
 * anchor geometry, to make room in the tools for the choice of anchor at writing time: view
 * 111,892 B, split view 117,891 B. The first paint held while notes near the screen wait for the
 * next frame: view 112,020 B, split view 118,019 B. The limits did not change. The link round an
 * element and the part of a box left visible, which only writing reads, moved from the anchor
 * geometry the view shares to a module of their own (anchor/visible.ts) that the tools load: split
 * view 118,386 B to 117,786 B, tools 88,761 B to 89,342 B. The limits did not change. A note that
 * moves with its element in the frame after a change to the page, a drawn note written in the pass
 * that places it again, and a full pass that reads the new text of changes still waiting: view
 * 112,837 B, split view 118,336 B. The limits did not change. The layer's pinch zoom read in its
 * first measure when it is made before the page's first paint: view 113,093 B, split view
 * 118,600 B. The limits did not change. The first pass on a page not painted yet run right after
 * that paint, with one check of the paint shared by the layer and the placer: view 113,130 B,
 * split view 118,643 B. That only once the parser is done: view 113,156 B, split view 118,669 B.
 * The limits did not change. The line of a block at a height, which only writing reads, moved to a
 * module of its own (anchor/lines.ts) that the tools load: split view 117,171 B. The placer's hold on
 * notes far away while the parser runs, which the full pass after each growth undid, went: view
 * 112,999 B, split view 117,016 B. A full pass after changes to content alone that resolves only the
 * notes they can concern, with the document text brought up to date block by block: view 113,873 B,
 * split view 117,883 B. The limits did not change. The refs chunk's watch stopped with the viewer:
 * view 113,876 B, split view 117,885 B. The limits did not change. A drawn note read whatever the
 * pass's clock says, or moved with its element when that kept its size, with the placer's idle
 * scheduling and its lists of notes by state shared: view 113,865 B, split view 117,882 B. The
 * limits did not change. Notes on bars that stay on the screen drawn in parts of the layer the
 * browser keeps with the bar, read again once a scroll stops: view 113,876 B, split view 117,923 B.
 * To make room, the tray for notes truly gone and the box part of notes written before the box
 * chunk moved from the view to the refs chunk. The limits did not change. Bars and floating
 * players joined, the quick rung given its deadline by the placer, a pass naming its frame mode
 * once, and a sticky reference's mark read by the store: view 113,782 B, split view 117,817 B. With the tip
 * as Draw turns on shown by the tools alone, once per page load, for 4 s: view 113,677 B, split
 * view 117,712 B. With the live text chunk loaded at the start for a note whose words say a time
 * of day: view 113,733 B, split view 117,768 B. The limits did not change. Eight pen and six
 * highlighter colours, packed as hex digits, the layer's custom properties made from the palette in a
 * loop, and the settings check of the bar's colours and the eraser's mode and radius: view 113,849 B,
 * split view 117,917 B. The limits did not change. The layer sets its attributes through one
 * helper, with an object of them, and its svg boxes through the one that sets a rect: view
 * 113,119 B, split view 117,175 B. The limits did not change. With ink on the content of app
 * frames joined: view 113,273 B, split view 117,335 B. The limits did not change. With notes on
 * centred and right-set clocks joined: view 113,426 B, split view 117,488 B. The limits did not
 * change. The placer holding document.fonts, whose listeners WebKit drops with an unheld script
 * object: view 113,438 B. The limit did not change. With the placer keeping a note inside the page's
 * sides after a width change, and the store reading a block's steady words: 113,710 B. Wet ink of the
 * stroke's width from the first sample, the highlighter blended as drawn, and a frame that takes the
 * bar's sizes as they change: view 113,474 B, split view 117,552 B. The limits did not change.
 * All four joined with the lasso that moves ink, the frames' references and the turn rules, made
 * shorter (helpers for transforms, styles and rectangles, one abort signal for the layer's
 * listeners): view 113,569 B, split view 117,695 B. The limits did not change.
 */
export const VIEW_BUDGET = 113_891;
/** The view as the browser loads it from a split build: the entry and the shared chunks it imports. */
export const VIEW_SPLIT_BUDGET = 118_683;
/**
 * Measured at 79,969 B once capture gained its optional stroke probe calls. Room at the end of
 * the page for a bar at the bottom edge, a grip drag held inside the screen, and a bar that
 * wraps into a second column on short screens added 1.9 KB: 80,441 B to 82,370 B. Text marks
 * that leave out a word the stroke only touches at an end, and a shape round the words of one
 * table cell that is anchored to those words, added 2.1 KB: 84,453 B. Asking again for a
 * refused picture of the page: 84,522 B. "Copy for agent" added 2,473 B: 86,995 B. That is the
 * part that stays with the bar: the menu item, the clipboard write that starts inside the reader's
 * tap (some browsers allow a write only there), the request for the brief chunk, and the agent
 * chip, which only the agent build shows. The limit rose by the same. A live stroke that stays
 * under the pen on a pinch zoomed page, on a canvas placed over the visual viewport and measured
 * where it really is, added 1,197 B: 88,192 B. The limit rose by the same. A grip drag that
 * follows the pointer on that page added 196 B: 88,388 B. The limit rose by the same. Letting go
 * of a gesture, the fingers and the pan guard when the page is hidden or put away: 88,672 B. The
 * limit rose by the growth, 284 B. Fingers that scroll once a pen has been used, the pen kept in
 * the settings, the choice of who writes in the bar's menu and the tips that say so: 90,341 B. The
 * limit rose by the growth, 1,669 B. The tips about fingers kept for a reader who uses a finger
 * or a pen: 90,428 B. The limit rose by the growth, 87 B. A live canvas that is placed again only
 * when the view moved, and keeps the full device pixel ratio at zoom 1: 90,516 B. The limit rose
 * by the growth, 88 B. A tip that lets the pen write through it: 90,536 B. The limit rose by the
 * growth, 20 B. Tips that name no pen where none was used: 90,617 B. The limit rose by the
 * growth, 81 B. The live canvas placed again after the page changes the style or the class of
 * <html>: 90,819 B. The limit rose by the growth, 202 B. A border on pressed tools and ink
 * coloured swatches in forced colours, and focus kept in the tray after Place or Delete from the
 * keyboard, less the button rules all:unset already sets: 90,876 B. The limit did not change.
 * A finger that writes with Draw on only where the reader chose "One finger writes", two choices
 * in the bar's menu, and nothing kept about a pen but a stylus touch: 90,531 B. The limit did not
 * change. Where fingers scroll, a Write with a finger button in the tip: 90,834 B. The limit did
 * not change. A Finger button on the bar in its place, with the choice out of the menu, and the
 * tip that says fingers scroll kept up: 90,518 B. The limit did not change. The finger as an icon
 * after the pen tools, with a title that says what a tap does: 90,768 B. The limit did not change.
 * The frame rule taken from the viewer instead of written out again: 90,658 B. The limit did not
 * change. A guest with no bar, its changes sent to the bar as undo steps, the bar taking a frame's
 * step, and new ink passed to the box chunk: 90,865 B. The limit did not change. A block in the
 * note's own column chosen over one in another column, with the part of a box left visible moved
 * to the anchor geometry in the view: 90,569 B. The limit did not change. Strokes whole across
 * a frame's edge: 90,943 B. The picture of the page, files, the clipboard for chat and thumbnails
 * went to the share chunk: 88,067 B. The limit did not change. The line of a block at a height
 * (anchor/lines.ts), which only writing reads, moved here from the code the view shares: 90,890 B.
 * The limit did not change. A pointerout that ends no stroke, and a pen sample with no pressure
 * that keeps the pressure before it: 90,874 B. The limit did not change. Ink described again
 * for a box that stays on the screen: 90,898 B. The limit did not change. The tip as Draw turns on:
 * once per page load, never on a site with ink or once a choice of who writes is saved, gone after
 * 4 s or at the first tap, scroll or stroke: 90,923 B. The limit did not change. A tool button
 * pressed again opens its options from a chunk of their own, the bar's colours kept in the settings,
 * the eraser's radius and mode: 90,533 B. To make room, the eraser and notes as Markdown went to
 * chunks of their own, which the tools load on first use. The limit did not change. With ink on
 * the content of app frames joined: 90,522 B. The limit did not change. The pointer in place of
 * the second pen, the pen's barrel button and the swatches in one colour: 90,896 B. The limit did
 * not change. Joined with the lasso that moves ink and the barrel button that the bar swaps for a
 * frame, made shorter (one listener table and abort signal, one attribute helper in the bar):
 * 90,803 B. The limit did not change.
 */
export const TOOLS_BUDGET = 90_924;
/**
 * The ink brief (targets, selectors, source hints, gestures, intents, pictures and text) is a
 * chunk of its own, loaded the first time "Copy for agent" or the agent link needs it. Measured
 * at 61,527 B. Taking invisible characters out of page text, naming elements only by known words,
 * a search off screen with no cap on the page's size, the repeating block round an arrow's end and
 * the same:target+time rule added 2,701 B: 64,228 B. The limit rose by the same. Capping paths
 * and leaving out made up roles, summaries without selectors, and cutting a long brief in a fixed
 * order that the text names added 1,889 B: 66,117 B. The limit rose by the same.
 */
export const BRIEF_BUDGET = 66_230;
/**
 * Live text (anchor/live.ts): numbers masked, the element that held the words, and the live
 * part of an anchor. A chunk of its own, which the view loads only when notes are missing, when
 * one sits on live text, or when the tools load. Measured at 6,607 B. The few lines that load it
 * fit in the view because its listeners and the placer's now go with an abort signal when they
 * are destroyed: view 113,745 B, split view 118,556 B, tools 90,695 B. Saying in the brief that
 * words are live took it to 66,160 B. The other limits did not change. A note held on its element
 * scaled by the font of the text it is measured from: 6,643 B. The limit is that plus about 10 B.
 * The document text brought up to date block by block after changes to content (patch), so a page
 * whose words change all the time never builds it again: 8,136 B. Words that say a time of day
 * known live at the first sight: 8,192 B. The chunk is new and unreleased, so its limit was set
 * once more to what it measures, plus about 10 B.
 */
export const LIVE_BUDGET = 8_202;
/**
 * Boxes (anchor/box.ts): ink over an ad, a video, a frame, a canvas or a picture tied to that box,
 * found again without its content, and a frame note drawn over its frame. A chunk of its own,
 * loaded together with the live text chunk. Measured at 6,885 B. The live text chunk is 6,683 B
 * beside it; its limit did not change. A slot that holds its box alone counted as the slot, a
 * scrolling level measured from its content, and a stable part with an id found by that id alone,
 * with where a box sits in the text moved to the view: 6,666 B. The box or a wrapper that kept its
 * width placing the note when the page round the box takes another width: 6,737 B. The limit did not
 * change. A box that floats passed over for a note written in the page's flow, and a layer in a
 * fixed box of its own not counted for a box under it: 7,045 B. A box that grew or shrank evenly in
 * another layout placing its note at its scale, and a note on a box in its slot hidden while the box
 * floats in another layout: 7,368 B. With those rules held only when the window has another width
 * than when the note was written: 7,447 B. The chunk is new and unreleased, so its limit was set to
 * what it measures, plus about 10 B. It shipped in 0.2.3 with that limit. A picture found as the
 * page's only one at its address taken wherever the page put it, with the scroll and rect helpers
 * shared from the text model: 7,452 B. The limit did not change.
 */
export const BOX_BUDGET = 7_457;
/**
 * References round notes that are not on words (anchor/refs.ts). A chunk of its own, loaded
 * together with the live text chunk. Measured at 3,241 B. With the placing by references in it, a
 * choice that keeps the page above content not its own, and votes by count: 3,279 B. References
 * per axis from the flow of the page (the row and what comes before the content), content rebuilt
 * while watched, and renewal at the load event: 4,625 B. Where the note sits in the flow of its
 * column instead of votes: 3,822 B. With an anchor outside its column placed by the references,
 * a column found by any of its texts, references renewed when strokes join a note, the element
 * itself first in a row, and bars and scrolling areas as flows of their own: 4,299 B. Notes on
 * live text left to the live step, no reference with an address longer than the store keeps, and
 * placed by them while nothing holds a note on live text: 4,363 B. The live text step's element held
 * to the same rule as the anchor, and a note under words not the page's own kept on the block's
 * edge: 4,577 B. References that place a joined note in any layout: 4,641 B. The block before the
 * column, kept for content first in its column and asked when it and the column disagree: 5,212 B.
 * A surface the host marked for ink taken as the page's own with all in it: 6,387 B. What the
 * parser puts in counted as the page's own, now that the chunk can come while the page parses:
 * 6,467 B. Its watch on the page stopped when the viewer is destroyed: 6,526 B. The parts of the
 * layer that keep notes on fixed bars, screen edges and sticky elements, the screen edges read from
 * them, and the tray step and box parts moved here from the view: 10,146 B. A screen edge that
 * places its note in every pass and is never gone, a stroke the bar's only when most of its ink is
 * on it, and the part anchored as a bar is: 10,508 B. With a note on a player that floats shown
 * only while it floats, what tells a floating box from a bar, notes saved before references kept
 * off a floating copy, a stroke described again when most of it is off a box that stays on the
 * screen, a banner sticky at the bottom and its notes saved by 034891d: 12,684 B. With a stroke
 * across boxes that stay on the screen together given to the one with the larger share when they
 * hold half of it: 13,255 B. With a note saved before references on a player while it floated
 * given the references of new ink there: 13,846 B. With a note on a floating player placed by the
 * player, also when its frame is swapped, and the screen read through the visual viewport when
 * pinched: 14,272 B. With a note on a bar hidden while a transform slides the bar off the screen:
 * 14,403 B. With the box beside a note not on words kept as a reference (k 6) and placing it in
 * another layout, and a note on a box in its slot hidden while that box floats: 15,348 B. With words
 * of content not the page's own no longer placing a note in another layout: 15,487 B. With a note
 * beside a box that is not in its slot hidden, and such words not found placing it by its
 * references: 15,607 B. With a note beside a box not in its slot in another layout hidden
 * there: 15,587 B. With a block found by its steady words, a note on its own element in the page's flow
 * placed by it, and a note on a box that is not there hidden in another layout: 16,104 B. With a block's width kept, an x over it at its width now: 16,198 B. With that share only for a note on a player's or an
 * ad's words, and a box note hidden only when its path finds nothing: 16,351 B. With the bars seen in this
 * load kept, so a stroke over one empty for a moment is still the bar's: 17,565 B. Joined, with
 * no box of ours and no app's frame in the page's flow taken for such a bar: 17,785 B. With a sticky
 * part that keeps only what is left of a top margin that passed through its block: 17,796 B. With
 * no references learned for a note while its live part is on its way: 17,808 B. The
 * chunk is new and unreleased, so its limit was set once more to what the
 * finished mechanism measures, plus a little.
 */
export const REFS_BUDGET = 17_820;
/**
 * Approximate search (anchor/fuzzy.ts) and the string matcher it uses: a chunk of its own, loaded
 * with the live text chunk when a note is not found, since most pages find every quote as it was
 * written. It holds the search for a changed quote and the near places live text looks at.
 * Measured at 3,141 B. Taking it out of the view: view 113,837 B to 111,210 B, split view
 * 118,670 B to 116,089 B; the live chunk 6,683 B to 6,514 B. Those limits did not change.
 */
export const FUZZY_BUDGET = 3_160;
/**
 * Words in a frame (anchor/inframe.ts): a note over a frame whose document the top page can read
 * follows the frame's words. A chunk of its own, loaded with the live text chunk. New and
 * unreleased: its limit was set once to what it measures (1,578 B), plus a little.
 */
export const INFRAME_BUDGET = 1_640;
/**
 * What the tools do now and then (app/share.ts): the picture of the page, files, the clipboard for
 * chat and the thumbnail of a note on the screen. A chunk of its own, which the tools load the first
 * time one is used. Taking it out of the tools took them from 90,943 B to 88,067 B. Measured at 3,574 B.
 */
export const SHARE_BUDGET = 3_590;
/**
 * The options of a tool on the bar (ui/opts.ts): colours and sizes for a pen button and the
 * highlighter, what the eraser takes and its size. A chunk of its own, which the bar loads the first
 * time a tool button is pressed again while its tool is in use. Measured at 5,184 B.
 */
export const OPTS_BUDGET = 5_200;
/**
 * The eraser (app/eraser.ts), with the eraser that cuts (app/cut.ts and strokes/erase.ts): a chunk
 * of its own, which the tools load when the eraser is picked, or at its first stroke. Measured at
 * 4,109 B. It took the eraser out of the tools, which load it when it is picked, to make room for
 * the options. The cut that ends on the circle, swept between samples, made it 5,342 B. Finding
 * the segments a pass may reach by a search along x, and the boxes tested before the exact cut:
 * 5,761 B.
 */
export const ERASER_BUDGET = 5_790;
/**
 * Notes as Markdown (store/md.ts), which the tools load the first time "Save notes as
 * Markdown" is used. It went to a chunk of its own to make room in the tools for the options of a
 * tool. Measured at 1,021 B.
 */
export const MD_BUDGET = 1_040;
/**
 * The pointer's red dot and fading trail (capture/pointer.ts), which the live canvas loads the
 * first time the pointer is used. It writes nothing. Measured at 727 B.
 */
export const POINTER_BUDGET = 750;
/**
 * Ink on a frame's content (anchor/framed.ts): the colours of what is under ink over a frame, and
 * notes that follow a frame's own scroll, cut to its box. New and unreleased: the limit is set to
 * what the chunk measures, 4,399 B, plus a little. Its bar swatches of both colours took the tools
 * to 90,890 B, with the names, tips and open states of the bar's buttons set by one helper each.
 * The view went to 113,874 B and the split view to 117,924 B for the chunk's place in the first
 * pass and the box part's `s` and `th` in the store's checks. The limits did not change.
 * Giving each frame the ink of its notes to draw on its own content, so the browser moves it with
 * that content, took the chunk to 5,502 B; still unreleased, the limit was set once more.
 * One theme per note by a vote of 49 points took it to 5,808 B; the limit was set once more.
 * Notes in an element of the frame that scrolls (a part for each scroller) took it to 6,073 B.
 * A note on an app frame placed where the frame finds what it is on, and hidden while the frame
 * does not, with the references the frame makes for notes written before them kept, took it to
 * 7,286 B; still unreleased, the limit was set once more. Notes the frame keeps finding while
 * one is selected, and ink the page writes on the content (a move) on what the nearest shown note
 * is on: 7,691 B; the limit was set once more. Joined with the lasso that moves ink (asking the
 * frames what they show when a move starts, and a part that keeps telling its frame about a note the
 * lasso holds) and without the swatch's second theme: 7,886 B. A note written before references
 * laid on a view once, as a step the bar undoes, never again once taken back, and told to the frame
 * with the scroll it was written at, and none the reader took back told to the frame: 8,519 B; the limit was set once more.
 */
export const FRAMED_BUDGET = 8_525;

async function bundle(entry: string, external: (id: string) => boolean) {
  const out = await build({
    configFile: false,
    logLevel: 'silent',
    build: {
      write: false,
      minify: true,
      modulePreload: false,
      rollupOptions: {
        input: here(entry),
        external,
        preserveEntrySignatures: 'strict',
        output: { format: 'es' },
      },
    },
  });
  const list = (Array.isArray(out) ? out : [out]) as Rolldown.RolldownOutput[];
  const chunks = list.flatMap((o) => o.output).filter((c): c is Rolldown.OutputChunk => c.type === 'chunk');
  return chunks.map((c) => ({
    name: c.fileName,
    imports: c.imports,
    entry: c.isEntry,
    size: Buffer.byteLength(c.code),
    gz: gzipSync(c.code).length,
    modules: c.moduleIds,
    code: c.code,
  }));
}

const isTools = (id: string) => id === './tools' || /[\\/]app[\\/]tools(\.ts)?$/.test(id);
const isLive = (id: string) => id === '../anchor/live' || /[\\/]anchor[\\/]live(\.ts)?$/.test(id);
const isOff = (id: string) => id === './off' || /[\\/]app[\\/]off(\.ts)?$/.test(id);
const isBox = (id: string) => id === '../anchor/box' || /[\\/]anchor[\\/]box(\.ts)?$/.test(id);
const isRefs = (id: string) => id === '../anchor/refs' || /[\\/]anchor[\\/]refs(\.ts)?$/.test(id);
const isFuzzy = (id: string) => id === '../anchor/fuzzy' || /[\\/]anchor[\\/]fuzzy(\.ts)?$/.test(id);
const isInFrame = (id: string) => id === '../anchor/inframe' || /[\\/]anchor[\\/]inframe(\.ts)?$/.test(id);
/** The chunks the tools load on first use, by the modules each holds, alone. */
const LATER: Record<string, RegExp> = {
  share: /app[\\/]share\.ts$/,
  opts: /ui[\\/]opts\.ts$/,
  eraser: /app[\\/](eraser|cut)\.ts$|strokes[\\/]erase\.ts$/,
  pointer: /capture[\\/]pointer\.ts$/,
  md: /store[\\/]md\.ts$/,
};
const isFramed = (id: string) => id === '../anchor/framed' || /[\\/]anchor[\\/]framed(\.ts)?$/.test(id);

describe('chunks', () => {
  test('the view chunk has no capture, ui or notes code and fits its budget', async () => {
    const [view, ...rest] = await bundle(
      './view.ts',
      (id) =>
        isTools(id) ||
        isLive(id) ||
        isBox(id) ||
        isRefs(id) ||
        isOff(id) ||
        isFuzzy(id) ||
        isInFrame(id) ||
        isFramed(id),
    );
    expect(rest).toEqual([]);
    const banned = view!.modules.filter((m) =>
      /[\\/](capture|ui|notes)[\\/]|anchor[\\/](describe|mark)\.ts|store[\\/](sync|markdown)\.ts|fflate/.test(
        m,
      ),
    );
    expect(banned).toEqual([]);
    expect(view!.code).toContain('./tools');
    expect(view!.code).toContain('../anchor/live');
    expect(view!.code).toContain('../anchor/box');
    expect(view!.code).toContain('../anchor/refs');
    expect(view!.code).toContain('../anchor/fuzzy');
    expect(view!.code).toContain('../anchor/inframe');
    expect(view!.code).toContain('../anchor/framed');
    expect(view!.modules.filter((m) => /approx-string-match/.test(m))).toEqual([]);
    console.info(`view chunk: ${view!.size} bytes minified, ${view!.gz} gzipped`);
    expect(view!.size).toBeLessThan(VIEW_BUDGET);
  }, 60_000);

  test('the tools chunk, split from the view as the browser loads it, fits its budget', async () => {
    const chunks = await bundle('./view.ts', () => false);
    const entry = chunks.find((c) => c.entry)!;
    // What the view loads up front: the entry and the shared chunks it imports statically.
    const up = new Set([entry.name, ...entry.imports]);
    const viewSize = chunks.filter((c) => up.has(c.name)).reduce((n, c) => n + c.size, 0);
    const live = chunks.filter(
      (c) => !up.has(c.name) && c.modules.some((m) => /anchor[\\/]live\.ts$/.test(m)),
    );
    expect(live).toHaveLength(1);
    // Shared code stays with the view: the live chunk holds only what live text adds.
    expect(live[0]!.modules.filter((m) => !/anchor[\\/]live\.ts$/.test(m))).toEqual([]);
    const box = chunks.filter((c) => !up.has(c.name) && c.modules.some((m) => /anchor[\\/]box\.ts$/.test(m)));
    expect(box).toHaveLength(1);
    // The box chunk too holds only what boxes add.
    expect(box[0]!.modules.filter((m) => !/anchor[\\/]box\.ts$/.test(m))).toEqual([]);
    const refs = chunks.filter(
      (c) => !up.has(c.name) && c.modules.some((m) => /anchor[\\/]refs\.ts$/.test(m)),
    );
    expect(refs).toHaveLength(1);
    // The refs chunk holds only what references add.
    expect(refs[0]!.modules.filter((m) => !/anchor[\\/]refs\.ts$/.test(m))).toEqual([]);
    const off = chunks.filter((c) => !up.has(c.name) && c.modules.some((m) => /app[\\/]off\.ts$/.test(m)));
    expect(off).toHaveLength(1);
    expect(off[0]!.modules.filter((m) => !/app[\\/]off\.ts$/.test(m))).toEqual([]);
    // The approximate search and the string matcher it uses: one chunk, which the live chunk imports.
    const fuzzy = chunks.filter(
      (c) => !up.has(c.name) && c.modules.some((m) => /anchor[\\/]fuzzy\.ts$/.test(m)),
    );
    expect(fuzzy).toHaveLength(1);
    expect(fuzzy[0]!.modules.filter((m) => !/anchor[\\/]fuzzy\.ts$|approx-string-match/.test(m))).toEqual([]);
    // The words in a frame the top page can read.
    const inframe = chunks.filter(
      (c) => !up.has(c.name) && c.modules.some((m) => /anchor[\\/]inframe\.ts$/.test(m)),
    );
    expect(inframe).toHaveLength(1);
    expect(inframe[0]!.modules.filter((m) => !/anchor[\\/]inframe\.ts$/.test(m))).toEqual([]);
    // Ink on a frame's content.
    const framed = chunks.filter(
      (c) => !up.has(c.name) && c.modules.some((m) => /anchor[\\/]framed\.ts$/.test(m)),
    );
    expect(framed).toHaveLength(1);
    expect(framed[0]!.modules.filter((m) => !/anchor[\\/]framed\.ts$/.test(m))).toEqual([]);
    const lazy = new Set([live[0], box[0], refs[0], off[0], fuzzy[0], inframe[0], framed[0]]);
    const later = chunks.filter((c) => !up.has(c.name) && !lazy.has(c));
    const main = later.find((c) => c.modules.some((m) => /app[\\/]tools\.ts$/.test(m)));
    expect(main).toBeTruthy();
    // The tools: their chunk and what it imports statically. The brief chunk loads only on its first use.
    const toolsNames = new Set([main!.name, ...main!.imports.filter((n) => !up.has(n))]);
    const tools = later.filter((c) => toolsNames.has(c.name));
    // Each chunk the tools load on first use holds only its own modules, and the tools import it only then.
    const first: Record<string, (typeof later)[number]> = {};
    for (const [k, re] of Object.entries(LATER)) {
      const found = later.filter((c) => c.modules.some((m) => re.test(m)));
      expect(found, k).toHaveLength(1);
      expect(
        found[0]!.modules.filter((m) => !re.test(m)),
        k,
      ).toEqual([]);
      expect(toolsNames.has(found[0]!.name), k).toBe(false);
      first[k] = found[0]!;
    }
    const share = [first.share!];
    const firstUse = new Set(Object.values(first));
    const brief = later.filter((c) => !toolsNames.has(c.name) && !firstUse.has(c));
    expect(tools.flatMap((c) => c.modules).filter((m) => /[\\/]brief[\\/]/.test(m))).toEqual([]);
    expect(brief.flatMap((c) => c.modules).some((m) => /brief[\\/]build\.ts$/.test(m))).toBe(true);
    // Shared code stays with the view; the tools chunk holds only what drawing adds.
    expect(
      tools.flatMap((c) => c.modules).filter((m) => /place[\\/]placer|anchor[\\/]resolve/.test(m)),
    ).toEqual([]);
    const size = tools.reduce((n, c) => n + c.size, 0);
    const gz = tools.reduce((n, c) => n + c.gz, 0);
    const briefSize = brief.reduce((n, c) => n + c.size, 0);
    console.info(
      `split build: view ${viewSize} bytes, tools ${size} bytes minified (${gz} gzipped), brief ${briefSize} bytes, live ${live[0]!.size} bytes, box ${box[0]!.size} bytes, share ${share[0]!.size} bytes, refs ${refs[0]!.size} bytes, off ${off[0]!.size} bytes, fuzzy ${fuzzy[0]!.size} bytes, inframe ${inframe[0]!.size} bytes, opts ${first.opts!.size} bytes, eraser ${first.eraser!.size} bytes, pointer ${first.pointer!.size} bytes, md ${first.md!.size} bytes, framed ${framed[0]!.size} bytes`,
    );
    expect(viewSize).toBeLessThan(VIEW_SPLIT_BUDGET);
    expect(size).toBeLessThan(TOOLS_BUDGET);
    expect(briefSize).toBeLessThan(BRIEF_BUDGET);
    expect(live[0]!.size).toBeLessThan(LIVE_BUDGET);
    expect(box[0]!.size).toBeLessThan(BOX_BUDGET);
    expect(refs[0]!.size).toBeLessThan(REFS_BUDGET);
    expect(fuzzy[0]!.size).toBeLessThan(FUZZY_BUDGET);
    expect(inframe[0]!.size).toBeLessThan(INFRAME_BUDGET);
    expect(share[0]!.size).toBeLessThan(SHARE_BUDGET);
    expect(first.opts!.size).toBeLessThan(OPTS_BUDGET);
    expect(first.eraser!.size).toBeLessThan(ERASER_BUDGET);
    expect(first.pointer!.size).toBeLessThan(POINTER_BUDGET);
    expect(first.md!.size).toBeLessThan(MD_BUDGET);
    expect(framed[0]!.size).toBeLessThan(FRAMED_BUDGET);
  }, 60_000);
});
