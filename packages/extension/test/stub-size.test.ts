/**
 * CONTRACT 5: the stub is about 3 KB minified (3,015 B in Chrome). Fail over 3,072 B. The same holds for every
 * browser, Safari included: no build bundles the viewer or the tools into the stub.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { parse } from 'acorn';
import { simple } from 'acorn-walk';
import { describe, expect, test } from 'vitest';
import { VIEW_FILES } from '../src/background/register';
import { builds, files, pkg, read } from './builds';

const lazy = builds();

test('there are builds to check, Safari among them', () => {
  expect(lazy.length).toBeGreaterThan(0);
  expect(lazy.some((b) => b.target === 'safari')).toBe(true);
});

describe.each(lazy.map((b) => [b.name, b] as const))('%s stub', (_n, b) => {
  const code = read(b.dir, 'stub.js');

  test('is under 3 KB minified', () => {
    const size = Buffer.byteLength(code);
    console.log(`${b.name} stub: ${size} B minified, ${gzipSync(code).length} B gzip`);
    expect(size).toBeLessThanOrEqual(3072);
  });

  test('has no imports, loads nothing by address and asks the background for modules', () => {
    expect(code).not.toMatch(/(^|[;}\s])import\s*[{*\w]/);
    expect(code).not.toMatch(/\bimport\(/);
    expect(code).not.toMatch(/\brequire\(/);
    expect(code).not.toContain('getURL');
    expect(code).toContain('inject');
  });

  test('carries no viewer and no tools', () => {
    expect(code).not.toContain('Draw mode is on for this site');
    expect(code).not.toContain('Moved notes');
  });

  test('holds nothing of what ink on an app frame is on: that comes only to such a frame', () => {
    expect(code).not.toContain('frefs');
  });

  test('carries the inlined hash helper', () => {
    expect(code).toContain('2654435761');
    expect(code).toContain('idx:');
  });
});

describe.each(lazy.map((b) => [b.name, b] as const))('%s view path', (_n, b) => {
  const dir = join(b.dir, 'content');
  const loader = read(b.dir, 'content/loader.js');
  const tools = read(b.dir, 'content/tools.js');

  const brief = read(b.dir, 'content/brief.js');
  const reach = read(b.dir, 'content/reach.js');
  const cover = read(b.dir, 'content/cover.js');
  const live = read(b.dir, 'content/live.js');
  const box = read(b.dir, 'content/box.js');
  const refs = read(b.dir, 'content/refs.js');
  const fuzzy = read(b.dir, 'content/fuzzy.js');
  const inframe = read(b.dir, 'content/inframe.js');
  const framed = read(b.dir, 'content/framed.js');
  const watch = read(b.dir, 'content/watch.js');
  const frefs = read(b.dir, 'content/frefs.js');
  const bar = read(b.dir, 'content/bar.js');
  const off = read(b.dir, 'content/off.js');
  const share = read(b.dir, 'content/share.js');
  const later = Object.fromEntries(
    ['opts', 'eraser', 'pointer', 'md'].map((n) => [n, read(b.dir, `content/${n}.js`)]),
  );
  const front = read(b.dir, 'content/front.js');

  // Every build has the PDF chunk: Safari hands a PDF address to the bundled viewer too.
  const want = [
    'bar.js',
    'boot.js',
    'box.js',
    'brief.js',
    'cover.js',
    'eraser.js',
    'framed.js',
    'frefs.js',
    'front.js',
    'fuzzy.js',
    'inframe.js',
    'live.js',
    'loader.js',
    'md.js',
    'off.js',
    'opts.js',
    'pdf.js',
    'pointer.js',
    'reach.js',
    'refs.js',
    'share.js',
    'tools.js',
    'watch.js',
  ];

  test('the content folder holds plain scripts only: the first read, loader, tools, brief and PDF', () => {
    expect(readdirSync(dir).sort()).toEqual(want);
    for (const f of want) {
      // Plain scripts: they parse as scripts, so no import or export, and import no code.
      const ast = parse(read(dir, f), { ecmaVersion: 'latest', sourceType: 'script' });
      const found: string[] = [];
      simple(ast, {
        ImportExpression: () => found.push('import()'),
        MetaProperty: () => found.push('import.meta'),
      });
      expect(found).toEqual([]);
    }
  });

  test('no page script asks V8 to compile it whole as it loads', () => {
    // An eager compile of the viewer made the stress page's first update one long task far more
    // often (build/content.ts), so every page script is compiled the browser's usual way.
    for (const f of want) expect(read(dir, f)).not.toContain('allFunctionsCalledOnLoad');
    expect(read(dir, '../stub.js')).not.toContain('allFunctionsCalledOnLoad');
  });

  test('boot.js starts the first read on its own, needing nothing from the viewer', () => {
    const boot = read(dir, 'boot.js');
    expect(boot.startsWith('(()=>{"use strict";if((globalThis.__ink??={}).boot)return;')).toBe(true);
    expect(boot).not.toContain('globalThis.__ink.loader');
    expect(boot).toMatch(/storage\.local\.get\(/);
    // It holds the page's identity and the storage keys, nothing of the viewer. Measured at 7,105 B.
    expect(Buffer.byteLength(boot)).toBeLessThan(7_300);
  });

  test('every chunk the first pass waits for comes with the registered viewer, so it needs no trip to the background', () => {
    // The viewer asks for them together, and its first pass waits for the answer when a stored note
    // needs one (app/view.ts in pageink-core).
    const asks = [...loader.matchAll(/Promise\.all\(\[((?:globalThis\.__ink\.need\(`\w+`\),?)+)\]\)/g)].map(
      (m) => [...m[1]!.matchAll(/need\(`(\w+)`\)/g)].map((x) => x[1]),
    );
    const first = asks.find((a) => a.includes('refs'));
    expect(first).toBeDefined();
    for (const n of first!) expect(VIEW_FILES).toContain(`content/${n}.js`);
  });

  test('loader.js stores its exports and asks for the tools through the stub', () => {
    expect(loader.startsWith('(()=>{"use strict";if((globalThis.__ink??={}).loader)return;')).toBe(true);
    expect(loader).toContain('globalThis.__ink.loader={');
    expect(loader.match(/globalThis\.__ink\.need\(`tools`\)/g)).toHaveLength(1);
  });

  test('loader.js has no preload helper and runs no DOM call when it loads', () => {
    expect(loader).not.toMatch(/modulepreload|__vitePreload|relList/);
    // Everything that touches the page is inside a function. A top-level
    // statement that names the document would run on load.
    expect(loader.split('\n')[1]).not.toMatch(/^[^{]*\bdocument\b/);
  });

  test('the tools take shared code from the loader and nothing else', () => {
    expect(tools).toMatch(
      /^\(\(\)=>\{"use strict";if\(\(globalThis\.__ink\?\?=\{\}\)\.tools\)return;\nconst\{[^}]+\}=globalThis\.__ink\.loader;/,
    );
    expect(tools).toContain('globalThis.__ink.tools={');
    const sizes = (f: string) => {
      const c = read(dir, f);
      return `${Buffer.byteLength(c)} B minified, ${gzipSync(c).length} B gzip`;
    };
    const pdf = want.includes('pdf.js') ? `; pdf ${sizes('pdf.js')}` : '';
    console.log(
      `${b.name} loader ${sizes('loader.js')}; tools ${sizes('tools.js')}; brief ${sizes('brief.js')}${pdf}`,
    );
  });

  test('the bar asks for the reach chunk through the stub; the cover chunk needs nothing', () => {
    expect(bar.match(/globalThis\.__ink\.need\(`reach`\)/g)?.length).toBeGreaterThan(0);
    expect(reach.startsWith('(()=>{"use strict";if((globalThis.__ink??={}).reach)return;')).toBe(true);
    // The background runs the cover chunk in a page that may have no viewer.
    expect(cover).not.toContain('globalThis.__ink.loader');
    // No frame chunk of notes any more: a frame shows none.
    expect(loader).not.toContain('need(`frames`)');
  });

  test('the viewer asks for the live text chunk through the stub, and the chunk takes shared code from it', () => {
    expect(loader.match(/globalThis\.__ink\.need\(`live`\)/g)).toHaveLength(1);
    expect(live.startsWith('(()=>{"use strict";if((globalThis.__ink??={}).live)return;')).toBe(true);
    expect(live).toContain('globalThis.__ink.live={');
    expect(live).toMatch(/=globalThis\.__ink\.loader;/);
    // Numbers are masked only in the live text chunk.
    expect(live).toContain('minutes?');
    expect(loader).not.toContain('minutes?');
    expect(tools).not.toContain('minutes?');
  });

  test('the tools ask for the brief through the stub, and the brief takes shared code from both', () => {
    expect(tools.match(/globalThis\.__ink\.need\(`brief`\)/g)).toHaveLength(1);
    expect(loader).not.toContain('globalThis.__ink.need(`brief`)');
    expect(brief.startsWith('(()=>{"use strict";if((globalThis.__ink??={}).brief)return;')).toBe(true);
    expect(brief).toContain('globalThis.__ink.brief={');
    expect(brief).toMatch(/=globalThis\.__ink\.loader;/);
    expect(brief).toMatch(/=globalThis\.__ink\.tools;/);
    // The brief is not in the tools: its classifier rules and pictures are only in brief.js.
    expect(tools).not.toContain('cross:diagonals');
    expect(brief).toContain('cross:diagonals');
  });

  // CONTRACT 5. Measured at 114,181 B and 80,443 B. The tools grew by the stroke probe calls in capture.
  // The viewer grew by 9,013 B for docking: free space around margin notes, and the marker.
  // It grew to 114,861 B when a just written note learnt to move with its anchor before the first pass,
  // and to 115,865 B when addresses lost credentials by value (web tokens, random values under
  // secret names) and the signed link names. It grew by 1,092 B to 116,957 B when the docking read
  // learnt to skip content a closed section hides and to stop at the end of its slice, and the boot
  // read took every key the first load needs; the limit rose by the same. It is 117,092 B since the
  // viewer takes on a device id another tab stored first, 117,213 B since font sizes read CSS
  // zoom up the tree where the browser has no currentCSSZoom, and 117,217 B since the line at a
  // height is looked for across text order when the search lands half a line away. It grew by
  // 596 B to 117,813 B when a frame pass learnt to leave notes off the screen for idle time, so the
  // first paint waits only for the first screen, and to decide a first-screen note in that frame
  // when the page text builds in time; the limit rose by the same. It grew by 498 B to 118,311 B
  // when the placer learnt to keep where anchors lie across passes, so a pass over a long backlog
  // reads only the boxes its budget allows; the limit rose by the same. It is 118,403 B since a short
  // page's whole text is read before its first-screen notes are placed. It grew by 395 B to
  // 118,798 B when it started with V8's compile hint, read the page's colours in the first placement
  // until the page has painted, and checked a record without naming its fields unless one fails;
  // the limit rose by the same. It is 118,777 B since the compile hint was taken out again, and
  // 118,563 B since the layer host has no box and the top layer has a host for the highlighter.
  // The tools grew by 1,925 B, from 80,898 B to 82,823 B, for the bar: room at the end of the
  // page while the bar is shown at the bottom, a grip drag held inside the screen, and a second
  // column on screens too short for one. Their limit rose by the same. The viewer is 118,854 B
  // since the resolver ends at the block a margin note was described on, when that block is built
  // from smaller blocks that repeat. The tools are 84,997 B since text marks leave out a word the
  // stroke only touches at an end, a shape round the words of one table cell is anchored to
  // those words, and a refused picture of the page is asked for again. Both limits rose by the
  // growth. The viewer grew by 720 B to 119,574 B when the placer learnt to measure the ink of a
  // margin note where its box reaches content, and to leave a note alone in the layout it was
  // written in; the limit rose by the same. "Copy for agent" brought the ink brief: targets,
  // selectors, source hints, gestures, the labelled picture and its text. It is brief.js, which the
  // tools ask for the first time "Copy for agent" needs it, and the agent link once the tools are
  // in. Measured at 61,924 B. The tools grew by 2,423 B to 87,420 B for what has to stay with the
  // bar: the menu item, the clipboard write that starts inside the reader's tap (some browsers
  // allow a write only there), the request for the brief, and the agent chip, which only the agent
  // build shows. Their limit rose by the same. A note deleted while it waits in the tray now
  // leaves the tray at once: the viewer grew by 109 B to 119,683 B. Taking invisible characters out
  // of page text, naming elements only by known words, a search off screen with no cap on the
  // page's size, the repeating block round an arrow's end and the same:target+time rule grew the
  // brief by 2,746 B to 64,670 B. Both limits rose by the growth. Capping paths and leaving out
  // made up roles, summaries without selectors, and cutting a long brief in a fixed order that the
  // text names grew the brief by 1,890 B to 66,560 B. Its limit rose by the same. The tools grew
  // by 1,200 B to 88,620 B for a live stroke that stays under the pen on a pinch zoomed page: the
  // canvas is placed over the visual viewport and measured where it really is. Their limit rose by
  // the same. On that page the badge and the bar now stay on the screen at their own size and
  // notes pinned to fixed elements are drawn on them: the viewer grew by 1,046 B to 120,729 B, and
  // the tools by 192 B to 88,812 B for a grip drag that follows the pointer there. Both limits rose
  // by the growth. Letting go of a gesture, the fingers and the pan guard when the page is hidden
  // or put away grew the tools by 282 B to 89,094 B. Their limit rose by the same. On a touch
  // screen, draw mode left on at a site is offered on the bar instead of turned back on: the
  // viewer grew by 241 B to 120,970 B. Its limit rose by the same. Fingers that scroll once a
  // pen has been used, the pen kept in the settings, and the choice of who writes on the bar grew
  // the viewer by 471 B to 121,441 B and the tools by 1,660 B to 90,754 B. Both limits rose by
  // the growth. Draw left on coming back on a touch laptop used with a mouse, since only a finger
  // as the main pointer gets the offer, grew the viewer by 111 B to 121,552 B. Its limit rose by
  // the same. The tips about fingers kept for a reader who uses a finger or a pen grew the tools by
  // 85 B to 90,839 B. Their limit rose by the same. A live canvas that is placed again only when
  // the view moved, and keeps the full device pixel ratio at zoom 1, grew the tools by 88 B to
  // 90,927 B. Their limit rose by the same. A tip that lets the pen write through it grew the
  // tools by 20 B to 90,947 B. Their limit rose by the same. A phone or a tablet known by its
  // platform too, whatever pointer is attached, grew the viewer by 251 B to 121,803 B. Its limit
  // rose by the same. Tips that name no pen where none was used grew the viewer by 60 B to
  // 121,863 B and the tools by 78 B to 91,025 B. Both limits rose by the growth. The live canvas
  // placed again after the page changes the style or the class of <html> grew the tools by 202 B
  // to 91,227 B. Their limit rose by the same. The accessibility fixes (markers no longer faded,
  // forced colours on the bar, focus kept in the tray) took the viewer to 121,791 B and the tools
  // to 91,284 B. The limits did not change. Moved note markers that turn the selection colour
  // when pointed at or focused took the viewer to 121,823 B. The limit did not change. A finger
  // that writes with Draw on only where the reader chose "One finger writes", two choices in the
  // bar's menu, and nothing kept about a pen but a stylus touch took the viewer to 121,643 B and
  // the tools to 90,938 B. The limits did not change. Where fingers scroll, a Write with a finger
  // button in the tip took the tools to 91,249 B. The limit did not change. A Finger button on the
  // bar in its place, with the choice out of the menu, and the tip that says fingers scroll kept
  // up took the viewer to 121,656 B and the tools to 90,936 B. The limits did not change. The finger
  // as an icon after the pen tools took the viewer to 121,671 B and the tools to 91,186 B. The
  // limits did not change. Moved notes shown on a page that never goes quiet took the viewer to
  // 121,717 B. Notes written inside frames: the viewer lists in the top page's tray the frame notes
  // no frame shows, and a frame shows the notes the top page gives it, which took the viewer to
  // 121,815 B, the tools to 91,076 B and the brief to 66,504 B. Which frame shows a note, and
  // waking the frames, went to a chunk of their own, frames.js, which only a subframe with a viewer
  // and a top page with frame notes load: 2,485 B, with a limit a little above that. The other
  // limits did not change. Live text went to a chunk of its own, live.js, which the viewer loads
  // when notes are missing, when one sits on live text, or with the tools. To make room for the
  // few lines that load it, the viewer's listeners now go with an abort signal when it is
  // destroyed, which took the viewer to 121,766 B and the brief, which says when words are live,
  // to 66,576 B. live.js is 6,710 B, with a limit a little above it. The other limits did not change.
  // A note held on its element is scaled by the text size where its words start: live.js 6,659 B,
  // with its limit a little above (new and unreleased). The document text brought up to date block
  // by block after changes to content: live.js 8,140 B, with its limit set once more a little
  // above (new and unreleased). The line of a block at a height, which only writing reads, left the
  // code the viewer shares for the tools: the viewer 119,280 B, the tools 90,747 B. Those limits did
  // not change. The refs chunk's watch stopped with the viewer: the viewer 119,283 B. A drawn note
  // read whatever the pass's clock says: the viewer 119,278 B. A pointerout that ends no stroke and
  // a pen sample with no pressure that keeps the one before: the tools 90,731 B. The turn rules,
  // the frames' references, the pointer and wet ink, and the lasso that moves ink, joined and made
  // shorter: the viewer 121,704 B, the tools 90,601 B. The limits did not change.
  test('the viewer, the tools and the brief fit their budgets', () => {
    expect(Buffer.byteLength(loader)).toBeLessThan(121_969);
    expect(Buffer.byteLength(tools)).toBeLessThan(91_327);
    expect(Buffer.byteLength(brief)).toBeLessThan(66_666);
    expect(Buffer.byteLength(live)).toBeLessThan(8_206);
  });

  // One bar per page, and notes on embedded boxes. The box chunk ties ink over an ad, a video, a
  // frame, a canvas or a picture to that box and finds the box again without its content; it
  // comes with the live text chunk. Measured at 7,015 B. The bar chunk links the top page's one
  // bar to the frames, which show no controls of their own: 2,937 B. To make room in the viewer,
  // the viewer of a site where ink is off went to a chunk of its own: 780 B. The viewer is
  // 121,894 B, the tools 91,247 B, frames.js 2,688 B and live.js 6,768 B. Those limits did not
  // change. The stub can load the tools in the top frame when a pen writes in a frame; to make room
  // its message check and its frame path answer are shorter: 3,046 B, and 3,061 B in Safari. A
  // box that floats passed over for a note written in the page's flow, and a layer in a fixed box
  // of its own not counted for a box under it: box.js 7,076 B. A box that grew or shrank evenly in
  // another layout placing its note: 7,399 B. With those rules held only when the window has another
  // width: 7,478 B. The chunk is unreleased, so its limit was set to what it measures, plus about 10 B.
  // It shipped in 0.2.3 with that limit. A picture found as the page's only one at its address taken
  // wherever the page put it, with the scroll and rect helpers shared from the viewer: 7,477 B.
  test('the box, bar and off chunks fit their budgets', () => {
    expect(Buffer.byteLength(box)).toBeLessThan(7_488);
    expect(Buffer.byteLength(bar)).toBeLessThan(3_000);
    expect(Buffer.byteLength(off)).toBeLessThan(900);
    // The frames show no bar: the bar chunk carries none of the bar's words.
    expect(bar).not.toContain('Moved notes');
  });

  // Ink over frames is the page's: a frame hands each gesture to the top page, and keys pressed in
  // a frame reach the one bar, also in a frame the focus reached by Tab (reach.js, 1,786 B in
  // Chrome). A frame no extension gets into is covered, lightly with Draw off (cover.js, 1,483 B).
  // Each has a limit a little above. The frames chunk went: no frame shows notes. With notes over
  // ads held by the page round them and strokes kept across a frame's edge, the viewer is at
  // 121,290 B, the tools at 91,285 B, box.js at 7,092 B and bar.js at 2,949 B. No limit changed.
  // Strokes whole across an edge the first time, light covers that step aside after the pen and a
  // frame's transform: the stub at 3,054 B (3,058 B in Safari), the tools at 91,314 B, cover.js at
  // 1,594 B and bar.js at 2,994 B, with smaller code making room. No limit changed.
  // A stroke held until its lift and text selection stopped under a waiting pen: the stub at
  // 3,061 B (3,065 B in Safari) and bar.js at 2,998 B. An embed found through the background:
  // bar.js at 2,984 B. A cover that hears a pen go into its frame and stays up for it: cover.js at
  // 1,870 B, with its limit set once a little above.
  test('the reach and cover chunks fit their budgets', () => {
    expect(Buffer.byteLength(reach)).toBeLessThan(1_800);
    expect(Buffer.byteLength(cover)).toBeLessThan(1_880);
  });

  // Notes that are not on words keep references to the page's own elements round them. The viewer
  // places a note by them at once when its anchor is not found, and the refs chunk, which comes
  // with the live text chunk, writes them, tells the page's own content from content a script
  // builds late or keeps changing, and renews them after a load. Measured at 3,307 B, with a
  // limit a little above. To make room in the viewer, the plain scripts leave out the pure call
  // marks the minifier keeps, 16 B each: the viewer is at 121,088 B, the tools at 90,773 B,
  // box.js at 7,028 B and live.js at 6,688 B. No limit changed. References per axis from the flow
  // of the page: 4,696 B. Where the note sits in the flow of its column instead of votes: 3,893 B.
  // With an anchor outside its column placed by the references, a column found by any of its
  // texts, references renewed when strokes join a note, the element itself first in a row, and bars
  // and scrolling areas as flows of their own: 4,370 B. With the block before the column, kept for
  // content first in its column: 5,278 B. With a surface the host marked for ink taken as the
  // page's own with all in it: 6,453 B. What the parser puts in counted as the page's own, now that
  // the chunk can come while the page parses: 6,533 B. With its watch on the page stopped when
  // the viewer is destroyed: 6,592 B. With the parts of the layer that keep notes on fixed bars,
  // screen edges and sticky elements, and the tray step and box parts it took over from the viewer:
  // 10,209 B, the viewer at 119,325 B. With a screen edge that places its note in every pass and is
  // never gone, a stroke the bar's only when most of its ink is on it, and the part anchored as a bar
  // is: 10,571 B. With players that float, a stroke described again when most of it is off a box
  // that stays on the screen, and a banner sticky at the bottom: 12,749 B. With the tip rule
  // and Safari's PDF path joined: the viewer 119,154 B, the tools 90,778 B, the stub 3,015 B in
  // Chrome and 3,071 B in Safari. With a stroke across boxes that stay on the screen together given
  // to the one with the larger share: 13,318 B. With the live text chunk loaded at the start for a
  // note whose words say a time of day: the viewer 119,210 B. With a note saved before references
  // on a player while it floated given the references of new ink there: 13,909 B. With a note on a
  // floating player placed by the player and the screen read through the visual viewport: 14,335 B.
  // With a note on a bar hidden while a transform slides the bar off the screen: 14,466 B. With the
  // box beside a note not on words kept as a reference (k 6): 15,411 B. With words of content not
  // the page's own no longer placing a note in another layout: 15,550 B. With a note beside a box
  // not in its slot hidden, and such words not found placing it by its references: 15,670 B. With a note
  // beside a box not in its slot in another layout hidden there: 15,650 B. With a block found by
  // its steady words, a note on its own element placed by it, a box note waiting: 16,167 B. With a block's
  // width kept, an x over it at its width now: 16,261 B. Narrowed to a
  // player's or an ad's words, a box note hidden only when its path finds nothing: 16,414 B.
  // With the bars seen in this load kept for a stroke over one empty for a moment: 17,628 B.
  // Joined, with no box of ours and no app's frame in the page's flow taken for such a bar: 17,848 B.
  // With a sticky part that keeps only what is left of a top margin that passed through its block: 17,859 B.
  // With no references learned for a note while its live part is on its way: 17,871 B.
  // The chunk is new and unreleased, so its limit was set once more to what the finished mechanism
  // measures, plus a little.
  test('the viewer asks for the refs chunk through the stub, and it fits its budget', () => {
    expect(loader.match(/globalThis\.__ink\.need\(`refs`\)/g)).toHaveLength(1);
    expect(refs.startsWith('(()=>{"use strict";if((globalThis.__ink??={}).refs)return;')).toBe(true);
    expect(refs).toMatch(/=globalThis\.__ink\.loader;/);
    expect(Buffer.byteLength(refs)).toBeLessThan(17_885);
  });

  // The approximate search, which finds a note whose words changed, and the string matcher it
  // uses: most pages find every quote as it was written, so it left the viewer for a chunk that
  // comes with the live text chunk. Measured at 3,198 B, with a limit a little above. The viewer
  // went from 119,882 B to 117,309 B and live.js from 6,688 B to 6,492 B. No other limit changed.
  test('the viewer asks for the fuzzy chunk through the stub, and it fits its budget', () => {
    expect(loader.match(/globalThis\.__ink\.need\(`fuzzy`\)/g)).toHaveLength(1);
    expect(fuzzy.startsWith('(()=>{"use strict";if((globalThis.__ink??={}).fuzzy)return;')).toBe(true);
    expect(fuzzy).toMatch(/=globalThis\.__ink\.loader;/);
    expect(loader).not.toContain('lastRowMask');
    expect(Buffer.byteLength(fuzzy)).toBeLessThan(3_210);
  });

  // Notes over a frame whose document the top page can read follow the frame's words. New and
  // unreleased: the limit was set once to what the chunk measures (1,659 B), plus a little.
  test('the viewer asks for the inframe chunk through the stub, and it fits its budget', () => {
    expect(loader.match(/globalThis\.__ink\.need\(`inframe`\)/g)).toHaveLength(1);
    expect(inframe.startsWith('(()=>{"use strict";if((globalThis.__ink??={}).inframe)return;')).toBe(true);
    expect(Buffer.byteLength(inframe)).toBeLessThan(1_720);
  });

  // What the tools do now and then went to a chunk of its own, share.js: the page's picture, files,
  // the clipboard for chat and a note's thumbnail. The tools ask for it the first time one of these
  // is used, never for a stroke. Measured at 3,640 B in Chrome, with a limit a little above. It took
  // the tools from 90,802 B to 87,916 B. No other limit changed.
  test('the viewer asks for the framed chunk through the stub, and it and the watch script fit their budgets', () => {
    // Ink over a frame in the colours under it, and notes on a frame's content that follow its
    // scroll (pageink-core anchor/framed.ts). New and unreleased: the limits were set once to what
    // they measure, plus a little: framed.js 4,436 B, watch.js 1,768 B. The theme painted under a
    // stroke, which the watch script says too, took watch.js to 2,200 B; its limit was set once more.
    // The ink a frame draws on its own content (content/held.ts) took framed.js to 5,547 B and
    // watch.js to 3,376 B; both limits were set once more. One theme per note by vote took
    // framed.js to 5,842 B. Notes in an element of the frame that scrolls took framed.js to
    // 6,107 B and watch.js, which draws them in that element, to 5,419 B. The palettes of the
    // eight pen colours are made by a call, which a bundle keeps unless it is marked pure: unmarked,
    // watch.js carried them, 5,878 B; marked, 5,419 B. framed.js is 6,111 B with the new colours.
    // A note on an app frame placed by what it is on in the frame (FrameContent `p`, `n`; Held `i`,
    // `n`) took framed.js to 7,291 B (7,696 B with notes found while one is selected and ink the
    // page writes on such content kept on what the nearest note is on), and watch.js, which places the drawing of each note and asks
    // for content/frefs.js, to 6,850 B; both limits were set once more. Ink that passes under the
    // app's own bars (the bars read at the screen's edges, the box fixed to the screen they cut,
    // its scroll timelines, the z-index rule, notes on a bar) took watch.js to 10,038 B. The mark
    // of ours on the frame's ink boxes, and the gesture sent at the lift, took it to 10,224 B.
    // Sticky bars cut out before they stick (each bar's path by the scroll, the pairs of boxes
    // the scroll timeline moves, a read again when a class or a style changes) took it to 13,751 B.
    // Asking the frames what they show when a lasso move starts, so a note dropped on a frame's
    // content is tied to it, a part that keeps telling its frame about a note the lasso holds, and
    // no second theme for the swatches: framed.js 7,891 B. A note written before references laid on
    // a view once, as a step the bar undoes, and told to the frame with the scroll it was written
    // at: framed.js 8,524 B; the limit was set once more.
    expect(loader.match(/globalThis\.__ink\.need\(`framed`\)/g)).toHaveLength(1);
    expect(framed.startsWith('(()=>{"use strict";if((globalThis.__ink??={}).framed)return;')).toBe(true);
    expect(framed).toMatch(/=globalThis\.__ink\.loader;/);
    expect(Buffer.byteLength(framed)).toBeLessThan(8_530);
    // A plain script that needs nothing of PageInk in the frame it goes into. New and unreleased:
    // ink under the app's bars by the browser's own stacking first, with the cut as the second
    // way, took it to 15,595 B; its limit was set once more. The bars read only in an animation
    // frame, so a switch of the way is made with that frame's scroll: 15,607 B. A read already in a
    // frame made at once: 15,632 B; its limit was set once more. The
    // overlap read at the scroll now, a read after a note is placed, and a read at once after a
    // transition or animation: 15,590 B; its limit was set once more.
    expect(watch).not.toContain('globalThis.__ink.loader');
    expect(Buffer.byteLength(watch)).toBeLessThan(15_610);
  });

  test('what ink on an app frame is on comes in a script of its own, asked for only in such a frame', () => {
    // content/frefs.ts: the page's anchoring, in the frame. New and unreleased: its limit is what it
    // measures, plus a little: 42,512 B in Chrome and Safari. A view that cannot scroll as far as a
    // note written before references was is not taken for its view: 42,605 B in Chrome. With an
    // image's note left to the quick rung: 42,622 B. With a live note's
    // text read again when its words changed since: 42,726 B. Only the frame's viewer and the watch script ask for
    // it, by name; the stub never does.
    expect(frefs).not.toContain('globalThis.__ink.loader');
    expect(loader.match(/need\?\.\(`frefs`\)|need\?\.\("frefs"\)|need\?\.\('frefs'\)/g)?.length ?? 0).toBe(1);
    expect(watch).toMatch(/frefs/);
    expect(Buffer.byteLength(frefs)).toBeLessThan(42_750);
  });

  test('the viewer asks for the front chunk through the stub, and it fits its budget', () => {
    // The top page's layer kept over a modal dialog or a popover of the page, and put back when the
    // page removes it (src/content/front.ts). New and unreleased: measured at 1,406 B in Chrome.
    expect(loader.match(/globalThis\.__ink\.need\(`front`\)/g)).toHaveLength(1);
    expect(front).toMatch(/=globalThis\.__ink\.loader;/);
    expect(Buffer.byteLength(front)).toBeLessThan(1_430);
  });

  test('the tools ask for the share chunk on first use, and it fits its budget', () => {
    expect(tools.match(/globalThis\.__ink\.need\(`share`\)/g)).toHaveLength(1);
    expect(loader).not.toContain('need(`share`)');
    expect(share.startsWith('(()=>{"use strict";if((globalThis.__ink??={}).share)return;')).toBe(true);
    expect(Buffer.byteLength(share)).toBeLessThan(3_660);
  });

  // The options of a tool on the bar (opts.js), the eraser with the eraser that cuts (eraser.js)
  // and notes as Markdown (md.js): chunks the tools ask for on first use, never for a stroke with
  // the pen. Measured in Chrome at 5,262 B, 4,174 B and 1,096 B, each with a limit a little
  // above. The eraser and Markdown leaving the tools made room there for the options: the tools
  // 90,358 B, the viewer, with the new colours, 119,326 B. No other limit changed. The layer sets
  // its attributes through one helper: the viewer 118,593 B. The limit did not change. With ink on
  // the content of app frames joined: the viewer 121,113 B, the tools 90,301 B. With notes on
  // centred and right-set clocks joined: the viewer 121,266 B. The eraser that cuts on the circle,
  // swept between samples: eraser.js 5,407 B. The pointer's red dot and trail (pointer.js), which
  // the tools ask for the first time the pointer is used: 812 B. With them the tools 90,714 B and
  // the viewer 121,318 B. No other limit changed. The cut finding the segments a pass may reach by
  // a search along x, with the boxes tested before the exact cut: eraser.js 5,826 B.
  test('the tools ask for the options, the eraser, the pointer and Markdown on first use', () => {
    const limits: Record<string, number> = { opts: 5_290, eraser: 5_850, pointer: 830, md: 1_120 };
    for (const [n, code] of Object.entries(later)) {
      expect(tools.match(new RegExp(`globalThis\\.__ink\\.need\\(\`${n}\`\\)`, 'g')), n).toHaveLength(1);
      expect(loader, n).not.toContain(`need(\`${n}\`)`);
      expect(code.startsWith(`(()=>{"use strict";if((globalThis.__ink??={}).${n})return;`), n).toBe(true);
      expect(Buffer.byteLength(code), n).toBeLessThan(limits[n]!);
    }
  });
});

/**
 * The plain scripts copy each shared binding once when they load. A module that exported a
 * binding it later changes would leave the tools with the old value, so none may.
 */
test('no source module exports a binding that can change', () => {
  const bad: string[] = [];
  const walk = (d: string) => {
    for (const n of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, n.name);
      if (n.isDirectory()) walk(p);
      else if (/\.ts$/.test(n.name) && !/\.test\.ts$/.test(n.name)) {
        if (/^export\s+(let|var)\s/m.test(readFileSync(p, 'utf8'))) bad.push(p);
      }
    }
  };
  walk(join(pkg, 'src'));
  walk(join(pkg, '../core/src'));
  expect(bad).toEqual([]);
});

test('release builds leave out performance marks; the bench build keeps them', () => {
  for (const b of builds()) {
    for (const f of files(b.dir, ['.js']))
      expect(`${b.name}/${f}: ${/\.(mark|measure)\(/.test(read(b.dir, f))}`).toMatch(/false$/);
  }
  for (const b of builds(true)) expect(read(b.dir, 'content/loader.js'), b.name).toMatch(/\.mark\(/);
});
