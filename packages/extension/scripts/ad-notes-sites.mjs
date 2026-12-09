#!/usr/bin/env node
/**
 * Ad notes on live pages. Not part of the test run: run it by hand.
 *
 *   node scripts/ad-notes-sites.mjs --out <folder> [--loads 3] [--only <name>] [--cpu 4] [--net slow4g]
 *                                  [--no-cost]
 *
 * Loads the bench build (wxt build --mode bench) and the ad notes probe (e2e/ad-notes/probe) in
 * headless Chromium, opens each page below, and writes four notes at places on the
 * screen (with a pen, and the one across the edge with a finger, Draw on): inside an ad or embed, across its left edge, just beside it, and on plain words. Then it
 * reloads the page a few times and records per note:
 * - ms from the start of the load to the first time it shows, and how much later than the plain note;
 * - gaps in what it shows (sampled every 50 ms for 5 s);
 * - drift against the page's own words round it: three blocks of words near the note, found again
 *   by how their words start, and the median of the three drifts (so one block that moves or is
 *   not found again does not decide it); and whether the first time it showed it was in the wrong
 *   place;
 * - the moved notes count;
 * - the box it was written over, on that load, as the page has it (to tell a box that moved from a
 *   note that moved).
 *
 * --cpu slows the page's CPU that many times and --net slow4g slows its network, as a slow device
 * would. The cost pass (left out with --no-cost) loads each page twice with PageInk, holding the
 * notes written on it, and twice without any extension, in fresh profiles, and records the main
 * thread's scripting and task time, long tasks, the load event and PageInk's own timing marks.
 *
 * The ad lab (e2e/pages/adlab) is served from two local ports and runs first, as a page whose
 * behaviour is known.
 *
 * It is gentle: a few loads per page, no sign-in, no forms. Where a consent banner offers a choice,
 * it takes the one that declines what is not needed, and if it finds none it leaves the banner. A
 * page that refuses a headless browser is skipped, with what it said. It never changes the user
 * agent and uses no settings to hide that the browser is headless.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const here = import.meta.dirname;
const extDir = resolve(here, '../.output/chrome-mv3-bench');
const probeDir = resolve(here, '../e2e/ad-notes/probe');
const pagesDir = resolve(here, '../e2e/pages');

const args = process.argv.slice(2);
const arg = (k, d) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const out = resolve(arg('out', join(tmpdir(), 'ad-notes-sites')));
const LOADS = Number(arg('loads', 3));
const ONLY = arg('only', '');
const CPU = Number(arg('cpu', 1));
const NET = arg('net', '');
const COST = !args.includes('--no-cost');
const RAW = args.includes('--raw');
const SAMPLE_MS = 5000;
const TOL = 2;

/** Slow 4G, as Chromium's tools define it: 150 ms latency, about 1.6 Mbit/s down, 750 kbit/s up. */
const NETS = {
  slow4g: {
    offline: false,
    latency: 150,
    downloadThroughput: (1.6 * 1024 * 1024) / 8,
    uploadThroughput: (750 * 1024) / 8,
  },
};

/**
 * The pages. `embed` picks the box to write over: an ad slot, a video or a frame. `follow` opens
 * the first link that matches on the page first, for a page that changes every day.
 */
const SITES = [
  { name: 'ad lab (local)', kind: 'the local lab page', url: 'LAB', embed: '#sa > iframe' },
  // time.is answers a headless browser with "Please do not scrape our pages!". The runner respects
  // that: it notes the answer and goes on. The local lab plays its layout.
  {
    name: 'time.is',
    kind: 'clock with ad slots and a player',
    url: 'https://time.is/',
    embed: 'iframe, video',
  },
  {
    name: 'guardian article',
    kind: 'news article with in-text ad slots',
    url: 'https://www.theguardian.com/international',
    follow: 'a[href*="/2026/"][data-link-name*="article"], a[href*="/2026/"]',
    embed: '[id^="dfp-ad--inline"], iframe[id^="google_ads_iframe"], .ad-slot',
  },
  {
    name: 'wikipedia video',
    kind: 'page with an embedded video',
    url: 'https://en.wikipedia.org/wiki/Big_Buck_Bunny',
    embed: '.mw-tmh-player, video',
  },
  {
    name: 'timeanddate',
    kind: 'clock page with ad slots and a pinned ad bar',
    url: 'https://www.timeanddate.com/worldclock/',
    embed: '#ad300, iframe[id^="google_ads_iframe"], [id^="ad"]',
  },
  {
    name: 'react.dev',
    kind: 'single page app with embedded code frames',
    url: 'https://react.dev/learn/your-first-component',
    embed: 'iframe',
  },
  {
    name: 'maps embed docs',
    kind: 'page with an embedded map',
    url: 'https://developers.google.com/maps/documentation/embed/get-started',
    embed: 'iframe',
  },
  {
    name: 'shop product',
    kind: 'shop product page with a price and a sticky buy bar',
    url: 'https://www.ikea.com/us/en/p/billy-bookcase-white-00263850/',
    embed: 'video, iframe, [class*="sticky" i], [class*="buy-module" i]',
  },
  {
    name: 'forum thread',
    kind: 'forum topic whose posts load as you scroll',
    url: 'https://meta.discourse.org/latest',
    follow: 'a.title.raw-link, a.raw-topic-link',
    embed: '.lightbox-wrapper, .onebox, iframe, img.avatar[width="45"]',
  },
  {
    name: 'shop product (second shop)',
    kind: 'shop product page with a price and a sticky buy bar',
    url: 'https://www.allbirds.com/products/mens-tree-runners',
    embed: 'video, iframe, [class*="sticky" i], img',
  },
  {
    name: 'social embed',
    kind: 'page with an embedded social post',
    url: 'https://developer.x.com/en/docs/x-for-websites/embedded-tweets/overview',
    embed: 'iframe[id^="twitter-widget"], .twitter-tweet, iframe',
  },
  {
    name: 'docs with sidebar',
    kind: 'long documentation page with a sticky sidebar',
    url: 'https://developer.mozilla.org/en-US/docs/Web/CSS/position',
    embed: 'iframe, .sidebar, nav[aria-label]',
  },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Two local servers for the lab, on two ports: two origins. */
function serveLab() {
  const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript' };
  const one = () =>
    new Promise((ok) => {
      const s = createServer((req, res) => {
        const u = new URL(req.url ?? '/', 'http://x');
        const file = join(pagesDir, normalize(decodeURIComponent(u.pathname)));
        if (!file.startsWith(pagesDir) || !existsSync(file)) return res.writeHead(404).end();
        res.writeHead(200, { 'content-type': types[extname(file)] ?? 'text/plain' }).end(readFileSync(file));
      });
      s.listen(0, '127.0.0.1', () => ok(s));
    });
  return Promise.all([one(), one()]).then(([a, b]) => ({
    url: `http://localhost:${a.address().port}/adlab/index.html?ads=${encodeURIComponent(`http://127.0.0.1:${b.address().port}`)}`,
    close: () => {
      a.close();
      b.close();
    },
  }));
}

/** Click a button that declines what is not needed, in the page or a consent frame. */
async function decline(page) {
  const words =
    /^(reject all|reject|decline|decline all|refuse all|only necessary|necessary only|use necessary cookies only|continue without accepting|deny|i do not accept|do not accept|reject optional cookies|reject non-essential cookies)$/i;
  for (const f of page.frames()) {
    try {
      const buttons = f.locator('button, [role="button"], a[role="button"]');
      const n = Math.min(await buttons.count(), 80);
      for (let i = 0; i < n; i++) {
        const b = buttons.nth(i);
        const t = ((await b.textContent({ timeout: 300 }).catch(() => '')) || '').trim();
        if (t && words.test(t) && (await b.isVisible().catch(() => false))) {
          await b.click({ timeout: 2000 }).catch(() => {});
          await sleep(1000);
          return t;
        }
      }
    } catch {}
  }
  return null;
}

/** The pen, through CDP, as the e2e tests write. */
async function stroke(page, pts) {
  const cdp = await page.context().newCDPSession(page);
  const base = { button: 'left', clickCount: 1, pointerType: 'pen', force: 0.5 };
  const send = (type, p, buttons) =>
    cdp.send('Input.dispatchMouseEvent', { ...base, type, x: p.x, y: p.y, buttons });
  await send('mouseMoved', pts[0], 0);
  await send('mousePressed', pts[0], 1);
  for (const p of pts.slice(1)) await send('mouseMoved', p, 1);
  await send('mouseReleased', pts.at(-1), 0);
  await cdp.detach();
}

/**
 * One finger, through CDP. A stroke that crosses the edge of a frame is written this way, with Draw
 * on and one finger writing: a synthetic pen or mouse that crosses into a frame sends the rest of the
 * stroke to the frame, so the page never sees it end and joins the next stroke to it.
 */
async function finger(page, pts) {
  const cdp = await page.context().newCDPSession(page);
  const at = (p) => [{ x: p.x, y: p.y, id: 0, radiusX: 4, radiusY: 4, force: 1 }];
  let t = Date.now() - pts.length * 16;
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: at(pts[0]),
    timestamp: t / 1000,
  });
  for (const p of pts.slice(1)) {
    t += 16;
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: at(p),
      timestamp: t / 1000,
    });
  }
  await sleep(120);
  await cdp.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: [],
    timestamp: Date.now() / 1000,
  });
  await cdp.detach();
}

/** Draw on or off, and one finger writing, in the tab of this page. */
async function drawOn(ext, page, on) {
  const u = new URL(page.url());
  await ext.evaluate(
    async ([pattern, v]) => {
      const { cfg } = await chrome.storage.local.get('cfg');
      await chrome.storage.local.set({ cfg: { ...(cfg ?? {}), touchDraw: 'finger' } });
      const [tab] = await chrome.tabs.query({ url: pattern });
      if (tab?.id) await chrome.tabs.sendMessage(tab.id, { ink: 'draw', on: v }, { frameId: 0 });
    },
    [`${u.origin}${u.pathname}*`, on],
  );
  await sleep(600);
}

/** What lies under a point of the page, from the top: tag, id, class, title, and why it may not show. */
const under = (page, p) =>
  page.evaluate(
    ({ x, y }) =>
      document
        .elementsFromPoint(x, y)
        .filter((e) => e.localName !== 'ink-layer')
        .slice(0, 6)
        .map((e) => {
          const cs = getComputedStyle(e);
          const r = e.getBoundingClientRect();
          return `${e.localName}${e.id ? `#${e.id.slice(0, 40)}` : ''}${e.className && typeof e.className === 'string' ? `.${e.className.split(' ')[0].slice(0, 30)}` : ''}${e.title ? ` title="${e.title.slice(0, 30)}"` : ''} ${Math.round(r.width)}x${Math.round(r.height)}${cs.opacity !== '1' ? ` opacity ${cs.opacity}` : ''}${e.getAttribute('aria-hidden') ? ' aria-hidden' : ''}${cs.display === 'contents' ? ' display:contents' : ''}`;
        }),
    p,
  );

const zig = (c, w = 60, h = 26) =>
  Array.from({ length: 25 }, (_, i) => ({
    x: c.x - w / 2 + (w * i) / 24,
    y: c.y + (i % 8 < 4 ? -h / 2 + (h * (i % 4)) / 4 : h / 2 - (h * (i % 4)) / 4),
  }));
const wave = (a, b) =>
  Array.from({ length: 25 }, (_, i) => {
    const f = i / 24;
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f + Math.sin(f * Math.PI * 4) * 6 };
  });

const dump = (page) =>
  page.evaluate(
    () =>
      new Promise((done) => {
        const on = (e) => {
          if (e.source !== window || !e.data?.adProbeData) return;
          removeEventListener('message', on);
          done(e.data.adProbeData);
        };
        addEventListener('message', on);
        postMessage({ adProbe: 'dump' }, '*');
        setTimeout(() => done(null), 8000);
      }),
  );

/** Throttle the page's CPU and network, when asked. */
async function throttle(page) {
  if (CPU <= 1 && !NET) return;
  const cdp = await page.context().newCDPSession(page);
  if (CPU > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
  if (NET) {
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', NETS[NET]);
  }
  // The session stays open: closing it would end the throttling.
  return cdp;
}

/**
 * Pick the box and the places on the screen, with the page scrolled so the box is near the top.
 * For each note, three blocks of the page's own words near it, by the first 40 characters of their
 * words, each one found once on the page.
 */
async function pick(page, sel) {
  return page.evaluate((sel) => {
    const norm = (t) => (t ?? '').replace(/\s+/g, ' ').trim();
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width >= 120 && r.height >= 50 && cs.visibility !== 'hidden' && cs.display !== 'none';
    };
    const all = [...document.querySelectorAll(sel)];
    const boxes = all.filter(visible);
    const box = boxes.find((b) => b.getBoundingClientRect().top + scrollY > 80) ?? boxes[0];
    if (!box) return null;
    scrollTo(0, Math.max(0, box.getBoundingClientRect().top + scrollY - 220));
    const r = box.getBoundingClientRect();
    const BLOCKS = 'p, h1, h2, h3, h4, li, td, th, figcaption, dd, dt, blockquote';
    const blocks = [...document.querySelectorAll(BLOCKS)];
    const starts = new Map();
    for (const e of blocks) {
      const s = norm(e.textContent).slice(0, 40);
      starts.set(s, (starts.get(s) ?? 0) + 1);
    }
    const words = blocks.filter((e) => {
      if (box.contains(e) || e.contains(box)) return false;
      const q = e.getBoundingClientRect();
      const s = norm(e.textContent).slice(0, 40);
      return s.length >= 30 && starts.get(s) === 1 && q.width > 80 && q.height > 10 && q.height < 400;
    });
    // Blocks in the same column as the point (they share some of its width band), those above it
    // first, nearest first: in the page's flow, what is above a spot decides where the spot is, and a
    // block below can move when something between grows. Blocks in another column (a side menu, a
    // rail) come last, since they are laid out on their own.
    const near = (x, y, k = 3, band = 160) =>
      words
        .map((e) => {
          const q = e.getBoundingClientRect();
          const same = q.right > x - band && q.left < x + band;
          const above = q.bottom <= y;
          const dy = above ? y - q.bottom : q.top - y;
          return {
            s: norm(e.textContent).slice(0, 40),
            rank: (same ? 0 : 2) + (above ? 0 : 1),
            d: Math.abs(dy),
          };
        })
        .sort((a, b) => a.rank - b.rank || a.d - b.d)
        .slice(0, k)
        .map((o) => o.s);
    // A selector for the box itself, so its own moves show beside the notes'.
    const pathOf = (el) => {
      const parts = [];
      for (let e = el; e && e !== document.documentElement; e = e.parentElement) {
        if (e.id && /^[A-Za-z][\w-]*$/.test(e.id)) {
          parts.unshift(`#${e.id}`);
          break;
        }
        let i = 1;
        for (let t = e.previousElementSibling; t; t = t.previousElementSibling)
          if (t.localName === e.localName) i++;
        parts.unshift(`${e.localName}:nth-of-type(${i})`);
      }
      return parts.join(' > ');
    };
    const plain = words.find((e) => {
      const q = e.getBoundingClientRect();
      return q.top > 40 && q.bottom < innerHeight - 120 && (q.bottom < r.top - 30 || q.top > r.bottom + 30);
    });
    const p = plain?.getBoundingClientRect();
    return {
      tag: box.localName,
      index: all.indexOf(box),
      boxPath: pathOf(box),
      box: { x: r.left, y: r.top, w: r.width, h: r.height },
      lmBox: near(r.left + r.width / 2, r.top + r.height / 2),
      lmBeside: near(Math.min(r.right + 30, innerWidth - 30), r.top + 30),
      plain: p ? { x: p.left, y: p.top, w: p.width, h: p.height } : null,
      lmPlain: p ? near(p.left + 40, p.top + 10) : [],
      scrollY,
      vw: innerWidth,
    };
  }, sel);
}

/** The box as the page has it now, page coordinates, by its place among the matches. */
const boxNow = (page, sel, index) =>
  page.evaluate(
    ([s, i]) => {
      const el = document.querySelectorAll(s)[i];
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return [Math.round(r.left), Math.round(r.top + scrollY), Math.round(r.width), Math.round(r.height)];
    },
    [sel, index],
  );

/** The bar's warning, such as a save that failed, read from PageInk's closed layer through CDP. */
async function warning(page) {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
    const find = (n) => {
      if (n.nodeName === 'INK-LAYER' && n.shadowRoots?.length) return n.shadowRoots[0];
      if (n.contentDocument) return null;
      for (const c of [...(n.children ?? []), ...(n.shadowRoots ?? [])]) {
        const f = find(c);
        if (f) return f;
      }
      return null;
    };
    const sr = find(root);
    if (!sr) return 'no layer';
    const { object } = await cdp.send('DOM.resolveNode', { backendNodeId: sr.backendNodeId });
    const r = await cdp.send('Runtime.callFunctionOn', {
      objectId: object.objectId,
      functionDeclaration:
        'function(){ const w = this.querySelector(".wn"); return w && !w.hidden ? w.getAttribute("aria-label") || w.title || "!" : ""; }',
      returnByValue: true,
    });
    return r.result.value;
  } catch {
    return 'unreadable';
  } finally {
    await cdp.detach().catch(() => {});
  }
}

/** Every record of pages, as stored. */
const records = (ext) =>
  ext.evaluate(async () =>
    Object.fromEntries(
      Object.entries(await chrome.storage.local.get(null)).filter(
        ([k]) => k.startsWith('p:') || k.startsWith('idx:'),
      ),
    ),
  );

async function storedNotes(ext) {
  return ext.evaluate(async () => {
    const all = await chrome.storage.local.get(null);
    const out = [];
    for (const [k, v] of Object.entries(all))
      if (k.startsWith('p:'))
        for (const n of v.notes ?? [])
          out.push({
            id: n.id,
            type: n.anchor.type,
            box: !!n.anchor.box,
            refs: n.anchor.refs?.length ?? 0,
            path: (n.anchor.box?.path ?? n.anchor.path)?.css?.slice(0, 120),
            quote: n.anchor.quote?.exact?.slice(0, 40),
          });
    return out;
  });
}

const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor((s.length - 1) / 2)] : null;
};

function judge(d, notes) {
  const res = {};
  const plain = notes.find((n) => n.name === 'plain');
  const plainFirst = plain ? d.first[plain.id] : undefined;
  for (const n of notes) {
    const first = d.first[n.id];
    let seen = false;
    let gapAt = null;
    const gaps = [];
    const drifts = n.lms.map(() => 0);
    let vsBox = null;
    let firstWrong = null;
    for (const s of d.samples) {
      const v = s.n[n.id];
      const shown = !!v?.[4];
      if (shown && !seen) {
        seen = true;
        const at = n.lms
          .map((l) =>
            s.lm[l.key] && l.rel
              ? Math.max(
                  Math.abs(v[0] - s.lm[l.key][0] - l.rel[0]),
                  Math.abs(v[1] - s.lm[l.key][1] - l.rel[1]),
                )
              : null,
          )
          .filter((x) => x !== null);
        const m = median(at);
        if (m !== null && m > TOL) firstWrong = Math.round(m);
      }
      if (!seen || s.t > (first ?? 0) + SAMPLE_MS) continue;
      if (!shown) {
        gapAt ??= s.t;
        continue;
      }
      if (gapAt !== null) {
        gaps.push([Math.round(gapAt), Math.round(s.t)]);
        gapAt = null;
      }
      const bl = s.lm.box;
      if (bl && bl[2] > 0 && n.boxRel)
        vsBox = Math.max(
          vsBox ?? 0,
          Math.abs(v[0] - bl[0] - n.boxRel[0]),
          Math.abs(v[1] - bl[1] - n.boxRel[1]),
        );
      n.lms.forEach((l, i) => {
        const lm = s.lm[l.key];
        if (lm && l.rel)
          drifts[i] = Math.max(
            drifts[i],
            Math.abs(v[0] - lm[0] - l.rel[0]),
            Math.abs(v[1] - lm[1] - l.rel[1]),
          );
      });
    }
    if (gapAt !== null) gaps.push([Math.round(gapAt), 'end']);
    const last = d.samples.at(-1);
    const found = n.lms.filter((l) => last?.lm[l.key] && l.rel);
    res[n.name] = {
      first: first === undefined ? null : Math.round(first),
      afterPlain: first !== undefined && plainFirst !== undefined ? Math.round(first - plainFirst) : null,
      gaps,
      drift: found.length
        ? Math.round(
            median(
              n.lms.map((l, i) => (last?.lm[l.key] && l.rel ? drifts[i] : null)).filter((x) => x !== null),
            ) * 10,
          ) / 10
        : null,
      drifts: drifts.map((x) => Math.round(x)),
      landmarks: `${found.length}/${n.lms.length}`,
      firstWrong,
      vsBox: vsBox === null ? null : Math.round(vsBox),
      shownAtEnd: !!last?.n[n.id]?.[4],
    };
  }
  const last = d.samples.at(-1);
  const tr = last?.tr;
  return { notes: res, tray: tr ? Number(tr[3]) || (tr[0] ? Number(tr[1]) || 0 : 0) || tr[2].length : 0 };
}

async function launchWith(exts) {
  const profile = mkdtempSync(join(tmpdir(), 'ad-notes-site-'));
  const ctx = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    viewport: { width: 1280, height: 900 },
    args: exts.length
      ? [`--disable-extensions-except=${exts.join(',')}`, `--load-extension=${exts.join(',')}`]
      : [],
  });
  return {
    ctx,
    close: async () => {
      await ctx.close().catch(() => {});
      rmSync(profile, { recursive: true, force: true });
    },
  };
}

/** Open the page (and the article it links to), take the consent choice, and say whether it refused. */
async function open(page, s, url) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await sleep(4000);
  let consent = await decline(page);
  let at = url;
  if (s.follow) {
    const href = await page
      .locator(s.follow)
      .first()
      .getAttribute('href')
      .catch(() => null);
    if (!href) throw new Error('no link to follow');
    at = new URL(href, page.url()).href;
    await page.goto(at, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(4000);
    consent ??= await decline(page);
  }
  const text = (
    (await page
      .locator('body')
      .textContent()
      .catch(() => '')) ?? ''
  ).trim();
  if (
    /do not scrape|access denied|are you a robot|unusual traffic|verify you are human/i.test(
      text.slice(0, 600),
    )
  )
    throw new Error(`the page refused: ${text.replace(/\s+/g, ' ').slice(0, 80)}`);
  return { consent, url: at };
}

async function site(s, url) {
  const r = {
    name: s.name,
    kind: s.kind,
    url,
    cpu: CPU,
    net: NET || 'none',
    loads: [],
    notes: [],
    problems: [],
  };
  const b = await launchWith([extDir, probeDir]);
  try {
    const sw = b.ctx.serviceWorkers()[0] ?? (await b.ctx.waitForEvent('serviceworker'));
    const ext = await b.ctx.newPage();
    await ext.goto(`chrome-extension://${new URL(sw.url()).host}/pdf.html`);
    const page = await b.ctx.newPage();
    const o = await open(page, s, url);
    r.url = o.url;
    r.consent = o.consent;
    await sleep(2000);
    if (!(await pick(page, s.embed))) {
      r.problems.push(`no box for ${s.embed}`);
      return r;
    }
    await sleep(600);
    const at = await pick(page, s.embed);
    r.box = { tag: at.tag, ...at.box };
    const bx = at.box;
    const plans = [
      { name: 'inside', pts: zig({ x: bx.x + bx.w / 2, y: bx.y + bx.h / 2 }), lms: at.lmBox },
      {
        name: 'acrossEdge',
        finger: true,
        pts: wave({ x: bx.x - 50, y: bx.y + bx.h / 3 }, { x: bx.x + 50, y: bx.y + bx.h / 3 + 10 }),
        lms: at.lmBox,
      },
      {
        name: 'beside',
        pts: zig({ x: Math.min(bx.x + bx.w + 30, at.vw - 30), y: bx.y + 30 }, 30, 26),
        lms: at.lmBeside,
      },
    ];
    if (at.plain)
      plans.push({
        name: 'plain',
        pts: zig({ x: at.plain.x + Math.min(120, at.plain.w / 2), y: at.plain.y + 10 }, 80, 14),
        lms: at.lmPlain,
      });
    const lmText = {};
    // Pen strokes first, Draw off; then the finger stroke across the edge, Draw on.
    plans.sort((a, b) => Number(!!a.finger) - Number(!!b.finger));
    for (const p of plans) {
      const before = new Set((await storedNotes(ext)).map((n) => n.id));
      const mid = p.pts[Math.floor(p.pts.length / 2)];
      r.under ??= {};
      r.under[p.name] = await under(page, mid).catch(() => []);
      if (p.finger) {
        await drawOn(ext, page, true);
        await finger(page, p.pts);
      } else await stroke(page, p.pts);
      let n = null;
      for (let i = 0; i < 40 && !n; i++) {
        await sleep(200);
        n = (await storedNotes(ext)).find((x) => !before.has(x.id)) ?? null;
      }
      if (!n) {
        const w = await warning(page);
        r.problems.push(`${p.name}: not stored${w ? `; the bar says: ${w}` : ''}`);
        continue;
      }
      const lms = p.lms.map((snippet, i) => ({ key: `${p.name}:${i}`, snippet }));
      for (const l of lms) lmText[l.key] = l.snippet;
      r.notes.push({
        name: p.name,
        id: n.id,
        anchor: `${n.type}${n.box ? '+box' : ''}${n.refs ? `+refs${n.refs}` : ''} at ${n.path ?? '?'}${n.quote ? ` "${n.quote}"` : ''}`,
        lms,
      });
      await sleep(1700);
    }
    if (plans.some((p) => p.finger)) await drawOn(ext, page, false);
    // Every note the page stored, and whether all of them survive the store's own reading.
    await page.evaluate(
      ([l, b]) => {
        sessionStorage.setItem('adprobe-lmtext', JSON.stringify(l));
        sessionStorage.setItem('adprobe-lm', JSON.stringify({ box: b }));
      },
      [lmText, at.boxPath],
    );
    await sleep(800);
    const d0 = await dump(page);
    const last = d0?.samples.at(-1);
    for (const n of r.notes) {
      const v = last?.n[n.id];
      n.writtenShown = !!v?.[4];
      n.at = v?.[4] ? [Math.round(v[0]), Math.round(v[1])] : null;
      const bl = last?.lm.box;
      n.boxRel = v?.[4] && bl ? [v[0] - bl[0], v[1] - bl[1]] : null;
      for (const l of n.lms) {
        const lm = last?.lm[l.key];
        l.rel = v?.[4] && lm ? [v[0] - lm[0], v[1] - lm[1]] : null;
      }
    }
    r.boxAtWrite = await boxNow(page, s.embed, at.index);
    const cdp = await throttle(page);
    for (let i = 0; i < LOADS; i++) {
      await page.reload({ waitUntil: 'commit', timeout: 90000 });
      await page.waitForLoadState('domcontentloaded', { timeout: 90000 }).catch(() => {});
      await page.evaluate((y) => scrollTo(0, y), at.scrollY).catch(() => {});
      await sleep(SAMPLE_MS * Math.max(1, CPU / 2) + 1500);
      await page.evaluate((y) => scrollTo(0, y), at.scrollY).catch(() => {});
      const d = await dump(page);
      if (!d) {
        r.problems.push(`load ${i + 1}: the probe did not answer`);
        continue;
      }
      if (RAW)
        writeFileSync(join(out, `raw-${s.name.replace(/\W+/g, '-')}-${i + 1}.json`), JSON.stringify(d));
      const j = judge(d, r.notes);
      // Where each note and each of its landmarks ended, less where they were when written, at the
      // same scroll: a landmark that moved is the page moving; a note that moved alone is the note.
      const end = d.samples.at(-1);
      for (const n of r.notes) {
        const v = end?.n[n.id];
        j.notes[n.name].moved =
          v?.[4] && n.at ? [Math.round(v[0]) - n.at[0], Math.round(v[1]) - n.at[1]] : null;
        j.notes[n.name].lmMoved = n.lms.map((l) => {
          const lm = end?.lm[l.key];
          return lm && l.rel && n.at ? Math.round(lm[1] - (n.at[1] - l.rel[1])) : null;
        });
      }
      r.loads.push({ ...j, box: await boxNow(page, s.embed, at.index), warn: await warning(page) });
    }
    await cdp?.detach().catch(() => {});
    r.stored = (await storedNotes(ext)).length;
    r.records = await records(ext);
    writeFileSync(join(out, `records-${s.name.replace(/\W+/g, '-')}.json`), JSON.stringify(r.records));
  } catch (e) {
    r.problems.push(String(e?.message ?? e).split('\n')[0]);
  } finally {
    await b.close();
  }
  return r;
}

/**
 * PageInk's cost on the main thread: one load with it and one with no extension, twice, each in a
 * fresh profile. The profile with PageInk holds the notes written on this page earlier, so the
 * viewer loads and places them as it would for a reader. Measured 8 s after the load starts
 * (longer under a CPU throttle): scripting and task time from the browser's own counters, long
 * tasks from the page, the load event, and PageInk's own marks (bench build).
 */
async function cost(url, recs) {
  const one = async (withInk) => {
    const b = await launchWith(withInk ? [extDir] : []);
    try {
      if (withInk && recs) {
        const sw = b.ctx.serviceWorkers()[0] ?? (await b.ctx.waitForEvent('serviceworker'));
        const ext = await b.ctx.newPage();
        await ext.goto(`chrome-extension://${new URL(sw.url()).host}/pdf.html`);
        await ext.evaluate((items) => chrome.storage.local.set(items), recs);
        await ext.close();
      }
      const page = await b.ctx.newPage();
      await page.addInitScript(() => {
        const w = window;
        w.__long = [];
        try {
          new PerformanceObserver((l) => {
            for (const e of l.getEntries()) w.__long.push(Math.round(e.duration));
          }).observe({ type: 'longtask', buffered: true });
        } catch {}
      });
      const cdp = await throttle(page);
      const m = await b.ctx.newCDPSession(page);
      await m.send('Performance.enable');
      await page.goto(url, { waitUntil: 'commit', timeout: 90000 });
      await sleep(8000 * Math.max(1, CPU / 2));
      const { metrics } = await m.send('Performance.getMetrics');
      const get = (k) => Math.round((metrics.find((x) => x.name === k)?.value ?? 0) * 1000);
      const pg = await page.evaluate(() => {
        const nav = performance.getEntriesByType('navigation')[0];
        const ink = {};
        for (const e of performance.getEntriesByType('measure'))
          if (e.name.startsWith('ink:')) ink[e.name] = Math.round(e.duration);
        return { long: window.__long, load: Math.round(nav?.loadEventEnd ?? 0), ink };
      });
      await cdp?.detach().catch(() => {});
      return {
        script: get('ScriptDuration'),
        task: get('TaskDuration'),
        longCount: pg.long.length,
        longMs: pg.long.reduce((a, x) => a + x, 0),
        loadEvent: pg.load,
        ink: pg.ink,
      };
    } finally {
      await b.close();
    }
  };
  const res = { with: [], without: [] };
  for (let i = 0; i < 2; i++) {
    res.with.push(await one(true));
    res.without.push(await one(false));
  }
  return res;
}

function table(r) {
  const lines = [`\n${r.name} (${r.kind}) cpu x${r.cpu}, network ${r.net}`, r.url];
  if (r.box)
    lines.push(
      `box: ${r.box.tag} ${Math.round(r.box.w)} by ${Math.round(r.box.h)}; consent: ${r.consent ?? 'none taken'}; box at write ${JSON.stringify(r.boxAtWrite)}`,
    );
  for (const n of r.notes)
    lines.push(`note ${n.name}: anchor ${n.anchor}, drawn when written: ${n.writtenShown ? 'yes' : 'no'}`);
  for (const [k, v] of Object.entries(r.under ?? {})) lines.push(`under ${k}: ${v.join(' < ')}`);
  for (const p of r.problems) lines.push(`problem: ${p}`);
  lines.push(
    'note        load  first ms  after plain  gaps  drift px (each)    wrong first  shown  tray  box  note moved x,y / landmarks moved y',
  );
  for (const [i, l] of r.loads.entries())
    for (const [name, n] of Object.entries(l.notes))
      lines.push(
        `${name.padEnd(11)} ${String(i + 1).padStart(4)}  ${String(n.first ?? '-').padStart(8)}  ${String(n.afterPlain ?? '-').padStart(11)}  ${String(n.gaps.length).padStart(4)}  ${`${n.drift ?? '-'} (${n.drifts.join(',')}; ${n.landmarks})`.padEnd(18)} ${String(n.firstWrong ?? '-').padStart(11)}  ${n.shownAtEnd ? 'yes' : 'no '}   ${String(l.tray).padStart(4)}  ${JSON.stringify(l.box)}  ${JSON.stringify(n.moved)} / ${JSON.stringify(n.lmMoved)} / against the box ${n.vsBox ?? '-'}${l.warn ? ` bar: ${l.warn}` : ''}`,
      );
  if (r.cost) {
    const avg = (xs, k) => Math.round(xs.reduce((a, x) => a + x[k], 0) / xs.length);
    lines.push(
      `cost, mean of 2 loads, with PageInk / without: scripting ${avg(r.cost.with, 'script')} / ${avg(r.cost.without, 'script')} ms, tasks ${avg(r.cost.with, 'task')} / ${avg(r.cost.without, 'task')} ms, long tasks ${avg(r.cost.with, 'longCount')} (${avg(r.cost.with, 'longMs')} ms) / ${avg(r.cost.without, 'longCount')} (${avg(r.cost.without, 'longMs')} ms), load event ${avg(r.cost.with, 'loadEvent')} / ${avg(r.cost.without, 'loadEvent')} ms`,
    );
    lines.push(`PageInk marks: ${r.cost.with.map((x) => JSON.stringify(x.ink)).join(' ; ')}`);
  }
  return lines.join('\n');
}

async function main() {
  mkdirSync(out, { recursive: true });
  const results = [];
  const lab = await serveLab();
  try {
    for (const s of SITES) {
      if (ONLY && !s.name.includes(ONLY)) continue;
      const url = s.url === 'LAB' ? lab.url : s.url;
      const r = await site(s, url);
      if (COST && !r.problems.some((p) => p.startsWith('the page refused'))) {
        try {
          r.cost = await cost(r.url ?? url, r.records);
        } catch (e) {
          r.problems.push(`cost: ${String(e?.message ?? e).split('\n')[0]}`);
        }
      }
      delete r.records;
      results.push(r);
      console.log(table(r));
      writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 2));
    }
  } finally {
    lab.close();
  }
  writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 2));
  writeFileSync(join(out, 'tables.txt'), results.map(table).join('\n'));
  console.log(`\nwrote ${join(out, 'results.json')}`);
}

await main();
