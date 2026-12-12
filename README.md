# <picture><source media="(prefers-color-scheme: dark)" srcset="brand/pageink-logo-dark.svg"><img src="brand/pageink-logo.svg" alt="PageInk" width="276" height="85"></picture>

PageInk is a free, open source browser extension for handwriting on web pages.
Write, draw and highlight on any page with Apple Pencil, a finger or a mouse.
Your ink loads with the page, stays for good, and stays on the same words when the page changes or reflows.
It is also a library any site can add to its own pages.

Get PageInk from the [Chrome Web Store](https://chromewebstore.google.com/detail/pageink/okegfngejejaddeaobgpamojcdddlmgf),
from [Microsoft Edge Add-ons](https://microsoftedge.microsoft.com/addons/detail/pageink/nocfjhikfelnnjakadlpchhppdihamdo),
from [Firefox Add-ons](https://addons.mozilla.org/firefox/addon/pageink/),
or from the [App Store](https://apps.apple.com/app/id6837846057) for Safari on iPad and Mac.
[Install from source](#install-from-source) shows how to build it and load it into Chrome, Edge,
Firefox or Safari.

Website: https://parag0506.github.io/pageink/

## Questions people ask

- [How do I write on a web page with Apple Pencil in Safari?](https://parag0506.github.io/pageink/apple-pencil-safari/)
  Install the app, turn on its Safari extension, and write. Chrome, Edge and Firefox on an iPad cannot
  run extensions, so use Safari there.
- [Do notes stay after a reload? Can I write on PDFs? Is there an account?](https://parag0506.github.io/pageink/faq/)
  Yes, yes (also in Safari since 0.2.3), and no. The questions page has the rest.
- [How does PageInk compare with other tools?](https://parag0506.github.io/pageink/compare/)
  A table, and one page each for Page Marker, Web Highlights, Weava, Readwise Reader, Hypothesis,
  Kami and Safari Markup.

PageInk is free and open source under the GNU Affero General Public License version 3 (AGPL-3.0). There is no account with us and no server of ours. Apart from
reading an open PDF once more for its viewer, the extension talks to nobody unless you connect your own
cloud, and then only to that cloud. [PRIVACY.md](PRIVACY.md) lists each privacy fact and the test or
check behind it.

![PageInk in use: handwriting on an article, a highlight that follows the words, and the ink coming back after a reload](docs/media/preview.webp)

[Watch the one-minute film](https://www.youtube.com/watch?v=7c85j0Y0f2Q) of it in use.

<p>
  <img src="docs/media/1-writing.webp" alt="Writing on an article with a pen" width="32%">
  <img src="docs/media/2-highlight.webp" alt="A highlight and circled words on the same article" width="32%">
  <img src="docs/media/3-reload.webp" alt="The same ink back on the page after a reload" width="32%">
</p>

## Show a coding agent what you mean

Draw on your web page, and your coding agent makes the change. Circle a button and write "blue"
beside it, or cross out a section. `pageink-mcp`, a local MCP server in
[packages/mcp](packages/mcp/README.md), opens its own browser window with an agent build of the
extension. You draw there, and the agent
reads your marks, with the page elements each one points at, changes your code, reloads the page
and clears the marks. It speaks MCP over stdio and opens no network port, and by default it opens
only pages on this computer. It was tried with Claude Code. Other tools that can start a local
stdio MCP server should work, but they have not been tried. For a chat, **Copy for agent** in the
**More** menu puts a picture of the page with your ink and a text brief on the clipboard. Both are
new in version 0.2.0.
[docs/INK_FOR_AGENTS.md](docs/INK_FOR_AGENTS.md) is the guide.

## Four promises

Each promise has a mechanism and, where one exists, a measured number. The table at the end of this
section has the numbers, read from the latest runs. [docs/DESIGN.md](docs/DESIGN.md) section 5 has the details.

### 1. The page loads as fast as it normally does

A stub of under 3 KB (3,015 bytes minified, 3,071 in Safari) is the only code injected on every page.
It makes one read from extension storage and listens for pointer events on the window, so it can wake
when you start to write with a pen. It does not touch the page. On a site where you have written, the
background registers the viewer as a content script for that site, so it is already in the page when
the page starts to load. Everywhere else the viewer and the drawing tools are put into the page only
when a pen touches down or you switch on drawing. Nothing is loaded by address, and the same code runs
in every browser, Safari included. A test fails the build if the stub grows past 3 KB. The bench
publishes what the stub costs on pages without ink, what its pointer listeners cost while you move the
mouse, and how long the first stroke takes while the tools load.

### 2. Ink appears with the page

Each stroke is stored with its finished outline, so showing it is one SVG insert with nothing to compute.
On a site with ink, a small boot script starts reading the page's record from storage at the very
start of the load, beside the stub's read and before the viewer is compiled. Notes are placed while the page loads, right after the
browser's own layout of their content, so their ink can be painted in the same frame as that content.
The first placement looks only at each note's own block, not at the text of the whole page. A margin
note whose spot is taken docks into free space beside its text. One overlay scrolls with the page, so
no script runs while you scroll. The budget: ink within 50 ms of its anchor content existing, and on
screen in the same frame as that content's first paint, or at most one frame later. Ink cannot be on
screen before the page's own first layout of its content, so where the page alone takes longer than
50 ms to paint it, the first number cannot be met; the table says where, with the page-alone time beside
it. The viewer starts and places the notes of the first screen before that first paint, which holds the
paint back. The budget for that is one frame; the table has the numbers.

### 3. Ink is permanent

Ink lives in the extension's own storage, so clearing a site's data does not clear it. You can keep a copy
in your own Google Drive or OneDrive, or in a folder you own, such as one that iCloud Drive or Dropbox syncs. Every stroke has an id
and deletions are recorded, so two devices can write offline and merge without losing anything. There is
no measured number for this promise. The merge rules are tested in `packages/core/src/store/`.

### 4. Ink stays in place when the page changes

Strokes written together form a note, anchored to the words, block or picture under it, with several
independent ways to find it again. When the page changes, a ladder of methods finds each anchor, ending in
an approximate text match with a similarity bar. A note whose passage is gone waits in a "Moved notes" tray
on that page with its original words. A public test set measures how many notes land in the right place.
[docs/ANCHORING.md](docs/ANCHORING.md) describes the method.

### Measured

<!-- results:readme:start -->
| promise | measure                                                                                | result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | target                                                                                                                                                                                                                                   | status   |
| ------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| 1       | Extension time on the page's main thread, page with no ink                             | worst page median 9.55 ms (news); highest single load 11.47 ms; stub self-timing worst median 0.70 ms                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | under 5 ms                                                                                                                                                                                                                               | fail     |
| 1       | First and largest paint, page with no ink                                              | no difference beyond noise that repeats, on all 20 pages                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | no change beyond noise                                                                                                                                                                                                                   | pass     |
| 1       | First paint of content under ink, held back by the extension                           | cold / warm: seed-lesson 22.2 ms (noise 27.3 ms) / 49.2 ms (noise 82.8 ms); seed-article 42.0 ms (noise 67.5 ms) / 10.7 ms (noise 16.3 ms; with the extension, median of 8 loads against page alone, group of 5 loads at 32.1 ms); seed-lazy -2.4 ms (noise 39.2 ms) / 0.3 ms (noise 89.1 ms). Stress page, reported: cold -273.1 ms (noise 459.9 ms), loads without / with the extension 1 at 325.2 ms, 1 at 430.2 ms, 1 at 553.9 ms, 1 at 1111.7 ms, 1 at 2394.5 ms / 2 at 279.3 ms, 1 at 435.1 ms, 1 at 499.4 ms, 1 at 1191.5 ms; warm 40.3 ms (noise 144.9 ms), loads without / with the extension 1 at 132.4 ms, 1 at 186.0 ms, 2 at 246.5 ms, 1 at 284.2 ms, 1 at 349.8 ms, 1 at 390.0 ms, 1 at 586.7 ms / 1 at 179.0 ms, 1 at 217.6 ms, 2 at 285.2 ms, 1 at 314.1 ms, 1 at 340.8 ms, 1 at 359.5 ms, 1 at 474.0 ms | at most 16.7 ms (one frame) on every seeded page, cold and warm                                                                                                                                                                          | fail     |
| 2       | Ink visible within 50 ms of its anchor content existing, cold browser                  | worst page median 29.1 ms (seed-lazy), 2 judged pages. Not judged, as the page alone took longer than that allows: stress-wikipedia 68.9 ms, the page first painted that content 69.2 ms after inserting it with the extension and 432.7 ms without it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | within 50 ms where the page's own first layout allows it                                                                                                                                                                                 | pass     |
| 2       | Ink visible within 50 ms of its anchor content existing, warm browser                  | worst page median 29.3 ms (seed-article), 3 judged pages. Not judged, as the page alone took longer than that allows: stress-wikipedia 71.5 ms, the page first painted that content 72.1 ms after inserting it with the extension and 153.6 ms without it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | within 50 ms where the page's own first layout allows it                                                                                                                                                                                 | pass     |
| 2       | Ink on screen with its content's first paint, cold browser                             | same frame in 3 of 20 loads; more than one frame late in 2 (stress-wikipedia 2 of 5); worst 55.9 ms (stress-wikipedia). Medians per page: all within one frame                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | same frame, or within one frame (16.7 ms), every load                                                                                                                                                                                    | fail     |
| 2       | Ink on screen with its content's first paint, warm browser                             | same frame in 9 of 32 loads; more than one frame late in 1 (seed-article 1 of 8); worst 24.1 ms (seed-article). Medians per page: all within one frame                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | same frame, or within one frame (16.7 ms), every load                                                                                                                                                                                    | fail     |
| 2       | Ink script during a scripted scroll                                                    | 0 events                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | none                                                                                                                                                                                                                                     | pass     |
| 2       | Long tasks caused by ink, 200 notes                                                    | 1 caused by ink; loads with a task over 50 ms: cold 18 of 20 with the extension, 15 of 20 alone, 17 of 20 with a do-nothing extension (chance against the do-nothing extension 0.500); warm 17 of 20 with the extension, 16 of 20 alone, 13 of 20 with a do-nothing extension (chance against the do-nothing extension 0.137). Longest task that ran ink script 152.7 ms, 16.7 ms of it ink; 9 such tasks over 50 ms. Longest page task with / without the extension: cold 311.6 ms / 89.7 ms, warm 123.4 ms / 591.0 ms                                                                                                                                                                                                                                                                                                  | no task over 50 ms that would be under 50 ms without its ink part, or with over 50 ms of ink; loads with a long task no more often than with a do-nothing extension beyond chance (under 0.05), in a first measure and again in a second | fail     |
| 2       | Ink's part of any one task, 200 notes                                                  | at most 25.6 ms, over 6 loads cold and warm                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | at most one frame (16.7 ms), every load                                                                                                                                                                                                  | fail     |
| 1       | Pointer listeners: extension script while the mouse moves and the page scrolls, no ink | lesson: 8.27 ms for 400 pointer moves and 20 scrolls; wikipedia: 4.10 ms for 400 pointer moves and 20 scrolls                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | no budget, published                                                                                                                                                                                                                     | measured |
| 1       | Pen-down to first pixel, first stroke on a page with no ink, background stopped        | median 28.0 ms (IQR 19.6 ms, max 54.4 ms, 10 loads)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | no budget, published                                                                                                                                                                                                                     | measured |
| 1       | Pen-down to first pixel, first stroke on a page with no ink, background running        | median 27.9 ms (IQR 6.5 ms, max 340.3 ms, 10 loads)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | no budget, published                                                                                                                                                                                                                     | measured |
| 1       | Pen-down to first pixel, later strokes                                                 | median 0.7 ms (IQR 0.4 ms, max 19.7 ms, 40 loads)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | no budget, published                                                                                                                                                                                                                     | measured |
| 4       | Notes in the right place after the page changed (document pages)                       | 99.4%                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | 95.0% or better                                                                                                                                                                                                                          | pass     |
| 4       | Notes in the wrong place (document pages)                                              | 0.3%                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | under 2.0%                                                                                                                                                                                                                               | pass     |
| 4       | Notes accounted for (placed or in the tray)                                            | 100.0%                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 100.0%                                                                                                                                                                                                                                   | pass     |

Bench: `bench/results/latest.json`, extension `bench/cache/ext-real` (PageInk 0.2.3), a copy of the Chrome bench build: the release code plus the performance marks the bench reads, run of 2026-12-12. Test set: `testset/results/latest.json`, anchor module `packages/core/src/anchor/index.ts`, run of 2026-12-12. Details in [docs/RESULTS.md](docs/RESULTS.md).

Ink visible over 50 ms on stress-wikipedia (200 notes): 68.9 ms cold and 71.5 ms warm after its anchor content was inserted. With the extension the page first painted that content 69.2 ms (cold) and 72.1 ms (warm) after inserting it; without the extension, 432.7 ms (cold) and 153.6 ms (warm). Counted from that first paint, the ink came in the same frame (cold) and in the same frame (warm). [docs/RESULTS.md](docs/RESULTS.md) has the timeline.
<!-- results:readme:end -->

## Install from source

Build the extension, then load it into your browser.

```
corepack enable
corepack pnpm install
corepack pnpm --filter pageink-extension build:all
```

You need Node.js 22.12 or later on the 22 line, Node 24, or Node 26 or later. CI uses Node 24. The builds
are written to `packages/extension/.output/`.

A build from source has no cloud client ids, so the Google Drive and OneDrive buttons say "Not set up in
this build". The folder and the archive work. To use a cloud, make your own client ids as in
[docs/CLOUD_SETUP.md](docs/CLOUD_SETUP.md).

### Chrome and Edge

1. Open `chrome://extensions` (Chrome) or `edge://extensions` (Edge).
2. Turn on **Developer mode**.
3. Click **Load unpacked** and choose `packages/extension/.output/chrome-mv3` (Chrome) or
   `packages/extension/.output/edge-mv3` (Edge).

Chrome and Edge 119 or later are needed.

### Firefox

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on** and choose `packages/extension/.output/firefox-mv3/manifest.json`.

A temporary add-on is removed when Firefox quits. Firefox 140 or later is needed, and 142 or later on
Android.

### Safari on Mac and iPad

Safari needs the extension inside an app. [apple/README.md](apple/README.md) explains how to build the app
in Xcode and run it on a Mac or install it on an iPad over a cable with free signing. Safari 17 or later
is needed: macOS 14 or later on a Mac, iPadOS 17 or later on an iPad.

Safari loads the extension the same way as Chrome, Edge and Firefox. Every page gets only a stub of
about 3 KB. The code that shows ink is added at the start of the page only on sites where you have ink,
and the drawing tools are added when the Pencil first touches a page or you switch drawing on. Until
the tools are in, the stub holds the Pencil's touches back, so the first stroke writes instead of
scrolling the page.

In the app, **Sync** connects Google Drive, OneDrive or a folder (iCloud Drive works), and Safari then
reaches the same files as Chrome, Edge and Firefox. Safari cannot open a sign-in window for an
extension, so the app signs in with the system's own window and keeps the sign-in in the keychain.
Choosing a cloud in Safari's settings for the extension opens the app to finish. The app talks to
nobody until you connect a cloud, and then only to that provider.

## How to use it

- **Pen.** On a device with a pen (Apple Pencil, Windows and Android pens), touch the page and write.
  No switch is needed. A finger still scrolls and taps links. A pen's barrel button swaps the pen and
  the eraser.
- **Draw toggle.** With a mouse, a trackpad or a finger, turn on **Draw** first: from the toolbar
  button, from the bar on the page, or with **Alt+Shift+D**. While it is on, the mouse and the trackpad
  draw, and fingers still scroll (see below). Press **Esc** to stop. You can also draw with the mouse
  while you hold **Alt**.
- **Fingers on a touch screen.** With **Draw** on, a pen writes and fingers scroll and zoom, as with
  **Draw** off. No pen? Tap the finger on the bar, after the pen tools: one finger writes and
  two fingers scroll. Tap it again and fingers scroll. The choice is kept, so the next time **Draw** turns
  on a finger writes at once. The settings have the same choice. When you turn **Draw** on at a site
  where you have no ink yet, the bar says for a few seconds that fingers scroll. The setting that makes the pen wait for **Draw** changes only the pen.
- **Tools.** The bar on the page has a pen (**P**), a pointer, a highlighter (**H**), an eraser (**E**), a
  lasso to select and move ink (**L**), and undo and redo (**Ctrl+Z**, **Ctrl+Shift+Z**). The
  letter keys work while Draw is on. The bar hides after a few seconds and comes back when you write.
- **Colours and sizes.** Press the pen, the highlighter or the eraser on the bar again while it is
  in use, and its options open beside the bar. The pen has eight colours, and the highlighter six,
  each with five sizes. The eraser takes whole strokes, or only the ink under it if you choose
  **Part of a stroke**, in five sizes. A device on an older version shows the new colours in the
  first colour of their kind, until it updates.
- **Pointer.** The red pointer on the bar shows a dot and a short trail where you point, then lets
  it fade. It writes nothing.
- **Highlights and underlines.** A straight highlighter or pen line over text becomes a text mark. It is
  redrawn on those words at any width.
- **Moved notes tray.** If a note loses its words, the tray button on the bar shows a count. Open the
  tray to see the note and its saved words, choose **Place**, then tap where it belongs.
- **Export.** The **More** menu on the bar saves the page with its ink as an image, saves the notes as
  Markdown, copies them for a chat, or prints the page with its ink. **Copy for agent**, new in
  version 0.2.0, copies a picture of the page and a brief of your marks for a coding agent. The
  Library in the extension's settings lists every page you wrote on and exports an archive of
  everything.
- **Your own cloud or folder, and sync.** In the extension's settings, choose Google Drive, OneDrive or a
  folder on this device: one click, then the provider's own sign-in. Each page becomes one small JSON file
  there. Connect the same place on another device and the notes meet there. An optional password lock
  scrambles the files before they leave the device. Firefox on a computer offers the two clouds and the
  archive; Firefox for Android offers the archive. On Safari, the app connects the place.
  [docs/CLOUD_SETUP.md](docs/CLOUD_SETUP.md) has the one-time setup of the client ids.
- **Backup reminder.** Notes live in the browser's storage for the extension, which goes away if the
  extension is removed. Once you have ink on a few pages and no place to keep a copy, the toolbar button
  shows a dot and the popup asks once, quietly, to set one up. On Firefox it suggests exporting an archive
  instead, at most once a month.
- **Draw mode is remembered per site.** Turn on **Draw** at a site and it is on again the next time you
  open a page there, with a short note on how to stop. On an iPad or a phone with **One finger
  writes** chosen, it does not come back by itself, since the finger would then write instead of
  scroll: the bar offers **Draw**, and one tap turns it on. A laptop with a touch screen
  that you use with a mouse or a trackpad gets **Draw** back as usual. You can turn this off in the
  settings. Another setting makes the pen wait for **Draw** too, so it scrolls like a finger until you
  turn Draw on.
- **Clear page is permanent.** The **More** menu removes all ink on the page for good, after you
  confirm. It cannot be undone, and synced copies on other devices lose that ink too.
- **Words that change by themselves.** A note on a clock, a counter, a price or a score stays on
  those words while they change, and comes back there after a reload (new in 0.2.3).
- **Ads, videos and bars.** A note over an ad, a video player or a frame belongs to that box and the
  page round it, and comes back in the same place whichever ad is served. A note on a bar or banner
  pinned to the screen stays on it while the page scrolls (0.2.3).
- **Turning the device.** When an iPad turns or the window takes another width, a note on or right
  beside an ad or a video keeps its place on it at its new size.
- **Apps in a frame.** A note on an app shown in a frame of another site stays on the app's
  content. It shows only with the view of the app it was written on, passes under the app's own
  sticky bars, and stays on its words when the width changes.
- **Dialogs and popovers.** Ink written on a modal dialog or an open popover is drawn above it.
- **Translated pages.** While the browser shows a translation, notes whose words changed wait in the
  tray under their own heading and come back when you show the original.
- **Private windows.** You can write, but nothing written in a private window is saved unless you allow
  it, and the bar says so. The setting "Keep ink written in private windows" allows it.
- **Turn it off for a site** from the toolbar button or the **More** menu. Your notes are kept.
- **PDFs.** A PDF opens in the extension's bundled viewer, where you write on it like any page. Ink is
  anchored to the PDF page and stays in place at any zoom, highlights become text marks on the PDF's
  words, and printing prints the PDF with its ink. In Chrome, Edge and Safari (Safari since 0.2.3), a PDF address opens in
  the viewer by itself, and a setting keeps PDFs in the browser's own viewer with a button to switch. When a
  PDF shows in the browser's own viewer, the toolbar button says so and opens it in the viewer with one
  tap. On Firefox, choose **Open a PDF** in the extension's settings and pick the file there. Local files
  work the same way: pick the file, and the notes come back when you open the same file again, under
  any name.

## Privacy

Apart from reading an open PDF once more for its viewer (below), the extension talks to nobody unless you
connect a cloud. Then it talks only to that provider, and only to its sign-in and file addresses. Your
notes stay in the browser's extension storage and in the one place you choose, if you choose one. There
is no account, no server of ours and no analytics. You can check this. The manifest asks for:

- `storage` and `unlimitedStorage`, to keep your notes on this device;
- access to all sites, so your ink comes back by itself when you return to a page;
- `scripting`, so the drawing code goes only into pages that have your ink or where you start to write,
  and no web page can find the extension by its files;
- `identity`, for the provider's sign-in window, asked for only when you click a cloud (Firefox lists it
  up front because it cannot be asked for later; it shows no warning);
- `nativeMessaging` on Safari only, to reach the app on the same device.

The content security policy lets extension pages connect only to the extension's own package and the
cloud providers' addresses, and to the package alone on Safari. The PDF viewer reads its character maps,
fonts and image decoders from the package; on Chrome, Edge and Firefox it may run the two WebAssembly
image decoders it ships (`'wasm-unsafe-eval'`). A test fails the build if any network call or remote address appears outside the one
cloud file and the PDF read. The PDF read goes once more to the PDF address you opened, to hand the bytes
to the extension's own viewer ([docs/CONTRACT.md](docs/CONTRACT.md) section 6).
[PRIVACY.md](PRIVACY.md) lists the facts and how to check each one.

## The library and the embed script

`packages/core` is the library: capture, anchoring, placement, rendering and storage, with no
browser extension APIs. `packages/embed` builds it into one script that a site adds to its own pages.

```html
<script src="pageink.js" data-ink></script>
```

That is all. Readers write with a pen, or with a mouse once the draw toggle is on. Fingers scroll,
unless a reader chooses that one finger writes. Their ink is kept in IndexedDB on their device. The
script sets the global `PageInk`. From code, with your own store:

```js
import { mount } from 'pageink-embed';

const ink = mount({ store: 'indexeddb', page: 'lesson-12' });
await ink.ready;
const markdown = await ink.export.markdown();
```

[packages/embed/README.md](packages/embed/README.md) has every option, the store interface and folder
backup. Neither package is on npm yet.

## Repository layout

| Path                  | Holds                                                                                   |
| --------------------- | --------------------------------------------------------------------------------------- |
| `packages/core/`      | The library. `demo/` is a page that runs it without the extension.                      |
| `packages/extension/` | The browser extension: stub, loader, background, popup, settings, adapters.             |
| `packages/embed/`     | One script build of the library for your own pages, with an example.                    |
| `packages/mcp/`       | `pageink-mcp`, the local MCP server that lets a coding agent read the ink on a page.    |
| `apple/`              | The Xcode project that carries the Safari build on Mac and iPad.                        |
| `testset/`            | The anchor test set: page pairs, note generator, scorer and results.                    |
| `bench/`              | The speed bench: load cost, time to ink, scroll and stress.                             |
| `docs/`               | Design, record format, architecture and module contract, results.                       |
| `site/`               | The project's web site, as plain files made by `site/build.mjs`.                        |
| `scripts/`            | Results pages, NOTICE check, network and readable scans, soak, test runner and summary. |
| `LICENSES/`           | The MIT text that still covers versions up to 0.2.0 and commits up to ee5d19a.          |

Start with [docs/DESIGN.md](docs/DESIGN.md) for what the product does and why,
[docs/FORMAT.md](docs/FORMAT.md) for the record format, and [docs/CONTRACT.md](docs/CONTRACT.md) for the
architecture and module contract.

`site/` is the project's web site: a start page, short guides written in `site/pages/`, the privacy
policy, questions and answers, pages that compare PageInk with other tools, and a page for addresses
that do not exist. Each page is one entry in the `PAGES` list in
`site/build.mjs`, and the nav, `sitemap.xml`, `llms.txt` and the canonical and share tags follow from
that list.
The privacy page is made from `PRIVACY.md` at build time, so the two cannot differ. The pages have
one script, `site/ads.js`. It does nothing for an ordinary visitor, and loads the Google Ads tag
only for a visitor from one of our ads (the privacy policy, "This website and our ads").
Build it with `node site/build.mjs` and open
`site/dist/index.html`. It needs no install. `.github/workflows/pages.yml` publishes it with GitHub Pages.

## Development

From the repository root. Commands use `corepack pnpm` so everyone runs the pinned pnpm.

| Task                                               | Command                                                                                                   |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Install                                            | `corepack pnpm install`                                                                                   |
| Lint and format check                              | `corepack pnpm exec biome check .`                                                                        |
| Typecheck every package                            | `corepack pnpm -r --if-present typecheck`                                                                 |
| Library tests (Node, Chromium, WebKit and Firefox) | `corepack pnpm --filter pageink-core test`                                                                |
| Demo page for the library                          | `corepack pnpm --filter pageink-core demo`                                                                |
| Embed script: build and test                       | `corepack pnpm --filter pageink-embed test`                                                               |
| pageink-mcp: build, and test with the agent build  | `corepack pnpm --filter pageink-mcp build`, `corepack pnpm --filter pageink-mcp test`                     |
| Extension: the agent build for pageink-mcp         | `corepack pnpm --filter pageink-extension build:agent`                                                    |
| Extension: build for Chrome                        | `corepack pnpm --filter pageink-extension build`                                                          |
| Extension: build every browser                     | `corepack pnpm --filter pageink-extension build:all`                                                      |
| Extension unit tests, no-network and size          | `corepack pnpm --filter pageink-extension test`                                                           |
| Extension end-to-end tests in Chromium             | `corepack pnpm --filter pageink-extension test:e2e`                                                       |
| Test build that talks to the fake clouds           | `corepack pnpm --filter pageink-extension build:test`                                                     |
| Firefox smoke test                                 | `corepack pnpm --filter pageink-extension smoke:firefox`                                                  |
| Store zips (Chrome, Edge, Firefox sources)         | `corepack pnpm --filter pageink-extension zip`                                                            |
| Anchor test set, quick gate                        | `corepack pnpm --filter pageink-testset run score --anchor core --quick --gate --out /tmp/testset`        |
| Speed bench, quick gate, real extension            | `corepack pnpm --filter pageink-bench run bench --ext real --anchor core --quick --gate --out /tmp/bench` |
| Refresh the results pages                          | `corepack pnpm results`                                                                                   |
| Check NOTICE against the bundles                   | `node scripts/check-notice.mjs`                                                                           |
| Web site                                           | `node site/build.mjs`                                                                                     |
| Safari app, unsigned build                         | `corepack pnpm apple`                                                                                     |
| Safari app unit tests                              | `corepack pnpm apple test`                                                                                |
| Soak: run suites many times, part under CPU load   | `node scripts/soak.mjs fast e2e --build --runs 20 --load 22 --out /tmp/soak`                              |

Without `--out`, the test set and the bench write over the committed results in `results/latest`.

The soak finds tests that fail now and then. It runs each suite `--runs` times with retries off, half
of them while `--load` busy workers keep the CPU full, as on a slow shared runner, and writes
`soak.md`: every test that failed at least once, how often, loaded or not, and what it said. It also
lists tests that passed with a note: a time budget that was not judged because other work had the
machine, or a browser that had to be started twice. `node scripts/soak.mjs --list` names the suites.
`-- <file>` after the options soaks one test file.

Playwright needs its browsers once: `corepack pnpm exec playwright install chromium firefox webkit`. On
Linux, add `--with-deps`. The extension's `test` and `test:e2e` scripts build first. `install` and the
Playwright browser download need the network once. So do the test set `fetch`, the bench and
`lint:firefox`. The Safari commands need Xcode 16 or later on a Mac. [CONTRIBUTING.md](CONTRIBUTING.md)
has the rules.

## Status and known limits

Version 0.2.3. Tests run in all three browser engines: Chromium, Firefox and WebKit. The Safari app has
unit tests on macOS and on an iPad simulator, and an end-to-end run drives the extension in Mobile Safari
on an iPad simulator. Some things still need checking or doing:

- **Real devices.** The iPad checklist in [apple/README.md](apple/README.md) (Pencil writing, the first
  stroke after a load, rotation, Scribble, clearing website data, the folder) has not been run on a
  real iPad yet. Pen-to-ink delay has not been measured on a device; the bench times pen-down to
  first pixel only with synthetic pen input in headless Chromium. Touch laptops and Windows and Android
  pens have only been tested with synthetic input.
- **PDFs on Firefox.** The viewer does not take over a PDF address there. Pick the file in the viewer
  page instead. In Safari, a PDF address opens in the viewer on the iPad simulator; a real iPad and
  Safari on a Mac have not been checked with a PDF address yet.
- **Anchoring.** The table above shows where the shipped anchor module meets its targets and where it
  does not. [docs/ANCHORING.md](docs/ANCHORING.md) lists the failure classes that remain. Text marks are
  recognised on one line at a time. Notes in the tray are listed with their words and position, not drawn
  at their old height.
- **Speed numbers.** The bench numbers come from headless Chromium on one Mac, named in
  [docs/RESULTS.md](docs/RESULTS.md), with the bench build of the extension (the release code plus
  performance marks). The published run is of the code after PageInk 0.2.3, on 2026-12-12, in
  Chrome 159.0.8154.6, on a machine short of memory (swap nearly full) and with load near 4. Six
  rows fail their target in that run: the extension's time on pages with no ink (9.55 ms on news,
  5 ms allowed), the paint held back on two seeded pages, ink on screen within one frame of its
  content's first paint in every load (the medians are within one frame), one long task caused by
  ink on the 200-note page, and ink's part of one task on that page (25.6 ms, one frame allowed).
  0.2.3's code measured the same on this machine on 2026-12-12 for the first four of these: 9.93 ms
  on news against 9.32 ms for the new code; paint held back warm 31.6 ms against 22.9 ms on
  seed-lesson and 9.0 ms against 18.3 ms on seed-lazy, within noise; loads more than a frame late,
  cold 5.5 against 2.5 of 20 and warm 9.5 against 2.5 of 32; loads with a long task, cold 9.5
  against 10.5 of 20. On the long Wikipedia page with 200 notes the page alone paints the content
  under ink later than 50 ms allows, so that page is named beside the 50 ms rows and not judged;
  its ink comes in the same frame as that paint (median). The table above and
  [docs/RESULTS.md](docs/RESULTS.md) have the numbers.
- **Firefox** has no folder picker, so it syncs with a cloud or by exporting and importing an archive.
- **Clouds** are written to the providers' documents and tested against local fakes. The points that need
  a real client id to confirm are listed at the end of [docs/CLOUD_SETUP.md](docs/CLOUD_SETUP.md).
- **Safari** runs the extension unsigned during development, and an app signed with a free team stops
  opening after seven days.
- **Safari on Mac** has been checked only by hand, never by automation: Safari's WebDriver cannot turn
  on an unsigned extension ([apple/README.md](apple/README.md)).
- **The Safari app's cloud sign-in** has not been tried with real iOS client ids. The list is at the
  end of [docs/CLOUD_SETUP.md](docs/CLOUD_SETUP.md).
- **Google sign-in.** Google's sign-in screen does not show the app's name or logo, because the
  branding is not verified ([docs/CLOUD_SETUP.md](docs/CLOUD_SETUP.md)).
- **Only real input draws.** Input a page script makes is ignored, so tools that drive a page with
  made-up events cannot write, erase or press the bar.
- **Translated pages.** Firefox and Safari leave no sign we can read when they translate a page that
  has no `lang`. There, notes whose words changed are listed as missing until the original is shown.
- **Dialogs and popovers.** In a browser without the popover top layer, ink on a modal dialog is drawn
  under it.
- **Deleted notes edited elsewhere.** When one device deletes a note while another, offline, adds to
  it, the strokes added after the deletion come back as a new note. A note that was only edited after
  the deletion, with no new stroke, shows nothing and is not counted.

## Licence

PageInk is under the GNU Affero General Public License version 3 only (AGPL-3.0-only). See
[LICENSE](LICENSE) for the text and [NOTICE](NOTICE) for the copyright notice. Third-party software
keeps its own licence. NOTICE lists it, with the licences of the test fixtures.

Versions 0.1.0 to 0.2.0, and every commit up to and including
`ee5d19af1c407f2422d723c477cddc53bb55b940`, were published under the MIT licence and remain available
under it. The MIT text is in [LICENSES/MIT-up-to-ee5d19a.txt](LICENSES/MIT-up-to-ee5d19a.txt).

Contributions are accepted on the terms in [CONTRIBUTING.md](CONTRIBUTING.md#licence-of-contributions).
Security reports: [SECURITY.md](SECURITY.md). Changes: [CHANGELOG.md](CHANGELOG.md).

### Commercial licence

If the AGPL terms do not fit your use, a commercial licence may be available. To ask, open an issue on
[the GitHub repository](https://github.com/Parag0506/pageink/issues).
