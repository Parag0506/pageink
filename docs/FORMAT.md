# PageInk record format, version 1

One JSON shape is used everywhere: in extension storage, in the backup folder or cloud, and by the
embed script.
The TypeScript types are in `packages/core/src/types.ts`.

## Records

```
PageRecord {
  v: 1
  key:        string        // page identity (DESIGN 7.6)
  urls:       string[]      // every address seen for this document, plus "host:<name>" entries
  title:      string
  updatedAt:  number        // epoch ms
  notes:      Note[]
  deleted:    { id: string, t: number }[]   // removed note ids and stroke ids
  snapshot?:  { ref: string, t: number }    // reserved; nothing writes it yet
}

Note {
  id, createdAt, updatedAt, device
  kind:    "ink" | "textmark"
  anchor:  Anchor
  frame:   { w, h, fontPx, viewportW }   // anchor box and text size when written
  strokes: Stroke[]                      // kind "ink". Empty for "textmark".
  mark?:   { style: "highlight" | "underline" | "strike", color }   // kind "textmark"
  thumb?:  string                        // small image data URL, viewport anchors only, at most 8 KB
}

Anchor {
  type:   "text" | "block" | "media" | "viewport"
  quote:  { exact, prefix, suffix }      // about 32 characters each side
  path:   { id?, css, xpath }            // structural address of the element
  pos:    { start, end }                 // offsets in the document's text
  hash:   string                         // hash of the block's normalised text
  media?: { src, alt, caption }
  place:  "on" | "left" | "right" | "above" | "below"
  scroller?: path                        // the anchor lives in an inner scrolling area
  frame?: { url, path, box? }            // the anchor lives in an embedded frame (see "Frames")
  frac?:  { x, y }                       // note position as a fraction of the document when written
  link?:  string                         // address of the link the anchor block contains or sits in
  live?:  { tag, x, y, pre, post }       // the words are live text (see "Live text")
  box?:   { up, n, pre, post, path, doc?, s?, th? } // the ink is on an embedded box (see "Boxes")
  refs?:  { css, h, x?, y?, k? }[]       // where the note sits in the page's flow (see "References")
}

Stroke {
  id, t
  tool:  "pen" | "hi"
  color: string             // semantic name "ink-1" to "ink-8" or "hi-1" to "hi-6", or a hex colour
  w:     number             // base width, note-local units
  pts:   number[]           // delta-encoded integer triples
  d:     string             // finished outline path, note-local units
}
```

The `ink-` names are pen colours and the `hi-` names are highlighter colours. Each has a light and a
dark value (`render/theme.ts`, table in `brand/colours.md`), so a theme draws its own. Every version
from 0.1.0 reads any `ink-` or `hi-` name. One from before `ink-3` to `ink-8` and `hi-3` to `hi-6` had
values (0.2.3 and older) draws those names in `ink-1`, or in `hi-1` for a highlighter stroke or a
highlight, at the stroke's own width. Any other name is drawn the same way.

## Units

**Note-local units.** CSS pixels at the time of writing, measured from the note's origin.
The origin depends on the anchor:

| Anchor                               | Origin x                                                       | Origin y                                                       |
| ------------------------------------ | -------------------------------------------------------------- | -------------------------------------------------------------- |
| `text`                               | left of the first line box of the quote                        | top of the first line box of the quote                         |
| `block`, place `on`, `left`, `above` | left edge of the block                                         | top of the quote line (block top when the quote is empty)      |
| `block`, place `right`               | right edge of the block                                        | top of the quote line                                          |
| `block`, place `below`               | left edge of the block                                         | bottom edge of the block                                       |
| `media`                              | left edge of the element                                       | top edge of the element                                        |
| `viewport`                           | left of the tied element, or `frac.x` times the document width | top of the tied element, or `frac.y` times the document height |

A note below a block is written as `text` on the block's last line, with `place` `below`, so its
origin is the start of those words, unless the words are not the page's own (see "References"),
such as a player's: then it is `block` with `below`. Such an anchor is read as the table says.

**Scale on placement.** One factor for the whole note.
`text` and `block`: current font size of the anchor element over `frame.fontPx`.
`media`: current element width over `frame.w`. `viewport`: 1.

**Document text.** `pos` and `quote` use the document's text as built by `anchor/`: the text nodes of
`<body>` in document order, shadow trees included, with `script`, `style`, `noscript`, `template` and
hidden elements skipped, and every run of white space folded to one space. A space is added at block
boundaries and at `<br>`, so words in neighbouring blocks never run together.

## Live text

Some words change while the page is open: a clock, a counter, a price, a score, "3 minutes ago". A
note written on them must stay on them. Two things find such a note once its words are gone.

**Numbers.** Every number in the quote and in its context counts as any number, with "am", "pm" or a
time unit right after it ("9:59pm" is like "10:00am", "$9.99" like "$10.00", "3 minutes" like "1
hour"). A match counts only when the words of its own row agree with the saved context: the row is the
nearest element round the match that holds other words, such as a table row with its label or a line
that names a city. When two rows agree as well, the note goes to the tray. A quote of 12 masked
characters or more may also differ in up to a quarter of them (a weekday beside a clock), but only where
the whole saved context of one side is there and nowhere else on the page. When the words alone are found
in another row (one counter now shows what the other showed), the place whose surroundings agree better
with numbers masked wins. This needs no new field, so it works for notes saved before live text was
known.

**`live`.** Set once the words under a note were seen to change while the page was open, or at once
when they say a time of day (hours and minutes, as a clock shows them), which a clock changes every
minute. It holds:

| field  | meaning                                                                                                                                                    |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tag`  | tag of the smallest element round the words (the block itself for a block anchor), at most 40 characters                                                   |
| `x, y` | note origin less the element's base point, note-local units: the start of its text, or, for a block anchor, the corner the Units table names for its place |
| `pre`  | the text just before the element, inside its row, at most 32 characters, as the document text has it                                                       |
| `post` | the text just after the element, inside its row, at most 32 characters                                                                                     |

A side shorter than 32 characters is all of its row, so the row must hold exactly that. A side of 32
characters is the part of the row next to the element. Numbers are masked when the sides are compared.
On a later load the element is looked for in the element `path` names, then anywhere on the page, and
exactly one element with that tag and a row that agrees on a side with words must be found. The note is
then placed at its base point plus `x, y` times the scale. An anchor with `live` is looked for with its
numbers masked first, then by the ladder, then by its element. Readers that do not know `live` leave it
out, as they do any unknown field, and find the note by its words as before.

## Boxes

Ink over an embedded box whose content the page does not control belongs to that box, not to the
words it shows now. Such a box is a frame, a video, a canvas, an embed or an object, or a picture, or
an element round one of them that is mostly the box, as a player or an ad slot is. When at least half
the samples under new ink land on one box (a quarter for a frame, a video, a canvas, an embed or an
object), or, for those, on the timer, title or buttons over it inside its player or slot, the anchor is
`media` on that box and gets `box`. Its quote has no words of its own: `exact` is empty, and `prefix` and `suffix` are the text
just outside the box. A picture keeps its address, alt text and caption in `media`.

**`box`.** It finds the box again without its content:

| field  | meaning                                                                                                                                                                                                                                                                                                                             |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `up`   | the box, then each element round it whose area is at most 1.5 times the box's or that holds the box alone, at most 6 in all, then the nearest ancestor with a stable id or a landmark tag, if one is within 8 steps                                                                                                                 |
| `up[]` | `{ tag, id?, x, y, w, h }`: the tag, the id when it looks stable, the note origin on that element as fractions of its width and height (from where its content starts, for an element that scrolls it), and its width and height in CSS px when written                                                                             |
| `n`    | how many of `up`, from the box, are the box and the elements round it that are mostly the box                                                                                                                                                                                                                                       |
| `pre`  | the text just before `up[n - 1]`, inside its row, at most 32 characters. The row is the nearest element round it that holds words outside it                                                                                                                                                                                        |
| `post` | the text just after it, inside its row, at most 32 characters                                                                                                                                                                                                                                                                       |
| `path` | the structural address of the box itself, as `path` is for the anchor                                                                                                                                                                                                                                                               |
| `doc`  | for a frame whose document the top page can read: `{ tag, t, x, y }`, the tag of the element in it that holds the words the ink is on, their first 48 characters, and the note origin less that element's corner in CSS px. Optional                                                                                                |
| `s`    | for a frame whose document can scroll, when PageInk in that frame said what it showed as the ink was written: `{ q, x, y }`. `q` is where that document is under the box's frame, as places among frames from the box's frame down (empty for the frame's own document, at most 9), and `x, y` its scroll then, in CSS px. Optional |
| `s.r`  | what the ink is on in that document, as PageInk in the frame described it: `{ a, f, x, y }`, an anchor in that document (`a`, checked as any anchor), its frame (`f`), and where its note-local origin was there, CSS px, in the scroll `s` names. The note shows only while the frame finds `a`. Optional                          |
| `s.h`  | `1` for a note written before `s.r` that the reader took back (undo) from the view a frame laid it on. It waits in the tray and is never laid on a view by itself again. Optional                                                                                                                                                   |
| `th`   | for a frame: the theme of what was under the ink, `"light"` or `"dark"`. The frame's own, as PageInk in it read it, or for a frame PageInk was not in, its element's own background when it paints one. Optional                                                                                                                    |

Every level has a tag of at most 40 characters and `x, y` from -10 to 10. The writer keeps to that
by itself: the wrappers end before the first element that is not such a level, and the stable
ancestor is looked for above the last one kept. An inline element round a video is one line high,
so a note on the video can be far more than ten of its heights away; such an element is no level.
`up` has at least one level and `n` is never more than there are.

**Finding it.** A box from outside the page (a frame, a video, a canvas, an embed, an object) is placed
by the stable ancestor in `up` (the last entry, when there are more than `n`), the page's own element
round it: by its id alone when it has one, else as the nearest element with its tag round the element
at `path` less `n` steps. An ancestor that scrolls holds the note in its content. The note keeps the distance it was written at from it. Only without one is the box itself
found, by its box alone, before any words: its address and words change. Records saved before this
version have the same fields and are placed the same way. A picture is found by its own ladder
first (its address, file name, caption or alt text); a picture found only by the text round it must not
sit where the text right round its box now disagrees, or the box decides. Candidates for `up[0]` come
from its id, its path, and the elements with its tag. The text round `up[n - 1]` must agree with `pre`
and `post` on each side that has words, with numbers as any number; only a box from outside the page,
at its own path or id, may have one side that disagrees when the other agrees. When two candidates
agree as well, it is a guess, and a guess goes to the tray. When a box from outside the page is gone,
the note climbs `up`: to a wrapper, then to the stable ancestor, whose text must still hold `pre` and
`post`, or, for an ancestor that held only the box, the text right round it. Pictures do not climb.
When the element has the shape written (`w` over `h` within 4%), the note is placed at its corner plus
`x, y` times the size written, scaled by its width now over `w`. When it has another shape, as an ad
slot that serves a banner where it served a box, the ink keeps its own size: it is placed at `x, y`
times the size written from the corner of the nearest level, that element or one above it, whose width
is the one written, else from the element's own corner. When that element is the stable ancestor and
its width changed (another window width, a zoom, a turn of the device), the box or the wrapper nearest
it that kept its width, where the page put it now, places the note: a slot the page centres in a bar
takes its note with it. A box of no size, such as an ad slot that folded
away, leaves its note shown where it was. A note on a box does not dock.

With `doc`, a frame whose document the top page can read places the note on those words, in the one
element with that tag whose words start so. When none or two do, the place above stands: over the
frame, never the tray for that reason. Readers that do not know `doc` leave it out.

With `s`, the note is on the frame's content, not on the page round it. It is placed from the frame's
box where the page has it now, the ink at its place written on the frame, moved by as much as the
content scrolled since (the scroll the frame's PageInk says now less `x, y`), and cut to the frame's
box. Its stable ancestor and its references do not place it. Until PageInk in the frame says where its
content is, the note is not shown, and when it says nothing for 2 s it goes to the tray: the place of
content that cannot be seen is never guessed.

With `th`, the ink takes the colours of that theme: its semantic colours (`ink-1`, `hi-1` and the
others) are the theme's, and the highlighter blends as it does on a page of that theme. Without it,
the page's theme stands, as before. A note with `s` takes the theme the frame's PageInk says now.

Readers that do not know `s` or `th` leave them out: the note is placed over the frame's box as
before, in the page's colours.

Notes saved without `box` cannot be placed by their box: they are found by their words or go to the
tray, as before. Readers that do not know `box` leave it out and find the note as a `media` note. An
older version that saves the page again writes it without `box`, as it does with any field it does not
know.

## References

A note that is not on words (beside them, over a box, between blocks), and a note on words that a
script builds late or keeps changing (a player's title), keeps where it sits in the flow of the page's
own content: the block right before what it is on, and the column that holds both. So does a note
tied to the words it is under (`text` with `place` other than `on`). They place the
note when its anchor is not found, or is found on content that is not the page's own.

**`refs`.** A list of at most 6 (8 are read), in flow order:

| field  | meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `css`  | the CSS path of the element, which must find that element when written                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `h`    | the hash of its normalised drawn words, as `hash` is, with every digit as 0 (the words of what is in it that is not the page's own are left out)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `x, y` | the note's origin less the element's left edge and top edge (or bottom edge, see `k`), in CSS px, in the layout written in                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `k`    | 1: the block right before the note's content in its column, `y` from its bottom edge. 2: that column, `y` from its top edge, and `h` hashes only its first words. 3: when the note's content is the first thing in its column, the page's own block right before the column, `y` from its bottom edge. 5: the page's own block right after the note's content in its column, `y` from its top edge: first when the gap before the block before holds content not the page's own and its own gap holds none or is shorter, else after the others. 4: on a fixed bar, last, the screen edge the bar is pinned to, `css` ":root", `h` empty, `x` and `y` from the point of the screen `e` names. 6: for a note not on words, last, the box (a frame, a video, a canvas, an embed or an object) in the page's flow beside its ink, within 120 px on its rows, with the ink's middle off it, on the side `e` names, `h` empty, `x` from the box's near edge, `y` from its top, `w` its width when written. Left out: the page's own element the note is on, when it sits in a row beside others, first, `y` from its top edge; in records written before, any element, and one of `x`, `y` may be left out |
| `e`    | with `k` 4: "t" or "b", the top or bottom edge of the screen (the box fixed elements are laid out in), then "l", "c" or "r", its left edge, its middle or its right edge; with `k` 6: "l" or "r", the box is left or right of the ink                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `w`    | the element's width when written, CSS px. With `k` 6: the box's; in another layout `x` and `y` scale with the box's width now. For a block, for a note whose words are a player's or an ad's: an `x` over it scales with its width now, so the note's anchor keeps its share of a row that took another width; an `x` past one of its sides is kept from that side. Left out in records written before                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `t`    | with `k` 1, 3, 5 or left out: the hash of the block's steady words, every word it draws but those with a digit; it is found by them when `h` misses because some of its words tick, unless a block of its kind beside it has them too. Left out when it has none and in records written before                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `f`    | with `k` 4: 1 when what the note is on is not the page's own and its fixed box floats (ANCHORING "Floating or a bar"), as a player in a corner while its slot is out of view: the note is shown only while the element its path names is shown and fixed, and is hidden otherwise                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `s`    | 1 when the note's content is itself sticky and `y` was measured from where that content sits in the page's flow, not from where it stuck when written. Notes saved without it (034891d) are placed by their own place on that content: the box part's level on the sticky element, else the anchor found in it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

Older versions and these fields. 0.2.3, and builds up to 6df47d2, read a `k` 6 reference with
`k`, `e` and `w` left out and say the note was fixed once. What is left, `{ css, h, x, y }` with an
empty `h`, finds nothing, so it places nothing. They read a block reference with `w` and `t` left
out. 0.2.2 and older leave out `refs` whole. A 0.2.3 device that saves the page again writes it
without `k` 6, `w` and `t`. The note keeps its anchor in every version.

What the note is on: the outermost element under the ink that is not the page's own, else the
anchor's element. Its column is the element right round it. The block before it is the nearest
element before it in that column, of the page's own, drawn, that ends above its top. When there is none, the block before the column is the
nearest such element before the column, or before an element round it, and then its last such
element, down to the last one that has no such element in it. Elements of the
page's own: there when the page was first seen (a node moved within the page stays its own), not a
frame, a video, a canvas, an embed or an object, not mostly (two thirds of its area) one element that is
not its own, and, when it has drawn elements, with words of its own or one of them its own. A fixed
or sticky bar and an inner scrolling area are each a flow of their own: a note in one takes elements
in it only, and a note outside takes none in them. A note on a fixed bar also keeps the screen edge the bar is nearer to, and
across, the middle of the screen when what the note is on is centred there, else the nearer side
(`k` 4). Content that is itself sticky counts as in the flow of its column.

**Finding.** Each reference is found by `css`, and its words must give `h`. Each found one says where
the note's origin is: its left edge plus `x`, its top (or bottom) edge plus `y`. On each axis the
first found decides; one that is gone or whose words changed is passed over. The block before the
column (`k` 3) is not in that order, nor is a block after (`k` 5) kept after the column. The
anchor's element is found by its path alone (`id`, `css`, `xpath`, no other step); when it is not the
page's own and the centre of the anchor box (`frame.w`, `frame.h`) at the place found is not on it,
the first of the blocks before, after or before the column (`k` 1, 5, 3) whose place is more than
2 px from it and has that centre on it gives the note's place. A column (`k` 2) is
found when `h` is the hash of any text of its own in it, so a block put in before its first words
does not lose it. They are used when the anchor's own element is gone or is not the page's own, is
not right inside the column (the ink was then over content that was not the page's own), or the
anchor is found only by what is round its element, in the layout the note was written in (the same
window width and text size). The
anchor found on its own element of the page's own stands. The element the live text step keeps a note
on stands only when it is the page's own and right inside the column. In another layout an anchor
found stands, unless its own element is the page's own but not right inside the column, or it is on
words of content that is not the page's own and not a box (a player's ticking timer, an ad's text),
which go where that content goes, into a player that floats: they place that note in any layout. Not when that content is there but hidden:
the note hides with it. Content that is not the page's own never hides a note. On a bar or in a scrolling area the same
holds in the layout written in. In another layout, a note with `k` 6 is placed beside that box when it is found, drawn and in the page's flow, its offsets and its ink at the box's scale, before its anchor; the box is found by `css` alone. In the layout written in `k` 6 places nothing. In another layout a note whose anchor is found on its own element, the page's or content a script put in that holds no box, in the page's flow, is placed by it; a note on a box that is not there is hidden until the box is, not in the tray. A note with `k` 4 is placed by its references in any layout, in another layout by `k` 4 alone, unless
its anchor is found on its own element of the page's own. The layout is the window width and the
text size of the page's own content; the size of an ad or a box is not.

**Renewal.** Once the page has loaded, at the first pass that places it on the screen in the layout it
was written in, a note gets new references measured where it is drawn when it has none, or when some
are not found, and when strokes join it. That is a note update; the ink does not move.

Readers that do not know `refs` leave it out and find the note by its anchor alone, as before.

## Frames

Ink drawn over a frame is a note of the page, like any other: written by the top page over the frame's
box, with `box` (above). Nothing is written with `frame` any more.

Versions up to 0.2.2 and the build after it wrote a note made inside a frame with `frame`: the frame's
address without its hash, and its place among its parent's frames, and later `frame.box`, the frame
element in the top page in the shape of `box` above: `up[0]` is the frame's content box, and every
`x, y` is where the note starts on that element. Such a note is now drawn by the top page over the
frame element at that place, by the rules of "Finding it" for a box from outside the page. Without
`frame.box`, it waits in the top page's tray, where it can be placed again or deleted. Frames show no
notes. A record an earlier version kept under a frame's own address shows in no page; the notes
library lists it, where it can be deleted.

## Stroke points

`pts` is a flat list of integers, three per sample: x, y, pressure.
x and y are in tenths of a note-local unit. Pressure runs from 0 to 100.
The first triple is absolute. Every later triple is the difference from the one before.

```
samples (1.0, 2.0, 0.5) (1.4, 2.5, 0.6)   ->   pts [10, 20, 50, 4, 5, 10]
```

`d` is the outline of the stroke as an SVG path, filled, not stroked. It is what gets painted.
Coordinates carry at most one decimal.

## Ids and changes

- Ids are unique strings of letters, digits and `_ . : ~ -`, at most 160 characters. An id is never
  used twice. `~` appears only in the id of a note that outlived a deletion (see "Merge").
- A stroke never changes after it is written.
- Removing a note or a stroke adds its id to `deleted`. A note's tombstone time is never older than
  the newest stroke in it.
- Removing all ink on a page for good (the library's Delete, the toolbar's Clear page) writes a
  tombstone for every note and every stroke and keeps the record. A record with tombstones and no
  notes is how a deleted page is remembered, so a copy in the folder or on another device cannot
  bring the ink back. It is not listed in the library.
- Moving, splitting or joining notes, and undoing a removal, write copies under new ids and add the old
  ids to `deleted`.
- The eraser cuts a stroke by deleting it and writing what is left as new strokes, with new ids and
  the stroke's own time and fields. Nothing else about a cut is stored.

## Merge

Given two copies of a record with the same `key`:

1. `deleted` is the union by id. The later `t` is kept.
2. Notes are grouped by the id they were first written under: the part of the id before any `~`.
3. A group with no tombstone on any of its ids: notes are the union by id. For a note present in
   both copies, fields other than `strokes` come from the copy with the newer time, and `strokes` is
   the union by id, minus ids in `deleted`, ordered by `t`. A copy's time is the larger of its
   `updatedAt` and the `t` of its newest stroke.
4. A group with a tombstone on any of its ids, the latest at time T: the note and every stroke in
   the group written at or before T are gone. Strokes written after T, on any device, survive
   together as one note with the id `<first id>~<T in base 36>`. Its fields come from the newest
   copy whose time is after T. When no copy in the group is newer than T, nothing is left.
   A copy edited after T with no stroke left keeps a note with no strokes. It shows nothing and
   is not counted.
5. `urls` is the union. `title` and `snapshot` come from the copy with the newer `updatedAt`.
6. `updatedAt` is the larger of the two.

Merge is commutative, associative and idempotent, so devices can sync in any order and the
survivors of a deletion get the same id everywhere. T only grows as copies meet, so a stroke that
is gone stays gone.

Example: device A deletes note `n` at 12:00. Device B, offline, adds a stroke to `n` at 12:05.
After both sync, the strokes `n` had at 12:00 are gone, and the 12:05 stroke is in note `n~` plus
the deletion time in base 36, at the place `n` had.

**Clocks.** Times come from each device's own clock, and devices do not agree on the time. A
device whose clock runs behind can write strokes that look older than a deletion made elsewhere;
those strokes are removed with the note. A device whose clock runs ahead can write strokes that
look newer than a later deletion; those survive as a new note. Within one device, a note's
tombstone is never older than the strokes it had, so a clock that runs ahead cannot make a
deleted stroke come back.

## Storage keys

| Key                   | Value                                                                                                                                  |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `p:<hash of key>`     | `PageRecord`                                                                                                                           |
| `p:<hash of key>.<n>` | `PageRecord` of a page whose hash another page already uses                                                                            |
| `idx:<hash of host>`  | `{ v: 1, m: { [hash of address key]: slot } }`                                                                                         |
| `cfg`                 | settings                                                                                                                               |
| `sync`                | sync status: `{ lastSync?, lastFull?, error?, problem?, locked? }`                                                                     |
| `nudge`               | the backup prompt: `{ dismissed?, at?, chosen? }`                                                                                      |
| `dest`                | the place notes are kept: `{ kind: "folder" }` or `{ kind: "cloud", provider }`, plus `since?` after a switch                          |
| `welcomed`            | the first-run guide was shown, or was not needed: `{ at }`. Extension only, never synced                                               |
| `tok:<provider>`      | that cloud's tokens, folder ids and the account name to show. Extension only, never synced, removed on Disconnect. In the secret store |
| `names:<provider>`    | that cloud's name to file id list and change cursor                                                                                    |
| `seen:<provider>`     | per file: version, page key and a hash of the text, to skip unchanged downloads                                                        |
| `lockKey`             | the password lock's key on this device: `{ key, check, kdf?, state? }`. In the secret store                                            |

All of these are in `storage.local`, except `tok:<provider>` and `lockKey`. Those are in the
background's secret store: its own IndexedDB database `pageink-secrets`, which content scripts
cannot open (`src/background/secrets.ts`). Development builds kept them in `storage.local`; they
are moved once and removed there. Nothing is ever put in `storage.sync`.

The hash is `hashKey` in `packages/core/src/hash.ts`. It is 53 bits and not collision proof:
two addresses with the same hash can be found in minutes. So a record slot is only a place to
look. Every read checks that the record's `key` is the page's key, or that the record lists the
address it was found under. A record that fails the check is treated as no record. A page whose
main slot `p:<hash>` holds another page's record is written to the first free overflow slot
`p:<hash>.1` up to `p:<hash>.7`. When a main slot empties, its first overflow record moves into it.

A slot in the index is `<hash>` or `<hash>.<n>`, the exact slot of the record. Two records can
claim one address hash. A record's claim on its own key's hash wins over another record's alias;
otherwise the first claim stays, and the other page is found by its key.
A host has an index entry only while it has at least one page with ink.
A record is listed under every host its document can appear on, and under each of its alias addresses.

`urls` also holds one `host:<name>` entry for every host the document can appear on. The site index
is rebuilt from these when records arrive from the folder.

## Addresses

Page keys and the addresses in `urls` never hold credentials. User names and passwords in an
address are dropped, and so are these query and fragment parameters, matched without regard to
case: the names in `CREDENTIAL_PARAMS` in `hash.ts` (among them `token`, `access_token`, `auth`,
`key`, `apikey`, `session`, `sid`, `sig`, `signature`, `jwt`, `otp`, `password`, `secret`), every
name that starts with `x-amz-` or `x-goog-` (the parts of a signed storage link), and `code` and
`state` when both are present. A value is dropped whatever its name when it is a JSON web token,
and when it is a random looking run of 16 or more letters and digits under a name with a secret
word in it (`authToken`, `sharing_token`, `X-Sig`). A long random value under any other name
stays, since some sites name their pages that way. Other parameters stay, so pages told apart by
them stay apart. What is dropped is not kept anywhere.

A fragment is part of the key when it is a route: it starts with `/` or `!`, or it holds a `/` or
`=` and no element in the document has it as its id or name (`#inbox/abc` in a mail app). Other
fragments are dropped. Text fragments (`#:~:text=`) are never part of the key.

## Reading stored data

Records from storage, the folder and archives are checked field by field before use. Only the
fields in this file are kept. Strings, numbers and arrays have generous caps: 5000 notes per record,
5000 strokes per note, 20000 points per stroke, 200000 tombstones, 256 addresses. Numbers must be
finite and in range, `pts` must be integer triples, `d` may hold only the commands M, L, Q, C and Z
and numbers, colours are the semantic names or hex, and a thumbnail must be a `data:image/png`,
`jpeg` or `webp` address of at most 8 KB or it is left out. A page's key is never cut, so it has no
cap. JSON is parsed without `__proto__`, `constructor` or `prototype` keys.

What is written passes the same check as what is read: the store checks each record it writes and
writes what the check gives back, so no reader leaves out any part of it. One bad or unknown part of
one note never harms anything else:

- **A part that only places a note fails.** An optional part of the anchor (`media`, `scroller`,
  `frame` or `frame.box`, `frac`, `link`, `live`, `box`, `refs`) is left out alone, and the note
  stays with all its ink. It is found by what is left, or waits in the tray. Some values are read
  another way instead: a box level's `x` or `y` out of range is read at the nearest end of the range,
  so the level stays and the note is placed exactly while its box is found; a stroke's `w` over 1000
  is read as 1000 (its outline `d` is what is painted); a structural address longer than 8192
  characters is read as no address; an address in `urls` that is too long, or past the cap, is left
  out. Each is reported once. A note moved between text of other sizes keeps its strokes' `w` at
  1000 or less.
- **A field this version does not know** is ignored when read, and the record is read and written as
  usual. It is not written back: a later version must add only parts a note can be found without, as
  `live`, `box` and `refs` are.
- **A note or a tombstone that cannot be read** (a bad id, stroke, frame or kind) is left out of what
  is shown and reported once. It is kept as it was stored: every later write of the record, and an
  archive export, carries it unchanged. An archive import that leaves one out says so in its report.
- **A record from a newer version of the format** has a number `v` above 1. It is never written over,
  and the page shows: "Not saved: this page has ink from a newer version. Update the extension to save
  here." Only such a record stops a page from saving.
- **A stored value that is no record at all** (not an object, no `v` of 1 or above, no key, notes or
  tombstones, or over the caps) is left as it is. The page saves its record in the next free overflow
  slot (see "Storage keys"). A file in the backup folder that had anything left out is never written
  over.

## Backup folder

```
<folder>/pages/<hash of key>.ink.json       one PageRecord, pretty JSON
<folder>/pages/<hash of key>.<n>.ink.json   a page whose hash another page's file already uses
```

A file's record key, not its name, says which page it holds. While the password lock is on, the
hash in the name is made with the lock's key (see "Password lock").

There is no shared index file. The index is rebuilt by listing the folder.
Files that a sync service renames on conflict (`name (1).ink.json`, `name (conflicted copy).ink.json`
and similar) are read, merged into the record with the same `key`, and removed.
An archive export is a zip with the same layout. An import reads only entries named
`pages/<file>.ink.json` with no folders, `..` or control characters, and stops with an error when
the archive is over 256 MB, unpacks to over 1 GB in all or 32 MB for one file, or holds over 50000
entries. The caps are checked while the archive is unpacked.

## Cloud places

A cloud holds the same layout as the backup folder.

| Provider     | Where                                                                            |
| ------------ | -------------------------------------------------------------------------------- |
| Google Drive | a folder named after the product in My Drive, holding `pages/` and the lock file |
| OneDrive     | the app folder (`Apps/<app name>`), holding `pages/` and the lock file           |

Google Drive can hold two files with one name. The one with the lowest file id keeps the name.
Each other one is treated as a sync copy (`<hash> (copy <id>).ink.json`): read, merged and removed,
as above.

## Password lock

Optional. When it is on, every page file is sealed on the device before it leaves, for a folder
and for a cloud alike, and file names are made with the key. Known answers for every step are in
`docs/lock-vectors.json`. Version 2 is the current version, and the only one a device writes.
Version 1 (below) is from development builds only; readers still accept it, to move a place to
version 2.

**Key.** PBKDF2-HMAC-SHA-256 over the password, taken as Unicode NFC and then UTF-8, with the
salt and the count in the lock file. Output: 32 bytes. The count is 600000 for new locks; a
reader accepts 100000 to 10000000. The salt is 16 random bytes; a reader refuses a lock file
whose salt is shorter.

**Key check.** HMAC-SHA-256 of the ASCII text `lock-check-v1`, keyed with the 32 key bytes. A
password is right when its check equals the lock file's.

**Keys made from the key.** HKDF-SHA-256 with the key as input, an empty salt, and one of these
ASCII texts as info, 32 bytes each: `pageink lock v2 seal` (seals files), `pageink lock v2 lock
file` (the lock file's MAC), `pageink lock v2 names` (file names).

**File names.** While the lock is on, a page's hash in its file name is the first 10 bytes of
HMAC-SHA-256 of the page key (UTF-8) under the names key, in lower case base32 (`a` to `z`, `2` to
`7`, no padding): 16 characters. Overflow names add `.<n>` as usual. While the lock is off, names
use the plain `hashKey`. Turning the lock on or off renames every file.

**Lock file.** `pageink.lock.json` at the top of the place, next to `pages/`. It never holds the key.

```
{
  "v": 2,
  "kdf": { "name": "PBKDF2", "hash": "SHA-256", "iterations": 600000, "salt": "<16 bytes, base64>" },
  "check": "<32 bytes, base64>",
  "state": "on" | "turning-on" | "turning-off",
  "mac": "<32 bytes, base64>"
}
```

`mac` is HMAC-SHA-256 under the lock file key of this ASCII text, each line ending in a newline:

```
pageink-lock-file-v2
kdf=PBKDF2,SHA-256,<iterations>,<salt as written>
check=<check as written>
state=<state>
```

A device checks the MAC before it trusts any field.

**Sealed file.** The file's text is one line of JSON and a newline:

```
{"lock":2,"alg":"A256GCM","f":"<name>","n":"<12 byte nonce, base64>","c":"<cipher text and 16 byte tag, base64>"}
```

AES-256-GCM with the seal key, a fresh random nonce for every write, and as additional data the
ASCII text `pageink-lock-v2`, a newline, and `f`: the name the file was sealed for, from the top of
the place (`pages/<hash>.ink.json`). The plain text is the record file exactly as it would be
written without the lock (pretty JSON and a newline). Base64 is the standard alphabet with padding.

**Reading.** A file belongs where it was found only when all of these hold: it is a version 2
envelope; `f` is a page file name; the file's name is `f`, or, for a sync copy, starts with the
hash in `f`; it opens with the key; and the page key inside gives that hash. Anything else in
`pages/` while the lock is on (a plain file, a file sealed for another name or with another key,
a version 1 file after the move) is "not ours": sync never merges it, never writes over it, never
removes it, writes nothing for its page, and tells the reader. A device with no key leaves every
sealed file alone and writes nothing to a locked place.

**Who may change the state.** Only the reader, on a device that holds the key, turns the lock
off. A device that holds a key decides before every sync:

| Lock file found                                         | What the device does                    |
| ------------------------------------------------------- | --------------------------------------- |
| none                                                    | stops, keeps its notes, asks the reader |
| unreadable, another check, or a MAC that does not match | stops, keeps its notes, asks the reader |
| `turning-off`, and this device did not start it         | stops, keeps its notes, asks the reader |
| `turning-on`, and this device has seen the lock `on`    | stops, keeps its notes, asks the reader |
| `turning-on` otherwise, or `turning-off` it started     | finishes the step, then syncs           |
| `on`                                                    | syncs                                   |

The reader's two choices: put the lock file back from this device (written as `turning-on` with
the settings this device kept, then every file is sealed again and it is set `on`), or turn the
lock off here on purpose. Each device keeps, with its key, the lock's settings and the last state
it wrote or accepted (`lockKey`).

**Turning on.** Write the lock file with `turning-on`. Then, one file at a time, seal each plain
file under its keyed name: write the new file first, then remove the old one. Then set `on`.
**Turning off.** Set `turning-off`. Then open each sealed file and write it plain under its plain
name, the same way. Then remove the lock file. A name that is already taken gets a sync copy
(`<hash> (moved <tag>).ink.json`), which the next sync folds in. A device that stops halfway
finishes on its next sync, and at every step every file opens with the key. Plain files are taken
in only while turning on.

**Version 1, development builds only.** Readers still accept it. The lock file has `"v": 1` and no `mac`; sealed files are
`{"lock":1,"alg":"A256GCM","n":...,"c":...}`, sealed with the key itself and the additional data
`lock-v1`, under plain names. A device with the key moves such a place to version 2 on its next
sync: `on` stays `on` (plain files found there are not ours and stay as they are), `turning-on`
continues as above, and `turning-off` is treated as a change it did not make.

**What the lock does not protect against.** Someone who can write to the place can put back an
older sealed copy of a whole file, and no device can tell it from the current one, because there
is no counter that the place cannot rewind. Notes merge, so a device that already has the newer
notes loses nothing and writes them back; a device that has not seen them yet gets the older copy.
Such a writer can also delete files, and can see sizes, times and how many files there are.

**On each device.** The password is asked once. The key, its check, the lock's settings and the
state are kept on that device (`lockKey`, in the extension's secret store or the app's keychain),
never in the place. A recovery key is the same 32 bytes in base32 (RFC 4648 alphabet, no padding),
in groups of four with dashes: 52 letters and digits.

If the password and the recovery key are both lost, the copy in the place cannot be read. The
notes on each device stay readable there.
