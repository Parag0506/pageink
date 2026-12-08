# PageInk brand colours

| Use                                    | Hex       | RGB           |
| -------------------------------------- | --------- | ------------- |
| Ink: every line, the "@", the wordmark | `#2f241c` | 47, 36, 28    |
| Page: the sheet                        | `#f8efdc` | 248, 239, 220 |
| Fold: the underside of the corner      | `#e4cfa9` | 228, 207, 169 |
| Accent: the quill                      | `#c98c5e` | 201, 140, 94  |

The cream icons in `png/` sit on the page colour, `#f8efdc`. At 16 and 32 pixels use the
small mark (the sheet, the fold and the "@", heavier lines, no quill); from 48 up use the
full mark.

Files: `pageink-logo.svg` (mark and wordmark, letters as outlines), `pageink-mark.svg`,
`pageink-mark-small.svg`, `underline.svg`, and `png/pageink-mark-<size>-<transparent|cream>.png`
at 16, 32, 48, 128, 256, 512 and 1024. They are kept as files; see `README.md`.

## Ink colours

The colours of the ink itself, by the name a stroke stores. Each has a value for light pages and
one for dark pages. `packages/core/src/render/theme.ts` is the source, and its test checks every
rule below. The Safari app keeps the same table in `apple/Shared/InkThumb.swift`, and a test
compares the two.

| Name    | Colour  | Light     | Dark      |
| ------- | ------- | --------- | --------- |
| `ink-1` | Navy    | `#1f2a44` | `#e8ecf4` |
| `ink-2` | Red     | `#d03a2f` | `#ff8a7a` |
| `ink-3` | Blue    | `#1f5fd1` | `#7fb0ff` |
| `ink-4` | Green   | `#1d7a3a` | `#6fd38c` |
| `ink-5` | Purple  | `#6b3fb5` | `#c3a3ff` |
| `ink-6` | Orange  | `#a85400` | `#ffb454` |
| `ink-7` | Brown   | `#6e4a2e` | `#c49a78` |
| `ink-8` | Magenta | `#b0207a` | `#ff8fd0` |
| `hi-1`  | Yellow  | `#ffe14d` | `#8c7a00` |
| `hi-2`  | Green   | `#8fe3a1` | `#1f7a3c` |
| `hi-3`  | Pink    | `#ff9ecf` | `#8a2c5c` |
| `hi-4`  | Blue    | `#9fd3ff` | `#1f5a8a` |
| `hi-5`  | Orange  | `#ffc078` | `#8a4a00` |
| `hi-6`  | Purple  | `#d4b8ff` | `#5a3a8a` |

- The first four keep the values they shipped with.
- Every other ink colour reads at 4.5:1 on white (light) and on `#1e1e1e` (dark).
- Every other highlighter keeps black words at 4.5:1 under its multiply blend on a light page, and
  white words at 4.5:1 under its screen blend on a `#1e1e1e` page.
- No two colours of one family are closer than 0.08 apart in OKLab, in either theme. That is
  about four times the smallest difference people see between two flat colours side by side.
- There is no black or white ink: next to `ink-1`, which is near black on light pages and near
  white on dark ones, it would be hard to tell apart.
