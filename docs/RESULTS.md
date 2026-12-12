# Results

This page is written by `scripts/results.mjs` from the latest runs. Do not edit it by hand.
DESIGN.md sections 11 and 12 say what each number means and how it is measured.

## Speed budgets

Source: `bench/results/latest.json`, extension `bench/cache/ext-real` (PageInk 0.2.3), a copy of the Chrome bench build: the release code plus the performance marks the bench reads, run of 2026-12-12. 20 pages (0 replayed, 19 live, 1 local), 10 loads per arm on replayed and local pages and 20 on live pages, with and without the extension. Chrome/159.0.8154.6 headless on Apple M3 Pro, 11 cores, 18 GB, macOS kernel 25.3.0. Overall: **fail**.

| budget                                                                                 | result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | target                                                                                                                                                                                                                                   | status   |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| Extension time on the page's main thread, page with no ink                             | worst page median 9.31 ms (news); highest single load 9.85 ms; stub self-timing worst median 0.75 ms                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | under 5 ms                                                                                                                                                                                                                               | fail     |
| First and largest paint, page with no ink                                              | no difference beyond noise that repeats, on all 20 pages                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | no change beyond noise                                                                                                                                                                                                                   | pass     |
| First paint of content under ink, held back by the extension                           | cold / warm: seed-lesson 6.3 ms (noise 12.9 ms) / 28.1 ms (noise 50.8 ms; with the extension, median of 8 loads against page alone, group of 5 loads at 32.7 ms); seed-article 7.4 ms (noise 4.2 ms) / -5.6 ms (noise 119.7 ms); seed-lazy -4.5 ms (noise 2.2 ms) / 17.5 ms (noise 54.6 ms). Stress page, reported: cold -32.3 ms (noise 44.0 ms), loads without / with the extension 1 at 133.3 ms, 3 at 211.5 ms, 1 at 280.1 ms / 3 at 178.8 ms, 2 at 204.3 ms; warm 31.0 ms (noise 74.6 ms), loads without / with the extension 6 at 150.3 ms, 1 at 184.9 ms, 1 at 345.4 ms / 3 at 141.7 ms, 4 at 200.8 ms, 1 at 277.8 ms | at most 16.7 ms (one frame) on every seeded page, cold and warm                                                                                                                                                                          | fail     |
| Ink visible within 50 ms of its anchor content existing, cold browser                  | worst page median 28.0 ms (seed-article), 3 judged pages. Not judged, as the page alone took longer than that allows: stress-wikipedia 102.6 ms, the page first painted that content 102.8 ms after inserting it with the extension and 127.5 ms without it                                                                                                                                                                                                                                                                                                                                                                  | within 50 ms where the page's own first layout allows it                                                                                                                                                                                 | pass     |
| Ink visible within 50 ms of its anchor content existing, warm browser                  | worst page median 28.3 ms (seed-lazy), 3 judged pages. Not judged, as the page alone took longer than that allows: stress-wikipedia 77.1 ms, the page first painted that content 75.0 ms after inserting it with the extension and 90.3 ms without it                                                                                                                                                                                                                                                                                                                                                                        | within 50 ms where the page's own first layout allows it                                                                                                                                                                                 | pass     |
| Ink on screen with its content's first paint, cold browser                             | same frame in 3 of 20 loads; more than one frame late in 2 (stress-wikipedia 2 of 5); worst 52.9 ms (stress-wikipedia). Medians per page: all within one frame                                                                                                                                                                                                                                                                                                                                                                                                                                                               | same frame, or within one frame (16.7 ms), every load                                                                                                                                                                                    | fail     |
| Ink on screen with its content's first paint, warm browser                             | same frame in 6 of 32 loads; more than one frame late in 4 (seed-lesson 1 of 8, seed-lazy 1 of 8, stress-wikipedia 2 of 8); worst 54.7 ms (stress-wikipedia). Medians per page: all within one frame                                                                                                                                                                                                                                                                                                                                                                                                                         | same frame, or within one frame (16.7 ms), every load                                                                                                                                                                                    | fail     |
| Ink script during a scripted scroll                                                    | 0 events                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | none                                                                                                                                                                                                                                     | pass     |
| Long tasks caused by ink, 200 notes                                                    | 0 caused by ink; loads with a task over 50 ms: cold 14 of 20 with the extension, 8 of 20 alone, 8 of 20 with a do-nothing extension (chance against the do-nothing extension 0.055); warm 13 of 20 with the extension, 10 of 20 alone, 10 of 20 with a do-nothing extension (chance against the do-nothing extension 0.262). Longest task that ran ink script 78.2 ms, 8.4 ms of it ink; 5 such tasks over 50 ms. Longest page task with / without the extension: cold 67.2 ms / 75.4 ms, warm 78.2 ms / 128.3 ms                                                                                                            | no task over 50 ms that would be under 50 ms without its ink part, or with over 50 ms of ink; loads with a long task no more often than with a do-nothing extension beyond chance (under 0.05), in a first measure and again in a second | pass     |
| Ink's part of any one task, 200 notes                                                  | at most 16.7 ms, over 6 loads cold and warm                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | at most one frame (16.7 ms), every load                                                                                                                                                                                                  | pass     |
| Pointer listeners: extension script while the mouse moves and the page scrolls, no ink | lesson: 10.14 ms for 400 pointer moves and 20 scrolls; wikipedia: 4.64 ms for 400 pointer moves and 20 scrolls                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | no budget, published                                                                                                                                                                                                                     | measured |
| Pen-down to first pixel, first stroke on a page with no ink, background stopped        | median 22.3 ms (IQR 4.5 ms, max 34.0 ms, 10 loads)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | no budget, published                                                                                                                                                                                                                     | measured |
| Pen-down to first pixel, first stroke on a page with no ink, background running        | median 18.5 ms (IQR 2.4 ms, max 25.8 ms, 10 loads)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | no budget, published                                                                                                                                                                                                                     | measured |
| Pen-down to first pixel, later strokes                                                 | median 0.9 ms (IQR 0.8 ms, max 2.5 ms, 40 loads)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | no budget, published                                                                                                                                                                                                                     | measured |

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

| page          | type                           | mode  |     FCP difference |     LCP difference | extension ms | all frames ms (frames) | stub ms |
| ------------- | ------------------------------ | ----- | -----------------: | -----------------: | -----------: | ---------------------: | ------: |
| wikipedia     | Wikipedia article              | live  |      -4 (noise 31) |      -4 (noise 31) |         2.05 |               2.05 (0) |    0.60 |
| arxiv-html    | arXiv HTML paper               | live  |     +34 (noise 93) |      -2 (noise 72) |         5.26 |               5.26 (0) |    0.60 |
| mdn           | MDN reference                  | live  |      -4 (noise 36) |      -4 (noise 36) |         4.67 |               7.61 (3) |    0.50 |
| github-readme | GitHub README                  | live  |    -48 (noise 328) |    -36 (noise 285) |         1.94 |               1.94 (0) |    0.65 |
| news          | News article                   | live  | +1008 (noise 1410) | +1008 (noise 1400) |         9.31 |              23.47 (9) |    0.70 |
| docs          | Docs site                      | live  |      +2 (noise 41) |      +2 (noise 41) |         1.89 |               1.89 (0) |    0.55 |
| blog          | Long blog post                 | live  |     +12 (noise 40) |     +12 (noise 40) |         1.79 |               1.79 (0) |    0.65 |
| search        | Search results                 | live  |      +8 (noise 73) |     +30 (noise 80) |         3.62 |               5.57 (1) |    0.20 |
| video         | Video page                     | live  |     +2 (noise 151) |   +102 (noise 515) |         2.21 |               2.21 (0) |    0.30 |
| mail          | Web mail (public inbox)        | live  |     -24 (noise 76) |    -24 (noise 117) |         3.54 |               3.54 (0) |    0.65 |
| chat          | Chat app (web-public)          | live  |     -4 (noise 169) |                n/a |         2.39 |               2.39 (0) |    0.40 |
| shopping      | Shopping page                  | live  |    +42 (noise 151) |    +40 (noise 146) |         3.78 |               3.78 (0) |    0.70 |
| map           | Map                            | live  |      +4 (noise 77) |     +12 (noise 93) |         4.14 |               4.19 (0) |    0.50 |
| spreadsheet   | Spreadsheet app (public sheet) | live  |      -6 (noise 89) |     -14 (noise 67) |         6.21 |               7.97 (1) |    0.50 |
| forum         | Forum thread                   | live  |      +8 (noise 98) |      +8 (noise 98) |         3.83 |               3.83 (0) |    0.75 |
| social        | Social feed                    | live  |    -56 (noise 272) |   -152 (noise 807) |         2.74 |               2.74 (0) |    0.70 |
| qa            | Q&A page                       | live  |     +10 (noise 37) |      +6 (noise 28) |         4.35 |               4.35 (0) |    0.50 |
| dashboard     | Dashboard (public demo)        | live  |      -4 (noise 49) |     +22 (noise 28) |         5.63 |               5.63 (0) |    0.70 |
| pdf           | PDF                            | live  |                n/a |                n/a |         4.11 |              68.07 (0) |    0.70 |
| lesson        | Book lesson (local stand-in)   | local |      +4 (noise 22) |      +4 (noise 22) |         2.58 |               2.58 (0) |    0.60 |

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
| seed-lesson      |    17 |                                   23.2 |                                   27.8 |                            31.5 / 37.3; alone 12.8 / 22.1 |                      8.7 / 8.4 |         8.7 ms / 8.4 ms |          0 of 13 | 18, 58, 11, 26, 45    |                    0 |
| seed-article     |    19 |                                   28.0 |                                   26.8 |                            20.6 / 18.7; alone 14.8 / 25.5 |                      8.1 / 7.9 |         8.1 ms / 7.9 ms |          0 of 13 | 20, 52, 11, 21, 45    |                    0 |
| seed-wikipedia   |    20 | none in first screen (all notes 214.1) | none in first screen (all notes 204.8) |                                n/a / n/a; alone n/a / n/a |                      n/a / n/a |                     n/a |              n/a | 73, 146, 16, 40, 164  |                    0 |
| seed-lazy        |    20 |                                   26.9 |                                   28.3 |                            17.5 / 20.1; alone 18.7 / 15.6 |                      9.3 / 8.5 |         9.3 ms / 8.5 ms |          0 of 13 | 823, 60, 11, 25, 44   |                    0 |
| stress-wikipedia |   200 |                                  102.6 |                                   77.1 |                          102.8 / 75.0; alone 127.5 / 90.3 |                    -0.2 / -0.5 | same frame / same frame |          9 of 13 | 159, 164, 18, 42, 138 |           see stress |

Stress: 200 notes on `fixture:wiki-mars-month/a.html`. 3 traced loads per arm: cold (a new browser on a stored profile) and warm (one browser, after one discarded load), each with and without the extension. A task counts against the budget when it is over 50 ms and would have been within it without its ink part, or when its ink part alone is over 50 ms. The ink part is the time inside ink calls, layout they forced included. It must also be at most one frame in every task. A long task that ran ink script counts too in an arm where the page without the extension never had a long task. Longest task per load, with the extension: cold 40.2 ms, 57.0 ms, 67.2 ms, warm 78.2 ms, 70.4 ms, 43.1 ms. Without it: cold 75.4 ms, 54.4 ms, 43.1 ms, warm 72.1 ms, 128.3 ms, 49.0 ms. Longest main-thread task that ran ink script: 78.2 ms, of which 8.4 ms was inside ink calls (layout they forced included) and the rest the page's own work. Ink script events while scrolling it: 0.

Pointer listeners. The stub listens for pointerdown, pointermove, pointerup, pointercancel, click and dragstart
on window in the capture phase, so it runs on every pointer move. Each run moves the mouse 400 times
and scrolls 20 times on a page with no ink. Extension ms is from a trace, which slows each call, so it
is an upper bound. Script ms is all script on the page over the same activity, untraced, without and
with the extension.

| page      | mode  | pointer moves | extension ms | per move | script ms, without / with         |
| --------- | ----- | ------------: | -----------: | -------: | --------------------------------- |
| lesson    | local |           400 |     10.14 ms | 25.35 µs | 4.1 / 7.3 ms (+3.2, noise 1.5)    |
| wikipedia | live  |           400 |      4.64 ms |  11.6 µs | 49.5 / 47.3 ms (-2.1, noise 11.3) |

Pen-down to first pixel. A pen stroke on `local:lesson.html`, a page with no ink, so the
tools are not in the page yet. Time from the pen-down event to the call that paints the stroke's first
pixel; the pixel reaches the screen with the next frame. Background stopped: a fresh browser whose
extension background was stopped after the page loaded, so the pen-down wakes it before it can inject
the viewer and the tools. Background running: the same browser, a new load of the page. Later strokes:
the second and third strokes on the first page. The first load of each arm is discarded.

| stroke                                         | median ms | IQR ms | max ms | loads |
| ---------------------------------------------- | --------: | -----: | -----: | ----: |
| first stroke, background stopped               |      22.3 |    4.5 |   34.0 |    10 |
| first stroke, background running               |      18.5 |    2.4 |   25.8 |    10 |
| later strokes                                  |       0.9 |    0.8 |    2.5 |    40 |
| injecting viewer and tools, background stopped |      12.6 |    5.0 |   17.7 |    10 |
| injecting viewer and tools, background running |       7.5 |    2.2 |   13.3 |    10 |

Code that runs in pages, minified, in the bench build measured here (its performance marks included): stub 3,364 B (every page), first read 7,134 B and viewer 122,153 B (registered on sites with ink), tools 90,484 B (injected on the first pen-down or the draw toggle). Release sizes are in [CONTRACT.md](CONTRACT.md) section 5.

Notes from the run:

- mdn: the stub was also injected into 3 frames in other processes; 7.61 ms over all renderer main threads
- news: the stub was also injected into 9 frames in other processes; 23.47 ms over all renderer main threads
- search: the stub was also injected into 1 frame in other processes; 5.57 ms over all renderer main threads
- spreadsheet: the stub was also injected into 1 frame in other processes; 7.97 ms over all renderer main threads
- seed-wikipedia: no note has its anchor in the first screen, so the budget has nothing to time (cold). Worst lag over all notes, drawn in idle time below the screen: 214.1 ms (median)
- seed-wikipedia: no note has its anchor in the first screen, so the budget has nothing to time (warm). Worst lag over all notes, drawn in idle time below the screen: 204.8 ms (median)
- stress-wikipedia: first paint of the content under ink held back -32.3 ms by the extension (cold, pairs, noise 44 ms); reported, not judged
- stress-wikipedia: first paint of the content under ink held back 31 ms by the extension (warm, pairs, noise 74.6 ms); reported, not judged

## Anchor test set

Source: `testset/results/latest.json`, anchor module `packages/core/src/anchor/index.ts`, run of 2026-12-12. 3,993 notes. Overall: **pass**.

| measure                                                           | result | target          | status |
| ----------------------------------------------------------------- | -----: | --------------- | ------ |
| Right place, of notes whose content still exists (document pages) |  99.4% | 95.0% or better | pass   |
| Accounted for, placed or in the tray (all runs)                   | 100.0% | 100.0%          | pass   |
| Wrong place (document pages)                                      |   0.3% | under 2.0%      | pass   |

Notes in the tray because their content is truly gone: 94 on document pages.
In the tray after their words were edited: 3. In the tray although the content is still
there (misses): 11. Slowest page to resolve all its notes: 42.1 ms (wiki-solar-system-year).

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
