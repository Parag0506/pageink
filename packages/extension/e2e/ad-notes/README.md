# Ad notes: outcome tests

These tests say whether a note written over, across or next to an ad, a video or a frame behaves like
any other note of the page. They check outcomes only, never how the code gets there.

## The outcomes

For every note, on every load:

1. **Early.** It first shows no later than the plain note on the page's own words, measured in the same
   load, plus `MARGIN_MS` (50 ms, about three frames). It never waits for a frame to arrive.
2. **Independent.** Nothing about a frame changes where or whether it shows: its presence, load time,
   address, creative, size or content.
3. **Steady.** From the moment it first shows, it never blinks or moves. The probe reads the layer every
   50 ms, after a frame is painted, and every frame for the first 15 s.
4. **In place.** Its box stays within `TOL_PX` (2 px) of where it was written, measured from a landmark
   of the page's own content (an element with `data-lm`). A move that follows the landmark is the page
   moving, so it does not count. 2 px is the rounding of the layer's boxes plus one pixel.
5. **Whole.** Every stroke of the note shows together. Only a note cut by its own scrolling box may
   show fewer.
6. **Tray.** The moved notes count, badge and markers stay empty, unless the page's own section that
   held the note is gone (G01).

## How it works

- `ad-notes-kit.ts`: the browser (bench build plus the probe), the lab page set up through
  localStorage, writing with real input, the probe reader and the judge.
- `ad-notes/probe/`: a small extension for tests only. It reads PageInk's closed layer without writing
  to the page.
- `pages/adlab/`: the lab page. A heading, paragraphs, a row of city clocks, two side by side slots
  (`sa`, `sb`), an in-text slot (`sc`), a slot in a scrolling box (`sd`), a sticky bottom slot (`se`), a
  player the page's own script builds from ordinary elements (`sp`, no frame: its markup and words
  change while it plays and differ on each load), a video-like frame and a same-origin document
  frame. Every slot option (late, never, other content, other size, collapse, expand, replace, move,
  remove) works on `sp` too, and `frame: "div"` makes any slot such injected elements. `lab.js`
  lists every option.
- The standard set is written once per run. Notes that stay on one side of a frame's edge are
  written with a pen, Draw off, the first stroke cold over an ad. Notes that cross a frame's edge are
  written with one finger, Draw on: in Chromium a synthetic pen or mouse that crosses into or out of
  a frame sends the rest of the stroke to the other document, and the page never sees it end. W02
  checks pen and mouse strokes across an edge on their own. Each test seeds the record into its own
  fresh profile, so every test starts from the same notes.

Run one test: `corepack pnpm exec playwright test e2e/ad-notes-slots.spec.ts -g S02` in
`packages/extension`, after `INK_NO_LOCAL_IDS=1 corepack pnpm exec wxt build --mode bench`.
Run the whole set: `corepack pnpm exec playwright test e2e/ad-notes-`.
Each load prints a line that starts with `ADNOTES` with the numbers per note.

Slow devices: `INK_CPU_THROTTLE=4` (or 6) slows every page's CPU that many times, and `INK_NET=slow4g`
slows the lab page's network to Chromium's slow 4G. Time bounds and sampling windows grow with the
CPU factor; the outcomes and their margins stay the same. The standard set is written at full speed, as a
person writes: under a CPU throttle each synthetic input event waits for the slowed page, which
stretches the time between strokes and splits a joined note. Tests that write their own notes
(W01, F01 to F09, P09, L01 to L03) write under the throttle. Each note's `firstOff` in the `ADNOTES`
line is how far from its place it was the first time it showed.

## Live pages

`corepack pnpm ad-notes:sites -- --out <folder>` (in `packages/extension`, after the bench build) is not
part of the test run. It loads the bench build and the probe in headless Chromium, serves the lab on
two local ports and runs it first, then opens each live page. On each it writes notes inside an ad or
embed, beside it and on plain words with a pen, Draw off, and one across the box's left edge with a
finger, Draw on (see W02 for why). It reloads each page three times and records per note: ms from the
start of the load to the first time it shows, how much later than the plain note, gaps over 5 s,
drift against three blocks of the page's own words near it (found again by their words, in the same
column, those above first; the median is the drift), drift against the box itself, how far off it was
the first time it showed, and the moved notes count. It also records what lies under each stroke, the
box's place on each load, the bar's warning when a save fails, and every stored record. `--cpu 4`
and `--net slow4g` throttle the page. A cost pass loads each page twice with PageInk and twice with no
extension and records scripting time, long tasks, the load event and PageInk's own timing marks
(`--no-cost` leaves it out). `--raw` keeps every load's samples. It writes `results.json` and
`tables.txt`.

It takes the choice that declines cookies that are not needed when a banner offers one, signs in
nowhere and fills no forms. A page that refuses a headless browser is skipped with what it said; the
runner never changes the user agent or hides that it is headless.

## The notes of the standard set

| name         | where it is written                                              | landmark                                              |
| ------------ | ---------------------------------------------------------------- | ----------------------------------------------------- |
| `plain`      | a ring round the words "plain words" of the first paragraph      | those words (`plainw`)                                |
| `inside`     | fully inside slot `sa`                                           | `pair`                                                |
| `edgeTop`    | across the top edge of `sa`                                      | `pair`                                                |
| `edgeRight`  | across the right edge of `sa`                                    | `pair`                                                |
| `edgeBottom` | across the bottom edge of `sa`                                   | `pair`                                                |
| `edgeLeft`   | across the left edge of `sa`                                     | `pair`                                                |
| `inOut`      | starts inside `sb`, ends outside it                              | `pair`                                                |
| `outIn`      | starts below `sb`, ends inside it                                | `pair`                                                |
| `across`     | one stroke from `sa` into `sb`                                   | `pair`                                                |
| `beside`     | just right of `sb`, over no slot, under the side column's words  | the start of the words it sits under (`beside-words`) |
| `dot`        | a dot inside `sb`                                                | `pair`                                                |
| `large`      | a large ring round both slots and the words round them           | `pair`                                                |
| `hi`         | a highlighter stroke inside `sa`                                 | `pair`                                                |
| `joined`     | three strokes in one note: over words, over `sa`, over the gap   | `pair`                                                |
| `textslot`   | inside the in-text slot `sc`                                     | `p3`, bottom left                                     |
| `scroller`   | inside slot `sd` in the scrolling box                            | `sp1`, bottom left                                    |
| `sticky`     | inside the sticky bottom slot `se`, whose room the page keeps    | `se`                                                  |
| `clock`      | a ring round the time in the Tokyo box of the row of city clocks | that time (`tk-time`)                                 |
| `player`     | inside the player the page's own script builds (no frame)        | `plhead`                                              |
| `playerEdge` | across the left edge of that player                              | `plhead`                                              |
| `video`      | inside the video-like frame                                      | `vidhead`                                             |
| `videoEdge`  | across the left edge of the video-like frame                     | `vidhead`                                             |
| `doc`        | a ring round words inside the same-origin document frame         | those words inside the frame (`docwords`)             |
| `doc2`       | a ring round words inside a document frame of another origin     | the frame's figure (`doc2fig`)                        |

## Cases

One test per row. The id starts the test's title.

| id  | case                                                                                                            | spec   |
| --- | --------------------------------------------------------------------------------------------------------------- | ------ |
| S01 | slots present at load, three loads                                                                              | slots  |
| S02 | slots arrive after 2 s                                                                                          | slots  |
| S03 | slots arrive after 5 s                                                                                          | slots  |
| S04 | slots never arrive                                                                                              | slots  |
| S05 | another creative on each load, three loads                                                                      | slots  |
| S06 | another size on each load, three loads                                                                          | slots  |
| S07 | slots collapse to zero after 1 s                                                                                | slots  |
| S08 | slots expand after 1 s                                                                                          | slots  |
| S09 | slots replaced every 250 ms while watched                                                                       | slots  |
| S10 | slots replaced every 3 s while watched                                                                          | slots  |
| S11 | slots move to another place in the page                                                                         | slots  |
| S12 | slots removed                                                                                                   | slots  |
| S13 | the two side by side slots swap places                                                                          | slots  |
| S14 | the in-text slot sits between another pair of paragraphs on each load                                           | slots  |
| S15 | slots appear only on scroll                                                                                     | slots  |
| S16 | slots keep no room and arrive after 2 s: the content below moves, and its notes with it                         | slots  |
| S17 | a frame starts 15 px high and grows to its size after 1.2 s, in a slot that keeps its room (from react.dev)     | slots  |
| F01 | same-origin ad frames: written and reloaded                                                                     | frames |
| F02 | blank frames a script writes                                                                                    | frames |
| F03 | sandboxed frames                                                                                                | frames |
| F04 | frames nested two deep                                                                                          | frames |
| F05 | frames nested three deep                                                                                        | frames |
| F06 | a frame the extension cannot enter, written with Draw on                                                        | frames |
| F07 | the video-like frame arrives late                                                                               | frames |
| F09 | the side by side slots are elements a script puts into the page, not frames                                     | frames |
| F08 | the same-origin document frame: the note follows its words when a line is added above them                      | frames |
| F10 | a document frame of another origin: the note follows the page round the frame                                   | frames |
| F11 | the same-origin document frame's words are gone: the note stays over the frame, out of the tray                 | frames |
| P01 | a cookie banner comes above everything, then goes                                                               | page   |
| P02 | a notice bar there at load goes                                                                                 | page   |
| P03 | a picture with no set size loads late above the slots                                                           | page   |
| P04 | a font swap                                                                                                     | page   |
| P05 | clocks, a counter and a price next to the notes change every second                                             | page   |
| P06 | the window gets narrower, then wide again                                                                       | page   |
| P07 | width and height swap, as when a tablet turns                                                                   | page   |
| P08 | zoom to 125% and 150%                                                                                           | page   |
| P09 | a right-to-left page                                                                                            | page   |
| P10 | the slots' section is built again by script with the same content                                               | page   |
| P11 | a page app route change and return                                                                              | page   |
| P12 | back and forward                                                                                                | page   |
| P13 | city clocks: two boxes show the same time, and the row is reordered                                             | page   |
| P14 | a block comes inside the slots' section, right above them, after the notes first show (from a page with a map)  | page   |
| P15 | the page scrolls down and back while a note sits on the bar fixed to the bottom of the screen                   | page   |
| P16 | a city clock note saved with no live part, alone with the plain note, while the clocks tick                     | page   |
| P17 | clocks tick past minute changes while ads swap, a banner comes and goes, the slots are rebuilt                  | page   |
| G01 | the section that held the notes is removed: only then they go to the tray with markers                          | page   |
| W01 | writing: a cold pen stroke over an ad, a finger and a mouse with Draw on, a warm pen                            | edit   |
| W02 | pen and mouse strokes across the edge of an ad frame, into it and out of it, Draw off and on                    | edit   |
| W03 | a cold pen stroke that starts in a cross-origin ad and leaves it                                                | edit   |
| E01 | lasso move of a note over an ad, then reload                                                                    | edit   |
| E02 | erase part of a joined note, then reload                                                                        | edit   |
| E03 | undo and redo, then reload                                                                                      | edit   |
| E04 | Clear page, then reload: nothing comes back, also when the same creative returns                                | edit   |
| D01 | records saved by 0.2.2: a note kept inside a frame without its box, and under an ad's address                   | stored |
| D02 | records saved by f4e6da7: a note kept inside a frame with the frame's box                                       | stored |
| D03 | records saved by 226fe77: notes of the page on a box, with slots that never come                                | stored |
| O01 | notes written by 034891d, a sticky banner and the bottom bar's edge too: load, reload and a scroll              | old    |
| R01 | the bottom bar collapsed while a loop is written over it: the bar's, stays on the screen                        | refill |
| R02 | the bar taken out and made again 1.5 s later: a loop written in between is the bar's                            | refill |
| R03 | the bar closed for good 2 s before: a loop written there is the page's                                          | refill |
| L01 | a note on a video inside an inline link is stored and shown, and the page keeps saving (from an encyclopedia)   | live   |
| L02 | a note on an item of a list a script builds after load, in another order each load (from a news site)           | live   |
| L03 | after a pen stroke whose end the page never sees, the next stroke is a note of its own (from the runner)        | live   |
| V01 | a player floats: the same element made fixed, a placeholder left in its slot                                    | float  |
| V02 | the same element made fixed, no placeholder: the page below moves up                                            | float  |
| V03 | the player moved into a fixed box, a placeholder left in its slot                                               | float  |
| V04 | the player moved into a fixed box, no placeholder                                                               | float  |
| V05 | a second player in a fixed box while the first is hidden                                                        | float  |
| V06 | a second player in a fixed box while the first stays                                                            | float  |
| V07 | the video frame made fixed, a placeholder left in its slot                                                      | float  |
| V08 | the video frame made fixed, no placeholder                                                                      | float  |
| V09 | a note written with a pen on the floating player (the same element made fixed): its corner, only while floating | float  |
| V10 | the same, with no placeholder in the slot                                                                       | float  |
| V11 | the same, on a player moved into a fixed box                                                                    | float  |
| V12 | the same, on a second player in a fixed box                                                                     | float  |
| V13 | the same, on the video frame made fixed                                                                         | float  |
| V14 | the same element made fixed flush across the top of the screen, a placeholder left in its slot                  | float  |
| V15 | the same, no placeholder                                                                                        | float  |
| V16 | a note written with a pen on the player floating flush across the top, with a placeholder                       | float  |
| V17 | the same, with no placeholder                                                                                   | float  |
| V18 | the same, written on a load already scrolled past the slot, before PageInk came in                              | float  |
| V19 | a note written on the sticky bar's ad while the player floats flush across the top: it keeps showing            | float  |
| V20 | a stroke across the floating player and the sticky bar under it, more on the player: it goes with the player    | float  |
| V21 | the same, more on the bar: it goes with the bar and keeps showing                                               | float  |
| V22 | V20's stroke saved with no references, as before 0.2.3: it gets the screen edge and goes with the player        | float  |
| V23 | a note on the floating video frame, the frame swapped for a video element while it floats: it stays             | float  |
| V24 | a blue note on the floating player, cut by the eraser that takes part of a stroke: one note, kept as V09        | float  |
| V25 | the same on the sticky bar's ad: one note, kept showing as V19                                                  | float  |
| V26 | a note on the video frame in its slot, the screen turned: on the video at its new size, back after              | turn   |
| V27 | the same, turned, the player floating at another size: at its slot or not drawn, never on the player            | turn   |
| O01 | a stroke over PageInk's own note: the page's, never tied to it, scrolls with the page after it goes             | joined |

### Players that float

The lab's `float` option makes a player pop out of its slot when the slot scrolls out of view, into
the bottom right corner above the sticky bar, and go back when the slot shows again, the four ways
sites do it (`lab.js`), and flush across the top of the screen (`e`), as a sticky player on a phone.
time.is makes the same element fixed. V01 to V08 load the standard set,
scroll past the slot by steps, on by 300 px, and back to the top, then reload scrolled past the slot,
where the player floats from the start (V14 and V15 for the player flush across the top): the notes on the players (`player`, `playerEdge`, `video`,
`videoEdge`) stay at their slots, measured from the page's heading above each, with the six outcomes
for every note. V09 to V13 and V16 to V18 write a note with a pen on the floating player and measure it from a mark
of the page's own at the screen's bottom right corner (`corner`): in every state while the player
floats it is shown within 2 px of its place, in every state while the player is in its slot it is
not shown, on a load at the top too, and the tray stays empty. V19 writes on the sticky bar's ad
while the player floats, and the note shows in every state: the bar keeps today's rule. V20 and
V21 write one stroke from the floating player over the gap of the page into the sticky bar under it,
as on time.is: the two hold most of it together, so it stays on the screen. V20 has more of it on the
player and is measured as V09 is; V21 has more on the bar and is measured as V19 is. V22 takes V20's
note, takes its references off as versions before 0.2.3 saved it, loads the page again and is
measured as V20 is, and its note must then have a screen edge. V23 writes on the floating video
frame (`d`); 600 ms after the player floats the lab swaps that frame for a video element
(`float.swap`), and the note must stay shown at its place while the player floats. V24 and V25
pick blue in the first pen's options, write as V09 and V19 do, then cut the note once with the
eraser set to **Part of a stroke** while the player floats: the pieces stay one note, in blue, with
the same anchor, and are measured as V09 and V19 are. The probe keeps a sample when what it
reads changed, so a state holds until the next sample; the 300 ms after each switch are left out.
R01 to R03 (`ad-notes-refill.spec.ts`) empty the sticky bar right before the loop, as an ad being
put in again does: collapsed to nothing or taken out, back 1 s or 1.5 s later; R03 takes it out 2 s
before and leaves it out. A first loop on the page's words comes before, so PageInk has its chunks
in, as on a page written on before.

O01 (`ad-notes-ours.spec.ts`) writes over a copy of PageInk's own note, fixed at the top of the
stack. The rule that leaves PageInk's own elements out is the viewer's, which the frames work
changes, so the row runs on the joined code only, with `INK_JOINED=1`; elsewhere it is skipped.

V26 and V27 (`ad-notes-turn.spec.ts`) turn the screen: the lab's `turn` option puts the video
frame at the right of its column and makes it 0.8 times as big below 900 px. V26 writes on the
video in its slot at 1,000 px, turns to 760 and back, and measures the note against the video in
its own size. V27 turns to 760 and scrolls past the slot, so the player floats at 240 by 135: the
note is at its slot or not drawn, never on or round the floating player, never in the tray.

### Landmarks the rules name

- A note on words is measured from those words: `plain` from "plain words", `clock` from the Tokyo
  time, `beside` from the start of the side column's words it sits under, wherever they wrap to.
  It follows them exactly, also after a font swap
  (P04), where its ink may grow with the font, so only its size is not compared there.
- `edgeRight` belongs to the page's own container round the slot, on the ink's side (`pair`), not to
  the side column: it stays put when a slot collapses or grows (S07, S08). `beside` belongs to the
  side column's words and moves with them, also when the column's width makes them wrap.
- A note follows a frame's own words only when the frame's document can be read: same site, not an
  ad, with stable words (F08). In a document frame of another origin it follows the page round the
  frame (F10). When the same-site frame's words are gone, it stays over the frame's place and does
  not go to the tray for that reason alone (F11).

### Samples the page never painted

The probe skips a sample when the page changed after the last painted frame: PageInk places notes in
the next frame, so such a read shows a state no one saw. At most three samples in a row are skipped.
The same goes for a new window size or zoom the browser applies between a painted frame and the read:
the read lays out the page's words at the new size, while the resize event and PageInk's pass only come
in the next frame. So the probe keeps the window's inner size and the visual viewport's size and scale
as the frame saw them, and skips the read when they differ. A frame painted at the new size with notes
in old places is not skipped. Each load's `ADNOTES` line gives `skips`, and `sized` for those skipped
for size.

### Notes written by an earlier build

O01 loads notes that the 034891d bench build wrote with real input on the lab with its `band`
option (a banner with an ad, sticky at the bottom of the screen above the bar): the standard set,
one on the banner (`band`) and one across the top edge of the bar's ad (`barEdge`). Their record
and the places 034891d drew them at are in `ad-notes/old-034891d.json`. The test seeds that record
into a fresh profile with this build and checks the six outcomes for every note on a load, a reload
and a load in which the wheel scrolls the page down and back. With `INK_OLD_BENCH=<folder of a
034891d bench build>` it writes the notes again with that build, keeps them in the file, and opens
the same profile with this build, put in the old build's folder so the extension keeps its id and
its storage, as an update does.
