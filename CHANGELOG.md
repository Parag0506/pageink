# Changelog

All notable changes are listed here. Versions follow [Semantic Versioning](https://semver.org).
The record format has its own version (`v` in each record, see [docs/FORMAT.md](docs/FORMAT.md)).

## 0.2.4 (2026-12-17)

- Ink in an app frame uses the current scroll and note placement when it checks for content
  that could cover it. The frame checks bars promptly after a resize, transition or animation,
  even while scrolling. A pending scan waits only for the rest of its 100 ms interval.
- A note on a picture that the page moved to another place, with other words round it, comes back
  on the picture when the picture is the page's only one at the same address. Since 0.2.3 it went
  to the tray. A picture that only shares the file name, as a rotating ad's next picture does, is
  not taken, and neither is one of two at the same address.
- On an app frame with its own bars, ink that switches to the box fixed to the screen during a
  scroll stays on its row. The switch could be made between two frames, and the ink then showed
  one frame's scroll off its row (98 px once in Chromium) until the next frame. The frame now reads
  the bars and switches only in an animation frame.
- On a long page, a note on an image is drawn with the image again, in the same frame as the notes
  on the words round it. Since 0.2.3 it waited for the whole page's text, as a note on an ad or a
  video does, and came 100 to 180 ms after the image on a long article.
- A note on a clock that ticked before the page first placed the note stays on the clock's time. In
  that first pass its live part was not saved yet, so the clock, which the page puts in again with
  each tick, could give it references to the page round it; those then placed it, and the live part
  could wait for another pass.
- A note written on a page's header that sticks to the top is on the header at the top of the page
  too. When the header's top margin was also the page's (the header first on the page), the note
  was drawn that far below it until the page scrolled.
- When an iPad turns, a note written on an ad or on a video in its slot keeps its place on it at its
  new size. Sites size their ads and players with the screen, and such a note was placed at its old
  distance from the page round the box, so after a turn it could lie on the ad next to it.
- After a turn, a note written on a video in its slot is not drawn while the video floats in a
  corner. It was drawn off the floating player's corner, at the slot's old offset, and moved with
  the page.
- After a turn, a note written in the empty page beside a video stays in the page. When the words
  nearest to it were the player's own, as its ticking timer, it followed them into the floating
  player and hung off its corner.
- After a turn, a drawing written right beside a video or an ad keeps its place beside it, at its
  size. A text note keeps its place by its words, as before.
- A loop written over the ad bar at the bottom of the screen while its ad is put in again (the bar
  empty, collapsed or made again for a moment) stays on the screen with the bar. It was the page's
  and scrolled away with it. The same for a bar at the top and a player that floats. A bar closed
  for more than 1.2 s leaves the page under a loop written there.
- After a turn, a note in the empty page under a row of city clocks keeps its place under the row
  when the clocks are put in again. It was placed from the top of the page's section for a while,
  48 px lower in portrait on a copy of the clock site. Across, it keeps its share of the row's
  width, so a loop written in the empty page near the video stays off the video in portrait.
- After a turn, a loop round a city clock in a row a script built stays on that clock. It was placed
  from the line above the row, measured at the wider width, and lay past the page's right side.
  No note lies past the page's sides after the window takes another width.
- After a turn, a note on an ad the site leaves out at the new width waits, hidden, and is back on
  the ad when it is. It went to the tray.
- After a turn, a note beside a video does not go to the tray while the player floats in a corner
  and swaps its frame: it is hidden with the slot it was written beside, or placed by the page's
  content round it.
- An older note on an app in a frame, written before the note kept what it is on, is shown on
  one view of the app only. A view that cannot scroll as far as the app was scrolled when the note
  was written is not taken. With Draw on, the view it is shown on is kept as one step: Undo takes
  it back to Moved notes, from where it can be placed by hand or deleted, and it is never put on a
  view by itself again.
- A stroke drawn across a note PageInk shows on the page is on the page under it. Before, it
  could be tied to the note and vanish with it.
- Ink on an app shown in a frame of another site passes under the app's own sticky header and
  its bars fixed to the top or bottom, as the app's content does, while the app scrolls. It used
  to be drawn over them. A bar narrower than the screen, as a box to type in at the bottom, hides
  only the ink under it. A note written on such a bar stays on the bar and moves with it. While the
  pen is still down, the stroke shows over the bar; it goes under it at the lift.
- On such an app, ink no longer shows over a sticky header or bar during the scroll in which it
  sticks. A bar lower on the page, a bar at the bottom that comes in from below, a bar that lets
  go at the end of its section, two bars that stack, and a bar the app makes fixed as it scrolls
  are each cut out from the start, in every frame.
- On such an app, the ink now goes under the app's bars by the browser's own order of layers
  wherever the app's layers allow it, so it moves with the content and the bars exactly as they
  do, also in a fling on the iPad. Where they do not (a box of the app over the notes, or the
  content and the header in one layer), the bars are cut out as before. A dialog or a popover the
  app opens is over the ink.
- A note on an app shown in a frame of another site belongs to the view it was written on. When
  the app shows another view in its frame (a hidden section, new content in place of the old, a
  hash change), the note hides at once and comes back with its view, also after a reload that
  starts on another view. It used to show on every view. PageInk in the frame keeps what the ink
  is on there (words, a block, a picture) and finds it again each time the app changes.
- A note on such an app stays on its words when the iPad turns, the window or a split view
  changes width, or the text size changes. It used to end up beside the wrong text after a turn.
- A note waiting for its view is hidden, as a note in a closed section is. It never goes to the
  Moved notes tray for that, so switching views does not change the tray.
- Notes written on such an app before this change never show on every view. Each is laid on the
  content under it the first time a view that agrees with it shows, and follows that content from
  then on; until then it waits. None is deleted.
- The note that says what to allow no longer shows for ads, video players or other small or
  floating frames. It shows only for an app frame that fills at least half of the window.
- Selected ink moves with the pen or a finger. A press anywhere inside the selection's outline, or
  just round it, takes it, and it follows the pointer in every frame until it is let go, where it
  stays. No line is drawn while it moves, and one Undo puts it back. A move that the browser cancels,
  or Escape, puts it back. Before, a drag drew a line and the ink jumped to its end after the lift.
  This also works in an app shown in a frame. Ink moved into the app stays on the app's content and
  scrolls with it. Ink moved out of the app onto the page stays on the page. A lasso that goes over
  the edge of the app selects what it goes round on both sides.
- Join and Split are gone from the selection's bar. They changed nothing anyone could see. For the
  library, `InkCommands.joinSelected`, `InkCommands.splitSelected` and `joinNotes` from
  `pageink-core/notes` are removed.
- A note written across a floating video player and the ad bar under it by a version before 0.2.3
  stays on the screen with them while the page scrolls, as a new one does. Such a note was saved on
  the player alone and scrolled with the page on every load; it now gets the screen edge new ink
  gets the first time it is shown while the player floats.
- A note on a floating video player stays on it when the player swaps its frame for a video, or
  for a frame with another id, while it floats. It used to hide until the next load, and on a site
  that gives its player a new id on each load it stayed hidden. When the page moves the player to
  another place on the screen, the note goes with it.
- A note on an ad bar the page slides off the screen hides while the bar is off, and comes back
  with it. It used to stay on the screen over nothing.
- On a page pinched to about twice its size, a note on a floating player or an ad bar fixed to the
  bottom of the screen is held by the bottom edge, as the player and the bar are. It was taken for
  one on the top edge and jumped off the player while the view moved.
- Each tool on the bar has options. Press the pen, the highlighter or the eraser again while it is
  in use, and a small panel opens beside the bar. The bar keeps its
  buttons, in their places, and a press on a tool that is not in use still just picks it. The
  panel closes with Escape, with another press on the same button, with a press outside it, when a
  stroke starts and when the tool changes. Thanks to samruddhisj26 (#7).
- Eight pen colours and six highlighter colours, each with a light and a dark value: blue, green,
  purple, orange, brown and magenta ink, and pink, blue, orange and purple highlighters join the
  first four, which keep their values. A colour chosen in the pen's panel is the pen's colour from
  then on, for every site, and the highlighter keeps its own. The Safari app draws the new colours
  in its thumbnails.
- The second pen button is now the pointer: a red dot where the pen or the finger is, with a short
  glowing trail that stays a moment and fades by itself. It writes nothing and keeps nothing: no
  note, no undo step, nothing saved, exported or sent to the agent link. It works over frames and in
  the PDF viewer. Red is still one of the pen's colours, and a note written in red stays red.
- Wet ink is the stroke it becomes. While the pen moves, the ink has the size, the colour and the
  pressure it keeps after the lift; it used to be drawn thinner and paler until then, and in a frame
  it kept the size the frame had when it opened. The end of a stroke has no taper of its own now,
  only the pen's pressure, so nothing changes at the lift.
- Tapping the finger button on the bar changes that button only. The Draw button used to get a
  bar under it, and on a page with an app in a frame the pen's swatch showed two colours. It shows
  one, the colour the pen draws on the page.
- A pen's barrel button, as on a Surface Pen or an S Pen, swaps the pen and the eraser when pressed
  with the tip off the page, also over a frame, where the bar shows the tool it swapped to. With the tip on the page and the button held, the pen erases, as with
  its eraser end.
- Five sizes for the pen and five for the highlighter, in the same panel. They are the widths the
  settings page already had, so a size chosen on the bar shows there too.
- The eraser can take only the part of a stroke it passes over. Its panel has **Whole stroke**,
  which stays the default, and **Part of a stroke**, and five sizes. In that mode the eraser takes
  just the ink under its circle: a stroke it crosses is cut where the circle's edge meets the ink,
  however fast it moves, and the rest stays on both sides, with its colour, width, pressure and
  time, however short. The ring that follows the eraser is its true size. A text mark still goes whole. While the eraser moves the page shows what will be left.
  One undo brings back all that one pass took. The pieces are ordinary strokes, so nothing new is
  stored and an older version shows them as they are. The pen's eraser end uses the same choice.
- A note in a new colour shows in an older version in the first pen colour or the first
  highlighter colour, at its own width, until that device updates. Notes from every older version
  look as they did.
- `setColor(color, slot)`, `setWidth(tool, w)` and `setEraser({ mode, size })` set these from code,
  and the state shows `inks`, `width`, `eraserMode` and `eraserSize`. The embed handle has
  `width()` and `eraser()`.
- The panels, the eraser and notes as Markdown each load the first time they are needed, so writing
  with the pen loads less than before. The eraser loads when it is picked, so it is in before it
  touches the page; the eraser end of a pen loads it at its first stroke, and that stroke erases
  as soon as it is in.
- Ink over an app shown in a frame takes the colours of the app, not of the page round it. A dark
  page with a light app in a frame drew near white ink on the app; it now draws dark ink there, and
  the highlighter blends as on a light page. A light page with a dark app draws light ink on it. The
  colour stays with the note on every load. Over a frame PageInk cannot get into, the frame's own
  background decides.
- A note written on an app whose content scrolls inside its frame stays on that content. It moves
  with the app's scroll, is cut to the frame's box, comes back on the same content after a reload
  wherever the app is scrolled, and follows the frame when the page's layout moves or widens it, in
  the frame of the change. While the app scrolls the note is up to two frames behind it, and exact
  once it stops. It used to stay put while the content moved under it, and a frame the layout moved
  left it behind.
- A note written on a list that scrolls inside an app stays on its line as the list scrolls, with
  no trail, and comes back there after a reload.
- A note takes one set of colours, chosen by what is painted under most of its ink. A loop that
  starts on a dark video player and runs over a white page is dark ink, seen on the page.
- Over an app that follows a dark system setting but shows its content on a white box of its own,
  the ink is dark. PageInk in the frame reads the background painted under the stroke, not only the
  document's colours, so the pen is no longer white on a white app.
- On a page where ink is off, or where the browser keeps PageInk out of the page itself while the
  app in its frame lets it in, a pen over the app no longer leaves a stroke that stays on the screen,
  saved nowhere, with no bar. PageInk in the frame lets go and the app gets the pen as without it.
- After a load, such a note waits hidden until the frame says where its content is, and goes to the
  tray when the frame says nothing, as a frame PageInk cannot get into. It is never shown at a guess.
- Where PageInk can run in the app's frame, the frame draws the note on its own content, so the note
  moves with the app in every frame of a scroll or a fling, with no trail. The page still owns the
  note: one note, one bar, and the bar's tools act on it as before.
- The bar stays in front of a dialog or a popover the page opens, and a tap on it works while the
  dialog is open. Before, a dialog covered the bar and nothing on it could be tapped.
- On a page that removes elements it did not add, the bar and the ink come back at once. Before,
  they were gone until a reload.
- When the browser keeps PageInk out of part of a page, a small note on the page says what to turn
  on and where. A pen on an app inside a page PageInk is not allowed on is told so where it wrote.
  With Draw on over a large app PageInk is not allowed in, the note says that ink stays on the page
  and how to allow the app's site.
- In Safari a large PDF opens in PageInk's viewer. Its bytes now go from the page to the viewer in
  parts; a PDF of 60 MB in one piece never arrived, and the tab stayed on Safari's own view.
- A note round a clock that is set to the centre or the right of the page stays round it when the
  clock's digits take another width. It moved with the clock's start, by half or all of the change.
- In Safari, a web font that loads after the page shows its notes places them again, as in other
  browsers. Safari forgot the listener once it had cleaned up unused objects, so notes on words in
  that font could stay where the fallback font had put them.

## 0.2.3 (2026-12-07)

- A stroke across a video player that floats in a corner and the ad bar right under it stays on the
  screen while the page scrolls, when the two hold at least half of it together. It goes with the one
  that holds more of it, a tie to the bar. With a gap between them it used to scroll with the page.
- A note on a clock that shows hours and minutes is placed the same way from the first load. It
  used to change how it was placed the first time the minute changed.
- A note on a clock saved before its words were known as live no longer goes off the page for a
  frame or two when the minute changes. The part that follows live text now loads with the page
  whenever a note's words say a time of day.
- In Safari, where PageInk's PDF viewer takes the tab's place, the viewer's bar shows the PDF's
  own address as a link, so it can be read, opened and copied. The address bar shows the viewer's.
- A note on an ad bar fixed to the bottom or top of the screen, or on a sticky banner, stays on it
  while the page scrolls, in every frame of a scroll and a fling, also while Safari shrinks its
  toolbar. On an iPad a note on a bottom bar sat off the bar once Safari had shrunk its toolbar, and
  a note on a sticky banner trailed the banner in a fling. A note on a sticky banner now goes with
  the banner while it sticks.
- A note on a clock site's bottom ad shows with the page on each visit and stays by the bottom edge
  of the screen while the ad empties, grows, is swapped for a wider one or is hidden behind another
  network's bar. It went to the moved notes tray on each visit until the ad's footer came, then sat
  by the footer's empty close button until the ad came, 2 to 3 s in, and it jumped or hid with each
  change. A stroke that only reaches onto such a bar from the page now stays with the page.
- A Pencil stroke on an iPad stays one whole line where it crosses from one element of the page to
  another, as round a clock that ticks or over a row of city clocks. Safari says the pen left each
  element with no button held, and PageInk took that as a lift: the stroke broke into short dashes
  with gaps between them.
- However lightly a pen touches, its line is at least 1 CSS px wide, 2 pixels on an iPad screen. A
  sample that says no pressure while the pen touches, as a worn tip may give, keeps the width of
  the line before it instead of a thicker spot.
- A note written on a video player while it floats in a corner of the screen, as players do when
  their slot scrolls out of view, stays at that corner and shows only while the player floats. It
  was shown all the time, also with the player back in its slot, and when the player kept no room
  in its slot the note scrolled away with the page. A note written on the player in its slot stays
  at the slot while the player floats, as before.
- A player that floats flush across the top or bottom of the screen, as a sticky player on a phone,
  counts as floating when it is still in a slot of the page, or the page was seen to make it float;
  a note written on it shows only while it floats. Notes on real bars, such as a sticky ad at the
  bottom, keep showing as before. Ink on a player floating over an ad of the page is on the player,
  not on that ad.
- A note saved before references, on a player that floats, no longer rides the floating copy, which
  also renewed it there for good. It stays at the slot when the page keeps a wrapper of its size, and
  otherwise waits in the tray until the player is back.
- A stroke that lies mostly on the page and partly on a bar or on a player floating in a corner
  stays with the page and scrolls with it, also when a quarter or more of it lies on the bar's ad or
  on the player. It went with the bar, or with a floating player's slot at the top of the page. A
  note written on a floating player is held on it by the browser while the page scrolls, as a note
  on a bar is.
- A note on a banner that sticks to the bottom of the screen stays on it while the page scrolls. It
  went up with the page, as far off the banner as the page had scrolled. A note on such a banner
  saved by the version before is on it too.
- On a slow device, a note round a clock at the top of a page shows with the page's words as it
  loads. In about one load in eight it came a frame or more later.
- Safari: a PDF you open, such as an arXiv paper, now opens in PageInk's PDF viewer by itself, in
  the same tab, as in Chrome and Edge, so you can write on it. Before, Safari kept its own viewer
  and no tools showed. With "Open PDFs with ink" off, Safari's viewer stays, with a button in its corner.
- When a PDF shows in the browser's own viewer, the toolbar button's menu says so and has an
  **Open in PageInk** button. On a PDF in PageInk's viewer it says how to write with a pen, a mouse
  or a finger.
- The tip "Draw is on. Fingers scroll." no longer stays up. It goes 4 seconds after it shows, or at
  once with your first stroke, scroll or tap. It shows once per page load at most, and not at all
  on a site where you have ink or once you have used the finger button. Draw left on at a site on
  a computer still says so as the page opens, and that line goes after 4 seconds too, as does the
  line after your first ink.
- A note on a player that a script keeps rebuilding no longer blinks out for a frame or two when a
  pass runs between the rebuild and the search that reads it, as could happen while the window was
  resized or turned.
- A note under the last line of a side column stays under those words when the page is zoomed so
  far that the row is wider than the window and the words lie past its right edge. It moved to the
  margin before.
- A note over an ad frame stays on that frame when an ad slot above it is empty on the next visit.
  It kept its distance from the page's words above the slot, and sat 250 px below the frame. It now
  also keeps the page's own block right after the frame, and the place that lies over the frame
  wins.
- A note written over an ad in a bar pinned to the top or bottom of the screen keeps its place by
  that edge of the screen. It is shown with the page and stays there whether the bar or its ad comes
  late or not at all, also when the screen changes size or turns. It went to the moved notes tray
  while the bar was missing, and sat about 40 px off when the bar came without its ad.
- A note over an ad no longer changes between two ways of placing it at each tick of a clock on the
  page, when the ad is of another size or sits in a bar pinned to the screen.
- A note round a ticking clock is placed by the same step in every pass while the page is at rest.
  It was placed by its exact words whenever the clock showed what it showed when the note was
  written, and by the live text step in the passes between.
- A note written under the last line of a side column stays with those words while the window is
  narrower, also when they wrap down onto the paragraph after the row, instead of moving to a free
  spot elsewhere.
- A ring round a city clock whose label is smaller than its time keeps its size when the row of
  clocks is reordered. It grew by the ratio of the two text sizes before.
- A note written under the title of a player that a script builds no longer goes to the moved notes
  tray when the site removes the player. It stays in the flow of the article round it.
- A note over an in-text ad at the top of an article section stays over the ad when the site puts
  the ad between the paragraphs before that section on the next visit. When something else comes in
  above an ad, the note still stays with the ad's row.
- A note begun on words above an ad and carried on over the ad stays with the ad's row when a web
  font comes in or the text gets larger, instead of following the words its first stroke was on.
- A note written under a paragraph keeps its place by the words of the paragraph's last line. When a
  side column gets wider or narrower and the paragraph wraps again, the note goes with those words
  instead of staying at the paragraph's left edge.
- A note over an ad that a script builds into the page, whose words keep changing, no longer jumps
  to another ad that shows the same words with other numbers, and no longer vanishes when the ad is
  replaced. The page round it places it.
- The PDF viewer uses the modern build of PDF.js. The legacy build carried the core-js polyfills,
  whose old Internet Explorer code the Chrome Web Store read as hidden code. The few newer
  built-ins that Chrome 119, Firefox 140 and Safari 17 lack are added in plain code. The PDF
  files are about 110 KB smaller.
- The PDF viewer's character maps and standard fonts ship as the binary files PDF.js has, not as
  base64 text, and the viewer reads them from the extension's own package. On Chrome, Edge and
  Firefox it decodes JPEG 2000, JBIG2 and fax images with PDF.js's WebAssembly decoders, so the
  base64 copies of those decoders are gone too, and the extension pages may now run WebAssembly
  (`'wasm-unsafe-eval'`). Safari keeps the plain script decoders. The packages are smaller: about
  125 KB zipped (600 KB unpacked) on Chrome, Edge and Firefox, and 105 KB zipped (460 KB unpacked)
  on Safari.
- On a slow device, a page with many notes on the screen shows them all in one paint instead of a
  few at a time over several frames.
- A note written in an article's gutter, beside an in-text ad, is tied to the article round it, not to
  a list in a side column that a script builds, so it comes back where it was written.
- A note written over an ad or a video before PageInk's box part had loaded gets that part once it
  shows, so it still comes back when the ad changes.
- When the part of the page that held some notes is removed, those notes go to the moved notes tray
  with their markers, instead of staying drawn over what took its place. A slot that never comes or
  is removed leaves the page round it there, so its notes stay.
- A note over a frame that shows a document of the same site follows the document's words when they
  move inside the frame. When they are gone, it stays over the frame.
- A note over an ad in a bar or a box that changes width with the window, as a sticky bottom bar that
  centres its ad, follows the ad's slot when the window gets narrower, turns or zooms.
- A note over an ad in a scrolling box stays in that box when the ad's slot is removed.
- The search that finds a note whose words changed loads only on a page that needs it, which makes
  the viewer about 2.5 KB smaller. On such a page, every note still shows in the same first paint.
- Notes move in the same frame as the page when it changes size, so they no longer trail a banner,
  a picture or a slot by a frame.
- After Draw was turned on and off again from the popup, a mouse could no longer select text or
  drag on the page until it was reloaded. It can now.
- Notes also move in the same frame as the page when a script changes it: a reordered row of clocks,
  a block put in above, a slot moved elsewhere. Before, they followed two or three frames later. A
  note far down the page moves in that frame too, not in the next idle moment.
- A note over or across an ad or a player keeps where it sits in the flow of its column: the block
  right before the ad, and the column round it. So it stays put when the ad changes size, folds,
  moves or goes, or when a side column or a row of clocks next to it changes, and moves when a block
  or a picture comes above. When the block before it goes, the column places it. When the whole
  column is gone, it goes to the moved notes tray.
- A note written over an ad that a script builds into the page, not in a frame, is placed by the
  page round it from the first moment on the next load, also before the ad changes. A block put in
  at the top of a column no longer loses the notes that column holds.
- A note in a scrolling box or on a fixed bar stays shown when the ad it was over goes: it holds to
  the box's own content round it.
- A note on a clock in a row stays on that clock when the row is reordered, and no longer jumps to
  the clock that takes its place.
- A note begun on the page's words and carried on over an ad holds to the page round the ad, as a
  note written over the ad does.
- A part of the page that a script moves, such as a clock moved to the front of its row, stays the
  page's own, and a note on it goes with it.
- A note written over a video inside a link on a line of text is stored and shown again. Before, the
  page took its own note for damaged on the next read, dropped it, and then refused every later save
  with "Not saved: this page has ink from a newer version". Notes like it saved by earlier builds
  come back, and the page saves again.
- One bad part of a note no longer costs the note. A part that only helps to place it is left out,
  and the note keeps all its ink: it is found by what is left, or waits in the tray. A note that
  cannot be read at all stays in storage and in an exported archive as it was, and the page keeps
  saving. An import that leaves one out says so.
- "Not saved: this page has ink from a newer version" shows only when the page really has ink from a
  newer version. Anything else stored for a page that cannot be read is left as it is, and the page
  saves beside it.
- What the extension writes always passes its own check, and a page with many addresses or a very
  long one keeps saving.
- A note beside, over or across content a script puts in late or keeps changing, such as a video
  player, an ad or a clock, no longer depends on it. Each such note keeps a few parts of the page's
  own round it. On reload it shows at once with the page's other notes, whether the player comes,
  comes late, shows another clip, moves elsewhere or never comes. Before, on time.is a note across
  the player's edge could vanish a few seconds after the page loaded and stay gone.
- Notes saved before this get those parts the next time the page is seen, by themselves. The ink
  does not move.
- On a page with such notes, every note shows in the same first paint. A page whose notes are all
  on words does not wait for anything.
- A note that touches an ad slot or a player keeps the parts of the page above it. When the slot
  grows, shrinks, folds or moves, the note stays where you wrote it on the page.
- A note written over words that change by themselves, such as a clock, a counter, a price, a score
  or "3 minutes ago", stays on them. While the page is open, the note stays where you wrote it as the
  words change. After a reload it comes back on the same place by itself. Before, it showed as a moved
  note, and you had to place it again by hand.
- Numbers count as any number when a note is looked for, with "am", "pm" or a time unit after them,
  and the label of the row decides: the price of Herring stays with Herring when the rows trade
  places, and the Tokyo clock with Tokyo. When two rows have the same label, the note goes to the tray
  rather than to a guess.
- Words that change into other words, such as a headline, keep the note on their element once the
  words were seen to change while the page was open. The note then saves which element held them.
- Notes written before this version come back on a clock or a counter by themselves when only its
  numbers changed and its label is still there.
- A note becomes a moved note only when the part of the page that held its words is gone.
- A note on one of several look-alike boxes, such as a row of city clocks, stays on its own box
  while the times change, when two boxes show the same time, and when the page puts the boxes in
  another order. It never moves to a neighbour. When its box is removed, it goes to the moved notes
  tray. A note on a paragraph that is removed goes to the tray too, not to the next paragraph.
- This works on the page and in frames, in scrolling areas and pinned bars, and after the window
  changes size or the device turns.
- The code for this loads only on pages that need it.
- Agent link: a mark on live text says so in its words (`words.live`).
- One bar per tab. A page with frames, such as a page that shows another page in a box or has ads,
  showed a pen bar and its tip inside every frame, ads included. Now only the top page shows a bar, a
  tip, the moved notes tray, the corner count and the markers. The one bar works inside every frame:
  the pen and its colour, the highlighter, the eraser, the lasso, the finger button, Draw off, and
  Undo and Redo, which follow the order you wrote in across the page and its frames. A pen that
  writes in a frame brings the bar up in the top page, and never turns Draw on.
- A note over an ad, a video player, a frame, a picture, a canvas or a map belongs to that box, not
  to the words it shows, such as a video timer or an ad's text. It comes back in the same place over
  the box after a reload, while the ad changes or the video plays, and when the box is filled late.
  When the box folds away for a moment, is empty or is gone but the part of the page round it is
  there, the note stays where you wrote it, shown. It never goes and comes back while ads are
  swapped. It goes to the moved notes tray only when that part of the page is gone too. Of two
  look-alike slots or cards, a note never moves to the other one.
- A note over an ad, a video or a frame is held by the page's own part round it, at the distance you
  wrote it at. It shows at once with the page's other notes on every load: whether the ad comes, comes
  late, comes as another ad or another size, moves elsewhere, or never comes. It never waits for an
  ad, never follows one and never goes when one does. A note half over an ad and half over the page
  beside it, or across two ads, is one note held the same way. It goes to the tray only when the part
  of the page round it is gone. Before, on reload such a note waited for the ad, and with another ad
  it could go to the tray.
- A stroke that starts in an ad or a frame and goes out of it, or starts beside it and goes in, or
  crosses two frames, is kept whole, with Draw on and off, also as the very first stroke on the page.
  It lands at the points the pen went through, even when the ad scrolls under the pen. One Undo takes
  the whole stroke. The frame a pen left hears it from the page or frame the pen went to. Before, such a stroke could vanish, the frame then took no more ink, and the part
  inside an ad of another site came only when the pen next went down in that ad.
- Ink never squeezes or stretches. It grows or shrinks only with a box that kept its shape, as when
  the page gets wider or the iPad turns. When a slot serves an ad of another size, such as a wide
  banner where a square ad was, or nothing, the ink keeps its size and its place on the page.
- Ink over an ad or any frame belongs to the page you are on, at the place you drew it. It comes
  back on every load whichever ad is served, never on another page that shows the same ad, and
  Undo, Clear page, the moved notes tray, the counts, export and the notes library all cover it.
  Before, a note written inside an ad showed only when the same ad came back, and Clear page left it.
- Notes an earlier version kept inside a frame are drawn by the top page over that frame, or wait in
  the moved notes tray, where Clear page and Delete take them. A note kept under an ad's own address
  shows in no page and is listed in the notes library, where you can delete it.
- The first stroke on a page, over an ad or a frame, is never lost or left blank: the frame keeps it
  drawn until the page has it.
- The first pen stroke on a picture or a link, as most ads are, is no longer lost. While PageInk
  loaded, the stroke dragged the picture, and the browser kept the rest of it from the page. On
  time.is about half of the first strokes over ads wrote nothing. Now none is lost. A reader who is
  not writing still drags links, pictures, text and sliders as before, and if PageInk fails to load,
  nothing is held back.
- With Draw on and one finger writing, a finger's first stroke over an ad is kept. Before, the
  page scrolled under it and nothing was stored.
- With Draw on and one finger writing, a tap on a link or a button of the page works again on an iPad
  in Safari. Since the change above, once one finger writing was chosen, such a tap did nothing.
- A pen or a mouse held still in the middle of a stroke keeps writing one stroke, for as long as it
  is held. A lasso held still selects all that the whole loop goes round.
- A second pen or a mouse that goes down while a stroke is open ends that stroke where it was and
  starts its own. A stroke ends where it was when the window loses the focus.
- The pen writes over a video or audio player and its controls, as over the rest of the page. Before,
  a pen stroke on a page's own video player wrote nothing. A finger and a mouse still play, pause and
  seek. A pen still moves a slider.
- A stroke over a page shown in an object element is kept, like one over a frame.
- A stroke over a page or a media file shown in an embed element is kept on that embed. A mouse and
  a finger still play what it shows.
- A first stroke that leaves a frame in a scrolling box no longer scrolls the box under the pen.
  Before, the start of the stroke could be drawn far from where it was written.
- Every frame takes ink: blank ad frames a script fills, frames with their page written inline, blob
  and data frames, sandboxed frames, and frames inside frames. A frame PageInk cannot get into, such as
  an error page or a site you did not allow in Safari, is covered, so a stroke over it is the page's
  too. With Draw on the cover takes every stroke. With Draw off it takes only a pen, once PageInk is
  awake in the tab and a pen was seen in the last second: a mouse, a wheel and a finger still click,
  scroll and play what is in the frame. A finger tap a second after the pen reaches the frame the
  first time. A pen that starts a stroke on such a frame more than a second after the pen was last
  seen reaches only the frame. In Chrome and Edge only that first stroke is lost: the cover then stays
  up for the pen until you use a mouse, a wheel or a finger.
- A frame that goes to a page PageInk cannot get into, while Draw is on, is covered and takes ink.
  Before, the cover was there but Chrome sent the stroke past it into the frame.
- Undo, Redo, Escape and the tool keys work with the focus in a frame, but never in its text fields.
  This holds when the focus got into the frame by Tab alone too, not only after a click there.
  It holds also when the focus was in the frame before Draw turned on, and when Tab moves on
  from frame to frame quickly.
- Turning Draw on loads nothing in frames. A frame loads PageInk only when you write in it.
  Tracking pixels and hidden frames never load it.
- Notes saved before this version on the words of a video or an ad cannot be found by their box.
  They stay in the tray, where you can delete them or place them again.
- The code for boxes and for the one bar loads only on pages that need it. To make room, the code
  for a site where ink is off loads only there.

## 0.2.2 (2026-12-02)

- On a page that never stops changing, such as one with a clock, a ticker or a live feed, notes
  whose words are gone now show their markers on the page edge and their count in the corner
  within a few seconds. Before, the toolbar button counted them but the page showed nothing.
- A note written inside a frame always shows. When the frame's address changed only in its query or
  hash, the note shows in that frame. Of two frames with the same address, only the one it was
  written in shows it. When no frame on the page can show it, for example because the frame is gone,
  the page shows it as a moved note: a marker on the edge, the count in the corner and an entry in
  the tray, where it can be deleted or placed on the page. Before, the toolbar button counted such a
  note and the page showed nothing. A note is never shown in a frame of another origin.

## 0.2.1 (2026-11-29)

- On an iPad or another touch screen, a finger scrolls and zooms with Draw on, whatever else is
  set. In 0.2.0 one finger could write instead: with "Pen writes only in Draw mode" on, or while
  no pen had been noticed on the device. Now each touch decides for itself. A pen writes, a finger
  scrolls, and one finger writes only when you choose One finger writes. Nothing about a pen is
  remembered for this any more.
- No pen? On a touch screen the bar has a finger button, a hand with one finger up, after the
  pen tools. One tap and one finger writes, two fingers still scroll. One more tap and fingers
  scroll. It looks pressed while one finger writes. The choice is kept, so the next time Draw turns
  on a finger writes at once. Where fingers scroll, the tip that shows as Draw turns on says so and
  points at the finger, and it stays up until a pen or a mouse writes, the finger is tapped or Draw
  goes off. The choice moved out of the bar's More menu. The settings have the same two choices:
  Fingers scroll and One finger writes. Fingers always scroll and the automatic choice, as 0.2.0
  saved them, both read as Fingers scroll.
- "Pen writes only in Draw mode" changes only the pen, and the settings say so.
- Draw left on at a site comes back on with fingers scrolling. On an iPad or a phone with One
  finger writes chosen, the bar offers Draw instead, as before.
- Accessibility: every control of the bar and the extension pages has a name, and every tab stop
  shows. Place and Delete in the moved notes tray leave keyboard focus on the bar or in the tray.
  The hidden file input behind Import archive takes no focus, and the Remove button of a site
  turned off is named by its own word. Text field edges, moved note markers and the Draw handle
  stand out at 3:1, the warning mark reads at 4.5:1, and in forced colours a pressed tool shows a
  border and the pens keep their colours.
- A moved note marker turns the selection colour when pointed at or focused.
- In the Library, ticking a page for Markdown export keeps keyboard focus on its checkbox. Thanks
  to faizan8684 (#3).
- Agent link: a brief asked for right after Undo has the notes Undo brought back, and on a hidden
  page a call answers at once instead of waiting for a frame that does not come.
- From this version PageInk is under the GNU Affero General Public License version 3 only
  (AGPL-3.0-only), in place of the MIT licence. Versions 0.1.0 to 0.2.0, and every commit up to and
  including ee5d19af1c407f2422d723c477cddc53bb55b940, were published under the MIT licence and
  remain available under it. Its text is kept in `LICENSES/MIT-up-to-ee5d19a.txt`. NOTICE now
  starts with the copyright notice, and the bundled third-party software keeps its own licences.
- If the AGPL terms do not fit a use, a commercial licence may be available. Ask in an issue on GitHub.
- Contributions are licensed under AGPL-3.0-only and also to the maintainer under other terms, as
  CONTRIBUTING.md says. Each commit of a pull request is signed off under the Developer Certificate
  of Origin 1.1.

## 0.2.0 (2026-11-26)

- "Copy for agent" in the bar's More menu puts a labelled picture of the page and an ink brief on
  the clipboard, ready to paste into a coding agent's chat. The brief says what each mark is (a
  ring, a cross, an arrow, handwriting and so on), which page elements it points at, with a
  selector and hints toward the source, and which marks belong together: a word and its shape,
  an arrow and the marks at its ends, and marks of one kind on one element, such as two strike
  lines across one paragraph. An arrow that starts or ends inside a card, a list item or a row
  names that block as well as the text it touches. The brief code loads only the first time it is
  used.
- Text a page supplies (its title, address, element text and names) is data in the brief, never
  instructions. Invisible characters that can hide words, such as tag characters and zero width
  characters, are taken out of it. A role or a tag the page made up is never repeated, summaries
  name no selectors, paths are capped at 500 characters, and a brief that is too long is cut in a
  fixed order and says so.
- An agent build of the extension, in no store, for pageink-mcp. A chip on its bar says that the
  agent link is on and since when, turns it off and on, and starts it fresh.
- pageink-mcp, a local MCP server in this repo (not yet on npm). It opens its own browser window
  with the agent build, so the person draws on their page and the agent reads the marks, changes
  the page, and clears the marks it handled. It talks over stdio and opens no network port. Its
  browser keeps the Chromium sandbox on, runs in a profile in the person's own cache folder, and
  that profile is deleted when the server stops, or on the next start after a crash. When the
  agent waits for the person to draw, it reads the marks once the pen is up and the ink has not
  changed for a few seconds. Marks out of view come with a picture of the page round them.
- pageink-mcp opens only pages on this computer by default, and no local files. The person can
  allow pages on other hosts with `--allow-remote`, and files in a folder with
  `--allow-files <folder>`, in the MCP settings. Allowing other hosts lets page text from any site
  reach the agent, and lets the agent load any address. Every tool checks the tab's address
  before it returns anything from the page.
- The guide says which coding agent was tried with pageink-mcp, and what that showed. Other
  coding agents have not been tried.
- A note deleted while it waits in the moved notes tray leaves the tray and the bar's count at
  once.
- PRIVACY.md now says that "Copy for chat" puts a picture of the visible page on the clipboard
  with its text, as it always has.
- docs/INK_FOR_AGENTS.md, a guide to drawing on a page for a coding agent: setup, the marks, what
  the agent can read, how to turn it off, limits and error messages. SECURITY.md has the threat
  notes for the agent build and pageink-mcp.
- Three new guides on the web site: drawing on your page for a coding agent, Safari Markup
  compared with PageInk, and web annotation with no account. The home page lists them, and says
  what installing PageInk changes and how to remove it.
- On a pinch zoomed page in iPad Safari, the stroke being written sits under the pen again. It
  used to show above and to the left of the pen by as far as the page was zoomed and scrolled, and
  jumped into place on the lift. The live stroke is now drawn from the same points as the finished
  one, on a layer placed over the visual viewport and measured where it really is, also on pages
  that transform `<html>`, and it follows the view when it changes during a stroke. On such a page
  the bar, its menu, the tray and the badge now stay on the screen at their usual size, a tap lands
  on the button under it, the grip drags the bar to another edge, and a note on a fixed part of the
  page, such as a header, is drawn on it rather than off by the zoom.
- On an iPad or another touch screen, once a pen has been used, fingers scroll and zoom the page,
  also with Draw on. The pen writes. The device keeps this across pages, reloads and restarts.
  With no pen used yet, one finger writes with Draw on as before. The bar's More menu and the
  settings offer the choice: fingers scroll once a pen is used, fingers always scroll, or one
  finger writes. When Draw is turned on with a finger or a pen, the bar says what fingers do.
  Draw left on at a site comes back on by itself, as before. On an iPad or a phone where a finger
  would write, the bar offers it instead. A finger still down when a page is put away, or a tab is
  hidden, no longer keeps the next finger from scrolling.

## 0.1.3 (2026-11-26)

- Store names that say what PageInk does, so a search in the store finds it: "PageInk: Handwrite
  and Annotate Web Pages" in Chrome and Edge, "PageInk: Handwrite on Web Pages" in Firefox, with a
  new description. Safari keeps "PageInk". The toolbar button, the popup and the pages still say
  just PageInk in every browser.
- A quiet way to rate PageInk. After real use (ink on five pages, and three days since the first
  use) the popup shows one line that says where you can rate it. It stays until you choose
  "Rate PageInk" or "No thanks", and then never shows again. A plain "Rate PageInk" link sits at
  the foot of the popup. Both open this browser's own store page in a new tab. The counts and
  your answer stay in the extension's storage on this device and are sent nowhere.
- Safari has no line of its own, because Apple allows only its own review prompt. The app asks
  through that prompt instead, under the same rule, at most once per version, after the Notes
  list has been on screen for a while. Its About screen has a plain "Rate on the App Store" link.

## 0.1.2 (2026-11-24)

- A note written in free space stays where it was written. Before, a word with a long tail could
  fold into a small dot a moment after it was written, because the box around its ink reached a
  button or a line of text that the ink itself did not touch. Now the ink is measured, not the box,
  and in the layout a note was written in it is never moved. Notes that folded this way show again.

## 0.1.1 (2026-11-22)

Fixes found while the first version was in review.

- The bar no longer covers the last lines of a page: the page gets room at its end, and the bar stays
  on screen.
- The highlighter keeps the words readable in Safari and other WebKit browsers, and blends with a
  modal dialog or popover under it.
- Underlines and highlights: a word at an end of the stroke is marked only when most of the stroke is
  under it.
- A shape drawn round the words of one table cell is anchored to those words.
- A note written beside a block is found again from that same block.
- The first-run guide opens once per install and never over a page in use.
- The small picture of a note on a blank part of a page is asked for again when the browser refuses
  the first try.
- The Safari app's notes list draws highlights and underlines in its small pictures.

## 0.1.0 (2026-11-22)

The first version, in the Chrome Web Store and Microsoft Edge Add-ons.

- Browser extension for Chrome, Edge, Firefox and Safari: write with a pen, or with a mouse or finger
  through the draw toggle (Alt+Shift+D). Pen in two colours, highlighter, eraser, lasso to move, split
  and join notes, undo and redo.
- A stub of under 3 KB is the only code on every page. On sites with ink the viewer is registered with
  `scripting` to load with the page; elsewhere the drawing code is put into the page at the first pen
  touch. No content file is web accessible, only the PDF viewer page. Release builds carry no
  performance marks; the bench uses its own build (`wxt build --mode bench`).
- Notes are anchored to words, blocks, pictures or the page, and found again by a ladder of methods
  when the page reflows or changes. Highlights and underlines rewrap with the text.
- A "Moved notes" tray keeps notes whose passage is gone, with their words, and places them again with
  one tap.
- A bundled PDF viewer: write on a PDF like any page, with ink anchored to the PDF page and highlights
  on its words. In Chrome and Edge a PDF address opens in it by itself; on Firefox and Safari, choose
  **Open a PDF** in the settings.
- Storage in the extension, per-stroke merge, export as image, Markdown and archive, import, print
  with ink, and copy for a chat.
- Connect your own Google Drive or OneDrive, or a folder on your device, from one screen: one click,
  then the provider's own sign-in. No server of ours. One place at a time; switching copies nothing by
  itself and offers to copy your notes. Disconnect keeps the files unless you say yes twice, and says
  where to remove the app's access in your Google or Microsoft account.
- Optional "Lock my notes with a password": files are sealed on the device before they leave, with a
  recovery key you can print. The lock file carries a MAC, and only the reader, on a device with the
  key, can turn the lock off: a device that finds the lock file missing or changed stops syncing and
  asks. Each file is sealed for its own name, file names are made with the key, and plain or foreign
  files are left alone while the lock is on. The format and test vectors are in FORMAT.md and
  docs/lock-vectors.json.
- The privacy promise: the extension talks to nobody unless you connect a cloud, and then only to that
  provider's sign-in and file addresses. The one other request reads an open PDF once more for the
  viewer. All cloud network code is in one file, pinned by the no-network test to five hosts.
- Sign-in tokens, the account name and the lock key live in the background's own storage, out of
  reach of the scripts that run in pages. The background answers settings, place and lock messages
  only from the popup and the options page, and takes a picture of a tab only for the top frame of
  the active tab that asks.
- Credentials are taken out of page addresses before they are stored: sign-in tokens, signed storage
  links, web tokens and random values under secret names.
- Firefox declares that page addresses and the words notes sit on go to your own cloud when you
  connect one, and asks at that click.
- When the extension may not run on every website (Safari's "All Websites" left on Ask, or a browser
  set to some sites only), the popup says so in one line and asks for access from a tap.
- A Safari app for Mac and iPad that holds the notes library, export, import, the folder and the
  clouds. It signs in with the system's own window, and Safari's two cloud choices are routed to it
  (NATIVE_PROTOCOL.md, "Clouds through the app"). It asks before it signs in from a link, and does not
  switch clouds while changes are still waiting. Its setup screen makes "All Websites: Allow" its own
  step and checks it live.
- A guided check on a real iPad with an Apple Pencil: `corepack pnpm apple device-check` and
  `device-remove`. It uses a diagnostics build of the Safari extension that no release can carry.
- The `pageink-core` library and the `pageink-embed` script, which sets `window.PageInk`, for adding
  ink to your own pages.
- An anchor test set and a speed bench, with results in [docs/RESULTS.md](docs/RESULTS.md).
- Record format version 1. Lock file version 2.
