# Bench results

Extension: `bench/cache/ext-real` (PageInk: Handwrite, Highlight and Annotate Web Pages and PDFs 0.2.3, files 5ef12be12832). Browser: Chrome/159.0.8154.6, headless. Machine: Apple M3 Pro, 11 cores, 18 GB, darwin 25.3.0.

10 loads per arm on replayed and local pages, 20 on live pages, after one discarded load per arm. Settle 1500 ms. Started 2026-12-12T02:13:56.535Z, took 3239 s.

**FAIL**: arxiv-html: extension 5.26 ms on the page's main thread, no ink; news: extension 9.31 ms on the page's main thread, no ink; spreadsheet: extension 6.21 ms on the page's main thread, no ink; dashboard: extension 5.63 ms on the page's main thread, no ink; seed-lesson: first paint of the content under ink held back 28.1 ms by the extension (warm, with the extension, median of 8 loads against page alone, group of 5 loads at 32.7 ms, noise 50.8 ms); seed-lazy: first paint of the content under ink held back 17.5 ms by the extension (warm, pairs, noise 54.6 ms)

## Overhead on pages with no ink

Medians in ms, without / with the extension (difference, noise as the larger interquartile range of the two arms). A star marks a difference larger than the noise and than one frame (16.7 ms). A slower star is measured again; it counts only when it repeats. "Extension ms" is time in the extension on the page's own main thread from traced loads: injecting the stub (world setup included) and every task that ran its code. The budget applies to it. "All frames" adds the main threads of frames from other sites, which run in their own processes beside the page, and how many such frames got the stub.

| page | type | mode | FCP | LCP | stub ms | extension ms, page thread | all frames, other processes | failed loads |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: |
| wikipedia | Wikipedia article | live | 162 / 158 (-4, noise 31) | 162 / 158 (-4, noise 31) | 0.60 | 2.05 (max 2.29) | 2.05, 0 | 0 |
| arxiv-html | arXiv HTML paper | live | 244 / 278 (+34, noise 93) | 320 / 318 (-2, noise 72) | 0.60 | 5.26 (max 6.29) | 5.26, 0 | 0 |
| mdn | MDN reference | live | 98 / 94 (-4, noise 36) | 98 / 94 (-4, noise 36) | 0.50 | 4.67 (max 5.28) | 7.61, 3 | 0 |
| github-readme | GitHub README | live | 630 / 582 (-48, noise 328) | 688 / 652 (-36, noise 285) | 0.65 | 1.94 (max 2.89) | 1.94, 0 | 0 |
| news | News article | live | 2196 / 3204 (+1008, noise 1410) | 2196 / 3204 (+1008, noise 1400) | 0.70 | 9.31 (max 9.85) | 23.47, 9 | 0 |
| docs | Docs site | live | 160 / 162 (+2, noise 41) | 160 / 162 (+2, noise 41) | 0.55 | 1.89 (max 2.20) | 1.89, 0 | 0 |
| blog | Long blog post | live | 50 / 62 (+12, noise 40) | 50 / 62 (+12, noise 40) | 0.65 | 1.79 (max 2.60) | 1.79, 0 | 0 |
| search | Search results | live | 158 / 166 (+8, noise 73) | 188 / 218 (+30, noise 80) | 0.20 | 3.62 (max 3.76) | 5.57, 1 | 0 |
| video | Video page | live | 770 / 772 (+2, noise 151) | 1632 / 1734 (+102, noise 515) | 0.30 | 2.21 (max 4.62) | 2.21, 0 | 0 |
| mail | Web mail (public inbox) | live | 214 / 190 (-24, noise 76) | 1380 / 1356 (-24, noise 117) | 0.65 | 3.54 (max 3.97) | 3.54, 0 | 0 |
| chat | Chat app (web-public) | live | 352 / 348 (-4, noise 169) | NaN / NaN (NaN, noise NaN) | 0.40 | 2.39 (max 2.86) | 2.39, 0 | 0 |
| shopping | Shopping page | live | 524 / 566 (+42, noise 151) | 638 / 678 (+40, noise 146) | 0.70 | 3.78 (max 6.36) | 3.78, 0 | 0 |
| map | Map | live | 446 / 450 (+4, noise 77) | 500 / 512 (+12, noise 93) | 0.50 | 4.14 (max 5.70) | 4.19, 0 | 0 |
| spreadsheet | Spreadsheet app (public sheet) | live | 328 / 322 (-6, noise 89) | 348 / 334 (-14, noise 67) | 0.50 | 6.21 (max 6.57) | 7.97, 1 | 0 |
| forum | Forum thread | live | 468 / 476 (+8, noise 98) | 468 / 476 (+8, noise 98) | 0.75 | 3.83 (max 5.16) | 3.83, 0 | 0 |
| social | Social feed | live | 340 / 284 (-56, noise 272) | 768 / 616 (-152, noise 807) | 0.70 | 2.74 (max 5.64) | 2.74, 0 | 0 |
| qa | Q&A page | live | 158 / 168 (+10, noise 37) | 202 / 208 (+6, noise 28) | 0.50 | 4.35 (max 4.48) | 4.35, 0 | 0 |
| dashboard | Dashboard (public demo) | live | 178 / 174 (-4, noise 49) | 1652 / 1674 (+22, noise 28) | 0.70 | 5.63 (max 5.99) | 5.63, 0 | 0 |
| pdf | PDF | live | NaN / NaN (NaN, noise NaN) | NaN / NaN (NaN, noise NaN) | 0.70 | 4.11 (max 6.54) | 68.07, 0 | 0 |
| lesson | Book lesson (local stand-in) | local | 44 / 48 (+4, noise 22) | 44 / 48 (+4, noise 22) | 0.60 | 2.58 (max 5.12) | 2.58, 0 | 0 |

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
| lesson | local | 400 | 10.14 | 25.35 | 4.1 / 7.3 (+3.2, noise 1.5) |
| wikipedia | live | 400 | 4.64 | 11.6 | 49.5 / 47.3 (-2.1, noise 11.3) |

## Ink visible and scroll

Per load, the worst lag over notes whose anchor is in the first screen: when the note's ink was inserted into the layer, minus when its anchor element was inserted into the page (DESIGN 11). Medians over loads in ms (max in brackets). "After first paint" counts from the content's first paint, which the page reports through element timing (else the later of the insert and the first contentful paint, which is no later than the real paint); below zero, the ink was in the page before that paint, so both appear in the same frame. It must be within one frame (16.7 ms) in every case. "Seen" is what a reader sees: 0 when the ink was in the same frame as its content's first paint, else how much later. The first measure must be within 50 ms when the page painted that content soon enough to allow it ("content waits" is how long the page itself took to first paint the content after inserting it). "Next frame" is the same lag to the start of the first frame after the insert. Cold is a returning reader: a new browser on a profile where the viewer's registration for the host is already stored. Warm is the same browser after one discarded load. The timeline is the warm median, ms from navigation: last anchor inserted, first contentful paint, stub start, viewer start (after the storage read), the product's ink:first-ink mark.

| page | notes | cold | warm | cold, after first paint | warm, after first paint | seen, cold / warm | same frame, loads | content waits, cold / warm | warm, next frame | first screen drawn | warm timeline | ink script events during scroll |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| seed-lesson | 17 | 23.2 (25.7) | 27.8 (40.6) | 8.7 (10.9) | 8.4 (23.2) | 8.7 / 8.4 | 0 of 13 | 31.5 / 37.3 | 32.1 | 6 of 6 | 17.8, 58, 11.4, 26.2, 44.5 | 0 |
| seed-article | 19 | 28 (32.6) | 26.8 (31.6) | 8.1 (12) | 7.9 (8.8) | 8.1 / 7.9 | 0 of 13 | 20.6 / 18.7 | 27.1 | 4 of 4 | 19.6, 52, 11, 21.2, 44.7 | 0 |
| seed-wikipedia | 20 | none in first screen; all notes 214.1 | none in first screen; all notes 204.8 | NaN (NaN) | NaN (NaN) | NaN / NaN | 0 of 13 | NaN / NaN | NaN | 0 of 0 | 73, 146, 16, 39.6, 163.5 | 0 |
| seed-lazy | 20 | 26.9 (28.5) | 28.3 (43.4) | 9.3 (10) | 8.5 (19.8) | 9.3 / 8.5 | 0 of 13 | 17.5 / 20.1 | 34.3 | 5 of 5 | 823.2, 60, 10.9, 24.6, 43.8 | 0 |
| stress-wikipedia | 200 | 102.6 (151.2) | 77.1 (182.6) | -0.2 (52.9) | -0.5 (54.7) | 0 / 0 | 9 of 13 | 102.8 / 75 | 79.1 | 5 of 5 | 159.3, 164, 17.6, 42.2, 137.8 | see stress |

## First paint of content under ink

How long the extension held back the first paint of the content that has ink on it. Loads with the extension (no probe) and with no extension at all, interleaved, cold and warm as above. Per load: when the last first-screen anchor that element timing reports was first painted, ms from navigation; the same anchors in both arms. "Held back" is the median of the differences within pairs of loads taken back to back, one per arm, with the interquartile range of those differences as noise; this takes out drift of the machine over the run. An arm whose loads fall into groups more than a frame apart, each with at least a third of the loads and three, is compared group by group and the largest difference counts (src/judge.ts); every group is listed. "Insert to paint" is the longest wait of one of those anchors from its insert to its first paint, without / with the extension. Budget on the seeded pages: at most 16.7 ms (one frame). The stress page is reported.

| page | arm | without, ms (groups) | with, ms (groups) | held back, ms | noise, ms | compared | insert to paint, without / with | anchors timed |
| --- | --- | --- | --- | ---: | ---: | --- | --- | --- |
| seed-lesson | cold | 32.9 (4 at 32.3, 1 at 75.7) | 39.2 (5 loads) | 6.3 | 12.9 | pairs | 12.8 / 20.6 | 25 of 30 |
| seed-lesson | warm | 33 (5 at 32.7, 3 at 80.1) | 60.8 (5 at 41.7, 2 at 90.8, 1 at 214.8) | 28.1 | 50.8 | with the extension, median of 8 loads against page alone, group of 5 loads at 32.7 ms | 22.1 / 19.8 | 40 of 48 |
| seed-article | cold | 35.2 (5 loads) | 41 (5 loads) | 7.4 | 4.2 | pairs | 14.8 / 21.8 | 20 of 20 |
| seed-article | warm | 59.2 (4 at 26.2, 1 at 89.3, 3 at 120.7) | 53.5 (7 at 53.1, 1 at 112.2) | -5.6 | 119.7 | pairs | 25.5 / 20.6 | 32 of 32 |
| seed-wikipedia | cold | NaN (0 loads) | NaN (0 loads) | NaN | NaN | medians | NaN / NaN | 0 of 0 |
| seed-wikipedia | warm | NaN (0 loads) | NaN (0 loads) | NaN | NaN | medians | NaN / NaN | 0 of 0 |
| seed-lazy | cold | 44.1 (4 at 41.6, 1 at 70.6) | 41.6 (5 loads) | -4.5 | 2.2 | pairs | 18.7 / 15.5 | 25 of 25 |
| seed-lazy | warm | 34.8 (6 at 32.4, 2 at 71.8) | 50.2 (6 at 41.4, 1 at 100.8, 1 at 232.7) | 17.5 | 54.6 | pairs | 15.6 / 21.2 | 40 of 40 |
| stress-wikipedia | cold | 211.5 (1 at 133.3, 3 at 211.5, 1 at 280.1) | 179.2 (3 at 178.8, 2 at 204.3) | -32.3 | 44 | pairs | 127.5 / 87.9 | 15 of 15 |
| stress-wikipedia | warm | 156 (6 at 150.3, 1 at 184.9, 1 at 345.4) | 191.4 (3 at 141.7, 4 at 200.8, 1 at 277.8) | 31 | 74.6 | pairs | 90.3 / 71.4 | 24 of 24 |

## Stress

200 notes on `fixture:wiki-mars-month/a.html`, 3 traced loads per arm: cold (a new browser on a stored profile) and warm (one browser, after one discarded load), each with and without the extension. A task counts against the budget when it is over 50 ms and would have been within it without its ink part (time inside ink calls, layout they forced included), or when the ink part alone is over 50 ms. The ink part of any one task must also be at most one frame (16.7 ms). A long task that ran ink script, in an arm where the page without the extension never had a long task, counts too.

Long tasks caused by ink: 0. Largest ink part of one task: 16.7 ms. Long tasks seen only with the extension in the traced loads: 0. Verdict: pass.

How often a load had a task over 50 ms, 20 loads per arm traced with tasks only, interleaved. The page runs its first update as one long task in some loads and as two shorter ones in others, so the rule asks whether loads with the extension have a long task more often than loads with a do-nothing extension, beyond chance (one-sided Fisher test, under 0.05), in a first measure and again in a second one. The page alone is counted beside them.

| arm | with the extension | page alone | control extension | chance, against alone / control | verdict |
| --- | ---: | ---: | ---: | --- | --- |
| cold | 14 of 20 | 8 of 20 | 8 of 20 | 0.055 / 0.055 | pass |
| warm | 13 of 20 | 10 of 20 | 10 of 20 | 0.262 / 0.262 | pass |

| arm | longest task, with / without the extension | tasks over 50 ms, with / without | longest task that ran ink script (its ink part) |
| --- | --- | --- | --- |
| cold | 40.2, 57, 67.2 / 75.4, 54.4, 43.1 ms | 2 / 3 | 67.2 ms (8.1 ms) |
| warm | 78.2, 70.4, 43.1 / 72.1, 128.3, 49 ms | 3 / 3 | 78.2 ms (8.4 ms) |

Longest main-thread task that ran ink script, over all loads: 78.2 ms, of which 8.4 ms was inside ink calls and the rest the page's own work. Tasks over 50 ms with ink script: 5. Ink script events during a scroll of the page: 0.

## Pen-down to first pixel

A pen stroke on `local:lesson.html`, a page with no ink. Time from the pen-down event to the call that paints the stroke's first pixel (the bench build's ink:pen-first-pixel measure); the pixel reaches the screen with the next frame. Cold: a fresh browser, the extension's background stopped, so the first pen-down wakes it, which then injects the viewer and the tools. Warm: the same browser, background running, a new load of the page. Later: the second and third strokes on the cold page. Medians in ms, interquartile range, max, loads; the first of each arm is discarded.

| stroke | median | IQR | max | n |
| --- | ---: | ---: | ---: | ---: |
| first, cold background | 22.3 | 4.5 | 34 | 10 |
| first, warm background | 18.5 | 2.4 | 25.8 | 10 |
| later strokes | 0.9 | 0.8 | 2.5 | 40 |
| injecting viewer and tools, cold | 12.6 | 5 | 17.7 | 10 |
| injecting viewer and tools, warm | 7.5 | 2.2 | 13.3 | 10 |

## Notes

- mdn: the stub was also injected into 3 frames in other processes; 7.61 ms over all renderer main threads
- news: the stub was also injected into 9 frames in other processes; 23.47 ms over all renderer main threads
- search: the stub was also injected into 1 frame in other processes; 5.57 ms over all renderer main threads
- spreadsheet: the stub was also injected into 1 frame in other processes; 7.97 ms over all renderer main threads
- seed-wikipedia: no note has its anchor in the first screen, so the budget has nothing to time (cold). Worst lag over all notes, drawn in idle time below the screen: 214.1 ms (median)
- seed-wikipedia: no note has its anchor in the first screen, so the budget has nothing to time (warm). Worst lag over all notes, drawn in idle time below the screen: 204.8 ms (median)
- stress-wikipedia: first paint of the content under ink held back -32.3 ms by the extension (cold, pairs, noise 44 ms); reported, not judged
- stress-wikipedia: first paint of the content under ink held back 31 ms by the extension (warm, pairs, noise 74.6 ms); reported, not judged
