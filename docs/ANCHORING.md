# Anchoring

How PageInk keeps a handwritten note on the content it was written on, when the page reflows or its text
changes. This page describes what the code does. [DESIGN.md](DESIGN.md) section 7 states the intent,
[FORMAT.md](FORMAT.md) the stored shape, and [CONTRACT.md](CONTRACT.md) section 3 the module boundaries.
The code is in `packages/core/src/anchor/`, `place/` and `notes/`.

The measured numbers are in one place: the table under [Results](#results), which
`corepack pnpm results` rewrites from the latest test set run. The prose below does not repeat them.

## The problem

A web page is not a fixed sheet. The same article is laid out differently at each window width, zoom and
font size. Its text is edited, sections move, ids and classes are renamed, and some pages build their
content late or recycle it. Ink written on a page must find the same content again under all of these,
or say plainly that it cannot. Placing a note on the wrong words is worse than not placing it.

## 1. Grouping strokes into notes

Strokes written together form one note, which moves as one rigid piece (`notes/group.ts`).
A stroke joins an existing note when it starts within 1.5 s of that note's last stroke ending, its box is
within 40 px of the note's box, and it was made with the same tool. When several notes qualify, the
nearest wins, then the most recent. Otherwise the stroke starts a new note. The lasso selects ink, and
a stroke counts as selected when more than half of its points are inside the lasso. Selected ink that is
moved is anchored again where it is let go; strokes moved out of a note become a note of their own.

## 2. Choosing an anchor

When a note is finished, `describe` looks at what lies under it (`anchor/describe.ts`). It samples the
note's box: the centre point plus a grid of 3 to 7 points each way, looking through the ink overlay with
the caret and element hit tests.

- **Media.** If at least half the samples in view land on an image, figure, table, video, canvas or an
  element marked `data-ink-media`, the anchor is `media`. The centre sample counts twice. The nearest
  ancestor with `data-ink-media` always wins; host pages and the PDF viewer use it to mark fixed surfaces.
  One case on a table is text instead: a shape drawn round the words of one cell, such as a circle
  round a value. It is taken as that when the words under the note, in the cell with the most samples
  on text, fit in one quote, at least three quarters of them lie inside the note's box, and the box
  reaches no more than two line heights past them. Such a note follows its words when rows grow or a
  label wraps. A mark over several cells, or over part of a long cell, is on the table. So is the caption.
- **Box.** Once the box chunk is in (it comes with the live text chunk, and with the tools), ink that
  lies mostly over an embedded box whose content the page does not control is tied to that box: a
  frame, a video, a canvas, an embed or an object, a picture, or a player or ad slot that is mainly one
  of them. For a frame, a video, a canvas, an embed or an object a quarter of the samples is enough,
  so a note half over an ad and half over the page beside it, or across two ads, gets this one anchor
  and is placed by the page's own part round the box (below), never by the ad's address or id. A
  box that stays on the screen, on a bar or a player that floats, takes the note only when most of
  the ink is on it (section 8, "One stroke, one owner"). Over a frame, a video, a canvas, an embed or an object, the timer, title and buttons over it
  wherever the player keeps them, and any other layer with few words over the box, count for the box,
  so a running timer or a video title never becomes the quote, and a note on a player's edge is held
  like the rest of its notes.
  The anchor is `media` on the box, with a `box` part that finds the box without its content (FORMAT
  "Boxes"). Ink over the words of an article beside a picture stays on the words.
- **Text.** If the centre lands on a glyph, or at least 15% of the samples in view do, the anchor is
  `text`. The quote is the text under the note, widened to whole words and capped at 200 characters.
- **Block.** Otherwise the note sits beside text: in a margin or between paragraphs. It is tied to the
  nearest block, scored by horizontal and vertical gap and overlap. Blocks more than 160 px away
  vertically are not considered. A block in the note's own column (inside the element the ink is on)
  wins over one in another column: a note in the gutter beside an in-text ad is tied to the
  article round it, never to a side rail's list level with it, which a script may build in another
  order on every load. `place` records the side (`left`, `right`, `on`, `above`, `below`). The
  quote is the line the note is level with, or the first or last line for notes above or below.
  A note below a block is tied to the words of the block's last line, as `text` with `place`
  `below`: when the block wraps again, as in a column that gets wider or narrower, the note keeps
  its place by the start of those words, not by the block's bottom edge. Words that are not the page's
  own (section 8), such as a player's, change: under them the note keeps the block's bottom edge.
  A note written over a frame, a video or a canvas before the box chunk came in gets its box part
  (FORMAT "Boxes") once it is placed, from where it is drawn: no write path stores a note on such a
  box that no read path can place once the box shows other content.
- **Viewport.** If nothing usable is near, the note is tied to the nearest element with a stable id or a
  landmark role, or else only to its fraction of the document, and a small thumbnail is kept.

- **References.** A note that is not on words, and a note on words that are not the page's own (a
  player's title), also keeps up to four elements of the page's own round it, with the distance it
  was written at (`refs`, section 8 and FORMAT "References").

Every anchor stores all the locators that exist, so later steps have several independent ways back:

| Locator             | What it is                                                              |
| ------------------- | ----------------------------------------------------------------------- |
| `quote`             | The exact words, plus 32 characters of prefix and suffix                |
| `path`              | A stable id when there is one, a CSS path and an XPath to the element   |
| `pos`               | Start and end offsets in the document text (FORMAT.md, "Document text") |
| `hash`              | A hash of the block's normalised text                                   |
| `media`             | Source address, alt text and caption, for media anchors                 |
| `link`              | The address of the link the anchor sits in or contains                  |
| `frac`              | The note's position as a fraction of the document when it was written   |
| `scroller`, `frame` | The inner scrolling area or the embedded frame the anchor lives in      |
| `box`               | The embedded box the ink is on, its wrappers and the text round them    |
| `refs`              | Up to four elements of the page's own round the note, with distances    |

The note's strokes are stored relative to the anchor's origin (FORMAT.md, "Units"), never relative to the
page. `describe` and `resolve` are two halves of one mapping: on an unchanged page, resolving a fresh
anchor gives back the origin `describe` measured.

## 3. Finding anchors again: the ladder

`resolve` tries each method in order and stops at the first that passes its check
(`anchor/resolve.ts`, `anchor/search.ts`). Every step checks the quote; no step trusts an element just
because it was found.

1. **Structural path.** Find the element by id, then CSS path, then XPath. Search for the quote inside
   it. Accept when the prefix and suffix agree well (context score 0.8 or more), or fairly well (0.5 or
   more) and the block hash matches. A block anchor with an empty quote is accepted only on a hash match.
2. **Exact quote search** over the whole document text. Each match is scored from how well its prefix
   and suffix agree. Ties go to the match nearest the stored text position. A quote with no context to
   compare must be at least 8 characters and appear once. Otherwise a match needs a context score of 0.5,
   or must be the only match and at least 32 characters long, or the only match, at least 24 characters
   and with a context score of 0.25.
3. **Approximate quote search** with `approx-string-match`, which tolerates edits inside and around the
   passage. It allows up to one error per five characters, at most 48. Quotes under 4 characters are not
   searched this way. On long pages it first looks near the stored position and accepts a match there
   only at a high score.
4. **Live text.** Words that change while the page is open (a clock, a counter, a price, a score,
   "3 minutes ago") are looked for with every number masked, together with "am", "pm" or a time unit
   after it. A match must sit in a row whose own words agree with the saved prefix or suffix: the row is
   the nearest element round the match that holds other words, such as a table row and its label, or the
   line that names a city. When two rows agree as well, nothing is taken. A long quote may also differ in
   a quarter of its masked characters where the whole saved context of one side is there. When the
   ladder found the same number in another row, the masked match wins if its surroundings agree better.
   Then the element that held the words: the same node while the page is open, and on a later load, for a note whose words were seen to
   change, the element whose row agrees with the row saved in the anchor's `live` part. The note keeps its
   offset from the start of that element's text, scaled by the font of that text, as the ladder scales
   it. A label in a smaller font at the start of a clock's box keeps the note at its size. This step is a chunk of its own (`anchor/live.ts`). It
   runs after the ladder, except for an anchor known to be live, where the masked numbers come first: a
   number alone can match a look-alike, and the row label tells them apart. Words that say a time of
   day are known live from the first sight, so the step that places a note on a clock does not change
   the first time the minute does. The quick path rung,
   which places notes before the page's text is built, leaves such an anchor to this step: it needs
   the exact words, so it would answer only while a clock shows what it showed when the note was
   written, and the step that places the note would change with the clock. FORMAT "Live text" has the
   stored part.
5. **Box.** A note with a `box` part is found by its box (`anchor/box.ts`, a chunk of its own that
   comes with the live text chunk). A box from outside the page (a frame, a video, a canvas, an embed,
   an object) is placed first by the page's own element round it: the stable ancestor of its
   wrappers, found by its id, or round the place the wrappers sat in by its path and tag, when it is
   shown and about as wide as when the note was written (an ad script may fold its own container). The note is
   drawn at the distance it was written at from that element. So it never depends on the box: not on
   whether the ad came, when, which ad, its size, its place, or whether it went. The site moving
   that element moves the note; the site moving the slot elsewhere leaves the note where it was
   written on the page. Only when the anchor has no stable ancestor, or the page has none at its
   place, is the box looked for itself, as follows; a picture after its own ladder. The box is found
   by its id, its path or its tag, and the text just
   outside it and its wrappers must agree on each side that has words. Two boxes that agree as well
   are a guess, and a guess goes to the tray, so a note never moves to a look-alike slot or card. A box
   from outside the page that is gone for good lets the note climb to the wrapper or the stable section
   that is left, at the same place. The ink scales only with a box of the same shape; a box that
   shows other content, or none, keeps the ink at its own size where it was on the page. A box of no
   size leaves its note shown where it was: a note never goes and comes back as ads are swapped. When
   the page takes another layout (the device turned, another window width) and the box itself grew
   or shrank evenly, as a site sizes its ads and its player with the screen, the box places the note
   at its new scale, wherever the page put it: the stable part round it took another shape, so its
   place says nothing of where the box went. On the clock site the player in its slot is 400 by 225
   in landscape and 349 by 197 in portrait; a loop written mostly on it was placed at its landscape
   distance from that stable part, and in portrait lay 225 px off the player, on the ad to its left
   on the owner's iPad. In another layout than the one it was written in, a note on a box in its slot
   is not drawn while the box floats: no level left in the page kept its size, so where the slot is
   is not known, and the floating copy is not what it was written on. In another layout a note whose
   anchor is on words of content that is not the page's own and not a box, as a player's ticking
   timer next to the empty page the note is in, is placed by its references, not by those words:
   they go where the player goes, and on the clock site after a turn such a note followed the timer
   into the floating player and hung off its corner. A note that is not a text note, written right beside a
   box in the page's flow (within 120 px on its rows), keeps that box as a reference, `k` 6, and in
   another layout is placed beside it at its scale. Such a note is not renewed while that box is
   missing: an ad or a player comes in late, and the page round it has another shape till then.
   In another layout, while that box is not in its slot (it floats, or the player that holds it is
   built again) the note is hidden, not in the tray: the slot and the note beside it are off the
   screen, and the references round it, measured in the layout written in, could put it on the box.
   In the layout written in, with the section that held both gone, the note goes to the tray.
   The same rule holds for a note on a box: in another layout, while its box is not there (an ad
   the site leaves out at that width), it is hidden and waits, not in the tray, and is back on the
   box when the box is. A block reference is found by its words with every digit as 0, else by its
   steady words (every word it draws but those with a digit), as a row of city clocks the site
   puts in again each minute; never by its steady words when a block of its kind beside it has
   them too: two rows alike, and its path may have found the other. In another layout a note whose
   anchor is found on its own element, the page's or content a script put in that holds no box,
   in the page's flow, is placed by that element, as a loop round a city clock in a row a script
   built. A block reference keeps the block's width (`w`): in another layout a note whose words
   are a player's or an ad's keeps its anchor's share of the block's width, so a loop in the empty
   page under the row of city clocks, written 250 px left of the video, stays in the empty page in
   portrait instead of on the video. Other notes keep their x from the block's left edge, as the
   page's own content does. And after a width change no note lies mostly past the page's sides: the
   placer moves it in; one that only reaches over a side stays with what it is round. In another layout, a note not on a box
   whose words are not found now, their element gone or not the page's own block in its column (a
   player's timer while the player swaps its frame or is built again), is placed by its
   references, the nearest first, as when the words are found. The
   box rules for another layout (a look-alike box of the same shape, a floating copy) hold only when
   the window has another width than when the note was written. Ink
   over a frame is the page's and is found this way over the frame element (FORMAT "Frames"). A note an
   earlier version wrote inside a frame is found the same way; its words are the frame's, so it never
   goes on the top page's words. Ink on the content of an app in a frame that PageInk runs in is
   anchored twice: on the frame's box here, and in the frame's own document by the same describe
   and ladder (`box.s.r`, FORMAT "Boxes"). The frame finds it again each time its content changes,
   so the note follows its words when the width changes and hides while the app shows another view.
   One ladder: words, then live text, then the box, then the tray.
6. **References.** A note with `refs` that no step found is placed where two or more of them agree,
   with no wait. In the layout it was written in, two or more that agree on another place than the
   step that found it win too, and so do they when that step found it on content that is not the
   page's own. Section 8 has the rules.
7. **Tray.** If nothing passes, the note goes to the moved notes tray (section 7). For a note over a
   box from outside the page that means the page's own part round it is gone, never that an ad is
   missing, late or another.

Notes on boxes and on live text wait for their chunk before their first pass, not in the tray, unless
they have references: those are placed in the first pass, by their anchor or else by the references. The
loader starts both chunks as it starts when the page's record has such notes, so they are placed
with the page's other notes. A note whose words say a time of day counts as on live text here,
also before its `live` part is saved: without the chunk it would leave the page for a frame when
the minute changes, until the chunk came in.

A note beside a block is measured from that block's box, so every step must end at the block that was
described. That block can be built from smaller blocks, as a formula is built from its symbols, and
the quote can start inside one of them. In step 1 the twin check therefore looks at the block the path
names, not at the small block where the quote starts. In steps 2 and 3 the search climbs from the
match to the block with the stored hash, else to the nearest block of the same tag that holds text
itself. Without this, a note beside a centred formula was measured from one symbol and landed on the
other side of the formula.

Media anchors have their own steps: the path if the tag and a source, file name, caption or alt still
match; then the same source address; the same file name; the same caption; the same alt text; and last,
the same kind of element with matching text around it. Repeats are separated by their surrounding text.

Viewport anchors use the path with a tag check, then the stored page fraction.

If the page changed while resolving, the document text is rebuilt once and the note tried again.
The resolver caches the document text, so resolving many notes costs one text build.

**Before the document text exists.** Building the text of a long page takes tens of milliseconds, too
long for the first paint. So the first placement uses step 1 alone, on a text model of the anchor's own
block (`quick` in `anchor/resolve.ts`). That model is widened by neighbouring blocks, then by a parent,
only as far as the stored prefix and suffix need, and its text is exactly the full text over those
nodes, so the quote and context checks give the same answers. It skips the one check that needs the
whole page: whether the block has an identical twin elsewhere. It may spend 1 ms on one note's
blocks, so one note does not take the frame from the others. A note on the screen, not drawn yet,
that it could not decide in that time is tried once more in the same pass with a read budget of
its own, while the parser still runs or the page's text cannot be built in what is left of the
pass. Words whose context reaches into the next section, as a clock above the article, need the
blocks round them; on a slow processor that took longer than 1 ms, the first pass of the load had
spent its budget, and the note was painted a frame or more after its words in about one load in
eight. A note on a box from outside the page (a frame, a video, a canvas, an embed, an object) is
left to the box rung, which keeps its size as the box shows other content; a note on an image (`img`)
keeps step 1, since a picture is looked for by its own ladder before the box rung. Before, a note on a
picture waited for the whole text with the box notes: on a long article it was drawn 100 to 180 ms
after the picture, while the notes beside it were drawn with their words. Notes it still cannot
decide wait. Meanwhile
the document text is built in slices of about 6 ms. Once it is ready, every note is resolved by the full
ladder: waiting notes are placed, and quick placements are checked and moved if the ladder disagrees.
On the test set pairs, quick placements agree with the full ladder on every note they decide. On a page
that keeps changing, the text may never finish in slices; a note that has waited a second is then
resolved by the full ladder in a normal pass.

## 4. The similarity bar

The approximate step is where a wrong place can come from, so its bar is strict and was set on the test
set with the goal of keeping wrong places under 2%. A candidate's score is 0.6 times the quote similarity
(one minus errors over length) plus 0.4 times the context similarity (a length-weighted edit similarity
of the prefix and suffix). A match must have a quote similarity of at least 0.8 and a combined score of
at least 0.78. Quotes under 24 characters also need a context similarity of at least 0.6, because short
quotes match too many places.

Below the bar, the note goes to the tray. A miss is recoverable with one tap; a wrong place misleads.

## 5. Placement and docking

Once an anchor is found, the note is placed at the anchor's origin plus its stored offset, times one
scale factor (`place/`). For text and block anchors the factor is the anchor element's font size now
over its size when the note was written, so notes grow with zoom and reader font size. For media it is
the element's width now over then. Viewport notes are not scaled.

Words on one line that is set to the centre or the right grow and shrink round that point, as a
clock's digits do in a proportional face. A text anchor found on such a line keeps that point: its
origin moves along the line by half (centre) or all (right) of the change in the words' width since
the note was written (its `frame.w` times the scale).

Layout reads are done for all notes in one pass and writes in the next, so placement never makes the page
lay out twice. A pass runs right after the browser's own layout, from a resize observation, so its reads
never force a layout and its ink is painted in the same frame. Each pass stops reading after about 6 ms;
the rest follow in idle time. Notes near the screen are placed first, judged by the box of the element
their path points at. A note already drawn is written in the pass that places it again, wherever it is
on the page, so no frame paints it where its content no longer is.

**A note moves with its content.** When the page changes, a pass runs in the next frame, after that
frame's layout. A placed note whose element moved there and kept its size is placed from its last
result, moved by as much, so it moves in the frame that first paints its content in the new place: a
reordered row, a block put in above, a slot moved elsewhere. The full search, with the page's new text,
runs once the changes settle (25 ms, at most 100 ms). A full pass that runs before then, from a change
of size, reads the new text at once and takes the place of that search. A pass before it that still
reads the old text, such as one for a fixed note on scroll, never takes a drawn note off: not found
there is not an answer, so the note keeps its drawing until the full search decides.

**What a change costs.** One change, or one burst of them, costs that frame pass and one full search.
After changes to content alone (text changed, elements put in or taken out), the full search
resolves only the notes they can concern:

- a note not placed yet, in the tray or waiting, since new content may be what it waits for;
- a note whose element is gone, holds a changed node or came in with new nodes;
- a note whose element changed its size;
- a note placed by the boxes or references round it or by the page's size, a note in fixed or
  sticky content, a docked note, and a margin note that read what is around it to tell whether it fits.

A note whose element moved and kept its size moves with it from its last result. Any other note is
checked by the box of its element alone. Every note is resolved, as before, when a change may move or
hide content anywhere: a block round a changed node that changed its size (the nearest box laid out
as a block), or whose size is not known yet because nothing in it changed before; an attribute that
opens, closes or styles something (`class`, `style`, `hidden`, `open`, `aria-expanded`,
`aria-hidden`); a style sheet put in, changed or taken out; a `toggle`, `close`, `transitionend` or
`animationend` event; a change of the window, the visual viewport or the orientation; web fonts or
images that finish loading; a change of size the `ResizeObserver` sees; and a burst of more than 255
changes. The document text is brought up to date block by block (`Resolver.refresh`, done by the live
text chunk): each block the text holds round a changed node is walked again, and what follows it
moves by as much. It is built again after a change of style, a change right in `<body>`, more than
eight blocks at once, or before the live text chunk is in. `place/scope.browser.test.ts` holds the
counts and a test for each case where every note is resolved; `anchor/patch.browser.test.ts` checks
the text brought up to date against a full walk.

**Docking.** A margin note stays where it was written while that spot is inside the page and on no
content. Two rules say when it is on content. The first: in the layout the note was written in, it
never is. The reader put it there, on whatever was there. The layout is the one it was written in
when the anchor block has the width and height stored with the note, its text has the stored size, and
the window has the stored width (`asWritten` in `place/geom.ts`). The second, for every other layout:
the ink is measured, not the box around it. The box of handwriting is mostly empty, so a word with a
long tail has a box that reaches the next button or the next line while no ink is on it. The placer
walks along the strokes and takes the share of their length that lies on a text line, image or control
(`inkOn`). Up to a fifth, the note stays: a tail or a loop may cross a line. Over a fifth, the note
would lie on the content, and it docks. A note that would reach past a side of the page docks in any
layout. A note under a block's last words (`text` with `place` `below`) is tied to those words so
that it follows them when the block wraps again; it keeps its place by them in every layout, also on
content of another flow that its words came over (the paragraph after a row whose height an ad
sets), and docks only past a side of the page. The page reaches as far right as those words do: a
row wider than the window, as in a zoomed page, puts them past its edge, and the note stays under
them there.

When it has to leave, it docks into free space near its block, in this order: the same side, when
the gutter beside the text is wide enough for at least three quarters of the ink's size; the other
side; the gap above the block; the gap below it; the nearest gap between blocks further away, within
about a screen; then either side down to half size. Free means no line of text, image, control or
other ink under the note. The placer reads this only for a note whose spot is taken: the boxes of the
blocks around it first, then the text pieces of those blocks, all in the read phase and kept for the
pass, so wide layouts cost nothing more. The note is scaled down to fit, never below half size.

With no free space, as in a phone-width column of tight paragraphs, the note folds into a small marker
in the nearest free sliver: at the end of its line, at the block's top corner, or at the page edge
beside the line. Hover with a pen or a mouse, a tap, or Enter on the focused marker shows the ink at
reading size in a popover; leaving, a tap elsewhere or Escape hides it. The note unfolds by itself when
the layout has room again.

A thin leader with a dot joins a docked note to the nearest edge of its line. It goes round the text
through the gutter when a straight line would cross words, and it is left out when the note sits right
next to its line. A docked note keeps its place on small layout changes: it holds that place down to
nine tenths of the usual limit, and an earlier place in the order must clear its limit by as much to
take over. Docked notes never overlap each other or other ink. Docking changes where a note is drawn,
never its anchor, so a note docked on a narrow window is back where it was written when the window is
wide again. Text marks, notes written on the content itself, notes in inner scrolling areas, notes
on fixed or sticky elements and notes on embedded boxes do not dock.

**Collapsed and hidden content.** A note is painted only where its content is. The resolver lists
the ancestors that clip the anchor (overflow other than visible on an axis, or paint containment;
an absolutely positioned anchor escapes those below its containing block, a fixed one all but
transformed ones). An ancestor cuts the note only on an axis where it is cutting its own content
right now, so a wrapper that clips nothing, such as a float clearfix, never cuts a margin note. The
layer cuts each note to the box they leave, and the placer follows their size from its
`ResizeObserver`, in the callback itself, so an accordion closing over a note cuts the ink at the same
line as the text in every frame. Content that is closed, hidden or transparent (a closed `<details>`,
`hidden`, `hidden="until-found"`, display none, visibility hidden, opacity 0, a closed popover or
dialog, a clip with nothing left) hides its notes. Such a note is hidden with its content: not
waiting, not missing, never in the tray, the badge or a marker, and it returns in place when the
content shows. It stays hidden only while the element its path points at still holds the quote;
otherwise it is missing, so a section deleted while closed sends its notes to the tray. Writing
follows the same rules: describe never anchors to content that is transparent or clipped away under
the pen, and ink written on a menu or panel open over the page anchors to it, not to the page behind.
One limit remains: `clip-path` is followed only as a box. A simple shape cuts to its own box, a
circle or ellipse to the box around it, and any other shape to the element's box. Ink on an open
popover or a modal dialog is drawn in hosts of its own in the top layer, above it: one for the
highlighter, which blends with the dialog under it, and one for the pen. In a browser without
the popover top layer, ink on a modal dialog is drawn under it.

**When placement runs again:** window resizes, a `ResizeObserver` on anchor elements, web fonts
finishing, images loading, a `MutationObserver` (notes follow their elements in the next frame, the
full search is debounced 25 ms, at most 100 ms) for content and for
the attributes that open and close things (`class`, `style`, `hidden`, `open`, `aria-expanded`,
`aria-hidden`), `toggle`, `close`, `transitionend` and `animationend` events, a `ResizeObserver` on
`<body>` and on clipping ancestors, theme attribute
changes, orientation and visual viewport changes, and in-page navigation (Navigation API, `popstate`,
`hashchange`, and an address check after DOM changes). Notes inside inner scrolling areas follow their
area through one passive scroll listener. Nothing runs on scroll for normal pages.

## 6. Text marks

Highlights, underlines and strike-throughs follow the words, not the pixels (`anchor/mark.ts`). A
highlighter or pen stroke becomes a text mark when it is close to straight (at least 12 px wide, slope
under 0.3, path no longer than 1.35 times its chord, little deviation), its height is under 1.5 times
the line height, and at least 60% of probe points along it land on one line of text. A pen line under
the middle of the line is an underline, through the middle a strike-through. The highlighter always
makes a highlight. A circle or bracket around words stays as ink, anchored `text`.

The mark covers whole words. A word at either end of the stroke is part of the mark only when the
stroke runs along at least 60% of its width. A narrow word, such as "a" or "I", needs more: a quarter
of the line height, or four fifths of the word when it is narrower than that. So a stroke that runs
a little past the last word, or starts a little before the first, does not take in the neighbour.
The stop or comma after the last word is marked when the stroke reaches it.

A text mark stores the covered text range and a style, with no strokes. On every placement it is drawn
fresh from the range's line boxes, with a slight hand-drawn wobble that is seeded from the note id so it
looks the same every time. It rewraps with the text at any width or zoom.

Marks are recognised on one line at a time. A highlight drawn across two lines stays as ink.

## 7. The moved notes tray

Nothing is lost silently. A note whose anchor is not found waits in the tray on that page
(`ui/ui.ts`). The tray lists notes in page order by their stored height, each with a small drawing of
the ink, the saved words, a status ("Waiting for the page" while the page may still be building, else
"Passage not found") and where on the page it was (near the top, middle or end). A link is shown when
the anchor had one; it is clickable only for `http` and `https` addresses.

**Place** closes the tray and waits for one tap on the page. The note is anchored again where the tap
lands, with the same `describe` used for new ink. Notes that wait for late content are retried every time
the page changes, and leave the tray by themselves when their passage appears.

## 8. Late and changing content

Pages fill parts of themselves late or keep changing them: ads, players, embeds, clocks, prices,
banners. A note over, across or beside such a part must show at once on load, must not depend on that
part, and must not blink or jump unless the page's own content round it moved.

**What we compared.** Five ways to hold such a note, on one test page in variants (a script-built
player, an ad frame, a ticking clock; filled at once, late by 2 s or 5 s, never, with another clip or
size, folded, moved, swapped, replaced every 0.7 s, re-rendered, a banner or a picture above, a block
inserted between paragraphs, a paragraph removed or edited, a narrower column). Eight notes per
variant, as the owner wrote on time.is: across an ad's edge, across a player's edge, below it, inside
it, in a margin, in a gap, beside a clock, beside a column's text. The truth is the place relative to
the page's own content the note belongs to. 144 cases per way, the same in Chromium, WebKit and Firefox:

| way                                                   | shown before late content | placed | within 4 px | lost | code, min | record |
| ----------------------------------------------------- | ------------------------: | -----: | ----------: | ---: | --------: | -----: |
| (a) one nearest stable element                        |                       99% |    97% |         93% |   3% |   1,556 B |  109 B |
| (b) four references round the note, weighted vote     |                      100% |   100% |         97% |   0% |   2,205 B |  437 B |
| (c) the site's slot container chain                   |                       65% |    95% |         92% |   5% |   1,277 B |  145 B |
| (d) place within the stable section, else the page    |                      100% |   100% |         77% |   0% |   1,294 B |   85 B |
| (e) the anchor, unless the references agree elsewhere |                      100% |   100% |         97% |   0% |   2,471 B |  437 B |

Each way was also run with four tests of "the page's own": any element, not inside a player or slot,
there when the document was parsed, not rebuilt while watched. With any element, (a) and (b) followed
the player's words: lost when the player did not come, 726 px off when it moved. The best test was
"there when the page was first seen and not a player's chrome". The cases (b) and (e) missed are a
column 100 px narrower (24 px, the paragraphs reflow) and a folded slot (40 px), where the truth itself
is open to doubt.

**The choice.** The anchor holds the note while it is found on content that holds still, as before:
it carries the note's own meaning (its words, its side, its docking and its scale). References round
the note place it when the anchor is not found or not the page's own, and two or more that agree win
over an anchor that moved apart from them, in the layout written in. That is (e) where the anchor is
good and (b) where it is not: no case lost, the anchor's semantics kept under resize, zoom and text
size, about 2.4 KB of code in a chunk of its own and 450 B in the viewer, and about 300 B per note.

**One mechanism.** References are the one way a note holds to the page round late content. They
live in the refs chunk, with their placing, their choice and their renewal. The viewer knows from the
record which chunks the notes need: a note not on words, or with `live`, `refs` or `frame`. When a shown
note needs them, the first pass waits for them, so every note of the page is placed in that one pass.
A page whose notes are all on words waits for nothing.

**The page's own content.** No browser API says what a script added. The page's own content is what
was there when the page was first seen (when the refs chunk came in). Not its own: an element added
after that (an ad, a slot's content, a player a script builds or rebuilds, a block a script puts in),
an embedded box (a frame, a video, a canvas, an embed or an object), an element that is mostly (two
thirds of its area) one element that is not its own (a player round its video), and an element whose
drawn elements are all not its own and which has no words of its own (a slot that holds only an ad).
A node taken out and put back in the same turn is moved, not added: a clock moved to the front of
its row stays the page's own. An element whose elements are taken out and others put in is rebuilt
while watched and is not. Roles such as player or ad are never the rule. A surface the host marked
for ink (`data-ink-media`), as a page of the PDF viewer, is its own with all in it, whenever it is
built: the host draws it, often on a canvas it draws again at every zoom, and says it is what the page
shows. So its size is the layout, and a note on it is scaled with it when the page is zoomed.

**Where it sits in the flow.** Votes between references in different layout contexts were the root
of the last misses: for a note over an in-text slot, words in the side column (whose place across
depends on the slots' widths) outvoted the paragraph right before the slot, and two clocks of a
reordered row outvoted it too. In the flow of a page a block is placed by its column and by what
comes before it in that column. So a note keeps exactly that, at block level:

- what it is on: the outermost element under the ink that is not the page's own (a slot, a player, a
  frame), else its anchor's element;
- its column: the element right round that, which is the page's own;
- the block before: the nearest element before it in that column that is the page's own, drawn, and
  ends above its top. Elements beside it in a row (a side column, the other clocks) never count, and
  neither does anything in another column;
- in a row, the element it is on, when that is the page's own, comes first: a row may be reordered
  (a clock moved to the front), and the column's place across is then another clock's;
- when what it is on is the first thing in its column, so there is no block before: the block before
  the column, the nearest element of the page's own before the column (or before an element round
  it) that ends above its top, and in that, down to its last block of words;
- the block after: the nearest element after it in that column that is the page's own, drawn, and
  starts below its bottom, measured from its top edge.

The block before tells the place from its bottom edge, the column from its top edge; both from
their left edge across. Kept in that order, the first found decides on each axis: when the block
before is gone or its words changed, the column takes over. Content that is not the page's own
between a block and what the note is on may change size or go (a slot above an ad frame that is
empty on the next load), so such a gap cannot be trusted; what lies in each gap is known when the
note is written. The block after comes first in the order when the gap before holds such content
and its own gap does not, or is shorter. Else it does not take part in the order, and only tells
which place is over the content, as the block before the column does. The block before the column does not
take part in that order. It tells its place from its bottom edge too, and it speaks only when it and
the column disagree by more than 2 px. Two things make them disagree, and they look the same from the
two references: the content the note was over moved out of the column's top (an in-text slot put
between the paragraphs before the column, which pushes the column down), or something else came
between them (a notice put in above a slot). The content tells which: it is found by the anchor's
exact path only, never by a look-alike, and the place where the note's anchor box (its size when
written) has its centre on that content wins. The same holds for the blocks before and after what
the note is on: when the place found is not over the content and one of them gives a place more
than 2 px from it that is, that one wins. When the content is not found, is the page's own, or
lies under both places or neither, the column decides. So the note's place always comes from the
page's own content; the content not its own only chooses between two such places. The column is known by its path and its
first words, found anywhere in it, so a change in any of its blocks or a block put in before them
does not lose it, and another page with the same path does not find it. Content that is not the
page's own is never a reference. A fixed or sticky bar and an inner scrolling area are each a flow of
their own: a note in one takes references in it only, as its place there does not change with the
page's scroll (or the area's), and moves with them like its anchor.

**Bars pinned to the screen.** A fixed bar has one thing that is always there: the screen edge it is
pinned to. A note on such a bar keeps that edge as its last reference (`k` 4): the top or the bottom
edge, the one the bar is nearer to when written, and across, the middle of the screen when the
content the note is on is centred there, else the nearer side. Its offsets from that point are the
note's. The edge alone places the note, in every pass and every layout, whatever its anchor or its
other references find: the bar on it changes with its ad. On the real clock site its wrapper, fixed
inside a footer fixed to the bottom, grew to 90 px, shrank to its close button (38 by 0 px, then 26
px high), took an ad 970 px wide (the wrapper 1008 px wide, wider than the screen) and was hidden
while another network's bar showed; a note placed by that wrapper jumped with each change and hid
with it. So the note is shown with the page and never goes to the tray for the bar's sake, whether
the bar or its ad came, came late, never, or was swapped or hidden. A screen that changes size or
turns keeps the note at the same distance from the same edge. Such a note is not renewed: the edge
is always found. A stroke partly over a bar and partly over the page follows the rule for every
box that stays on the screen ("One stroke, one owner" below).
A note is one drawing with one place, so it is drawn whole, in one part of the layer, at its own
size, never split at the bar's edge or stretched. Before, a stroke that only met an ad on the bar
kept the screen edge while its anchor was on the page's words above, and the two took turns: in the
layout it was written in, the words placed it, in the page's flow, so it scrolled with the page. A
sticky element is in the flow of its container until the page scrolls past it, and only within that
container: content that is itself sticky keeps references in the flow of its column, measured from
where it sits in that flow, also when written while it sticks, and no screen edge.

**Bars that stay.** A note on something that stays on the screen while the page scrolls is drawn in
a part of the layer that the browser itself keeps there, so it is on it in every frame of a scroll,
a fling, the pull past the top and the shrinking and return of Safari's toolbar and its tab bar, and
no script runs for it while the page scrolls.
Mobile Safari scrolls the page ahead of the page's scripts, so a note placed again by a script on
each scroll trails its bar by the distance scrolled. The parts (`anchor/refs.ts`, `InkPart`):

- On a fixed bar, and for a note placed by a screen edge: a surface fixed to the same edge, anchored
  as a bar on it is: a fixed box across the screen, left and right 0, on the top or bottom edge with
  no height, the surface hanging from it at the left, the middle or the right. Safari moves the edges
  of fixed boxes as its toolbar shrinks and comes back, and the surface moves with them, as the bar
  does. The points a
  screen edge reference is measured from are read from these surfaces, not from the size of the
  page's root, which stays at the small size: a note written while the toolbar is small keeps its
  place on the bar when it is large again.
- On a sticky element: a surface sticky as the element is. Its box is the element's containing
  block, and in it the surface sits where the element sits in the flow, as tall, with the same
  insets and bottom margin. The browser sticks it and lets it go over the same stretch of the page
  as the element, so there is no jump when the element sticks or lets go. Where the element sits in
  the flow is read while it does not stick; first seen while it sticks, from the block before it.
  An element stuck to the top is at or below that place, one stuck to the bottom at or above it. An
  empty block holds the surface's place in the part, not a margin: the browser keeps a sticky
  element's margins inside its box, so with a margin a surface stuck to the bottom could not rise.
  A banner sticky at the bottom of the screen keeps its note in every frame of a scroll too.
- References of a note whose content is itself sticky are marked (`s`): they were measured where
  the content sits in the flow. Notes saved by 034891d have no mark, and their references were
  measured where the content stuck when written, which depends on how far the page was scrolled
  then. Such a note is placed by its own place on that content: the box part's level on the sticky
  element, else its anchor found in it, so it is on the content where it was written.
- A note whose content is itself sticky, placed by its references in the flow of the page, is
  moved by as much as the element sticks now, and goes in its part. With the element gone, the
  references place it where the element sat in the flow.

A note just written, or with a stroke joined to it, is drawn there from the place found, not from
the writer's pose: that pose is kept against the note's element, which for a note by a screen edge
is the root of the page, and the root does not move with a bar. Once a scroll stops, one pass reads
where these notes are, for the tools and the picture of the screen. Their place from the part's
origin has not changed, so it writes nothing to them. A note in a scrolling area, a note in a frame
and a note in the top layer (a modal dialog, an open popover) are drawn as before.

**Bars that go.** A screen edge is never gone, so a note by one never goes to the tray: closed with
its X, emptied, hidden, swapped for another ad, grown or shrunk, its bar may come back, and on the
next load it comes late. A bar the page slides off the screen with a transform, still there and
shown, hides its note while it lies wholly off the screen, and the note comes back with it. The
browser does not move the note while the bar slides: it is hidden or shown at the pass that follows.
A bar the page makes sticky keeps its note on it, in a part sticky as the bar is. The note stays by its edge and is on the bar again when it comes back. On
the real clock site the note across the bottom ad went to the tray on each load until the footer
came, 0.3 to 0.5 s in (its first reference, the footer, was not there yet, which said its part of
the page was gone), then sat by the footer's empty close column, away from its place, until the ad
came 2.5 to 3 s in.

**Players that float.** Many sites pop a video player out of its slot when the slot scrolls out of
view: it floats in a corner of the screen, often smaller, and goes back when the slot comes back.
Sites do it four ways: the same element made fixed, with or without a placeholder left in the slot;
the player moved into a fixed box; a second player in a fixed box while the first is hidden or
paused; and a frame element made fixed. time.is makes the same element fixed (seen in the iPad
simulator: the same element of the tree, at the same size, in the bottom right corner above the
sticky ad). A note written on the player in its slot belongs to the slot. Its references are the
page's own blocks round the slot, so it stays there and scrolls with the page while the player
floats, at its size, and is over the player again when it comes back. A stroke across the player's
edge is one note and goes the same way. A fixed element is not laid out in its parent, so it never
makes its parent "mostly" content that is not the page's own. A note written on the player while it
floats is on a fixed flow of its own, with no element of the page's own in it, so it keeps the
screen edge (`k` 4). What it is on ends at the fixed box: the slot it left, which may now hold only a
placeholder, is not under the ink. When that box floats, the reference is marked as floating (`f`).
Such a note is shown only while the content its anchor's path finds is shown and fixed. Otherwise it
is hidden, never in the tray: at the top of the page, with the player back in its slot, or on a load
before the player floats. A screen edge always places its note, but only once that check has passed,
so a hidden note stays hidden in every pass, also the one after a scroll. While it shows, it is drawn
in the part fixed to its corner, as a note on a bar is, so the browser keeps it on the player in every
frame of a scroll and no script runs for it.
The player's own element may change while it floats: a player swaps the frame of an ad break for a
video element, or the next video comes in a frame with another id, and the real clock site gives its
frame a new id on every load. So the content the note's path finds, else what floats where its screen
edge puts the box it was written on, counts as that box. A note on a box (a frame, a video) of the
size written is then placed by that box, from its corner: it goes where the box floats, also when the
page moves the player into another fixed wrapper. The screen edge places it only when no such box is
there. Pinched, the box fixed elements are laid out in is not where the page is scrolled to in Safari:
Safari's scroll is where the zoomed view is, inside that box. The box is read as the view's place on
the page less its offset in the box (`visualViewport`), so the screen edge a bar or a player is pinned
to is the right one at any zoom. Before, at about 2.2 times, a player 105 px above the bottom edge was
taken for one nearer the top edge, its note was held at the top edge, and it jumped off the player by
up to 616 pt when the view moved.
A second player the page makes in another corner does not take the note: its path and its corner
find the first. When the first is gone and another box floats where the note's screen edge puts the
box it was written on, of the size written, the note shows on that one, whatever its id or wrapper.
A player closed, removed or put back in its slot hides its note; nothing is left floating.

**One stroke, one owner.** A bar and a player that floats are both boxes that stay on the screen.
A stroke that lies partly on such boxes and partly on the page goes with what most of it is on,
measured when it is written. When the boxes under it together hold at least half of the ink's box,
it stays on the screen and belongs to the one box with the larger share of it; a tie goes to the bar.
So a loop across a player that floats right above a bottom bar, half on each or with a gap between
them, stays on the screen and is held by the browser in every frame of a scroll. Before, with a gap
between them, neither box held half of it, so it was the page's and scrolled with it. It is then that
box's: it keeps the screen edge, and what
it is on ends at that box. When its anchor was found on the other box or on the page, it is tied to
what of its own box is most under the ink. On a bar it always shows; on a player that floats it
shows only while the player floats. Otherwise it is the page's. It is described again as if the
boxes were not there, so its anchor and its references are the page's words and blocks under and beside it, and it scrolls with the page. This holds also
when a quarter or more of it lies on a video or an ad frame in the box, which for a box in the
page's flow is enough to tie a note to it. A person writing mostly on the page means the page. A
note is one drawing, so it is drawn whole, in one part of the layer, never split at the box's edge.

**A box empty for a moment.** Who owns a stroke is the box under it, not what the box holds at the
instant of the lift. An ad bar is empty for a moment while its ad is put in again: its frame taken
out, of no size or hidden, the bar collapsed to a border or less, made again in its place, or its
frame swapped. The refs chunk keeps the boxes that stay on the screen and hold a frame, a video or
the like, seen in this load, with their last rect on the screen. One collapsed (8 px or thinner),
hidden, no longer fixed or gone is empty from that moment. At the lift, when the boxes under the ink
hold less than half of it, one of those that held at least half of it at its last rect, empty for
no more than 1.2 s, owns it: the ink keeps the screen edge that box was pinned to (`k` 4, `f` when it
floated), and its anchor is that box's path with no words, so the page's words under it never place
it. The time rule: a box empty for more than 1.2 s is closed for good, and a stroke written there
after is the page's. A stroke is described once, at the lift; nothing is written again later. A
viewer whose references came in after the box was already empty has no last rect for it: such a
stroke, the first on the page, is the page's. A box of ours (the layer, or one with the mark) is
never kept. And an app's frame in the page's flow under the middle of the ink owns it (section 3): a bar
empty over it for a moment never does.

**Floating or a bar.** A fixed box floats when one of these holds. The refs chunk saw the page make
it, or something in it that holds a box, fixed by a change of class or style in this load, or move a
player into it. It is held off the screen's top and bottom edges. Or it is still in a slot of the
page's column: beside a placeholder (an empty element with a size), or in an element that sits, alone
or inside others, between two blocks of the page's own. A bar is put at the start or the end of the
body, or in a wrapper there, and keeps today's rule: a note on it keeps showing whether its ad comes
or not. Where it can still be wrong: a player moved into a box flush to the top or bottom edge, or a
second player in such a box, on a load where the chunk came in after it floated, counts as a bar;
an ad bar flush to an edge in a wrapper that also holds an empty element with a size, or that sits
between two blocks of the page's own, counts as floating, so a note on it hides when its ad does not
come. The check only reads layout: what the page does to the box, not what it is called.

**A layer over a box.** The few words of a layer over a frame or a video count for that box when a
note is written. A layer in a fixed box of its own that does not hold the box, as a player that floats
over an ad of the page, does not: it lies over the box only while the page scrolls under it.

**Notes saved before references.** A note with no references (from 0.2.1, or saved before them) is
never placed on content that floats. The box step passes over a box that floats and climbs to the
wrapper left in the page, at the saved place there, when one kept its size; when none did, or the
note has no box part and the element its path names floats, it waits in the tray until the player is
back in its slot, where it is placed and renewed as before. A player of the page hidden while a second
one floats does not hide such a note: content not the page's own never hides a note.
One kind of such note was written on the player while it floated: before 0.2.3 a stroke across a
player that floats and the ad bar under it, with neither holding half of it, was saved on the
player's frame with no references, and the wrapper's saved place then scrolled it with the page, on
every load, after 0.2.3 too. A player floats only while its slot is out of view, so the place such a
note was saved at, which the page's own levels round the player give, lies away from the slot (the
slot at least as big as the player). When that is so, the note is laid on the player as it was
written there, at its saved place on the player, and its ink is told the rule of new ink ("One
stroke, one owner"): when boxes that stay on the screen hold half of it, it gets the references new
ink would get there, a screen edge with them, and from then on stays on the screen as new ink does.
Else it waits for the player to be back in its slot, as before. A note saved over the slot, in the
player there, is never moved to the corner.

So a note inside a slot, across any of its edges or on its bottom edge stays where it was in its
column when the slot grows, shrinks, folds, moves, is removed or keeps no room, and moves when a
block or a picture comes above. Elements below the ink are never taken: content put in between
moves them.

**When they decide.** The layout written in is the page's: the same window width, and the same
text size of the page's own content the note is found on. The size of content that is not the
page's own, as an ad of another size, is not the layout. The quick rung, before the page's text is
built, and the full ladder after it decide the same way, so a page whose text is rebuilt at each
tick of a clock does not change the step that places a note. The anchor found on its own element, which is the page's own, stands: a note
on or right under the page's words belongs to them and follows them when they reflow. References
decide, in the layout the note was written in, when the anchor's own element is gone, is not the
page's own, or the anchor is found only by what is round its element (a box found by its slot's
place). They also decide when the anchor's element is not right inside the column: the column is
the element right round what the note was on, so the ink was then over content that was not the
page's own. That matters for content a script builds before the page is first seen, such as an ad
network's markup: it looks like the page's own until it changes, but the note written over it
knows better. The same holds for the element the live text step keeps a note on: it places the note
only when it is the page's own and right inside the column. Words in an ad or a player change, and
another slot often shows the same words with other numbers. In another layout an anchor found
stands, except one whose own element is the page's own but not right inside the column, as the words
a joined note began on above an ad: the column places it there too. When the quick rung does not decide and the anchor's element is there and the page's own,
the full ladder runs; otherwise the references place the note at once. No vote and no agreement
margin are needed: there is one place per axis, and which one is fixed by the flow.

**Renewal.** Once the page has loaded (its load event), at the first pass that places a note on the
screen in the layout it was written in, a note gets new references, measured where it is drawn, when it
has none or some are not found. A note that strokes join gets new ones at the next pass that shows it:
its anchor is from its first stroke, and the ink may now be over more, such as an ad. So a note begun
on the page's words and carried on over a slot is placed by the slot's column. When all are found, the page round the note may only have another
shape for now (a slot with no room yet), and references measured then could be wrong later.

**Constants.** One is left. "Mostly" is two thirds of an element's area. Measured with the core tests
of stable and box (29 tests): at two thirds all pass; at one third a row with a slot and a side column
(the slot is 53% of the row) counts as not the page's own, and the two player tests fail; at four thirds
(never) a player's chrome round its video counts as the page's own (the video is 90% of it), and the
same two tests fail. On the lab page the slot pair is 35% of its row and the player 90% of its frame,
so the value sits between what a layout holds and what a player is. The 3 px agreement margin, the
count of references and the eight levels of the earlier "mostly" test are gone: the flow rule fixes
which reference speaks and how far up "mostly" is asked (an element is its own as soon as it holds
words or an element of its own).

**Same frame.** When the body or an anchor changes size, the browser reports it after its layout and
before its paint. With the body among them, the pass runs right there, so the notes move in the same
frame as the page. Other changes are placed in the next frame.

**Truly gone.** A note that only its references place goes to the tray when the part of the page it
was written in is gone: the first of its references (the page's own element nearest to it) is not in
the document, or the element with a stable id round its anchor is not. For a note on a box that
element is the page's own part round the box, never the slot; for one on words it is the element
round them, unless they are live text or the note keeps its place in the flow (references with
`k`): its anchor may then be on content that is not the page's own, as a player's title, and an id
in its path may be the slot's. Such a note is gone only when the page's own elements its references
name are. A slot that never comes, comes late, changes or is removed leaves them there, so its notes
stay. A stable part round a box that has an id is found by that id
alone: another element now at its old path is not it.

**Blinks.** A note found again stays painted until its new place is painted. A note whose anchor and
references are gone goes at once, and comes back when its content comes back. There is no hold: a note
over content that is gone would be painted over what took its place.

**Frames.** A note follows the frame's own words only when the frame's document can be read: same
site, not an ad, with stable words the frame's own PageInk can anchor to. Ink over any other frame
(another site, blank, filled by script, an ad) belongs to the top page and follows the page round the
frame (section 3, step 5). When the frame's words cannot be found again, the page's rule takes over: the
note stays over the frame's place in the page. It does not go to the tray for that reason alone. The
frame's PageInk shows and saves nothing, so the top page does it: when it can read the frame's
document (same origin, loaded from an address, not blank or filled by script), it writes which words
the ink is on (`box.doc`, FORMAT "Boxes") and places the note on them, in the same frame as the frame's
own layout, since a change in that document asks for a pass. Its own words alone decide: a line added
above them moves the note with them.

**Edge cases.** Where each is tested: core (`anchor/stable.browser.test.ts`,
`place/hold.browser.test.ts`, `anchor/box.browser.test.ts`, `place/parts.browser.test.ts`), the
comparison page (cmp), the end-to-end pages (e2e, written apart), the iPad simulator (sim, phase L of
`apple/sim/run.sh`), or not yet.

| case                                                                       | where     |
| -------------------------------------------------------------------------- | --------- |
| content present, late (0.7 s, 2 s, 5 s), never                             | core, cmp |
| other content, other size, collapsed, removed                              | core, cmp |
| moved to another slot (core), two slots swapped (cmp)                      | core, cmp |
| a row reordered: its boxes stay the page's own, the note goes with its own | core, e2e |
| the block before gone: the column places it                                | core      |
| the column gone: the tray                                                  | core      |
| a side column narrows or widens next to a slot (e2e S06, S07)              | e2e       |
| replaced on a timer while watched                                          | core, cmp |
| inserted between other paragraphs                                          | core, cmp |
| a block put in between the block before the column and a slot first in it  | core, e2e |
| content above grows (banner, picture)                                      | core, cmp |
| nearby text changes (clock, price)                                         | core      |
| words replaced by a loading line, element rebuilt with the same words      | core      |
| another window width or text size: the anchor stands                       | core      |
| note inside, across an edge, beside, below a player                        | core      |
| note on a player's own words                                               | core      |
| scroll container, sticky bar: references inside it only                    | core, e2e |
| a fixed bar late, empty or never, at the top or bottom: its screen edge    | core      |
| fixed bar or screen edge: in a part fixed to that edge, no write on scroll | core, sim |
| sticky element: in a part sticky as it is, also written while it sticks    | core, sim |
| a banner sticky at the bottom, and a note on it saved by 034891d           | core, e2e |
| a scroll, a fling, Safari's toolbar shrinking: on its bar in every frame   | sim, e2e  |
| pulled past the top, Safari's tab bar and toolbar coming back              | sim       |
| a pinch zoom and a scroll while zoomed: against a strip the page fixes     | sim       |
| a bar closed: the tray only when the page's own bar with an id is gone     | core      |
| a player floats in a corner, four ways, and comes back: the slot's notes   | core, e2e |
| a note on the floating player: its corner, shown only while it floats      | core, e2e |
| a note on the floating player: in the part fixed to its corner, no write   | core, sim |
| a stroke mostly on the page, partly on a bar or a floating player: page    | core      |
| a player floats flush across the top; a real bar beside it keeps its notes | core, e2e |
| a note saved before references, on a player that floats: slot or tray      | core      |
| the screen changes size or turns: the note keeps its screen edge           | core      |
| a ticking clock: one step places the note in every pass                    | core      |
| an ad of another size: the quick rung and the full ladder agree            | core      |
| a slot above an ad frame empty on the next load: the block after the frame | core      |
| a note joined from strokes over words and a slot: refs renewed on the join | core, e2e |
| content hidden: the note hides with it                                     | core      |
| truly gone: the tray, never a guess                                        | core      |
| a slot named in a note's path removed: the note stays in its column        | core, e2e |
| a note saved before references                                             | core      |
| lazy on scroll, route change and return, back and forward                  | e2e       |
| rotation, zoom, right to left, font swap                                   | e2e       |
| dot, very large, highlighter, joined strokes over different things         | e2e       |
| lasso move, partial erase, undo and redo, Clear page, then reload          | e2e       |

**Limits.** A frame of the same site but another origin cannot be read by the top page, so its
notes follow the page round the frame. A page rebuilt wholly by script on every load (most single page apps) has few elements
that hold still, so most notes there keep no references and rely on their anchor, as before. A
narrower column reflows the paragraphs round a note: there the anchor decides, which put two notes
24 px from the cmp truth. A slot that folds shifts what is below it: a note in the gap below a
player stays with the page round the slot, 40 px from where the cmp truth puts it.

## 9. Page identity

A note belongs to a page record, found by a key made from the address (`anchor/identity.ts`):

- The fragment is dropped, unless it is a route (`#/` or `#!`).
- Tracking parameters are dropped: a fixed list (`fbclid`, `gclid` and similar) and any parameter
  starting with `utm_`, `pk_`, `mtm_` or `stm_`. The remaining query is sorted. Repeated slashes collapse.
- A `rel=canonical` address on the same site is stored as an alias.
- Known families map to one record, with the version noted: arXiv `abs`, `html` and `pdf` addresses and
  their `vN` versions; Wikipedia articles, their mobile hosts and `oldid` permanent links; MDN by locale;
  and docs sites with a version segment such as `latest`, `stable` or a number.

When a record is opened at another version of the same document, the ladder does the re-anchoring.

## 10. The test set

The test set (`testset/`) gives a number for "do notes stay in place" and is the regression gate for
every anchoring change. [testset/README.md](../testset/README.md) has the full method and
[testset/SOURCES.md](../testset/SOURCES.md) every pair.

**What it is.** Pairs of the same document at two times: Wikipedia revisions a month and a year apart,
arXiv HTML v1 and v2, documentation across releases, and blog and news pages across web archive
snapshots. Hand-made synthetic pairs each make one kind of change. Layout pairs show the same page at
390, 820 and 1280 px, at 150% zoom, and in dark themes. Dynamic pages cover lazy loading, an infinite
list and a page app route change. Live text pages and box pages (an ad frame, look-alike ad slots, a
video player, pictures in cards, and boxes that are gone) have one note per marked element. About 20
notes per page are written by script on version A, of every
kind: on words, on lines, in both margins, between paragraphs, on headings, figures and tables. Each
records its truth, the content it was written on. On version B the scorer finds that content with its
own text search, not the module's, and classifies each note as right place, in the tray and truly gone,
in the tray after its words were edited, a miss (in the tray but the content is still there), or wrong
place. Runs are offline: pages are served from frozen copies and every other request is blocked.

**What it is not.** The notes are generated boxes, not real handwriting, so the set does not measure how
people actually write. The truth is decided by a rule about what the note was on, which can disagree
with what a reader meant. Pages are frozen without their scripts, so live page behaviour is covered only
by the dynamic fixtures and by the extension's end-to-end tests. The set is weighted towards text-heavy
documents in English. The score of a pair depends on how much its page changed, so totals move when
pairs are added. It does not measure speed on real devices; the bench and the device checks do.

## Results

<!-- results:anchoring:start -->
| measure                                                           | result | target          | status |
| ----------------------------------------------------------------- | -----: | --------------- | ------ |
| Right place, of notes whose content still exists (document pages) |  99.4% | 95.0% or better | pass   |
| Accounted for, placed or in the tray (all runs)                   | 100.0% | 100.0%          | pass   |
| Wrong place (document pages)                                      |   0.3% | under 2.0%      | pass   |

| note kind    | notes | right | tray, correct | miss | wrong | right of present | wrong |
| ------------ | ----: | ----: | ------------: | ---: | ----: | ---------------: | ----: |
| box          |     6 |     5 |             1 |    0 |     0 |           100.0% |  0.0% |
| figure       |   262 |   254 |             6 |    0 |     0 |           100.0% |  0.0% |
| gap          |   215 |   209 |             4 |    2 |     0 |            99.1% |  0.0% |
| heading      |   791 |   755 |            32 |    1 |     3 |            99.7% |  0.4% |
| line         |   617 |   589 |            26 |    0 |     0 |            99.3% |  0.0% |
| live         |    24 |    23 |             1 |    0 |     0 |           100.0% |  0.0% |
| margin-left  |   401 |   382 |            15 |    2 |     0 |            99.2% |  0.0% |
| margin-right |   338 |   324 |            11 |    0 |     1 |            99.7% |  0.3% |
| table        |   136 |   123 |             2 |    2 |     6 |            94.6% |  4.4% |
| word         |  1203 |  1154 |            38 |    4 |     3 |            99.6% |  0.2% |

| ladder step | notes | right | tray, correct | miss | wrong | right of present | wrong |
| ----------- | ----: | ----: | ------------: | ---: | ----: | ---------------: | ----: |
| box         |     5 |     5 |             0 |    0 |     0 |           100.0% |  0.0% |
| exact       |   704 |   699 |             0 |    0 |     5 |            99.4% |  0.7% |
| fuzzy       |    34 |    31 |             0 |    0 |     3 |           100.0% |  8.8% |
| hidden      |     7 |     0 |             0 |    0 |     0 |           100.0% |  0.0% |
| live        |    23 |    23 |             0 |    0 |     0 |           100.0% |  0.0% |
| media       |    39 |    38 |             0 |    0 |     1 |           100.0% |  2.6% |
| path        |  3034 |  3022 |             0 |    0 |     4 |            99.9% |  0.1% |
| tray        |   147 |     0 |           136 |   11 |     0 |             0.0% |  0.0% |

Source: `testset/results/latest.json`, anchor module `packages/core/src/anchor/index.ts`, run of 2026-12-17, 3,993 notes. Per category of change: [RESULTS.md](RESULTS.md).
<!-- results:anchoring:end -->

## Failure classes that remain

The per-failure list with causes is in `testset/results/` (`latest.md`, "Misses and wrong
places"). The latest run of the shipped module has 24 such notes out of 3,963: 13 in the wrong place
and 11 misses. They fall into these classes:

- **Repeated or short quotes.** When the quote occurs many times on version B and its prefix and
  suffix changed, the exact step can choose the wrong occurrence. Examples: a heading word that is
  also used 10 more times on the page, and a two-word quote such as "of the".
- **Approximate matches for content that is gone.** When a heading or a short phrase was removed or
  rewritten, the approximate step can still find a similar passage and place the note there instead
  of sending it to the tray.
- **Tables and figures in narrow layouts.** At 390 px a table or figure found by its path can be drawn
  16 to 22 px from where the truth puts it.
- **Misses where the surrounding text repeats.** When the words around a quote repeat on version B,
  the ladder declines to choose and the note goes to the tray although its content is still there.
  Some tables and left-margin notes miss for the same reason.

Each class has a fixture in the test set that shows it. Fixes are judged by the gate: right place up,
wrong place under its target, and nothing unaccounted for.
