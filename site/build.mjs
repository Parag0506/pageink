// Builds the project's web site as plain files. It uses no packages and has no web fonts. The
// pages load nothing from another server for an ordinary visitor. Their one script, ads.js, loads
// the Google Ads tag only for a visitor who came from one of our ads (see the policy, "This
// website and our ads").
//
// Usage: node site/build.mjs [out folder] [--privacy <file>] [--verification <file>] [--bing <file>]
//
// The out folder defaults to site/dist. Every page is an entry in PAGES below. The nav, the
// footer, sitemap.xml, the canonical tags, the share tags and the structured data all follow
// from that list. The privacy page is made from PRIVACY.md at build time, so the two cannot
// differ. The converter below knows only the Markdown that file uses. On anything else it stops
// the build and names the line, so nothing is ever printed wrong.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';

const here = import.meta.dirname;
const repo = resolve(here, '..');

/** The public address of the site, with its end slash. Canonical, sitemap and share addresses start here. */
const SITE = 'https://parag0506.github.io/pageink/';

/** The path part of SITE. A page that can be served at any depth, such as 404.html, links from here. */
const BASE = new URL(SITE).pathname;

/**
 * Store listings. Add one entry per store once the extension is published there, for example
 * { name: 'Chrome Web Store', url: 'https://...' }. While the list is empty the home page shows
 * no store links and says the extension is built from source.
 */
const STORES = [
  {
    key: 'apple',
    name: 'App Store, for Safari on iPad and Mac',
    short: 'App Store, iPad and Mac',
    url: 'https://apps.apple.com/app/id6837846057',
  },
  {
    key: 'chrome',
    name: 'Chrome Web Store',
    short: 'Chrome Web Store',
    url: 'https://chromewebstore.google.com/detail/pageink/okegfngejejaddeaobgpamojcdddlmgf',
  },
  {
    key: 'edge',
    name: 'Microsoft Edge Add-ons',
    short: 'Edge Add-ons',
    url: 'https://microsoftedge.microsoft.com/addons/detail/pageink/nocfjhikfelnnjakadlpchhppdihamdo',
  },
  {
    key: 'firefox',
    name: 'Firefox Add-ons',
    short: 'Firefox Add-ons',
    url: 'https://addons.mozilla.org/firefox/addon/pageink/',
  },
];

/** The stores in the order a page shows them: the one its readers most likely use first. */
const storesFor = (p) => {
  const first = STORES.filter((s) => s.key === p?.stores);
  return [...first, ...STORES.filter((s) => !first.includes(s))];
};

/** What is still on its way to a store, as one sentence. An empty string leaves it out. */
const IN_REVIEW = '';

/** The one-minute film of the product in use. An empty string leaves the link out. */
const FILM = 'https://www.youtube.com/watch?v=7c85j0Y0f2Q';

/** Pictures the pages use, copied into assets/ in the out folder. */
const ASSETS = [
  'brand/pageink-logo.svg',
  'brand/pageink-logo-dark.svg',
  'brand/pageink-mark-small.svg',
  'brand/png/pageink-mark-32-transparent.png',
  'brand/png/pageink-mark-512-cream.png',
  'docs/media/1-writing.webp',
  'docs/media/2-highlight.webp',
  'docs/media/3-reload.webp',
  'docs/media/og.png',
];

/** The logo search engines show for the site. It must be a square picture of at least 112 pixels. */
const LOGO = 'pageink-mark-512-cream.png';

/**
 * The short film on the home page. Its files are in site/media and are copied to media/ in the
 * out folder. They are served from the site itself, so watching it calls no other server.
 * `transcript` is every word the film speaks, the same words as the captions file.
 */
const DEMO = {
  dir: 'site/media',
  video: 'demo.mp4',
  poster: 'demo-poster.webp',
  captions: 'demo.en.vtt',
  width: 1920,
  height: 1080,
  duration: 'PT16S',
  uploadDate: '2026-11-29',
  transcript: (n) =>
    `Write on any web page with a pen, just like on paper. Close the tab, and open it again. Your notes are right where you left them. ${n}. Free and open source.`,
  credit: 'The article in the film is the Wikipedia page Photosynthesis, under CC BY-SA 4.0.',
};

/** The picture a link shows when it is shared. It is made from the logo and a real screenshot. */
const SHARE = {
  file: 'og.png',
  width: 1200,
  height: 630,
  alt: 'The logo, and handwriting on a web page article',
};

/**
 * What the Google Ads tag may reach, and nothing more. The policy lets the page run its own
 * script and the tag, and lets the tag send the store button click. An ordinary visitor's page
 * loads none of it, because ads.js loads the tag only for a visitor from an ad.
 */
const CSP = [
  "default-src 'none'",
  "script-src 'self' https://www.googletagmanager.com",
  'connect-src https://www.googletagmanager.com https://www.googleadservices.com https://www.google.com https://ad.doubleclick.net https://pagead2.googlesyndication.com',
  "img-src 'self' https://www.googletagmanager.com https://www.googleadservices.com https://www.google.com https://ad.doubleclick.net https://pagead2.googlesyndication.com",
  "media-src 'self'",
  "style-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

const esc = (s) =>
  String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** What the pages take from the rest of the repository, so nothing is written twice. */
function facts() {
  // The brand file is TypeScript. It is read as text so this script runs on every Node the
  // project supports without a flag.
  const brand = readFileSync(join(repo, 'packages/core/src/brand.ts'), 'utf8');
  const name = /export const NAME = '([^']+)'/.exec(brand)?.[1];
  if (!name) throw new Error('No NAME in packages/core/src/brand.ts');

  const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
  const repoUrl = String(pkg.repository?.url ?? '')
    .replace(/^git\+/, '')
    .replace(/\.git$/, '');
  if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(repoUrl))
    throw new Error('package.json has no GitHub repository address');

  // The project's copyright line heads NOTICE. LICENSE is the plain AGPL text.
  const head = new RegExp(`^${name}\\nCopyright \\(C\\) (.+)$`, 'm');
  const owner = head.exec(readFileSync(join(repo, 'NOTICE'), 'utf8'))?.[1];
  if (!owner) throw new Error('No copyright line at the top of NOTICE');

  // The version people install is the extension's.
  const version = JSON.parse(readFileSync(join(repo, 'packages/extension/package.json'), 'utf8')).version;
  if (!/^\d+\.\d+\.\d+$/.test(version ?? ''))
    throw new Error('No version in packages/extension/package.json');

  return { name: esc(name), plainName: name, repoUrl, version, copyright: `Copyright &copy; ${esc(owner)}` };
}

/** The width and height of a PNG or WebP picture, read from its first bytes. */
function imageSize(file) {
  const b = readFileSync(file);
  if (b.toString('latin1', 1, 4) === 'PNG') return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const chunk = b.toString('latin1', 12, 16);
    if (chunk === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
    if (chunk === 'VP8L') {
      const bits = b.readUInt32LE(21);
      return [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
    }
    if (chunk === 'VP8X') return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
  }
  throw new Error(`Cannot read the size of ${relative(repo, file)}`);
}

// ---- Markdown ----------------------------------------------------------------------------

/** Block starts the converter does not know. A line that matches one stops the build. */
const UNKNOWN_BLOCKS = [
  [/^\s*>/, 'a block quote'],
  [/^\s*(```|~~~)/, 'a code fence'],
  [/^(?:\s+\d+\.|\s*\d+\))\s/, 'a numbered list that does not start at the left with "1. "'],
  [/^\s*[*+]\s/, 'a list that does not start with "- "'],
  [/^\s*([-*_=])(\s*\1){2,}\s*$/, 'a rule or an underlined heading'],
  [/^\s*-\s*$/, 'an empty list item'],
  [/^\s*</, 'HTML'],
  [/^(?!#{1,6} +\S)#/, 'a heading that is not one to six "#", a space and text'],
];

/** Marks the converter does not know, looked for in the text left between the ones it does. */
const UNKNOWN_MARKS = [
  [/\*/, 'a "*" that is not part of **bold**'],
  [/[<>]/, 'HTML or an angle bracket'],
  [/\\/, 'a backslash'],
  [/\]/, 'a "]" with no link'],
  [/~~/, 'struck out text'],
  [/&#?\w+;/, 'an HTML entity'],
  [/(^|\W)_\S|\S_(\W|$)/, 'emphasis with "_"'],
  [/\bhttp:\/\/|\bwww\./, 'a bare address that is not https'],
];

/**
 * Turns Markdown into HTML. It knows headings, paragraphs, lists, tables, links, bare
 * https addresses, **bold** and `code`, which is what PRIVACY.md uses. Guides can also use
 * ordered lists. `link` turns the target of a link into an address: a file in the repository,
 * or a page of this site written as "/" (home) or "/name/".
 */
function markdown(text, file, link, { orderedLists = false } = {}) {
  const fail = (line, what) => {
    throw new Error(`${file}:${line}: ${what}. The site's Markdown converter does not know it.`);
  };

  const lines = text.replace(/\r\n/g, '\n').split('\n');
  lines.forEach((l, i) => {
    if (/\s{2,}$/.test(l) && l.trim()) fail(i + 1, 'a line break made with trailing spaces');
    for (const [re, what] of UNKNOWN_BLOCKS) if (re.test(l)) fail(i + 1, what);
  });
  const at = (i) => (lines[i] ?? '').trimEnd();
  const marker = /^(?:(\d+)\.|-) /;

  const counts = new Map();
  const ids = new Set();
  const fragments = [];

  /** Inline marks. `line` is the line `src` starts on; a paragraph keeps its line ends. */
  function inline(src, line, inside = {}) {
    let out = '';
    let text = '';
    let textLine = line;
    const lineOf = (i) => line + src.slice(0, i).split('\n').length - 1;
    const flush = () => {
      for (const [re, what] of UNKNOWN_MARKS) if (re.test(text)) fail(textLine, what);
      out += esc(text);
      text = '';
    };

    let i = 0;
    while (i < src.length) {
      const ln = lineOf(i);
      if (src[i] === '`') {
        const end = src.indexOf('`', i + 1);
        if (src[i + 1] === '`' || end < 0) fail(ln, 'code that is not one pair of "`"');
        flush();
        out += `<code>${esc(src.slice(i + 1, end))}</code>`;
        i = end + 1;
      } else if (src.startsWith('**', i)) {
        const end = closing(src, i + 2);
        const body = end < 0 ? '' : src.slice(i + 2, end);
        if (inside.bold || !body || body !== body.trim() || body.startsWith('*') || src[end + 2] === '*')
          fail(ln, 'bold that is not a plain **pair**');
        flush();
        out += `<strong>${inline(body, ln, { ...inside, bold: true })}</strong>`;
        i = end + 2;
      } else if (src[i] === '[') {
        const m = /^\[([^[\]]+)\]\(([^()\s]+)\)/.exec(src.slice(i));
        if (!m || inside.link || text.endsWith('!')) fail(ln, 'a "[" that is not a plain [link](target)');
        flush();
        out += `<a href="${esc(target(m[2], ln))}">${inline(m[1], ln, { ...inside, link: true })}</a>`;
        i += m[0].length;
      } else if (src.startsWith('https://', i) && !/[\w/]$/.test(text) && !inside.link) {
        const url = bare(src.slice(i));
        flush();
        out += `<a href="${esc(url)}">${esc(url)}</a>`;
        i += url.length;
      } else {
        if (!text) textLine = ln;
        text += src[i];
        i++;
      }
    }
    flush();
    return out;
  }

  /** Where the next "**" is, skipping code. */
  function closing(src, from) {
    for (let i = from; i < src.length; i++) {
      if (src[i] === '`') {
        const end = src.indexOf('`', i + 1);
        if (end < 0) return -1;
        i = end;
      } else if (src.startsWith('**', i)) return i;
    }
    return -1;
  }

  /** A bare address, without the punctuation of the sentence around it. */
  function bare(rest) {
    let url = /^[^\s<>"`]+/.exec(rest)[0];
    for (;;) {
      const open = url.split('(').length;
      const shut = url.split(')').length;
      if (/[?!.,:;'*_~]$/.test(url) || (url.endsWith(')') && shut > open)) url = url.slice(0, -1);
      else return url;
    }
  }

  function target(to, line) {
    if (/^https:\/\//.test(to)) return to;
    if (to.startsWith('#')) {
      fragments.push([to.slice(1), line]);
      return to;
    }
    if (/^\/([\w-]+\/)*$/.test(to)) return link(to, line, fail);
    if (/^[\w.-]+(\/[\w.-]+)*(#[\w-]+)?$/.test(to) && !to.split('/').includes('..'))
      return link(to, line, fail);
    return fail(line, `a link to "${to}"`);
  }

  /** The id GitHub gives a heading, so links to a part of the page work the same here. */
  function idFor(src) {
    const base = src
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .toLowerCase()
      .replace(/[^\w\- ]/g, '')
      .replace(/ /g, '-');
    const seen = counts.get(base) ?? 0;
    counts.set(base, seen + 1);
    const id = seen ? `${base}-${seen}` : base;
    ids.add(id);
    return id;
  }

  /** A list or a table ends at a blank line or a heading. Text right under it would join it. */
  const ended = (i, what) => {
    if (at(i) && !/^#{1,6} /.test(at(i))) fail(i + 1, `a line right under ${what} that is not part of it`);
  };
  const cells = (i) => {
    const l = at(i);
    if (!l.endsWith('|') || l.length < 2) fail(i + 1, 'a table row that does not end with "|"');
    return l
      .slice(1, -1)
      .split('|')
      .map((c) => c.trim());
  };

  const out = [];
  let h1 = 0;
  let i = 0;
  while (i < lines.length) {
    const l = at(i);
    const heading = /^(#{1,6}) +(\S.*)$/.exec(l);
    if (!l) {
      i++;
    } else if (heading) {
      const level = heading[1].length;
      if (heading[2].endsWith('#')) fail(i + 1, 'a heading closed with "#"');
      if (level === 1) h1++;
      out.push(`<h${level} id="${esc(idFor(heading[2]))}">${inline(heading[2], i + 1)}</h${level}>`);
      i++;
    } else if (l.startsWith('|')) {
      const head = cells(i);
      if (!/^\|(\s*-{3,}\s*\|)+$/.test(at(i + 1)) || cells(i + 1).length !== head.length)
        fail(i + 2, 'a table without a plain "| --- |" line under its first row');
      const labels = head.map((c) => inline(c, i + 1));
      const rows = [];
      for (i += 2; at(i).startsWith('|'); i++) {
        const row = cells(i);
        if (row.length !== head.length) fail(i + 1, 'a table row with the wrong number of cells');
        const tds = row.map((c, k) => {
          const label = esc(labels[k].replace(/<[^>]+>/g, ''));
          return `<td data-label="${label}">${inline(c, i + 1)}</td>`;
        });
        rows.push(`<tr>${tds.join('')}</tr>`);
      }
      ended(i, 'a table');
      const ths = labels.map((c) => `<th scope="col">${c}</th>`).join('');
      out.push(`<table>\n<thead><tr>${ths}</tr></thead>\n<tbody>\n${rows.join('\n')}\n</tbody>\n</table>`);
    } else if (marker.test(l)) {
      const items = [];
      const ordered = /^\d/.test(l);
      if (ordered && !orderedLists) fail(i + 1, 'a numbered list');
      for (let m = marker.exec(at(i)); m; m = marker.exec(at(i))) {
        if (Boolean(m[1]) !== ordered) break;
        if (ordered && m[1] !== String(items.length + 1))
          fail(i + 1, 'a numbered list that does not count up from 1');
        const first = i;
        const item = [at(i).slice(m[0].length).trim()];
        for (i++; /^ {2}\S/.test(at(i)); i++) {
          if (/^ {2}-\s/.test(at(i))) fail(i + 1, 'a list inside a list');
          item.push(at(i).slice(2));
        }
        items.push(`<li>${inline(item.join('\n'), first + 1)}</li>`);
      }
      // A blank line between items makes a different kind of list.
      let next = i;
      while (next < lines.length && !at(next)) next++;
      if (next > i && marker.test(at(next))) fail(next + 1, 'a list with blank lines between its items');
      ended(i, 'a list');
      const tag = ordered ? 'ol' : 'ul';
      out.push(`<${tag}>\n${items.join('\n')}\n</${tag}>`);
    } else {
      const first = i;
      const para = [];
      while (at(i) && !/^#{1,6} /.test(at(i)) && !marker.test(at(i))) {
        if (/^\s/.test(at(i))) fail(i + 1, 'an indented line');
        if (at(i).startsWith('|')) fail(i + 1, 'a table with no blank line before it');
        para.push(at(i));
        i++;
      }
      if (!para.length) fail(i + 1, 'a line that fits no block');
      out.push(`<p>${inline(para.join('\n'), first + 1)}</p>`);
    }
  }

  if (h1 !== 1) fail(1, `${h1} first-level headings where the page needs exactly one`);
  for (const [id, line] of fragments)
    if (!ids.has(id)) fail(line, `a link to "#${id}", which no heading has`);
  return out.join('\n');
}

// ---- Pages -------------------------------------------------------------------------------

/**
 * Every page of the site, in the order of the nav. To add a page, add an entry here. The nav,
 * the footer, sitemap.xml, the canonical tag, the share tags and the structured data follow.
 * `n` is the product name as plain text.
 *
 * path         Where the page lives under SITE: '' for home, 'name/' for a page (written to
 *              name/index.html), or a file name such as '404.html'.
 * name         A few words for the nav, the footer and the breadcrumb.
 * nav          true lists the page in the top nav and the footer.
 * title        The <title>, and the title a shared link shows.
 * description  The meta description, and the text a shared link shows. Aim for 120 to 160 characters.
 * h1           The page's one main heading, as plain text. An HTML body must hold exactly one <h1>
 *              with these words. A Markdown body takes it from the file's one "# " line instead.
 * body         { md: 'FILE.md' }: a Markdown file in the repository, made into HTML by markdown()
 *              above. Links in it may go to files in the repository or to pages here ("/privacy/").
 *              Or { html: (f, page, href) => '...' }: HTML written here. `href('privacy/')` gives
 *              the address of another page from this one.
 * lastmod      'YYYY-MM-DD', the day the content, links or structured data last changed. A Markdown body
 *              may leave it out and hold a line such as "Last updated: 21 November 2026." instead.
 * index        false keeps the page out of search: a noindex tag, no canonical, not in the sitemap.
 * jsonld       (f, page) => [objects] for the page's structured data. Without it, an indexed page
 *              that is not home gets a WebPage and a BreadcrumbList. Guides also get FAQ data,
 *              and articles get a TechArticle.
 * guide        The link text for this guide on the home page and in related-guide lists.
 * related      Three to five paths of guides that help readers take the next step.
 * group        'compare' lists a guide under "Compared with other tools" on the home page.
 *              'compare-index' is the comparison table. 'faq' is the questions page.
 * applies      true ends a page that is not a guide with the line "Applies to <name> <version>.
 *              Last checked <lastmod>." The version is the extension's.
 * stores       Which store the page lists first: 'apple', 'chrome', 'edge' or 'firefox'. Every
 *              indexed page that is not home shows all four stores just under its first paragraph,
 *              and again at the end of a guide.
 * figures      [{ src, alt, caption, before }]: real screenshots for a Markdown body, which has no
 *              pictures of its own. Each goes just before the heading whose id is `before`. `src`
 *              must be in ASSETS. Its width and height are read from the file.
 */
const PAGES = (n) => [
  {
    path: '',
    name: 'Home',
    nav: true,
    title: `${n}: write and draw on web pages`,
    description: `${n} is a free, open source browser extension for handwriting and highlights. Use Safari on iPad or Mac, or get it for Chrome, Edge or Firefox.`,
    h1: `${n} lets you write, draw and highlight on web pages`,
    body: { html: home },
    lastmod: '2026-12-31',
    applies: true,
    jsonld: homeData,
    stores: 'apple',
  },
  {
    path: 'faq/',
    name: 'Questions',
    nav: true,
    group: 'faq',
    title: `${n} FAQ: setup, PDFs and saved notes`,
    description: `Find out how to set up ${n}, use Apple Pencil in Safari, mark up PDFs and keep your notes after a reload. Includes browser and device requirements.`,
    body: { md: 'site/pages/faq.md' },
    lastmod: '2026-12-31',
    guide: `${n} setup, PDFs and saved notes`,
    related: [
      'apple-pencil-safari/',
      'draw-on-web-pages/',
      'write-on-pdf-in-browser/',
      'no-account-web-annotation/',
    ],
    stores: 'apple',
  },
  {
    path: 'compare/',
    name: 'Compare',
    nav: true,
    group: 'compare-index',
    title: `Compare ${n} with web annotation tools`,
    description: `Compare ${n} with tools for web highlights, live page drawing and PDF markup. See which ones need an account and where they keep notes.`,
    body: { md: 'site/pages/compare.md' },
    lastmod: '2026-12-31',
    guide: 'Compare tools for drawing and highlighting web pages',
    related: [
      'draw-on-web-pages/',
      'highlight-web-pages/',
      'screenshot-vs-live-page/',
      'no-account-web-annotation/',
    ],
    stores: 'chrome',
  },
  {
    path: 'write-on-web-pages/',
    name: 'Write on any web page',
    title: 'How to write by hand on web pages',
    description: `Write on websites with a pen, mouse or finger. Set up ${n} in Safari, Chrome, Edge or Firefox and get your handwriting back when you reopen a page.`,
    body: { md: 'site/pages/write-on-web-pages.md' },
    lastmod: '2026-12-31',
    guide: 'Write by hand on web pages',
    related: [
      'apple-pencil-safari/',
      'draw-on-web-pages-firefox/',
      'highlight-web-pages/',
      'no-account-web-annotation/',
    ],
    stores: 'chrome',
    figures: [
      {
        src: 'docs/media/1-writing.webp',
        alt: 'A pen underlining words on an article in the browser, with a circle drawn around a fact in the side box',
        caption: 'Writing on the live page with a pen. The article is a demo page.',
        before: 'how-do-i-write-on-a-web-page-in-chrome-or-edge',
      },
    ],
  },
  {
    path: 'draw-on-web-pages/',
    name: 'Draw on a web page',
    title: 'How to draw on web pages with a mouse, pen or finger',
    description: `Draw on a website with a mouse, pen or finger. Follow the steps for ${n}, see how drawings stay after a reload, and save an image when you need a copy.`,
    body: { md: 'site/pages/draw-on-web-pages.md' },
    lastmod: '2026-12-31',
    guide: 'Draw on web pages with a mouse, pen or finger',
    related: [
      'draw-on-web-pages-chrome/',
      'draw-on-web-pages-firefox/',
      'edge-web-notes-alternative/',
      'highlight-web-pages/',
      'notes-stay-after-reload/',
    ],
    stores: 'chrome',
    figures: [
      {
        src: 'docs/media/3-reload.webp',
        alt: 'A demo article after a reload, with its ink back on the same words: an underline, two circles, a star in the margin and a highlight',
        caption: 'Drawings and notes back on the same words after a reload. The article is a demo page.',
        before: 'does-the-drawing-move-when-i-scroll-or-resize-the-window',
      },
    ],
  },
  {
    path: 'draw-on-web-pages-chrome/',
    name: 'Draw on web pages in Chrome',
    title: 'How to draw on web pages in Chrome',
    description: `Draw on Chrome web pages with a mouse, pen or touch screen. Set up ${n}, switch between drawing and scrolling, and keep your marks after a reload.`,
    body: { md: 'site/pages/draw-on-web-pages-chrome.md' },
    lastmod: '2026-12-31',
    guide: 'Draw on web pages in Chrome',
    related: [
      'draw-on-web-pages/',
      'pen-on-windows-chromebook/',
      'highlight-web-pages/',
      'write-on-pdf-in-browser/',
    ],
    stores: 'chrome',
  },
  {
    path: 'draw-on-web-pages-firefox/',
    name: 'Draw and write on web pages in Firefox',
    title: 'How to draw and write on web pages in Firefox',
    description: `Draw on Firefox web pages on a computer or Android. Use ${n} with a mouse, pen or finger, and learn how to save notes and open PDFs.`,
    body: { md: 'site/pages/draw-on-web-pages-firefox.md' },
    lastmod: '2026-12-31',
    guide: 'Draw and write on web pages in Firefox',
    related: [
      'write-on-web-pages/',
      'highlight-web-pages/',
      'write-on-pdf-in-browser/',
      'notes-stay-after-reload/',
    ],
    stores: 'firefox',
  },
  {
    path: 'highlight-web-pages/',
    name: 'Highlight web pages',
    title: 'How to highlight text on a website and keep it',
    description: `Highlight text on a website with ${n}. Mark words or a passage by hand, keep highlights after a reload, and find them if the site changes.`,
    body: { md: 'site/pages/highlight-web-pages.md' },
    lastmod: '2026-12-31',
    guide: 'Highlight text on websites and keep it',
    related: [
      'draw-on-web-pages/',
      'notes-stay-after-reload/',
      'write-on-pdf-in-browser/',
      'annotate-web-pages-ipad/',
    ],
    stores: 'chrome',
    figures: [
      {
        src: 'docs/media/2-highlight.webp',
        alt: 'An article with a yellow highlight on one sentence, an underline, two circled facts and a star in the margin',
        caption: 'A highlight, an underline and circles on an article. The article is a demo page.',
        before: 'which-way-should-i-highlight',
      },
    ],
  },
  {
    path: 'apple-pencil-safari/',
    name: 'Apple Pencil in Safari',
    title: 'How to write on Safari web pages with Apple Pencil',
    description: `Set up ${n} in Safari on iPad, then write on websites with Apple Pencil. A finger still scrolls, and your handwritten notes come back when you reload.`,
    body: { md: 'site/pages/apple-pencil-safari.md' },
    lastmod: '2026-12-31',
    guide: 'Write on Safari web pages with Apple Pencil',
    related: [
      'annotate-web-pages-ipad/',
      'write-on-web-pages/',
      'highlight-web-pages/',
      'write-on-pdf-in-browser/',
    ],
    stores: 'apple',
  },
  {
    path: 'annotate-web-pages-ipad/',
    name: 'Annotate web pages on iPad',
    title: 'How to annotate a web page on iPad with Apple Pencil',
    description: `Underline, highlight and write notes on any web page in Safari on iPad. ${n} is a free, open source app, and your notes stay on the page after a reload.`,
    body: { md: 'site/pages/annotate-web-pages-ipad.md' },
    lastmod: '2026-12-31',
    guide: 'Annotate web pages on iPad',
    related: ['apple-pencil-safari/', 'highlight-web-pages/', 'write-on-pdf-in-browser/'],
    stores: 'apple',
  },
  {
    path: 'write-on-pdf-in-browser/',
    name: 'Write on a PDF',
    title: 'Write on a PDF in your browser: Chrome, Edge, Safari',
    description: `Write, draw and highlight on a PDF in Chrome, Edge, Safari or Firefox. ${n} is a free, open source extension, and notes stay on the PDF after a reload.`,
    body: { md: 'site/pages/write-on-pdf-in-browser.md' },
    lastmod: '2026-12-31',
    guide: 'Write on a PDF in the browser',
    related: [
      'highlight-web-pages/',
      'draw-on-web-pages-firefox/',
      'annotate-web-pages-ipad/',
      'notes-stay-after-reload/',
    ],
    stores: 'chrome',
  },
  {
    path: 'pen-on-windows-chromebook/',
    name: 'Pen on Windows or Chromebook',
    title: 'Write on web pages with a pen on Windows or Chromebook',
    description: `Write on websites with a Surface pen or a Chromebook stylus in Edge or Chrome. ${n} is free and open source, and your notes stay after a reload.`,
    body: { md: 'site/pages/pen-on-windows-chromebook.md' },
    lastmod: '2026-12-31',
    guide: 'Write on web pages with a pen on Windows or Chromebook',
    related: [
      'draw-on-web-pages-chrome/',
      'edge-web-notes-alternative/',
      'write-on-web-pages/',
      'highlight-web-pages/',
    ],
    stores: 'edge',
  },
  {
    path: 'notes-stay-after-reload/',
    name: 'Notes after a reload',
    title: 'How handwritten notes on web pages stay after a reload',
    description: `See how ${n} puts notes back on the same words after a reload or resize. Find notes when a passage is gone, and see where placement can fail.`,
    body: { md: 'site/pages/notes-stay-after-reload.md' },
    lastmod: '2026-12-31',
    guide: 'Keep handwritten notes after a reload',
    related: [
      'write-on-web-pages/',
      'draw-on-web-pages/',
      'highlight-web-pages/',
      'no-account-web-annotation/',
    ],
    stores: 'chrome',
    figures: [
      {
        src: 'docs/media/3-reload.webp',
        alt: 'A demo article after a reload, with its ink back on the same words: an underline, two circles, a star in the margin and a highlight',
        caption:
          'After a reload, the ink is back on the words it was written on. The article is a demo page.',
        before: 'why-do-drawings-on-a-web-page-disappear-when-i-refresh',
      },
    ],
  },
  {
    path: 'edge-web-notes-alternative/',
    name: 'Draw on web pages in Edge',
    title: 'How to draw and highlight in Edge with a pen',
    description: `Draw on web pages in Edge with a pen, mouse or finger. Use ${n} to make new notes after Web Notes, highlight words and keep the marks after a reload.`,
    body: { md: 'site/pages/edge-web-notes-alternative.md' },
    lastmod: '2026-12-31',
    guide: 'Draw and highlight on web pages in Edge with a pen',
    related: [
      'pen-on-windows-chromebook/',
      'highlight-web-pages/',
      'draw-on-web-pages/',
      'write-on-pdf-in-browser/',
    ],
    stores: 'edge',
  },
  {
    path: 'draw-for-coding-agents/',
    name: 'Draw for your coding agent',
    title: 'How to draw changes on a web page for a coding agent',
    description: `Draw a change on your own web page. The local ${n} tool passes your marks and the page elements they point at to a coding agent.`,
    body: { md: 'site/pages/draw-for-coding-agents.md' },
    lastmod: '2026-12-31',
    guide: 'Sketch changes on a web page for a coding agent',
    related: ['draw-on-web-pages/', 'screenshot-vs-live-page/', 'notes-stay-after-reload/'],
    stores: 'chrome',
  },
  {
    path: 'screenshot-vs-live-page/',
    name: 'Screenshot or live page',
    group: 'compare',
    title: 'Mark up a screenshot, or write on the live web page?',
    description: `A marked up screenshot is one picture. ${n}, free and open source, writes on the live page, so links still work and notes stay after a reload.`,
    body: { md: 'site/pages/screenshot-vs-live-page.md' },
    lastmod: '2026-12-31',
    guide: 'A marked up screenshot or notes on the live page',
    related: ['draw-on-web-pages/', 'write-on-web-pages/', 'safari-markup-vs-pageink/'],
    stores: 'chrome',
  },
  {
    path: 'safari-markup-vs-pageink/',
    name: 'Safari Markup compared',
    title: `Safari Markup vs ${n}: annotate web pages on iPad`,
    description: `Compare Safari Markup for saving an annotated PDF with ${n} for keeping Apple Pencil notes on the live web page. Includes setup and limits on iPad.`,
    body: { md: 'site/pages/safari-markup-vs-pageink.md' },
    lastmod: '2026-12-31',
    group: 'compare',
    guide: `Safari Markup vs ${n} for iPad annotation`,
    related: ['apple-pencil-safari/', 'annotate-web-pages-ipad/', 'write-on-pdf-in-browser/'],
    stores: 'apple',
  },
  {
    path: 'page-marker-vs-pageink/',
    name: 'Page Marker compared',
    group: 'compare',
    title: `Page Marker vs ${n} for drawing on web pages`,
    description: `Compare Page Marker and ${n} for drawing on the web. See how each saves drawings, and how ${n} brings your ink back when you reopen a page.`,
    body: { md: 'site/pages/page-marker-vs-pageink.md' },
    lastmod: '2026-12-31',
    guide: `Page Marker vs ${n} for drawing on web pages`,
    related: [
      'compare/',
      'draw-on-web-pages-chrome/',
      'edge-web-notes-alternative/',
      'screenshot-vs-live-page/',
    ],
    stores: 'chrome',
  },
  {
    path: 'web-highlights-vs-pageink/',
    name: 'Web Highlights compared',
    group: 'compare',
    title: `Web Highlights vs ${n}: web page highlighters compared`,
    description: `Web Highlights keeps text highlights and tags. ${n}, free and open source, adds handwriting with a pen, and notes stay after a reload. Which to pick.`,
    body: { md: 'site/pages/web-highlights-vs-pageink.md' },
    lastmod: '2026-12-31',
    guide: `Web Highlights vs ${n} for website highlights`,
    related: [
      'highlight-web-pages/',
      'weava-vs-pageink/',
      'readwise-reader-vs-pageink/',
      'no-account-web-annotation/',
    ],
    stores: 'chrome',
  },
  {
    path: 'weava-vs-pageink/',
    name: 'Weava compared',
    group: 'compare',
    title: `Weava vs ${n}: web and PDF highlighting compared`,
    description: `Weava keeps highlights in folders in its cloud. ${n}, free and open source, writes by hand on the live page, and notes stay after a reload.`,
    body: { md: 'site/pages/weava-vs-pageink.md' },
    lastmod: '2026-12-31',
    guide: `Weava vs ${n} for web and PDF highlights`,
    related: ['highlight-web-pages/', 'write-on-pdf-in-browser/', 'web-highlights-vs-pageink/'],
    stores: 'chrome',
  },
  {
    path: 'readwise-reader-vs-pageink/',
    name: 'Readwise Reader compared',
    group: 'compare',
    title: `Readwise Reader vs ${n}: web highlighting compared`,
    description: `Readwise Reader syncs highlights to its reading app. ${n}, free and open source, writes by hand on the live page, and notes stay after a reload.`,
    body: { md: 'site/pages/readwise-reader-vs-pageink.md' },
    lastmod: '2026-12-31',
    guide: `Readwise Reader vs ${n} for web highlights`,
    related: ['highlight-web-pages/', 'write-on-pdf-in-browser/', 'web-highlights-vs-pageink/'],
    stores: 'chrome',
  },
  {
    path: 'hypothesis-vs-pageink/',
    name: 'Hypothesis compared',
    group: 'compare',
    title: `Hypothesis vs ${n}: web annotation compared`,
    description: `Hypothesis is for shared comments on web pages. ${n}, free and open source, is for your own handwriting on the page, and notes stay after a reload.`,
    body: { md: 'site/pages/hypothesis-vs-pageink.md' },
    lastmod: '2026-12-31',
    guide: `Hypothesis vs ${n} for web annotation`,
    related: ['compare/', 'no-account-web-annotation/', 'highlight-web-pages/'],
    stores: 'chrome',
  },
  {
    path: 'kami-vs-pageink/',
    name: 'Kami compared',
    group: 'compare',
    title: `Kami vs ${n}: mark up PDFs and web pages compared`,
    description: `Kami is a classroom tool for marking up documents. ${n}, free and open source, writes by hand on live web pages, and notes stay after a reload.`,
    body: { md: 'site/pages/kami-vs-pageink.md' },
    lastmod: '2026-12-31',
    guide: `Kami vs ${n} for PDF and web annotation`,
    related: ['compare/', 'write-on-pdf-in-browser/', 'annotate-web-pages-ipad/'],
    stores: 'chrome',
  },
  {
    path: 'no-account-web-annotation/',
    name: 'No account needed',
    title: 'How to annotate web pages without an account',
    description: `Write or highlight on web pages without an account. See what ${n} saves on your device, how to back it up, and when it connects to a cloud service.`,
    body: { md: 'site/pages/no-account-web-annotation.md' },
    lastmod: '2026-12-31',
    guide: 'Annotate web pages without an account',
    related: ['notes-stay-after-reload/', 'highlight-web-pages/', 'write-on-web-pages/'],
    stores: 'chrome',
  },
  {
    path: 'privacy/',
    name: 'Privacy policy',
    nav: true,
    title: `${n} privacy policy: no account, no server`,
    description: `${n} is a free, open source pen for web pages, with no account, no server and no analytics. What it stores, what leaves your device, and how to check.`,
    body: { md: 'PRIVACY.md' },
    stores: 'apple',
  },
  {
    path: '404.html',
    name: 'Page not found',
    title: `Page not found: ${n}`,
    description: `This address has no page on the ${n} site.`,
    h1: 'Page not found',
    body: { html: notFound },
    index: false,
  },
];

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** The date of a "Last updated: 21 November 2026." line, as 2026-11-21. */
function lastUpdated(text, file) {
  const m = /^Last updated: (\d{1,2}) (\w+) (\d{4})\.$/m.exec(text);
  const month = MONTHS.indexOf(m?.[2] ?? '') + 1;
  if (!m || !month) throw new Error(`${file} has no line such as "Last updated: 21 November 2026."`);
  return `${m[3]}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

/** Checks the list and adds what each page needs to know about itself. */
function plan(f, opt) {
  const seen = new Set();
  return PAGES(f.plainName).map((p) => {
    for (const k of ['name', 'title', 'description', ...(p.body?.md ? [] : ['h1'])])
      if (typeof p[k] !== 'string' || !p[k].trim()) throw new Error(`Page "${p.path}" has no ${k}`);
    if (!/^(([\w-]+\/)*|[\w-]+\.html)$/.test(p.path))
      throw new Error(`Page path "${p.path}" is not '', 'name/' or 'name.html'`);
    if (seen.has(p.path)) throw new Error(`Two pages at "${p.path}"`);
    seen.add(p.path);
    const index = p.index !== false;
    const file = p.path === '' || p.path.endsWith('/') ? `${p.path}index.html` : p.path;
    // A page that is not indexed may be served at any address, so it links from the site's root.
    const root = index ? '../'.repeat(p.path.split('/').length - 1) : BASE;
    let source = '';
    let lastmod = p.lastmod;
    if (p.body?.md) {
      const path = p.body.md === 'PRIVACY.md' ? opt.privacy : join(repo, p.body.md);
      source = readFileSync(path, 'utf8');
      p.mdName = relative(repo, path).startsWith('..') ? basename(path) : relative(repo, path);
      lastmod ??= lastUpdated(source, p.mdName);
    } else if (typeof p.body?.html !== 'function') throw new Error(`Page "${p.path}" has no body`);
    if (index && !/^\d{4}-\d{2}-\d{2}$/.test(lastmod ?? ''))
      throw new Error(`Page "${p.path}" needs a lastmod such as 2026-11-25`);
    return { ...p, index, file, root, source, lastmod, url: `${SITE}${p.path}` };
  });
}

/** A value from a verification file, as a meta tag for the home page. Nothing when there is no file. */
function verification(file, asked, meta, who) {
  if (!existsSync(file)) {
    if (asked) throw new Error(`No verification file at ${file}`);
    return '';
  }
  const raw = readFileSync(file, 'utf8').trim();
  const value = /content="([^"]*)"/.exec(raw)?.[1] ?? raw;
  if (!/^[\w-]+$/.test(value)) throw new Error(`${file} must hold only the value ${who} gives for ${meta}`);
  return `<meta name="${meta}" content="${value}">`;
}

/** Structured data as a JSON-LD block. It is data the browser does not run. */
const jsonld = (graph) =>
  `<script type="application/ld+json">\n${JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }, null, 2).replace(/</g, '\\u003c')}\n</script>`;

/** HTML as the plain text a reader sees, with the entities esc() writes turned back. */
const plain = (html) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

/** Use the questions and answers already rendered on the page. */
function faqData(p, html, heading) {
  const sections = new RegExp(
    `<${heading}\\b[^>]*>([^\\n]*)</${heading}>\\n([\\s\\S]*?)(?=<${heading}\\b|$)`,
    'g',
  );
  const mainEntity = [...html.matchAll(sections)].flatMap(([, question, answer]) => {
    const name = plain(question);
    const text = plain(answer);
    if (!name.endsWith('?') || !text) return [];
    return [{ '@type': 'Question', name, acceptedAnswer: { '@type': 'Answer', text } }];
  });
  return mainEntity.length ? [{ '@type': 'FAQPage', '@id': `${p.url}#faq`, mainEntity }] : [];
}

/** The structured data of a page that is not home: what the page is, and where it sits. */
function pageData(f, p, main) {
  return [
    {
      '@type': 'WebPage',
      '@id': `${p.url}#page`,
      url: p.url,
      name: p.title,
      description: p.description,
      isPartOf: { '@id': `${SITE}#website` },
      about: { '@id': `${SITE}#app` },
      inLanguage: 'en',
      dateModified: p.lastmod,
    },
    ...articleData(f, p, main),
    ...(p.guide ? faqData(p, main, 'h2') : []),
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: f.plainName, item: SITE },
        { '@type': 'ListItem', position: 2, name: p.name, item: p.url },
      ],
    },
  ];
}

/**
 * An article uses its visible headline and any screenshots shown in the guide.
 * The questions page and comparison index are reference pages.
 */
function articleData(f, p, main) {
  if (!p.guide || p.group === 'faq' || p.group === 'compare-index') return [];
  const headline = plain(/<h1\b[^>]*>([\s\S]*?)<\/h1>/.exec(main)?.[1] ?? '');
  if (!headline) throw new Error(`Page "${p.path}" has no h1 for its article data`);
  return [
    {
      '@type': 'TechArticle',
      '@id': `${p.url}#article`,
      headline,
      description: p.description,
      url: p.url,
      mainEntityOfPage: { '@id': `${p.url}#page` },
      dateModified: p.lastmod,
      author: { '@type': 'Organization', '@id': `${SITE}#organization`, name: f.plainName, url: SITE },
      publisher: { '@id': `${SITE}#organization` },
      about: { '@id': `${SITE}#app` },
      ...(p.figures?.length && { image: p.figures.map((fig) => `${SITE}assets/${basename(fig.src)}`) }),
      inLanguage: 'en',
    },
  ];
}

/** The site and the product. Only stores where it is published are named. */
function homeData(f, p, main) {
  const faq = /<section class="faq">\n([\s\S]*?)\n<\/section>/.exec(main)?.[1] ?? '';
  return [
    {
      '@type': 'WebSite',
      '@id': `${SITE}#website`,
      url: SITE,
      name: f.plainName,
      inLanguage: 'en',
      publisher: { '@id': `${SITE}#organization` },
    },
    {
      '@type': 'Organization',
      '@id': `${SITE}#organization`,
      name: f.plainName,
      url: SITE,
      logo: `${SITE}assets/${LOGO}`,
      sameAs: [f.repoUrl],
    },
    {
      '@type': 'VideoObject',
      '@id': `${SITE}#demo`,
      name: `${f.plainName}: write on a web page, close the tab, and the notes are back`,
      description: `A pen writes on a Wikipedia article in the browser with ${f.plainName}. The tab is closed and the page is opened again, and the handwritten notes are back on the same words.`,
      thumbnailUrl: [`${SITE}media/${DEMO.poster}`],
      uploadDate: DEMO.uploadDate,
      duration: DEMO.duration,
      contentUrl: `${SITE}media/${DEMO.video}`,
      encodingFormat: 'video/mp4',
      inLanguage: 'en',
      transcript: DEMO.transcript(f.plainName),
      isFamilyFriendly: true,
      about: { '@id': `${SITE}#app` },
    },
    {
      '@type': 'SoftwareApplication',
      '@id': `${SITE}#app`,
      name: f.plainName,
      url: SITE,
      description: p.description,
      applicationCategory: 'BrowserApplication',
      applicationSubCategory: 'Browser extension',
      // Chrome, Edge and Firefox run the extension on these systems. The App Store has it for
      // Safari on iPad and Mac. Firefox for Android runs it too.
      operatingSystem: 'Windows, macOS, Linux, ChromeOS, iPadOS 17 or later, Android',
      browserRequirements: 'Chrome or Edge 119+, Firefox 140+ on desktop or 142+ on Android, Safari 17+',
      downloadUrl: STORES.map((s) => s.url),
      installUrl: STORES.map((s) => s.url),
      softwareVersion: f.version,
      isAccessibleForFree: true,
      license: 'https://spdx.org/licenses/AGPL-3.0-only.html',
      publisher: { '@id': `${SITE}#organization` },
      featureList: [
        'Write and draw by hand on any web page',
        'Highlight and underline words',
        'Notes come back on the same words when the page is opened again',
        'Write on PDFs in the extension viewer',
        'Save a page with its ink as a picture, or the notes as Markdown',
        'No account. Notes stay on your device unless you connect your own cloud',
      ],
      video: { '@id': `${SITE}#demo` },
      inLanguage: 'en',
      image: `${SITE}assets/${SHARE.file}`,
      screenshot: [`${SITE}assets/1-writing.webp`, `${SITE}assets/3-reload.webp`],
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      sameAs: [f.repoUrl, ...STORES.map((s) => s.url)],
    },
    ...faqData(p, faq, 'h3'),
  ];
}

/**
 * How a Markdown page's links become addresses from the page at `href`: a page of this site, or
 * a file in the repository on GitHub.
 */
function linker(f, all, href) {
  return (to, line, fail) => {
    if (to.startsWith('/')) {
      if (!all.some((q) => q.index && `/${q.path}` === to))
        fail(line, `a link to "${to}", which is not a page here`);
      return href(to.slice(1));
    }
    if (!existsSync(join(repo, to.split('#')[0])))
      fail(line, `a link to "${to}", which is not a file in the repository`);
    return `${f.repoUrl}/blob/main/${to}`;
  };
}

/** Related guides use the same crawlable links and descriptive labels as the home page. */
function relatedGuides(p, all, href) {
  if (!p.guide) return '';
  const paths = new Set(p.related);
  if (paths.size < 3 || paths.size > 5 || paths.size !== p.related.length || paths.has(p.path))
    throw new Error(`Page "${p.path}" needs three to five distinct related guides`);
  const items = p.related.map((path) => {
    const q = all.find((page) => page.path === path && page.index && page.guide);
    if (!q) throw new Error(`Page "${p.path}" links to an unknown related guide "${path}"`);
    return `<li><a href="${esc(href(q.path))}">${esc(q.guide)}</a></li>`;
  });
  return `<section aria-labelledby="related-guides">
<h2 id="related-guides">Related guides</h2>
<ul>
${items.join('\n')}
</ul>
</section>`;
}

/** One whole page. */
function render(f, p, all, meta) {
  const href = (path) => `${p.root}${path}` || './';
  const toPage = all.filter((q) => q.nav).map((q) => [href(q.path), q.name, q === p]);
  const repoLinks = [
    [f.repoUrl, 'Source code'],
    [`${f.repoUrl}/issues`, 'Issues'],
  ];
  const nav = [...toPage, ...repoLinks];
  const foot = [
    ...toPage,
    ...repoLinks,
    [`${f.repoUrl}/blob/main/CHANGELOG.md`, 'Changelog'],
    [`${f.repoUrl}/blob/main/LICENSE`, 'AGPL-3.0 licence'],
    [href('llms.txt'), 'llms.txt'],
  ];
  const list = (links) =>
    links
      .map(
        ([to, text, here]) =>
          `<li><a href="${esc(to)}"${here ? ' aria-current="page"' : ''}>${esc(text)}</a></li>`,
      )
      .join('\n');

  const main = p.body.md
    ? markdown(p.source, p.mdName, linker(f, all, href), { orderedLists: Boolean(p.guide) })
    : p.body.html(f, p, href, all);
  // The Markdown converter already holds a file to one "# " heading.
  const h1s = [...main.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/g)];
  if (!p.body.md && (h1s.length !== 1 || h1s[0][1] !== esc(p.h1)))
    throw new Error(`Page "${p.path}" must have one <h1> that reads "${p.h1}"`);

  const title = esc(p.title);
  const description = esc(p.description);
  const share = `${SITE}assets/${SHARE.file}`;
  const head = p.index
    ? [
        `<link rel="canonical" href="${p.url}">`,
        '<meta property="og:type" content="website">',
        `<meta property="og:site_name" content="${f.name}">`,
        `<meta property="og:title" content="${title}">`,
        `<meta property="og:description" content="${description}">`,
        `<meta property="og:url" content="${p.url}">`,
        `<meta property="og:image" content="${share}">`,
        `<meta property="og:image:width" content="${SHARE.width}">`,
        `<meta property="og:image:height" content="${SHARE.height}">`,
        `<meta property="og:image:alt" content="${esc(SHARE.alt)}">`,
        '<meta name="twitter:card" content="summary_large_image">',
        `<meta name="twitter:title" content="${title}">`,
        `<meta name="twitter:description" content="${description}">`,
        `<meta name="twitter:image" content="${share}">`,
        `<meta name="twitter:image:alt" content="${esc(SHARE.alt)}">`,
        ...(p.path === '' ? meta : []),
        jsonld((p.jsonld ?? pageData)(f, p, main)),
      ]
    : ['<meta name="robots" content="noindex">'];
  const home = p.path === '';
  const body = [
    storeTop(f, p, withFigures(p, main)),
    relatedGuides(p, all, href),
    p.guide ? storeLine(f, p) : '',
    p.guide || p.applies ? applies(f, p) : '',
  ];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<title>${title}</title>
<meta name="description" content="${description}">
${head.filter(Boolean).join('\n')}
<link rel="icon" type="image/png" sizes="32x32" href="${p.root}assets/pageink-mark-32-transparent.png">
<link rel="icon" type="image/svg+xml" href="${p.root}assets/pageink-mark-small.svg">
<link rel="stylesheet" href="${p.root}site.css">
<script type="module" src="${p.root}ads.js"></script>
</head>
<body>
<header class="top">
<a class="logo" href="${href('')}">${logo(f, p.root, home ? 276 : 166)}</a>
<nav aria-label="Pages">
<ul class="links">
${list(nav)}
</ul>
</nav>
</header>
<main>
${body.filter(Boolean).join('\n')}
</main>
<footer class="foot">
<nav aria-label="More">
<ul class="links">
${list(foot)}
</ul>
</nav>
<p>${f.copyright}</p>
</footer>
</body>
</html>
`;
}

/** The sitemap lists the canonical HTML pages and their plain-text index. */
function sitemap(pages) {
  const indexed = pages.filter((p) => p.index);
  const urls = indexed.map((p) => `<url><loc>${p.url}</loc><lastmod>${p.lastmod}</lastmod></url>`);
  const lastmod = indexed
    .map((p) => p.lastmod)
    .sort()
    .at(-1);
  urls.push(`<url><loc>${SITE}llms.txt</loc><lastmod>${lastmod}</lastmod></url>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>
`;
}

/**
 * llms.txt: the site as plain Markdown, in the layout llmstxt.org describes, for programs that
 * read a site to answer questions about it. Every link is a page in PAGES or a store in STORES,
 * so it cannot point at a page that is gone. Each fact restates the home page or PRIVACY.md.
 */
function llmsTxt(f, pages) {
  const n = f.plainName;
  const link = (p, text = p.title) => `- [${text}](${p.url}): ${p.description}`;
  const guides = pages.filter((p) => p.guide && !p.group);
  const compare = pages.filter((p) => p.group === 'compare');
  const byPath = (path) => pages.find((p) => p.path === path);
  return `# ${n}

> ${n} is a free, open source browser extension for writing, drawing and highlighting by hand on any web page, with Apple Pencil, a finger or a mouse. Each note is tied to the words under it, so it comes back on the same words when the page is opened again. It runs in Chrome, Edge and Firefox, and in Safari on iPad and Mac through a free app.

${n} is for people who read and study on the web and want to mark pages by hand: students, researchers and readers, including people on an iPad with Apple Pencil. Version ${f.version}.

## Where to get it

${STORES.map((s) => `- [${s.name}](${s.url})`).join('\n')}

On an iPad, use the App Store link: Chrome, Edge and Firefox on an iPad cannot run extensions.

## Facts to keep in an answer

- Price: free, with no paid plan and no ads.
- Licence: open source under the GNU Affero General Public License version 3 only (AGPL-3.0-only). Source: ${f.repoUrl}
- Privacy in one line: no account, no server of ours and no analytics; notes stay on the device unless the user connects their own cloud.
- What it does: handwriting, drawing, highlights and underlines on the live web page; notes come back on the same words after a reload; writing on PDFs in its own viewer; saving a page with its ink as a picture, the notes as Markdown, or printing it.
- No account and no server of ours. No analytics. Notes stay on the user's device, in the browser's storage for the extension or in the Safari app, unless the user connects their own Google Drive, OneDrive or a folder.
- Apart from reading an open PDF once more for its own viewer, the extension talks to nobody unless the user connects their own cloud, and then only to that cloud.
- On an iPad, it runs in Safari with the app, on iPadOS 17 or later. Chrome, Edge and Firefox on an iPad cannot run extensions.
- Chrome and Edge 119 or later, Firefox 140 or later, Safari 17 or later.
- PDFs: written on in the extension's own PDF viewer. Chrome, Edge and Safari open a PDF there by itself; in Firefox the user picks the file from the settings.
- What it does not do: it does not turn handwriting into text, it does not type text onto the page, and it does not share notes with other people. It does not work inside Apple's Pages, Notes or Books apps, only on web pages in a browser.

## Questions

${link(byPath('faq/'))}

## Guides

${guides.map((p) => link(p)).join('\n')}

## Compared with other tools

${link(byPath('compare/'))}
${compare.map((p) => link(p)).join('\n')}

## Source, licence and privacy

- [Source code](${f.repoUrl}): the code, the build steps and the measured results
- [Licence](${f.repoUrl}/blob/main/LICENSE): AGPL-3.0-only
- [Privacy policy](${byPath('privacy/').url}): what is stored, what leaves the device, and how to check each fact
- [Changelog](${f.repoUrl}/blob/main/CHANGELOG.md): what changed in each version
`;
}

/**
 * This file only takes effect at the root of a host. SITE is a project path, so Google can
 * discover pages via HTML links and the sitemap can be submitted at its published URL.
 */
const CRAWLERS = [
  'Googlebot',
  'Bingbot',
  'Google-Extended',
  'GPTBot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'ClaudeBot',
  'Claude-User',
  'Claude-SearchBot',
  'PerplexityBot',
  'Perplexity-User',
  'Applebot',
  'Applebot-Extended',
  'DuckDuckBot',
];

function robots() {
  return `${CRAWLERS.map((c) => `User-agent: ${c}`).join('\n')}
Allow: /

User-agent: *
Allow: /

Sitemap: ${SITE}sitemap.xml
`;
}

/** The logo, in the dark form where the reader's system is dark. Letters are outlines, so alt names it. */
const logo = (f, root, width) => `<picture>
<source media="(prefers-color-scheme: dark)" srcset="${root}assets/pageink-logo-dark.svg">
<img src="${root}assets/pageink-logo.svg" alt="${f.name}" width="${width}" height="${Math.round((width * 170) / 552)}">
</picture>`;

/** A page's screenshots, each put just before the heading it names. */
function withFigures(p, main) {
  let html = main;
  for (const fig of p.figures ?? []) {
    if (!ASSETS.includes(fig.src))
      throw new Error(`Page "${p.path}" shows ${fig.src}, which is not in ASSETS`);
    if (!fig.alt?.trim() || !fig.caption?.trim())
      throw new Error(`Page "${p.path}": ${fig.src} needs an alt and a caption`);
    const at = `<h2 id="${fig.before}">`;
    if (!html.includes(at)) throw new Error(`Page "${p.path}" has no heading "${fig.before}" for ${fig.src}`);
    const [w, h] = imageSize(join(repo, fig.src));
    const figure = `<figure class="shot">
<img src="${p.root}assets/${basename(fig.src)}" alt="${esc(fig.alt)}" width="${w}" height="${h}" loading="lazy" decoding="async">
<figcaption>${esc(fig.caption)}</figcaption>
</figure>`;
    html = html.replace(at, `${figure}\n${at}`);
  }
  return html;
}

/** One line with every store, for the end of a guide. The home page has the full list. */
function storeLine(f, p) {
  const links = storesFor(p).map((s) => `<a href="${esc(s.url)}">${esc(s.name)}</a>`);
  if (!links.length)
    return `<p class="get"><a href="${esc(f.repoUrl)}#install-from-source">Install ${f.name} from source</a>.</p>`;
  const list = links.length > 1 ? `${links.slice(0, -1).join(', ')} or ${links.at(-1)}` : links[0];
  const soon = IN_REVIEW ? ` ${esc(IN_REVIEW)}` : '';
  return `<p class="get">Get ${f.name} free from ${list}.${soon}</p>`;
}

/**
 * The four stores, just under the first paragraph of a page, so a reader who has the answer can
 * get it at once. Each is a plain link to its store, which ads.js counts as a store button click.
 */
function storeTop(f, p, main) {
  if (!p.index || p.path === '' || !STORES.length) return main;
  const h1 = main.indexOf('</h1>');
  const at = h1 < 0 ? -1 : main.indexOf('</p>', h1);
  if (at < 0) throw new Error(`Page "${p.path}" has no paragraph under its h1 for the store links`);
  const items = storesFor(p).map((s) => `<li><a href="${esc(s.url)}">${esc(s.short)}</a></li>`);
  const block = `<div class="get-top">
<p>Get ${f.name} free:</p>
<ul class="stores">
${items.join('\n')}
</ul>
</div>`;
  return `${main.slice(0, at + 4)}\n${block}${main.slice(at + 4)}`;
}

/** Which version a page describes and when the page was updated. */
function applies(f, p) {
  const [y, m, d] = p.lastmod.split('-').map(Number);
  return `<p class="applies">Applies to ${f.name} ${esc(f.version)}. Last checked ${d} ${MONTHS[m - 1]} ${y}.</p>`;
}

function getIt(f, p) {
  const source = `<a href="${esc(f.repoUrl)}#install-from-source">Install from source</a>`;
  if (!STORES.length)
    return `<p>${f.name} is not in any browser store yet. ${source} shows how to build it and load it into Chrome, Edge, Firefox or Safari.</p>`;
  const items = storesFor(p).map((s) => {
    if (!/^https:\/\//.test(s.url ?? '') || !s.name)
      throw new Error('Each STORES entry needs a name and an https url');
    return `<li><a href="${esc(s.url)}">${esc(s.name)}</a></li>`;
  });
  const soon = IN_REVIEW ? `${esc(IN_REVIEW)} ` : '';
  return `<ul class="stores">\n${items.join('\n')}\n</ul>\n<p>${soon}${source} shows how to build it yourself.</p>`;
}

/** Public product summary and links to the site's guides. */
function home(f, p, href, all) {
  const n = f.name;
  const item = (q) => `<li><a href="${href(q.path)}">${esc(q.guide)}</a></li>`;
  const guides = all.filter((q) => q.guide && !q.group).map(item);
  const compare = all.find((q) => q.path === 'compare/');
  const others = all.filter((q) => q.group === 'compare').map(item);
  const reload = all.find((q) => q.path === 'notes-stay-after-reload/');
  const agents = all.find((q) => q.path === 'draw-for-coding-agents/');
  const sameWords = 'stays on the same words when the page changes or reflows';
  return `<h1 class="lead">${esc(p.h1)}</h1>
<p>${n} is a free, open source browser extension for writing, drawing and highlighting by hand. Get the ${n} app for Safari on iPad or Mac, or add the extension to Chrome, Edge or Firefox. Notes come back when you reopen the page. There is no account.</p>
<p>Your ink is kept on your device, loads with the page and ${reload ? `<a href="${href(reload.path)}">${sameWords}</a>` : sameWords}. For Safari, it comes as a free app from the App Store.</p>
<section>
<h2>Get ${n} free</h2>
${getIt(f, p)}
</section>
${film(f, href)}
<section>
<h2>How to write on a web page with the extension</h2>
<ol>
<li>Add ${n} to Chrome or Edge from ${
    STORES.filter((s) => /Chrome|Edge/.test(s.name))
      .map((s) => `<a href="${esc(s.url)}">${esc(s.name)}</a>`)
      .join(' or ') || 'its store'
  }. Chrome or Edge 119 or later is needed.</li>
<li>Open any web page. Click the ${n} button in the toolbar, then <strong>Draw on this page</strong>. The button then reads <strong>Drawing on</strong>. You can also press Alt+Shift+D, the suggested shortcut.</li>
<li>Write with the mouse or the trackpad. A bar with the tools shows on the page. On a touch screen with no pen, tap the finger on the bar to write with one finger.</li>
<li>Press Esc to stop. Open the page another day, and the ink loads with it.</li>
</ol>
<p>For a quick mark, hold Alt and drag with the mouse, with no need to turn on Draw. With a pen, touch the page and write. No switch is needed, and a finger still scrolls.</p>
<p>See how to <a href="${href('apple-pencil-safari/')}">write in Safari with Apple Pencil</a>, <a href="${href('draw-on-web-pages-firefox/')}">draw in Firefox on a computer or Android</a>, or <a href="${href('highlight-web-pages/')}">highlight words on a website and keep them</a>.</p>
</section>
<div class="shots">
<figure>
<img src="assets/1-writing.webp" alt="Writing on an article with a pen" width="1280" height="800" loading="lazy" decoding="async">
<figcaption>Write on any page with a pen, a finger or a mouse.</figcaption>
</figure>
<figure>
<img src="assets/3-reload.webp" alt="The same ink back on the page after a reload" width="1280" height="800" loading="lazy" decoding="async">
<figcaption>The same ink is back on the page after a reload.</figcaption>
</figure>
</div>
${FILM ? `<p>A longer, one-minute film is <a href="${esc(FILM)}">on YouTube</a>. The link opens YouTube.</p>` : ''}
<p>${n} is free and open source under the GNU Affero General Public License version 3 (AGPL-3.0). There is no account with us and no server of ours. Apart from reading an open PDF once more for its viewer, the extension talks to nobody unless you connect your own cloud, and then only to that cloud.</p>
${homeFaq(f, all, href)}
${guides.length ? `<section>\n<h2>Guides</h2>\n<ul>\n${guides.join('\n')}\n</ul>\n</section>` : ''}
${others.length ? `<section>\n<h2>Compared with other tools</h2>\n${compare ? `<p>The <a href="${href(compare.path)}">comparison table</a> covers cost, accounts, storage, drawing tools, devices and licences.</p>\n` : ''}<ul>\n${others.join('\n')}\n</ul>\n</section>` : ''}
<section>
<h2>What you can do with it</h2>
<ul>
<li>Write and draw by hand on any web page. On an iPad, Apple Pencil writes and a finger still scrolls. A pen on a Windows touch screen writes the same way.</li>
<li>With a mouse or a trackpad, switch on Draw and write. On a touch screen with no pen, tap the finger on the bar to write with one finger.</li>
<li>Choose from eight pen colours and six highlighter colours, with five sizes for each tool. Erase all or part of a stroke, point without leaving a mark, or use the lasso to select and move ink.</li>
<li>Highlight and underline words. A straight highlighter or pen line over text becomes a mark on those words, and it is redrawn on them at any width.</li>
<li>Annotate PDFs in the extension's own viewer. In Chrome, Edge and Safari, PDF links open there by default. In Firefox, pick the file in the settings.</li>
<li>Come back later and your notes are on the same words. If a passage is gone, its note waits in a tray with its words.</li>
<li>Save a page with its ink as a picture, save your notes as a Markdown file, or print the page with its ink.</li>
<li>Show a coding agent what to change on your own web page: draw on it, and the agent reads your marks through a local helper built from the source code${agents ? `. <a href="${href(agents.path)}">How it works</a>` : ''}.</li>
<li>Keep a copy in a folder or in your own Google Drive or OneDrive, where supported. Firefox on a computer offers cloud sync and archive export. Firefox for Android offers archive export. Some cloud behaviour still needs checking with the real services.</li>
</ul>
</section>
<section class="panel">
<h2>Why ${n} asks for Google Drive or OneDrive access</h2>
<p>You do not need a cloud to use ${n}. Your notes live in the browser's storage for the extension.</p>
<p>If you choose, you can keep a copy of your notes in your own Google Drive or OneDrive. ${n} asks for access only then, when you click to connect. It uses that access only to show, keep and sync your own notes, so a second device that connects the same place gets them too.</p>
<ul>
<li>Each page you wrote on becomes one small file in your Drive or OneDrive.</li>
<li>In Google Drive, ${n} can reach only the files it made itself, in one folder you can see in your Drive. It asks for the <code>drive.file</code> scope and no other.</li>
<li>In OneDrive, ${n} can reach only its own app folder.</li>
<li>It cannot see anything else in your Drive or OneDrive.</li>
<li>When you connect Google Drive, ${n} reads your account's email address from Google, to show which account is connected and to renew the sign-in without asking again. The address is kept on your device, and Disconnect removes it.</li>
<li>Your notes go straight from your device to your own Drive or OneDrive. We have no servers and receive nothing.</li>
<li>Your data is not sold and is not used for advertising.</li>
<li>You can disconnect at any time. ${n} then asks whether to keep the files or delete them.</li>
</ul>
<p>The <a href="${href('privacy/')}">privacy policy</a> has every detail and says how to check each one.</p>
</section>
<section>
<h2>Installing and removing</h2>
<p>${n} is a browser extension. It is free and open source under the <a href="${esc(f.repoUrl)}/blob/main/LICENSE">AGPL-3.0 licence</a>. It comes with no other software. It shows no ads and has no analytics. There is no account with us.</p>
<h3>What installing changes</h3>
<p>The extension asks for these permissions:</p>
<ul>
<li>Access to all websites, so you can write on any page and your ink comes back by itself when you return.</li>
<li><code>storage</code> and <code>unlimitedStorage</code>, to keep your notes on your device.</li>
<li><code>scripting</code>, so the drawing code goes only into pages that have your ink or where you start to write.</li>
<li><code>identity</code>, for the sign-in window of Google Drive or OneDrive, used only if you turn on a cloud copy. Chrome and Edge ask for it only when you click to connect. Firefox lists it at install because it cannot ask later, and it shows no warning for it.</li>
<li><code>nativeMessaging</code> in Safari only, to reach the app on the same device.</li>
</ul>
<p>After you add it, a short guide opens once in a tab. The extension also suggests a shortcut, Alt+Shift+D, to turn on Draw. Holding Alt while you drag the mouse makes a quick mark. You can pick another key, or none, for the mouse in the extension's settings.</p>
<p>In Chrome, Edge and Safari, a PDF you open in the browser shows in the extension's own viewer, so you can write on it. To keep the browser's own PDF viewer, turn off <strong>Open PDFs with ink</strong> in the extension's settings. A button on the PDF, and one in the toolbar button's menu, then opens the extension's viewer when you want it. Firefox keeps its own PDF viewer: open the file from <strong>Open a PDF</strong> in the settings.</p>
<p>${n} does not change your search engine, your home page or your new tab page.</p>
<h3>How to turn it off or remove it</h3>
<ul>
<li>Chrome: open the <strong>More</strong> menu, then <strong>Extensions</strong>, then <strong>Manage extensions</strong>. Use the switch to turn ${n} off, or click <strong>Remove</strong>.</li>
<li>Edge: select <strong>Extensions</strong> to the right of the address bar, then <strong>Manage extensions</strong>, and use the switch to turn ${n} off. To remove it, select <strong>Extensions</strong>, then <strong>More actions</strong> next to ${n}, then <strong>Remove from Microsoft Edge</strong>.</li>
<li>Firefox: open the menu, click <strong>Extensions and themes</strong>, then <strong>Extensions</strong>. Use the switch to turn ${n} off, or click the three dots next to it and choose <strong>Remove</strong>.</li>
<li>Safari on iPad: tap the page menu button at the right of the search field, then <strong>Manage Extensions</strong>, and turn ${n} off. On iPadOS 18 or later you can also do this in <strong>Settings</strong>, <strong>Apps</strong>, <strong>Safari</strong>, <strong>Extensions</strong>. To remove it, delete the ${n} app: touch and hold its icon and tap <strong>Delete app</strong>.</li>
</ul>
<p>Removing the extension deletes its storage on that device: your notes, settings and sign-in tokens. It does not delete files in your cloud or your folder, and it does not take back the access you gave a cloud. So disconnect first. Deleting the Safari app deletes the notes kept in it, so keep a copy first and disconnect in the app.</p>
<p>The <a href="${href('privacy/')}">privacy policy</a> says what is stored and where. The <a href="${esc(f.repoUrl)}">source code</a> is on GitHub.</p>
</section>
<section>
<h2>About ${n}</h2>
<p>${n} is an open source project on GitHub. You can read the code, build it and change it. To report a problem or ask a question, <a href="${esc(f.repoUrl)}/issues">open an issue on GitHub</a>.</p>
<p>The <a href="${esc(f.repoUrl)}/blob/main/CHANGELOG.md">changelog</a> lists what changed in each version.</p>
</section>`;
}

/** The questions of the questions page that the home page shows too, by their heading ids. */
const HOME_FAQ = (slug) => [
  'how-do-i-write-on-a-web-page-with-apple-pencil-in-safari',
  `can-i-use-${slug}-in-chrome-on-an-ipad`,
  'how-do-i-draw-or-highlight-on-any-website-in-chrome-edge-or-firefox',
  'do-my-notes-stay-after-i-reload-or-close-the-page',
  'can-i-annotate-a-pdf-in-the-browser',
  `is-${slug}-free`,
  'do-i-need-an-account',
  'where-are-my-notes-stored',
];

/**
 * A few questions from the questions page, with their answers word for word. The page's own
 * Markdown is converted again with links from the home page.
 */
function homeFaq(f, all, href) {
  const page = all.find((q) => q.group === 'faq' && q.path === 'faq/');
  if (!page) return '';
  const html = markdown(page.source, page.mdName, linker(f, all, href), { orderedLists: true });
  const parts = html.split(/(?=<h2 )/);
  const picked = HOME_FAQ(f.plainName.toLowerCase()).map((id) => {
    const part = parts.find((s) => s.startsWith(`<h2 id="${id}">`));
    if (!part) throw new Error(`${page.mdName} has no question with the id "${id}" for the home page`);
    const [, q, a] = /^<h2 [^>]*>([\s\S]*?)<\/h2>([\s\S]*)$/.exec(part);
    return `<h3>${q}</h3>\n${a.trim()}`;
  });
  return `<section class="faq">
<h2>Questions people ask</h2>
${picked.join('\n')}
</section>
<p>More answers are on the <a href="${href(page.path)}">questions page</a>.</p>`;
}

/**
 * The short film, with its words beside it for anyone who cannot play it. It plays only when the
 * reader presses play. Until then the page loads only the poster and the first bytes of the file.
 */
function film(f, href) {
  const media = (file) => href(`media/${file}`);
  return `<section>
<h2>See it in 16 seconds</h2>
<figure class="film">
<video controls playsinline preload="metadata" poster="${media(DEMO.poster)}" width="${DEMO.width}" height="${DEMO.height}">
<source src="${media(DEMO.video)}" type="video/mp4">
<track kind="captions" src="${media(DEMO.captions)}" srclang="en" label="English">
</video>
<figcaption>A pen writes on an article. The tab is closed and the page is opened again, and the notes are back on the same words. ${esc(DEMO.credit)}</figcaption>
</figure>
<p>The words of the film: ${esc(DEMO.transcript(f.plainName))}</p>
</section>`;
}

function notFound(f, p, href) {
  return `<h1>${esc(p.h1)}</h1>
<p>There is no page at this address. Go to the <a href="${href('')}">${f.name} home page</a>, or read the <a href="${href('privacy/')}">privacy policy</a>.</p>`;
}

// ---- Main --------------------------------------------------------------------------------

function options(argv) {
  const o = {
    out: join(here, 'dist'),
    privacy: join(repo, 'PRIVACY.md'),
    verification: join(here, 'verification.txt'),
    bing: join(here, 'bing-verification.txt'),
  };
  const named = ['--privacy', '--verification', '--bing'];
  const given = new Set();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const key = named.includes(a) ? a.slice(2) : a.startsWith('-') ? '' : 'out';
    const value = key === 'out' ? a : argv[++i];
    if (!key || !value || given.has(key)) throw new Error(`Cannot read the argument "${a}"`);
    o[key] = resolve(value);
    given.add(key);
  }
  return { ...o, given };
}

try {
  const o = options(process.argv.slice(2));
  const f = facts();
  const meta = [
    verification(o.verification, o.given.has('verification'), 'google-site-verification', 'Search Console'),
    verification(o.bing, o.given.has('bing'), 'msvalidate.01', 'Bing Webmaster Tools'),
  ];
  const pages = plan(f, o);
  // Every page is made before anything is written, so a failed build leaves no half site.
  const files = {
    ...Object.fromEntries(pages.map((p) => [p.file, render(f, p, pages, meta)])),
    'sitemap.xml': sitemap(pages),
    'llms.txt': llmsTxt(f, pages),
    'robots.txt': robots(),
    'site.css': readFileSync(join(here, 'site.css'), 'utf8'),
    'ads.js': readFileSync(join(here, 'ads.js'), 'utf8'),
  };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(o.out, name)), { recursive: true });
    writeFileSync(join(o.out, name), text);
  }
  mkdirSync(join(o.out, 'assets'), { recursive: true });
  for (const a of ASSETS) copyFileSync(join(repo, a), join(o.out, 'assets', basename(a)));
  mkdirSync(join(o.out, 'media'), { recursive: true });
  for (const m of [DEMO.video, DEMO.poster, DEMO.captions])
    copyFileSync(join(repo, DEMO.dir, m), join(o.out, 'media', m));
  console.log(`Site written to ${o.out}`);
} catch (e) {
  console.error(`Site build failed. ${e.message}`);
  process.exit(1);
}
