# Bench results

Extension: `bench/cache/ext-real` (PageInk 0.2.3, files 4765fe044bd8). Browser: Chrome/159.0.8154.6, headless. Machine: Apple M3 Pro, 11 cores, 18 GB, darwin 25.3.0.

10 loads per arm on replayed and local pages, 20 on live pages, after one discarded load per arm. Settle 1500 ms. Started 2026-12-12T15:44:23.494Z, took 3744 s.

**FAIL**: arxiv-html: extension 5.27 ms on the page's main thread, no ink; mdn: extension 5.45 ms on the page's main thread, no ink; news: extension 9.55 ms on the page's main thread, no ink; spreadsheet: extension 5.81 ms on the page's main thread, no ink; seed-lesson: first paint of the content under ink held back 22.2 ms by the extension (cold, pairs, noise 27.3 ms); seed-lesson: first paint of the content under ink held back 49.2 ms by the extension (warm, pairs, noise 82.8 ms); seed-article: first paint of the content under ink held back 42 ms by the extension (cold, pairs, noise 67.5 ms); stress: a 53.6 ms task caused by ink (5.2 ms of it ink); stress: 25.6 ms of ink in one task, more than 16.7 ms (one frame); stress: 17.1 ms of ink in one task, more than 16.7 ms (one frame); stress: 18.4 ms of ink in one task, more than 16.7 ms (one frame); stress: 18.5 ms of ink in one task, more than 16.7 ms (one frame)

## Overhead on pages with no ink

Medians in ms, without / with the extension (difference, noise as the larger interquartile range of the two arms). A star marks a difference larger than the noise and than one frame (16.7 ms). A slower star is measured again; it counts only when it repeats. "Extension ms" is time in the extension on the page's own main thread from traced loads: injecting the stub (world setup included) and every task that ran its code. The budget applies to it. "All frames" adds the main threads of frames from other sites, which run in their own processes beside the page, and how many such frames got the stub.

| page | type | mode | FCP | LCP | stub ms | extension ms, page thread | all frames, other processes | failed loads |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: |
| wikipedia | Wikipedia article | live | 166 / 160 (-6, noise 57) | 166 / 160 (-6, noise 57) | 0.50 | 2.02 (max 2.24) | 2.02, 0 | 0 |
| arxiv-html | arXiv HTML paper | live | 224 / 206 (-18, noise 71) | 332 / 336 (+4, noise 97) | 0.55 | 5.27 (max 6.35) | 5.27, 0 | 0 |
| mdn | MDN reference | live | 90 / 100 (+10, noise 39) | 90 / 100 (+10, noise 39) | 0.40 | 5.45 (max 5.79) | 8.50, 3 | 0 |
| github-readme | GitHub README | live | 672 / 694 (+22, noise 217) | 714 / 748 (+34, noise 120) | 0.60 | 2.42 (max 3.63) | 2.42, 0 | 0 |
| news | News article | live | 2272 / 2202 (-70, noise 1597) | 2278 / 2208 (-70, noise 1597) | 0.70 | 9.55 (max 11.47) | 23.28, 8 | 0 |
| docs | Docs site | live | 148 / 140 (-8, noise 25) | 148 / 140 (-8, noise 25) | 0.45 | 1.80 (max 2.18) | 1.80, 0 | 0 |
| blog | Long blog post | live | 52 / 56 (+4, noise 37) | 52 / 56 (+4, noise 37) | 0.55 | 2.08 (max 8.10) | 2.08, 0 | 0 |
| search | Search results | live | 186 / 140 (-46, noise 74) | 218 / 164 (-54, noise 68) | 0.20 | 3.30 (max 3.38) | 5.11, 1 | 0 |
| video | Video page | live | 834 / 870 (+36, noise 244) | 2034 / 2108 (+74, noise 428) | 0.60 | 2.12 (max 5.66) | 2.12, 0 | 0 |
| mail | Web mail (public inbox) | live | 212 / 194 (-18, noise 89) | 1368 / 1344 (-24, noise 105) | 0.60 | 3.95 (max 3.96) | 3.95, 0 | 0 |
| chat | Chat app (web-public) | live | 428 / 328 (-100, noise 175) | 1880 / 1664 (-216, noise 0) * | 0.40 | 1.94 (max 3.91) | 1.98, 0 | 0 |
| shopping | Shopping page | live | 576 / 530 (-46, noise 126) | 682 / 632 (-50, noise 138) | 0.70 | 1.94 (max 4.40) | 1.94, 0 | 0 |
| map | Map | live | 446 / 446 (+0, noise 72) | 500 / 502 (+2, noise 135) | 0.45 | 2.38 (max 2.73) | 2.43, 0 | 0 |
| spreadsheet | Spreadsheet app (public sheet) | live | 314 / 336 (+22, noise 121) | 358 / 354 (-4, noise 140) | 0.55 | 5.81 (max 6.20) | 7.46, 1 | 0 |
| forum | Forum thread | live | 476 / 504 (+28, noise 69) | 476 / 504 (+28, noise 75) | 0.70 | 2.21 (max 3.69) | 2.21, 0 | 0 |
| social | Social feed | live | 312 / 326 (+14, noise 279) | 756 / 668 (-88, noise 734) | 0.60 | 3.01 (max 3.40) | 3.01, 0 | 0 |
| qa | Q&A page | live | 200 / 220 (+20, noise 69) | 208 / 226 (+18, noise 70) | 0.45 | 4.26 (max 4.56) | 4.26, 0 | 0 |
| dashboard | Dashboard (public demo) | live | 182 / 184 (+2, noise 36) | 1600 / 1632 (+32, noise 120) | 0.65 | 4.63 (max 4.82) | 4.63, 0 | 0 |
| pdf | PDF | live | NaN / NaN (NaN, noise NaN) | NaN / NaN (NaN, noise NaN) | 0.70 | 4.15 (max 4.88) | 49.69, 0 | 0 |
| lesson | Book lesson (local stand-in) | local | 50 / 48 (-2, noise 23) | 50 / 48 (-2, noise 23) | 0.70 | 1.98 (max 3.32) | 1.98, 0 | 0 |

Live pages and why:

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

## Pointer listeners

The stub listens for pointerdown, pointermove, pointerup, pointercancel, click and dragstart on window in the capture phase. Each run moves the mouse 400 times and scrolls 20 times on a page with no ink. "Extension ms" is main-thread time in the extension's scripts over the whole activity, from a trace (median of 3 runs; tracing itself makes each call slower, so this is an upper bound). "Script ms" is all script time on the page over the same activity without tracing, without / with the extension (medians, difference, noise).

| page | mode | pointer events | extension ms (traced) | µs per event | script ms, without / with |
| --- | --- | ---: | ---: | ---: | --- |
| lesson | local | 400 | 8.27 | 20.68 | 4.1 / 6.9 (+2.7, noise 1.1) |
| wikipedia | live | 400 | 4.1 | 10.25 | 48.3 / 48.4 (+0.1, noise 8) |

## Ink visible and scroll

Per load, the worst lag over notes whose anchor is in the first screen: when the note's ink was inserted into the layer, minus when its anchor element was inserted into the page (DESIGN 11). Medians over loads in ms (max in brackets). "After first paint" counts from the content's first paint, which the page reports through element timing (else the later of the insert and the first contentful paint, which is no later than the real paint); below zero, the ink was in the page before that paint, so both appear in the same frame. It must be within one frame (16.7 ms) in every case. "Seen" is what a reader sees: 0 when the ink was in the same frame as its content's first paint, else how much later. The first measure must be within 50 ms when the page painted that content soon enough to allow it ("content waits" is how long the page itself took to first paint the content after inserting it). "Next frame" is the same lag to the start of the first frame after the insert. Cold is a returning reader: a new browser on a profile where the viewer's registration for the host is already stored. Warm is the same browser after one discarded load. The timeline is the warm median, ms from navigation: last anchor inserted, first contentful paint, stub start, viewer start (after the storage read), the product's ink:first-ink mark.

| page | notes | cold | warm | cold, after first paint | warm, after first paint | seen, cold / warm | same frame, loads | content waits, cold / warm | warm, next frame | first screen drawn | warm timeline | ink script events during scroll |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| seed-lesson | 17 | 24.9 (28.6) | 24.8 (30) | 8.8 (10.1) | 7.8 (8.9) | 8.8 / 7.8 | 0 of 13 | 34.5 / 37 | 26.1 | 6 of 6 | 27.9, 64, 18.8, 27.8, 51.4 | 0 |
| seed-article | 19 | 24.9 (26.6) | 29.3 (38.8) | 7.3 (8.1) | 8.8 (24.1) | 7.3 / 8.8 | 0 of 13 | 17.5 / 19.8 | 26.4 | 4 of 4 | 26.1, 68, 15.3, 29.1, 52.3 | 0 |
| seed-wikipedia | 20 | none in first screen; all notes 204.6 | none in first screen; all notes 230.2 | NaN (NaN) | NaN (NaN) | NaN / NaN | 0 of 13 | NaN / NaN | NaN | 0 of 0 | 127.7, 154, 24, 37, 183.5 | 0 |
| seed-lazy | 20 | 29.1 (48.9) | 26.5 (79.1) | 9.9 (13.3) | 8.1 (14.4) | 9.9 / 8.1 | 1 of 13 | 19.2 / 18.4 | 32 | 5 of 5 | 831, 74, 15.9, 30.9, 59.2 | 0 |
| stress-wikipedia | 200 | 68.9 (137.9) | 71.5 (87.1) | -0.1 (55.9) | -0.4 (-0.2) | 0 / 0 | 11 of 13 | 69.2 / 72.1 | 66.5 | 5 of 5 | 166.6, 158, 20.8, 56, 131.7 | see stress |

## First paint of content under ink

How long the extension held back the first paint of the content that has ink on it. Loads with the extension (no probe) and with no extension at all, interleaved, cold and warm as above. Per load: when the last first-screen anchor that element timing reports was first painted, ms from navigation; the same anchors in both arms. "Held back" is the median of the differences within pairs of loads taken back to back, one per arm, with the interquartile range of those differences as noise; this takes out drift of the machine over the run. An arm whose loads fall into groups more than a frame apart, each with at least a third of the loads and three, is compared group by group and the largest difference counts (src/judge.ts); every group is listed. "Insert to paint" is the longest wait of one of those anchors from its insert to its first paint, without / with the extension. Budget on the seeded pages: at most 16.7 ms (one frame). The stress page is reported.

| page | arm | without, ms (groups) | with, ms (groups) | held back, ms | noise, ms | compared | insert to paint, without / with | anchors timed |
| --- | --- | --- | --- | ---: | ---: | --- | --- | --- |
| seed-lesson | cold | 40.9 (4 at 39.2, 1 at 76.8) | 68.7 (1 at 41.4, 4 at 69.8) | 22.2 | 27.3 | pairs | 18.5 / 24.2 | 25 of 30 |
| seed-lesson | warm | 47.5 (4 at 27.4, 2 at 65.1, 1 at 88.1, 1 at 154.7) | 76.6 (4 at 62.1, 2 at 93.7, 1 at 234.1, 1 at 291.2) | 49.2 | 82.8 | pairs | 18.8 / 23.4 | 40 of 48 |
| seed-article | cold | 123.9 (1 at 25.6, 1 at 71, 1 at 123.9, 1 at 351, 1 at 370.8) | 165.9 (1 at 88.7, 1 at 133, 1 at 165.9, 1 at 311.6, 1 at 345.5) | 42 | 67.5 | pairs | 67.2 / 63.1 | 20 of 20 |
| seed-article | warm | 41.7 (5 at 32.1, 3 at 77.9) | 42.8 (6 at 40.3, 1 at 74.4, 1 at 93.1) | 10.7 | 16.3 | with the extension, median of 8 loads against page alone, group of 5 loads at 32.1 ms | 27.7 / 20.4 | 32 of 32 |
| seed-wikipedia | cold | NaN (0 loads) | NaN (0 loads) | NaN | NaN | medians | NaN / NaN | 0 of 0 |
| seed-wikipedia | warm | NaN (0 loads) | NaN (0 loads) | NaN | NaN | medians | NaN / NaN | 0 of 0 |
| seed-lazy | cold | 34.3 (3 at 32.5, 1 at 80.7, 1 at 107.8) | 40.4 (4 at 37.4, 1 at 68.7) | -2.4 | 39.2 | pairs | 17.6 / 17 | 25 of 25 |
| seed-lazy | warm | 32.8 (5 at 26.4, 1 at 60.1, 2 at 267.8) | 38.3 (6 at 35.8, 1 at 65.8, 1 at 149.6) | 0.3 | 89.1 | pairs | 18.5 / 16.9 | 40 of 40 |
| stress-wikipedia | cold | 553.9 (1 at 325.2, 1 at 430.2, 1 at 553.9, 1 at 1111.7, 1 at 2394.5) | 435.1 (2 at 279.3, 1 at 435.1, 1 at 499.4, 1 at 1191.5) | -273.1 | 459.9 | pairs | 432.7 / 220.3 | 15 of 15 |
| stress-wikipedia | warm | 266.9 (1 at 132.4, 1 at 186, 2 at 246.5, 1 at 284.2, 1 at 349.8, 1 at 390, 1 at 586.7) | 302.9 (1 at 179, 1 at 217.6, 2 at 285.2, 1 at 314.1, 1 at 340.8, 1 at 359.5, 1 at 474) | 40.3 | 144.9 | pairs | 153.6 / 141 | 24 of 24 |

## Stress

200 notes on `fixture:wiki-mars-month/a.html`, 3 traced loads per arm: cold (a new browser on a stored profile) and warm (one browser, after one discarded load), each with and without the extension. A task counts against the budget when it is over 50 ms and would have been within it without its ink part (time inside ink calls, layout they forced included), or when the ink part alone is over 50 ms. The ink part of any one task must also be at most one frame (16.7 ms). A long task that ran ink script, in an arm where the page without the extension never had a long task, counts too.

Long tasks caused by ink: 1. Largest ink part of one task: 25.6 ms. Long tasks seen only with the extension in the traced loads: 0. Verdict: fail.

How often a load had a task over 50 ms, 20 loads per arm traced with tasks only, interleaved. The page runs its first update as one long task in some loads and as two shorter ones in others, so the rule asks whether loads with the extension have a long task more often than loads with a do-nothing extension, beyond chance (one-sided Fisher test, under 0.05), in a first measure and again in a second one. The page alone is counted beside them.

| arm | with the extension | page alone | control extension | chance, against alone / control | verdict |
| --- | ---: | ---: | ---: | --- | --- |
| cold | 18 of 20 | 15 of 20 | 17 of 20 | 0.204 / 0.500 | pass |
| warm | 17 of 20 | 16 of 20 | 13 of 20 | 0.500 / 0.137 | pass |

| arm | longest task, with / without the extension | tasks over 50 ms, with / without | longest task that ran ink script (its ink part) |
| --- | --- | --- | --- |
| cold | 311.6, 144, 152.7 / 74.2, 60.5, 89.7 ms | 7 / 4 | 152.7 ms (16.7 ms) |
| warm | 57.9, 123.4, 74.9 / 591, 74.1, 59.9 ms | 6 / 6 | 123.4 ms (10.4 ms) |

Longest main-thread task that ran ink script, over all loads: 152.7 ms, of which 16.7 ms was inside ink calls and the rest the page's own work. Tasks over 50 ms with ink script: 9. Ink script events during a scroll of the page: 0.

## Pen-down to first pixel

A pen stroke on `local:lesson.html`, a page with no ink. Time from the pen-down event to the call that paints the stroke's first pixel (the bench build's ink:pen-first-pixel measure); the pixel reaches the screen with the next frame. Cold: a fresh browser, the extension's background stopped, so the first pen-down wakes it, which then injects the viewer and the tools. Warm: the same browser, background running, a new load of the page. Later: the second and third strokes on the cold page. Medians in ms, interquartile range, max, loads; the first of each arm is discarded.

| stroke | median | IQR | max | n |
| --- | ---: | ---: | ---: | ---: |
| first, cold background | 28 | 19.6 | 54.4 | 10 |
| first, warm background | 27.9 | 6.5 | 340.3 | 10 |
| later strokes | 0.7 | 0.4 | 19.7 | 40 |
| injecting viewer and tools, cold | 11 | 12.3 | 38.5 | 10 |
| injecting viewer and tools, warm | 11.7 | 10.8 | 292.3 | 10 |

## Notes

- mdn: the stub was also injected into 3 frames in other processes; 8.5 ms over all renderer main threads
- news: the stub was also injected into 8 frames in other processes; 23.28 ms over all renderer main threads
- search: the stub was also injected into 1 frame in other processes; 5.11 ms over all renderer main threads
- spreadsheet: the stub was also injected into 1 frame in other processes; 7.46 ms over all renderer main threads
- seed-wikipedia: no note has its anchor in the first screen, so the budget has nothing to time (cold). Worst lag over all notes, drawn in idle time below the screen: 204.6 ms (median)
- seed-wikipedia: no note has its anchor in the first screen, so the budget has nothing to time (warm). Worst lag over all notes, drawn in idle time below the screen: 230.2 ms (median)
- stress-wikipedia: first paint of the content under ink held back -273.1 ms by the extension (cold, pairs, noise 459.9 ms); reported, not judged
- stress-wikipedia: first paint of the content under ink held back 40.3 ms by the extension (warm, pairs, noise 144.9 ms); reported, not judged
