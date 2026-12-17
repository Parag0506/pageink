# Bench results

Extension: `bench/cache/ext-real` (PageInk 0.2.3, files 4765fe044bd8). Browser: Chrome/159.0.8154.6, headless. Machine: Apple M3 Pro, 11 cores, 18 GB, darwin 25.3.0.

10 loads per arm on replayed and local pages, 20 on live pages, after one discarded load per arm. Settle 1500 ms. Started 2026-12-17T06:00:29.919Z, took 3256 s.

**FAIL**: news: extension 9.08 ms on the page's main thread, no ink

## Overhead on pages with no ink

Medians in ms, without / with the extension (difference, noise as the larger interquartile range of the two arms). A star marks a difference larger than the noise and than one frame (16.7 ms). A slower star is measured again; it counts only when it repeats. "Extension ms" is time in the extension on the page's own main thread from traced loads: injecting the stub (world setup included) and every task that ran its code. The budget applies to it. "All frames" adds the main threads of frames from other sites, which run in their own processes beside the page, and how many such frames got the stub.

| page | type | mode | FCP | LCP | stub ms | extension ms, page thread | all frames, other processes | failed loads |
| --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: |
| wikipedia | Wikipedia article | live | 132 / 130 (-2, noise 13) | 132 / 130 (-2, noise 13) | 0.35 | 1.55 (max 1.62) | 1.55, 0 | 0 |
| arxiv-html | arXiv HTML paper | live | 228 / 228 (+0, noise 80) | 240 / 242 (+2, noise 53) | 0.40 | 4.56 (max 4.73) | 4.56, 0 | 0 |
| mdn | MDN reference | live | 84 / 84 (+0, noise 13) | 84 / 84 (+0, noise 13) | 0.40 | 4.05 (max 4.05) | 7.25, 3 | 0 |
| github-readme | GitHub README | live | 300 / 318 (+18, noise 321) | 300 / 392 (+92, noise 337) | 0.50 | 1.70 (max 2.30) | 1.70, 0 | 0 |
| news | News article | live | 2222 / 2276 (+54, noise 1866) | 2222 / 2276 (+54, noise 1866) | 0.65 | 9.08 (max 9.12) | 22.96, 13 | 0 |
| docs | Docs site | live | 116 / 120 (+4, noise 12) | 116 / 120 (+4, noise 12) | 0.40 | 1.61 (max 1.65) | 1.61, 0 | 0 |
| blog | Long blog post | live | 42 / 42 (+0, noise 5) | 42 / 42 (+0, noise 5) | 0.30 | 1.58 (max 1.60) | 1.58, 0 | 0 |
| search | Search results | live | 130 / 130 (+0, noise 49) | 196 / 174 (-22, noise 44) | 0.10 | 2.92 (max 3.01) | 5.96, 1 | 0 |
| video | Video page | live | 648 / 654 (+6, noise 90) | 1166 / 1184 (+18, noise 147) | 0.20 | 1.68 (max 1.71) | 1.68, 0 | 0 |
| mail | Web mail (public inbox) | live | 158 / 152 (-6, noise 41) | 1294 / 1286 (-8, noise 62) | 0.40 | 3.20 (max 4.24) | 3.20, 0 | 0 |
| chat | Chat app (web-public) | live | 288 / 258 (-30, noise 90) | 1670 / 1704 (+34, noise 83) | 0.50 | 2.48 (max 2.68) | 2.52, 0 | 0 |
| shopping | Shopping page | live | 482 / 512 (+30, noise 129) | 566 / 600 (+34, noise 140) | 0.70 | 3.19 (max 4.42) | 3.19, 0 | 0 |
| map | Map | live | 420 / 418 (-2, noise 56) | 470 / 476 (+6, noise 69) | 0.55 | 3.49 (max 3.74) | 3.49, 0 | 0 |
| spreadsheet | Spreadsheet app (public sheet) | live | 316 / 274 (-42, noise 69) | 326 / 306 (-20, noise 57) | 0.50 | 4.61 (max 4.62) | 6.17, 1 | 0 |
| forum | Forum thread | live | 496 / 508 (+12, noise 104) | 496 / 508 (+12, noise 104) | 0.70 | 2.34 (max 2.38) | 2.34, 0 | 0 |
| social | Social feed | live | 228 / 258 (+30, noise 376) | 442 / 524 (+82, noise 808) | 0.50 | 2.05 (max 2.60) | 2.05, 0 | 0 |
| qa | Q&A page | live | 156 / 146 (-10, noise 44) | 160 / 164 (+4, noise 25) | 0.40 | 3.65 (max 3.86) | 3.65, 0 | 0 |
| dashboard | Dashboard (public demo) | live | 160 / 160 (+0, noise 28) | 1620 / 1616 (-4, noise 36) | 0.50 | 4.44 (max 4.50) | 4.44, 0 | 0 |
| pdf | PDF | live | NaN / NaN (NaN, noise NaN) | NaN / NaN (NaN, noise NaN) | 0.45 | 2.76 (max 2.77) | 28.31, 0 | 0 |
| lesson | Book lesson (local stand-in) | local | 30 / 44 (+14, noise 7) | 30 / 44 (+14, noise 7) | 0.40 | 1.63 (max 1.64) | 1.63, 0 | 0 |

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
| lesson | local | 400 | 5.32 | 13.3 | 1.5 / 3 (+1.4, noise 0.5) |
| wikipedia | live | 400 | 3.43 | 8.57 | 49.7 / 49.1 (-0.6, noise 8.9) |

## Ink visible and scroll

Per load, the worst lag over notes whose anchor is in the first screen: when the note's ink was inserted into the layer, minus when its anchor element was inserted into the page (DESIGN 11). Medians over loads in ms (max in brackets). "After first paint" counts from the content's first paint, which the page reports through element timing (else the later of the insert and the first contentful paint, which is no later than the real paint); below zero, the ink was in the page before that paint, so both appear in the same frame. It must be within one frame (16.7 ms) in every case. "Seen" is what a reader sees: 0 when the ink was in the same frame as its content's first paint, else how much later. The first measure must be within 50 ms when the page painted that content soon enough to allow it ("content waits" is how long the page itself took to first paint the content after inserting it). "Next frame" is the same lag to the start of the first frame after the insert. Cold is a returning reader: a new browser on a profile where the viewer's registration for the host is already stored. Warm is the same browser after one discarded load. The timeline is the warm median, ms from navigation: last anchor inserted, first contentful paint, stub start, viewer start (after the storage read), the product's ink:first-ink mark.

| page | notes | cold | warm | cold, after first paint | warm, after first paint | seen, cold / warm | same frame, loads | content waits, cold / warm | warm, next frame | first screen drawn | warm timeline | ink script events during scroll |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | ---: |
| seed-lesson | 17 | 22 (22.5) | 20.4 (24) | 7.7 (8.5) | 7.2 (7.7) | 7.7 / 7.2 | 0 of 13 | 28.2 / 33.1 | 27.5 | 6 of 6 | 14.9, 48, 8.8, 17.1, 34.8 | 0 |
| seed-article | 19 | 22.1 (22.8) | 21.5 (22.1) | 7 (7.3) | 7 (7.4) | 7 / 7 | 0 of 13 | 14.8 / 14.4 | 28.6 | 4 of 4 | 15, 48, 9, 18.5, 35.9 | 0 |
| seed-wikipedia | 20 | none in first screen; all notes 168.2 | none in first screen; all notes 168 | NaN (NaN) | NaN (NaN) | NaN / NaN | 0 of 13 | NaN / NaN | NaN | 0 of 0 | 47, 114, 12.6, 33.7, 121.7 | 0 |
| seed-lazy | 20 | 24 (28.7) | 21.2 (22.3) | 8.8 (10.5) | 7.3 (7.7) | 8.8 / 7.3 | 0 of 13 | 15.4 / 13.9 | 29 | 5 of 5 | 818.7, 44, 8.8, 18.1, 34.9 | 0 |
| stress-wikipedia | 200 | 64.6 (99.3) | 79.4 (101.9) | -0.2 (32.1) | 15.3 (32.5) | 0 / 15.4 | 8 of 13 | 64.8 / 63.3 | 72.4 | 5 of 5 | 143.9, 122, 14, 45.4, 103.6 | see stress |

## First paint of content under ink

How long the extension held back the first paint of the content that has ink on it. Loads with the extension (no probe) and with no extension at all, interleaved, cold and warm as above. Per load: when the last first-screen anchor that element timing reports was first painted, ms from navigation; the same anchors in both arms. "Held back" is the median of the differences within pairs of loads taken back to back, one per arm, with the interquartile range of those differences as noise; this takes out drift of the machine over the run. An arm whose loads fall into groups more than a frame apart, each with at least a third of the loads and three, is compared group by group and the largest difference counts (src/judge.ts); every group is listed. "Insert to paint" is the longest wait of one of those anchors from its insert to its first paint, without / with the extension. Budget on the seeded pages: at most 16.7 ms (one frame). The stress page is reported.

| page | arm | without, ms (groups) | with, ms (groups) | held back, ms | noise, ms | compared | insert to paint, without / with | anchors timed |
| --- | --- | --- | --- | ---: | ---: | --- | --- | --- |
| seed-lesson | cold | 16.1 (5 loads) | 30.8 (5 loads) | 12.3 | 8.1 | pairs | 7.1 / 13.8 | 25 of 30 |
| seed-lesson | warm | 15.7 (8 loads) | 29.2 (8 loads) | 13.7 | 5.2 | pairs | 8.4 / 13.8 | 40 of 48 |
| seed-article | cold | 17.5 (5 loads) | 30.6 (5 loads) | 12.6 | 3 | pairs | 8.1 / 15.1 | 20 of 20 |
| seed-article | warm | 23.2 (8 loads) | 29.9 (8 loads) | 7.6 | 5.4 | pairs | 16.1 / 15.1 | 32 of 32 |
| seed-wikipedia | cold | NaN (0 loads) | NaN (0 loads) | NaN | NaN | medians | NaN / NaN | 0 of 0 |
| seed-wikipedia | warm | NaN (0 loads) | NaN (0 loads) | NaN | NaN | medians | NaN / NaN | 0 of 0 |
| seed-lazy | cold | 19.8 (5 loads) | 32.5 (5 loads) | 11.3 | 3.2 | pairs | 11.1 / 15.7 | 25 of 25 |
| seed-lazy | warm | 18.7 (8 loads) | 29.3 (8 loads) | 10 | 6.6 | pairs | 11.3 / 14.6 | 40 of 40 |
| stress-wikipedia | cold | 119.6 (5 loads) | 138.2 (5 loads) | 16.4 | 5.8 | pairs | 92.7 / 58.6 | 15 of 15 |
| stress-wikipedia | warm | 115.8 (8 loads) | 137.8 (8 loads) | 22 | 6.8 | pairs | 49.9 / 58.9 | 24 of 24 |

## Stress

200 notes on `fixture:wiki-mars-month/a.html`, 3 traced loads per arm: cold (a new browser on a stored profile) and warm (one browser, after one discarded load), each with and without the extension. A task counts against the budget when it is over 50 ms and would have been within it without its ink part (time inside ink calls, layout they forced included), or when the ink part alone is over 50 ms. The ink part of any one task must also be at most one frame (16.7 ms). A long task that ran ink script, in an arm where the page without the extension never had a long task, counts too.

Long tasks caused by ink: 0. Largest ink part of one task: 9.1 ms. Long tasks seen only with the extension in the traced loads: 0. Verdict: pass.

How often a load had a task over 50 ms, 20 loads per arm traced with tasks only, interleaved. The page runs its first update as one long task in some loads and as two shorter ones in others, so the rule asks whether loads with the extension have a long task more often than loads with a do-nothing extension, beyond chance (one-sided Fisher test, under 0.05), in a first measure and again in a second one. The page alone is counted beside them.

| arm | with the extension | page alone | control extension | chance, against alone / control | verdict |
| --- | ---: | ---: | ---: | --- | --- |
| cold | 0 of 20 | 4 of 20 | 1 of 20 | 1.000 / 1.000 | pass |
| warm | 4 of 20 | 6 of 20 | 6 of 20 | 0.863 / 0.863 | pass |

| arm | longest task, with / without the extension | tasks over 50 ms, with / without | longest task that ran ink script (its ink part) |
| --- | --- | --- | --- |
| cold | 49.3, 43.2, 38.9 / 42.4, 42.6, 43.5 ms | 0 / 0 | 41.3 ms (5.3 ms) |
| warm | 48.2, 47.5, 43.3 / 67.5, 68.6, 44.3 ms | 0 / 2 | 41 ms (3.9 ms) |

Longest main-thread task that ran ink script, over all loads: 41.3 ms, of which 5.3 ms was inside ink calls and the rest the page's own work. Tasks over 50 ms with ink script: 0. Ink script events during a scroll of the page: 0.

## Pen-down to first pixel

A pen stroke on `local:lesson.html`, a page with no ink. Time from the pen-down event to the call that paints the stroke's first pixel (the bench build's ink:pen-first-pixel measure); the pixel reaches the screen with the next frame. Cold: a fresh browser, the extension's background stopped, so the first pen-down wakes it, which then injects the viewer and the tools. Warm: the same browser, background running, a new load of the page. Later: the second and third strokes on the cold page. Medians in ms, interquartile range, max, loads; the first of each arm is discarded.

| stroke | median | IQR | max | n |
| --- | ---: | ---: | ---: | ---: |
| first, cold background | 32.3 | 5.4 | 35.7 | 10 |
| first, warm background | 29.2 | 1.3 | 29.8 | 10 |
| later strokes | 0.9 | 1 | 2.3 | 40 |
| injecting viewer and tools, cold | 20.9 | 3.6 | 22.8 | 10 |
| injecting viewer and tools, warm | 13.7 | 2.1 | 15.3 | 10 |

## Notes

- mdn: the stub was also injected into 3 frames in other processes; 7.25 ms over all renderer main threads
- news: the stub was also injected into 13 frames in other processes; 22.96 ms over all renderer main threads
- search: the stub was also injected into 1 frame in other processes; 5.96 ms over all renderer main threads
- spreadsheet: the stub was also injected into 1 frame in other processes; 6.17 ms over all renderer main threads
- seed-wikipedia: no note has its anchor in the first screen, so the budget has nothing to time (cold). Worst lag over all notes, drawn in idle time below the screen: 168.2 ms (median)
- seed-wikipedia: no note has its anchor in the first screen, so the budget has nothing to time (warm). Worst lag over all notes, drawn in idle time below the screen: 168 ms (median)
- stress-wikipedia: first paint of the content under ink held back 16.4 ms by the extension (cold, pairs, noise 5.8 ms); reported, not judged
- stress-wikipedia: first paint of the content under ink held back 22 ms by the extension (warm, pairs, noise 6.8 ms); reported, not judged
