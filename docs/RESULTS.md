# Results

This page is written by `scripts/results.mjs` from the latest runs. Do not edit it by hand.
DESIGN.md sections 11 and 12 say what each number means and how it is measured.

## Speed budgets

Source: `bench/results/latest.json`, extension `bench/cache/ext-real` (PageInk 0.2.3), a copy of the Chrome bench build: the release code plus the performance marks the bench reads, run of 2026-12-12. 20 pages (0 replayed, 19 live, 1 local), 10 loads per arm on replayed and local pages and 20 on live pages, with and without the extension. Chrome/159.0.8154.6 headless on Apple M3 Pro, 11 cores, 18 GB, macOS kernel 25.3.0. Overall: **fail**.

| budget                                                                                 | result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | target                                                                                                                                                                                                                                   | status   |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| Extension time on the page's main thread, page with no ink                             | worst page median 9.55 ms (news); highest single load 11.47 ms; stub self-timing worst median 0.70 ms                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | under 5 ms                                                                                                                                                                                                                               | fail     |
| First and largest paint, page with no ink                                              | no difference beyond noise that repeats, on all 20 pages                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | no change beyond noise                                                                                                                                                                                                                   | pass     |
| First paint of content under ink, held back by the extension                           | cold / warm: seed-lesson 22.2 ms (noise 27.3 ms) / 49.2 ms (noise 82.8 ms); seed-article 42.0 ms (noise 67.5 ms) / 10.7 ms (noise 16.3 ms; with the extension, median of 8 loads against page alone, group of 5 loads at 32.1 ms); seed-lazy -2.4 ms (noise 39.2 ms) / 0.3 ms (noise 89.1 ms). Stress page, reported: cold -273.1 ms (noise 459.9 ms), loads without / with the extension 1 at 325.2 ms, 1 at 430.2 ms, 1 at 553.9 ms, 1 at 1111.7 ms, 1 at 2394.5 ms / 2 at 279.3 ms, 1 at 435.1 ms, 1 at 499.4 ms, 1 at 1191.5 ms; warm 40.3 ms (noise 144.9 ms), loads without / with the extension 1 at 132.4 ms, 1 at 186.0 ms, 2 at 246.5 ms, 1 at 284.2 ms, 1 at 349.8 ms, 1 at 390.0 ms, 1 at 586.7 ms / 1 at 179.0 ms, 1 at 217.6 ms, 2 at 285.2 ms, 1 at 314.1 ms, 1 at 340.8 ms, 1 at 359.5 ms, 1 at 474.0 ms | at most 16.7 ms (one frame) on every seeded page, cold and warm                                                                                                                                                                          | fail     |
| Ink visible within 50 ms of its anchor content existing, cold browser                  | worst page median 29.1 ms (seed-lazy), 2 judged pages. Not judged, as the page alone took longer than that allows: stress-wikipedia 68.9 ms, the page first painted that content 69.2 ms after inserting it with the extension and 432.7 ms without it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | within 50 ms where the page's own first layout allows it                                                                                                                                                                                 | pass     |
| Ink visible within 50 ms of its anchor content existing, warm browser                  | worst page median 29.3 ms (seed-article), 3 judged pages. Not judged, as the page alone took longer than that allows: stress-wikipedia 71.5 ms, the page first painted that content 72.1 ms after inserting it with the extension and 153.6 ms without it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | within 50 ms where the page's own first layout allows it                                                                                                                                                                                 | pass     |
| Ink on screen with its content's first paint, cold browser                             | same frame in 3 of 20 loads; more than one frame late in 2 (stress-wikipedia 2 of 5); worst 55.9 ms (stress-wikipedia). Medians per page: all within one frame                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | same frame, or within one frame (16.7 ms), every load                                                                                                                                                                                    | fail     |
| Ink on screen with its content's first paint, warm browser                             | same frame in 9 of 32 loads; more than one frame late in 1 (seed-article 1 of 8); worst 24.1 ms (seed-article). Medians per page: all within one frame                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | same frame, or within one frame (16.7 ms), every load                                                                                                                                                                                    | fail     |
| Ink script during a scripted scroll                                                    | 0 events                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | none                                                                                                                                                                                                                                     | pass     |
| Long tasks caused by ink, 200 notes                                                    | 1 caused by ink; loads with a task over 50 ms: cold 18 of 20 with the extension, 15 of 20 alone, 17 of 20 with a do-nothing extension (chance against the do-nothing extension 0.500); warm 17 of 20 with the extension, 16 of 20 alone, 13 of 20 with a do-nothing extension (chance against the do-nothing extension 0.137). Longest task that ran ink script 152.7 ms, 16.7 ms of it ink; 9 such tasks over 50 ms. Longest page task with / without the extension: cold 311.6 ms / 89.7 ms, warm 123.4 ms / 591.0 ms                                                                                                                                                                                                                                                                                                  | no task over 50 ms that would be under 50 ms without its ink part, or with over 50 ms of ink; loads with a long task no more often than with a do-nothing extension beyond chance (under 0.05), in a first measure and again in a second | fail     |
| Ink's part of any one task, 200 notes                                                  | at most 25.6 ms, over 6 loads cold and warm                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | at most one frame (16.7 ms), every load                                                                                                                                                                                                  | fail     |
| Pointer listeners: extension script while the mouse moves and the page scrolls, no ink | lesson: 8.27 ms for 400 pointer moves and 20 scrolls; wikipedia: 4.10 ms for 400 pointer moves and 20 scrolls                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | no budget, published                                                                                                                                                                                                                     | measured |
| Pen-down to first pixel, first stroke on a page with no ink, background stopped        | median 28.0 ms (IQR 19.6 ms, max 54.4 ms, 10 loads)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | no budget, published                                                                                                                                                                                                                     | measured |
| Pen-down to first pixel, first stroke on a page with no ink, background running        | median 27.9 ms (IQR 6.5 ms, max 340.3 ms, 10 loads)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | no budget, published                                                                                                                                                                                                                     | measured |
| Pen-down to first pixel, later strokes                                                 | median 0.7 ms (IQR 0.4 ms, max 19.7 ms, 40 loads)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | no budget, published                                                                                                                                                                                                                     | measured |

How each number is taken:

- Public pages are recorded once and replayed from the recording in both arms, so the runs with and
  without the extension get the same bytes. Replay goes through request routing, which turns off the
  HTTP cache in both arms alike. A page that cannot be replayed faithfully (a service worker, requests
  that change on every load, an anti-bot answer) is loaded live, with more loads, in both arms with
  the HTTP cache on. Local pages are served by the bench.
- The arms are interleaved, the first load of each arm is discarded, and paint times are compared by
  median, with the larger interquartile range of the two arms as the noise. A slower paint counts only
  when the difference is larger than the noise and than one frame (16.7 ms), and the same holds in a
  second, separate run of that page.
- Extension main-thread time comes from traced loads. It is everything tagged with the extension:
  injecting the stub (creating its script world included), the stub's own code, and its storage read.
  The budget is about the page's own main thread. The stub also runs in every frame, and frames from
  other sites have their own processes and main threads; their time is shown beside it.
- The extension measured is the bench build, which the bench builds itself: the release code plus
  the performance marks the bench reads. Release builds carry no marks.
- Ink visible: a probe extension, loaded only for these runs, records when each note's ink is inserted
  into the PageInk layer. The page records when each anchor element is inserted, and when the browser
  first painted it (element timing, else the later of the insert and the first contentful paint, which
  can only make the lag look longer). The lag is the worst note whose anchor is in the first screen.
  It is reported two ways: from the anchor content being inserted (the design's measure, 50 ms), and
  from that content's first paint, which is what a reader sees (same frame, or within one frame). Ink
  cannot be on screen before the page's own first layout and paint of its content. Cold is a returning
  reader: a new browser on a profile whose record and viewer registration are already stored, with no
  page loaded before. Warm is the same browser after one discarded load.
- First paint of content under ink: each seeded page is loaded with the extension (no probe) and with
  no extension, cold and warm, the two arms taken in pairs back to back. Per load, the time from
  navigation to the first paint of the last first-screen anchor that element timing reports, the same
  anchors in both arms. Held back is the median of the differences within the pairs, which takes out
  drift of the machine, with their interquartile range as the noise. It counts everything the extension
  does before that paint: its scripts while the page parses, the viewer's start and the first placement.
  An arm whose loads fall into groups more than a frame apart, each with at least a third of the
  loads and three, is compared group by group, the largest difference counts, and the groups are listed. The
  budget is one frame (16.7 ms): ink comes in the same frame as its content, so a frame is the most a
  reader can be made to wait for the page to show it.

Pages with no ink. FCP and LCP: difference in median ms with the extension minus without, and the
noise. Extension ms: median time in the extension per load on the page's own main thread, which the
budget is about. All frames: the same plus the main threads of frames from other sites, which run in
their own processes beside the page, and in brackets how many such frames got the stub.

| page          | type                           | mode  |   FCP difference |   LCP difference | extension ms | all frames ms (frames) | stub ms |
| ------------- | ------------------------------ | ----- | ---------------: | ---------------: | -----------: | ---------------------: | ------: |
| wikipedia     | Wikipedia article              | live  |    -6 (noise 57) |    -6 (noise 57) |         2.02 |               2.02 (0) |    0.50 |
| arxiv-html    | arXiv HTML paper               | live  |   -18 (noise 71) |    +4 (noise 97) |         5.27 |               5.27 (0) |    0.55 |
| mdn           | MDN reference                  | live  |   +10 (noise 39) |   +10 (noise 39) |         5.45 |               8.50 (3) |    0.40 |
| github-readme | GitHub README                  | live  |  +22 (noise 217) |  +34 (noise 120) |         2.42 |               2.42 (0) |    0.60 |
| news          | News article                   | live  | -70 (noise 1597) | -70 (noise 1597) |         9.55 |              23.28 (8) |    0.70 |
| docs          | Docs site                      | live  |    -8 (noise 25) |    -8 (noise 25) |         1.80 |               1.80 (0) |    0.45 |
| blog          | Long blog post                 | live  |    +4 (noise 37) |    +4 (noise 37) |         2.08 |               2.08 (0) |    0.55 |
| search        | Search results                 | live  |   -46 (noise 74) |   -54 (noise 68) |         3.30 |               5.11 (1) |    0.20 |
| video         | Video page                     | live  |  +36 (noise 244) |  +74 (noise 428) |         2.12 |               2.12 (0) |    0.60 |
| mail          | Web mail (public inbox)        | live  |   -18 (noise 89) |  -24 (noise 105) |         3.95 |               3.95 (0) |    0.60 |
| chat          | Chat app (web-public)          | live  | -100 (noise 175) |   -216 (noise 0) |         1.94 |               1.98 (0) |    0.40 |
| shopping      | Shopping page                  | live  |  -46 (noise 126) |  -50 (noise 138) |         1.94 |               1.94 (0) |    0.70 |
| map           | Map                            | live  |     0 (noise 72) |   +2 (noise 135) |         2.38 |               2.43 (0) |    0.45 |
| spreadsheet   | Spreadsheet app (public sheet) | live  |  +22 (noise 121) |   -4 (noise 140) |         5.81 |               7.46 (1) |    0.55 |
| forum         | Forum thread                   | live  |   +28 (noise 69) |   +28 (noise 75) |         2.21 |               2.21 (0) |    0.70 |
| social        | Social feed                    | live  |  +14 (noise 279) |  -88 (noise 734) |         3.01 |               3.01 (0) |    0.60 |
| qa            | Q&A page                       | live  |   +20 (noise 69) |   +18 (noise 70) |         4.26 |               4.26 (0) |    0.45 |
| dashboard     | Dashboard (public demo)        | live  |    +2 (noise 36) |  +32 (noise 120) |         4.63 |               4.63 (0) |    0.65 |
| pdf           | PDF                            | live  |              n/a |              n/a |         4.15 |              49.69 (0) |    0.70 |
| lesson        | Book lesson (local stand-in)   | local |    -2 (noise 23) |    -2 (noise 23) |         1.98 |               1.98 (0) |    0.70 |

Pages measured live, and why:

- wikipedia: no recording
- arxiv-html: no recording
- mdn: no recording
- github-readme: no recording
- news: no recording
- docs: no recording
- blog: no recording
- search: no recording
- video: no recording
- mail: no recording
- chat: no recording
- shopping: no recording
- map: no recording
- spreadsheet: no recording
- forum: no recording
- social: no recording
- qa: no recording
- dashboard: no recording
- pdf: no recording

Seeded pages. Medians over loads in ms, for the worst note whose anchor is in the first screen.
Cold and warm: from the anchor content being inserted to its ink being inserted, the design's measure
(within 50 ms). Content waits: how long the page took to first paint that content after inserting
it, with the extension, and beside it with no extension at all (page alone, the same element timing on
the same loads). The difference is what the extension adds before that paint. After first
paint: ink insert minus the content's first paint; below zero, the ink was already in the page. Seen:
what a reader sees, "same frame" when the ink was painted with its content, else how much later.
Same-frame loads counts cold and warm loads where every first-screen note was in the same frame. A
page with no note in the first screen shows the worst lag over all its notes instead; those are drawn
in idle time below the screen and are not timed against the budget. The warm timeline is ms from
navigation: last anchor inserted, first contentful paint, stub start, viewer start (after the stub's
storage read), first ink mark.

| page             | notes |                                   cold |                                   warm | content waits with the extension, cold / warm; page alone | after first paint, cold / warm |       seen, cold / warm | same-frame loads | warm timeline         | ink events in scroll |
| ---------------- | ----: | -------------------------------------: | -------------------------------------: | --------------------------------------------------------: | -----------------------------: | ----------------------: | ---------------: | --------------------- | -------------------: |
| seed-lesson      |    17 |                                   24.9 |                                   24.8 |                            34.5 / 37.0; alone 18.5 / 18.8 |                      8.8 / 7.8 |         8.8 ms / 7.8 ms |          0 of 13 | 28, 64, 19, 28, 51    |                    0 |
| seed-article     |    19 |                                   24.9 |                                   29.3 |                            17.5 / 19.8; alone 67.2 / 27.7 |                      7.3 / 8.8 |         7.3 ms / 8.8 ms |          0 of 13 | 26, 68, 15, 29, 52    |                    0 |
| seed-wikipedia   |    20 | none in first screen (all notes 204.6) | none in first screen (all notes 230.2) |                                n/a / n/a; alone n/a / n/a |                      n/a / n/a |                     n/a |              n/a | 128, 154, 24, 37, 184 |                    0 |
| seed-lazy        |    20 |                                   29.1 |                                   26.5 |                            19.2 / 18.4; alone 17.6 / 18.5 |                      9.9 / 8.1 |         9.9 ms / 8.1 ms |          1 of 13 | 831, 74, 16, 31, 59   |                    0 |
| stress-wikipedia |   200 |                                   68.9 |                                   71.5 |                          69.2 / 72.1; alone 432.7 / 153.6 |                    -0.1 / -0.4 | same frame / same frame |         11 of 13 | 167, 158, 21, 56, 132 |           see stress |

Stress: 200 notes on `fixture:wiki-mars-month/a.html`. 3 traced loads per arm: cold (a new browser on a stored profile) and warm (one browser, after one discarded load), each with and without the extension. A task counts against the budget when it is over 50 ms and would have been within it without its ink part, or when its ink part alone is over 50 ms. The ink part is the time inside ink calls, layout they forced included. It must also be at most one frame in every task. A long task that ran ink script counts too in an arm where the page without the extension never had a long task. Longest task per load, with the extension: cold 311.6 ms, 144.0 ms, 152.7 ms, warm 57.9 ms, 123.4 ms, 74.9 ms. Without it: cold 74.2 ms, 60.5 ms, 89.7 ms, warm 591.0 ms, 74.1 ms, 59.9 ms. Longest main-thread task that ran ink script: 152.7 ms, of which 16.7 ms was inside ink calls (layout they forced included) and the rest the page's own work. Ink script events while scrolling it: 0.

Pointer listeners. The stub listens for pointerdown, pointermove, pointerup, pointercancel, click and dragstart
on window in the capture phase, so it runs on every pointer move. Each run moves the mouse 400 times
and scrolls 20 times on a page with no ink. Extension ms is from a trace, which slows each call, so it
is an upper bound. Script ms is all script on the page over the same activity, untraced, without and
with the extension.

| page      | mode  | pointer moves | extension ms | per move | script ms, without / with      |
| --------- | ----- | ------------: | -----------: | -------: | ------------------------------ |
| lesson    | local |           400 |      8.27 ms | 20.68 µs | 4.1 / 6.9 ms (+2.7, noise 1.1) |
| wikipedia | live  |           400 |      4.10 ms | 10.25 µs | 48.3 / 48.4 ms (+0.1, noise 8) |

Pen-down to first pixel. A pen stroke on `local:lesson.html`, a page with no ink, so the
tools are not in the page yet. Time from the pen-down event to the call that paints the stroke's first
pixel; the pixel reaches the screen with the next frame. Background stopped: a fresh browser whose
extension background was stopped after the page loaded, so the pen-down wakes it before it can inject
the viewer and the tools. Background running: the same browser, a new load of the page. Later strokes:
the second and third strokes on the first page. The first load of each arm is discarded.

| stroke                                         | median ms | IQR ms | max ms | loads |
| ---------------------------------------------- | --------: | -----: | -----: | ----: |
| first stroke, background stopped               |      28.0 |   19.6 |   54.4 |    10 |
| first stroke, background running               |      27.9 |    6.5 |  340.3 |    10 |
| later strokes                                  |       0.7 |    0.4 |   19.7 |    40 |
| injecting viewer and tools, background stopped |      11.0 |   12.3 |   38.5 |    10 |
| injecting viewer and tools, background running |      11.7 |   10.8 |  292.3 |    10 |

Code that runs in pages, minified, in the bench build measured here (its performance marks included): stub 3,364 B (every page), first read 7,134 B and viewer 122,153 B (registered on sites with ink), tools 90,484 B (injected on the first pen-down or the draw toggle). Release sizes are in [CONTRACT.md](CONTRACT.md) section 5.

Notes from the run:

- mdn: the stub was also injected into 3 frames in other processes; 8.5 ms over all renderer main threads
- news: the stub was also injected into 8 frames in other processes; 23.28 ms over all renderer main threads
- search: the stub was also injected into 1 frame in other processes; 5.11 ms over all renderer main threads
- spreadsheet: the stub was also injected into 1 frame in other processes; 7.46 ms over all renderer main threads
- seed-wikipedia: no note has its anchor in the first screen, so the budget has nothing to time (cold). Worst lag over all notes, drawn in idle time below the screen: 204.6 ms (median)
- seed-wikipedia: no note has its anchor in the first screen, so the budget has nothing to time (warm). Worst lag over all notes, drawn in idle time below the screen: 230.2 ms (median)
- stress-wikipedia: first paint of the content under ink held back -273.1 ms by the extension (cold, pairs, noise 459.9 ms); reported, not judged
- stress-wikipedia: first paint of the content under ink held back 40.3 ms by the extension (warm, pairs, noise 144.9 ms); reported, not judged

## Anchor test set

Source: `testset/results/latest.json`, anchor module `packages/core/src/anchor/index.ts`, run of 2026-12-12. 3,993 notes. Overall: **pass**.

| measure                                                           | result | target          | status |
| ----------------------------------------------------------------- | -----: | --------------- | ------ |
| Right place, of notes whose content still exists (document pages) |  99.4% | 95.0% or better | pass   |
| Accounted for, placed or in the tray (all runs)                   | 100.0% | 100.0%          | pass   |
| Wrong place (document pages)                                      |   0.3% | under 2.0%      | pass   |

Notes in the tray because their content is truly gone: 94 on document pages.
In the tray after their words were edited: 3. In the tray although the content is still
there (misses): 11. Slowest page to resolve all its notes: 44.1 ms (py-stdtypes-311-313).

### By category of change

| category                 | notes | right | tray, correct | miss | wrong | right of present | wrong |
| ------------------------ | ----: | ----: | ------------: | ---: | ----: | ---------------: | ----: |
| arxiv-version            |    80 |    80 |             0 |    0 |     0 |           100.0% |  0.0% |
| blog-time                |    94 |    90 |             4 |    0 |     0 |           100.0% |  0.0% |
| box-ad-frame             |     1 |     1 |             0 |    0 |     0 |           100.0% |  0.0% |
| box-ad-gone              |     1 |     1 |             0 |    0 |     0 |           100.0% |  0.0% |
| box-ad-twins             |     1 |     1 |             0 |    0 |     0 |           100.0% |  0.0% |
| box-picture-gone         |     1 |     0 |             1 |    0 |     0 |           100.0% |  0.0% |
| box-picture-src          |     1 |     1 |             0 |    0 |     0 |           100.0% |  0.0% |
| box-player               |     1 |     1 |             0 |    0 |     0 |           100.0% |  0.0% |
| docs-archive-time        |    80 |    60 |            19 |    1 |     0 |            98.4% |  0.0% |
| docs-release             |   472 |   447 |            17 |    5 |     3 |            98.7% |  0.6% |
| dyn-infinite-list        |    40 |    28 |            12 |    0 |     0 |            93.3% |  0.0% |
| dyn-lazy-article         |    38 |    31 |             7 |    0 |     0 |           100.0% |  0.0% |
| dyn-spa-route            |    40 |    20 |            20 |    0 |     0 |           100.0% |  0.0% |
| layout-dark              |   312 |   312 |             0 |    0 |     0 |           100.0% |  0.0% |
| layout-darkcss           |   312 |   312 |             0 |    0 |     0 |           100.0% |  0.0% |
| layout-w1280z150         |   312 |   312 |             0 |    0 |     0 |           100.0% |  0.0% |
| layout-w390              |   312 |   310 |             0 |    0 |     2 |            99.4% |  0.6% |
| layout-w390z150          |   312 |   310 |             0 |    0 |     2 |            99.4% |  0.6% |
| layout-w820              |   312 |   312 |             0 |    0 |     0 |           100.0% |  0.0% |
| live-cities              |     3 |     3 |             0 |    0 |     0 |           100.0% |  0.0% |
| live-clock               |     1 |     1 |             0 |    0 |     0 |           100.0% |  0.0% |
| live-counter             |     2 |     2 |             0 |    0 |     0 |           100.0% |  0.0% |
| live-feed                |     2 |     2 |             0 |    0 |     0 |           100.0% |  0.0% |
| live-headline            |     2 |     2 |             0 |    0 |     0 |           100.0% |  0.0% |
| live-relative            |     2 |     2 |             0 |    0 |     0 |           100.0% |  0.0% |
| live-removed             |     3 |     2 |             1 |    0 |     0 |           100.0% |  0.0% |
| live-rerender            |     1 |     1 |             0 |    0 |     0 |           100.0% |  0.0% |
| live-rows                |     3 |     3 |             0 |    0 |     0 |           100.0% |  0.0% |
| live-score               |     2 |     2 |             0 |    0 |     0 |           100.0% |  0.0% |
| live-ticker              |     3 |     3 |             0 |    0 |     0 |           100.0% |  0.0% |
| news-edit                |    19 |     9 |            10 |    0 |     0 |           100.0% |  0.0% |
| news-front               |    14 |     1 |            13 |    0 |     0 |           100.0% |  0.0% |
| syn-collapse-accordion   |    20 |    15 |             0 |    0 |     0 |           100.0% |  0.0% |
| syn-collapse-details     |    19 |    14 |             0 |    0 |     0 |           100.0% |  0.0% |
| syn-collapse-menu        |    20 |    19 |             0 |    0 |     0 |           100.0% |  0.0% |
| syn-collapse-tabs        |    20 |    16 |             0 |    0 |     0 |           100.0% |  0.0% |
| syn-footnotes-renumbered |    20 |    20 |             0 |    0 |     0 |           100.0% |  0.0% |
| syn-heading-renamed      |    19 |    19 |             0 |    0 |     0 |           100.0% |  0.0% |
| syn-ids-classes-renamed  |    20 |    20 |             0 |    0 |     0 |           100.0% |  0.0% |
| syn-image-replaced       |    20 |    20 |             0 |    0 |     0 |           100.0% |  0.0% |
| syn-list-reordered       |    20 |    20 |             0 |    0 |     0 |           100.0% |  0.0% |
| syn-opening-rewritten    |    20 |    19 |             1 |    0 |     0 |            95.0% |  0.0% |
| syn-para-inserted        |    20 |    20 |             0 |    0 |     0 |           100.0% |  0.0% |
| syn-quote-repeated       |    19 |    19 |             0 |    0 |     0 |           100.0% |  0.0% |
| syn-reopen-accordion     |    19 |    19 |             0 |    0 |     0 |           100.0% |  0.0% |
| syn-reopen-details       |    20 |    20 |             0 |    0 |     0 |           100.0% |  0.0% |
| syn-reopen-menu          |    20 |    20 |             0 |    0 |     0 |           100.0% |  0.0% |
| syn-reopen-tabs          |    20 |    20 |             0 |    0 |     0 |           100.0% |  0.0% |
| syn-same                 |    20 |    20 |             0 |    0 |     0 |           100.0% |  0.0% |
| syn-section-deleted      |    20 |    15 |             5 |    0 |     0 |           100.0% |  0.0% |
| syn-section-moved        |    20 |    20 |             0 |    0 |     0 |           100.0% |  0.0% |
| syn-sentence-edited      |    19 |    17 |             1 |    1 |     0 |            89.5% |  0.0% |
| syn-sticky-sidebar       |    20 |    20 |             0 |    0 |     0 |           100.0% |  0.0% |
| syn-table-column-removed |    19 |    19 |             0 |    0 |     0 |           100.0% |  0.0% |
| syn-twin-notes           |    20 |    20 |             0 |    0 |     0 |           100.0% |  0.0% |
| wiki-2year               |    60 |    57 |             3 |    0 |     0 |           100.0% |  0.0% |
| wiki-month               |   360 |   356 |             2 |    0 |     2 |            99.7% |  0.6% |
| wiki-year                |   340 |   312 |            20 |    4 |     4 |            97.8% |  1.2% |

### By page kind

| page kind | notes | right | tray, correct | miss | wrong | right of present | wrong |
| --------- | ----: | ----: | ------------: | ---: | ----: | ---------------: | ----: |
| arxiv     |    80 |    80 |             0 |    0 |     0 |           100.0% |  0.0% |
| box       |     6 |     5 |             1 |    0 |     0 |           100.0% |  0.0% |
| docs      |   552 |   507 |            36 |    6 |     3 |            98.6% |  0.5% |
| dynamic   |   118 |    79 |            39 |    0 |     0 |            97.5% |  0.0% |
| layout    |  1872 |  1868 |             0 |    0 |     4 |            99.8% |  0.2% |
| live      |    24 |    23 |             1 |    0 |     0 |           100.0% |  0.0% |
| synthetic |   454 |   431 |             7 |    1 |     0 |            99.3% |  0.0% |
| wayback   |   127 |   100 |            27 |    0 |     0 |           100.0% |  0.0% |
| wikipedia |   760 |   725 |            25 |    4 |     6 |            98.9% |  0.8% |

### By anchor type

| anchor type | notes | right | tray, correct | miss | wrong | right of present | wrong |
| ----------- | ----: | ----: | ------------: | ---: | ----: | ---------------: | ----: |
| block       |   912 |   873 |            30 |    4 |     1 |            99.3% |  0.1% |
| media       |   380 |   359 |             9 |    2 |     5 |            98.4% |  1.3% |
| text        |  2701 |  2586 |            97 |    5 |     7 |            99.5% |  0.3% |

## How to rerun

From the repository root:

```
corepack pnpm --filter pageink-testset run score --anchor core
corepack pnpm --filter pageink-bench run bench --ext real --anchor core --har record --skip-overhead --skip-ink --skip-pen
corepack pnpm --filter pageink-bench run bench --ext real --anchor core
corepack pnpm results
```

`score` writes `testset/results/latest.json`. `bench` builds the bench variant of the extension
itself and writes `bench/results/latest.json`. Run it on a quiet machine. Record the
public pages first with `--har record` (see `bench/README.md`). Live pages still vary with the network.
`corepack pnpm results` rewrites this page and
the tables in `README.md` and `docs/ANCHORING.md`. When the latest test set run scored a module other
than the one that ships, the script uses `testset/results/core.json` if that holds a run of the shipped
module.
