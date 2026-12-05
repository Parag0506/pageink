#!/usr/bin/env node
/**
 * Ad notes on live pages. Not part of the test run: run it by hand.
 *
 *   node scripts/ad-notes-sites.mjs --out <folder> [--loads 3] [--only time.is]
 *
 * Loads the bench build (wxt build --mode bench) and the ad notes probe (e2e/ad-notes/probe) in
 * headless Chromium, opens each page below, and writes four notes with a pen at places on the
 * screen: inside an ad or embed, across its left edge, just beside it, and on plain text. Then it
 * reloads the page a few times and records per note: ms from the start of the load to the first
 * time it shows, gaps in what it shows (sampled every 50 ms for 5 s), its drift against the page's
 * own landmark next to it, and the moved notes count. It writes results.json and prints a table
 * per page.
 *
 * It is gentle: a few loads per page, no sign-in, no forms. Where a consent banner offers a choice,
 * it takes the one that declines what is not needed, and if it finds none it leaves the banner.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const here = import.meta.dirname;
const extDir = resolve(here, '../.output/chrome-mv3-bench');
const probeDir = resolve(here, '../e2e/ad-notes/probe');

const args = process.argv.slice(2);
const arg = (k, d) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const out = resolve(arg('out', join(tmpdir(), 'ad-notes-sites')));
const LOADS = Number(arg('loads', 3));
const ONLY = arg('only', '');
const SAMPLE_MS = 5000;

/**
 * The pages. `embed` picks the box to write over: an ad slot, a video or a frame. `follow` opens
 * the first link that matches on the page first, for a news article that changes every day.
 */
const SITES = [
  // time.is answers a headless browser with "Please do not scrape our pages!". The runner respects
  // that: it notes the answer and goes on. The local lab (e2e/pages/adlab) plays its layout.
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
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Click a button that declines what is not needed, in the page or a consent frame. */
async function decline(page) {
  const words =
    /^(reject all|reject|decline|decline all|refuse all|only necessary|necessary only|use necessary cookies only|continue without accepting|deny|i do not accept|do not accept|manage choices then reject)$/i;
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

const zig = (c, w = 60, h = 26) => {
  const pts = [];
  for (let i = 0; i <= 24; i++) {
    const f = i / 24;
    pts.push({
      x: c.x - w / 2 + w * f,
      y: c.y + (i % 8 < 4 ? -h / 2 + (h * (i % 4)) / 4 : h / 2 - (h * (i % 4)) / 4),
    });
  }
  return pts;
};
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
        setTimeout(() => done(null), 5000);
      }),
  );

/**
 * Pick the box and the places on the screen, with the page scrolled so the box is near the top.
 * Each note gets a landmark: the nearest block of the page's own words above it, by a CSS path
 * that the probe looks up on every sample.
 */
async function pick(page, sel) {
  return page.evaluate((sel) => {
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width >= 120 && r.height >= 50 && cs.visibility !== 'hidden' && cs.display !== 'none';
    };
    const boxes = [...document.querySelectorAll(sel)].filter(visible);
    const box = boxes.find((b) => b.getBoundingClientRect().top + scrollY > 80) ?? boxes[0];
    if (!box) return null;
    scrollTo(0, Math.max(0, box.getBoundingClientRect().top + scrollY - 220));
    const pathOf = (el) => {
      if (el.id && /^[A-Za-z][\w-]*$/.test(el.id) && !/\d{3,}/.test(el.id)) return `#${el.id}`;
      const parts = [];
      for (let e = el; e && e !== document.body; e = e.parentElement) {
        if (e.id && /^[A-Za-z][\w-]*$/.test(e.id) && !/\d{3,}/.test(e.id)) {
          parts.unshift(`#${e.id}`);
          return parts.join(' > ');
        }
        let i = 1;
        for (let s = e.previousElementSibling; s; s = s.previousElementSibling)
          if (s.localName === e.localName) i++;
        parts.unshift(`${e.localName}:nth-of-type(${i})`);
      }
      return `body > ${parts.join(' > ')}`;
    };
    const words = [...document.querySelectorAll('p, h1, h2, h3, li, td')].filter((e) => {
      if (box.contains(e) || e.contains(box) || e.closest('iframe, [id*="ad"], [class*="ad-"]')) return false;
      const r = e.getBoundingClientRect();
      return (e.textContent ?? '').trim().length > 40 && r.width > 100 && r.height > 10 && r.height < 300;
    });
    const r = box.getBoundingClientRect();
    // The landmark of the box: the nearest block of words above it, else below it.
    const above = words
      .filter((e) => e.getBoundingClientRect().bottom <= r.top + 4)
      .sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0];
    const below = words
      .filter((e) => e.getBoundingClientRect().top >= r.bottom - 4)
      .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0];
    const lm = above ?? below;
    // Plain words on the screen, away from the box.
    const plain = words.find((e) => {
      const q = e.getBoundingClientRect();
      return q.top > 40 && q.bottom < innerHeight - 120 && (q.bottom < r.top - 30 || q.top > r.bottom + 30);
    });
    const p = plain?.getBoundingClientRect();
    return {
      tag: box.localName,
      box: { x: r.left, y: r.top, w: r.width, h: r.height },
      lm: lm ? pathOf(lm) : null,
      plain: p ? { x: p.left, y: p.top, w: p.width, h: p.height } : null,
      plainLm: plain ? pathOf(plain) : null,
      scrollY,
      vw: innerWidth,
    };
  }, sel);
}

async function noteIds(ext) {
  return ext.evaluate(async () => {
    const all = await chrome.storage.local.get(null);
    const ids = [];
    for (const [k, v] of Object.entries(all))
      if (k.startsWith('p:')) for (const n of v.notes ?? []) ids.push(n.id);
    return ids;
  });
}

function judge(d, notes) {
  const res = {};
  const plain = notes.find((n) => n.name === 'plain');
  const plainFirst = plain ? d.first[plain.id] : undefined;
  for (const n of notes) {
    const first = d.first[n.id];
    let seen = false;
    let gapAt = null;
    const gaps = [];
    let drift = 0;
    for (const s of d.samples) {
      const v = s.n[n.id];
      const shown = !!v?.[4];
      if (shown) seen = true;
      if (!seen || s.t > (first ?? 0) + SAMPLE_MS) continue;
      if (!shown) {
        gapAt ??= s.t;
        continue;
      }
      if (gapAt !== null) {
        gaps.push([Math.round(gapAt), Math.round(s.t)]);
        gapAt = null;
      }
      const lm = s.lm[n.name];
      if (lm && n.rel)
        drift = Math.max(drift, Math.abs(v[0] - lm[0] - n.rel[0]), Math.abs(v[1] - lm[1] - n.rel[1]));
    }
    if (gapAt !== null) gaps.push([Math.round(gapAt), 'end']);
    const last = d.samples.at(-1);
    res[n.name] = {
      first: first === undefined ? null : Math.round(first),
      afterPlain: first !== undefined && plainFirst !== undefined ? Math.round(first - plainFirst) : null,
      gaps,
      drift: Math.round(drift * 10) / 10,
      shownAtEnd: !!last?.n[n.id]?.[4],
      landmarkFound: !!last?.lm[n.name],
    };
  }
  const last = d.samples.at(-1);
  return {
    notes: res,
    tray: last ? Number(last.tr[3] || 0) || (last.tr[0] ? Number(last.tr[1]) || 0 : 0) : 0,
  };
}

async function site(ctx, ext, s) {
  const r = { name: s.name, kind: s.kind, url: s.url, loads: [], notes: [], problems: [] };
  const page = await ctx.newPage();
  try {
    await page.goto(s.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await sleep(4000);
    r.consent = await decline(page);
    if (s.follow) {
      const href = await page
        .locator(s.follow)
        .first()
        .getAttribute('href')
        .catch(() => null);
      if (!href) throw new Error('no article link to follow');
      r.url = new URL(href, page.url()).href;
      await page.goto(r.url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await sleep(4000);
      r.consent ??= await decline(page);
    }
    await sleep(2000);
    const at = await pick(page, s.embed);
    if (!at) {
      const said = (
        await page
          .locator('body')
          .textContent()
          .catch(() => '')
      )
        .trim()
        .slice(0, 80);
      throw new Error(`no box for ${s.embed}; the page says: ${said}`);
    }
    await sleep(600);
    // The box again, after the scroll.
    const again = await pick(page, s.embed);
    r.box = { tag: again.tag, ...again.box };
    const b = again.box;
    const plans = [
      { name: 'inside', pts: zig({ x: b.x + b.w / 2, y: b.y + b.h / 2 }), lm: again.lm },
      {
        name: 'acrossEdge',
        pts: wave({ x: b.x - 50, y: b.y + b.h / 3 }, { x: b.x + 50, y: b.y + b.h / 3 + 10 }),
        lm: again.lm,
      },
      {
        name: 'beside',
        pts: zig({ x: Math.min(b.x + b.w + 30, again.vw - 30), y: b.y + 30 }, 30, 26),
        lm: again.lm,
      },
    ];
    if (again.plain)
      plans.push({
        name: 'plain',
        pts: zig({ x: again.plain.x + Math.min(120, again.plain.w / 2), y: again.plain.y + 10 }, 80, 14),
        lm: again.plainLm,
      });
    const lms = {};
    for (const p of plans) {
      const before = new Set(await noteIds(ext));
      await stroke(page, p.pts);
      let id = null;
      for (let i = 0; i < 40 && !id; i++) {
        await sleep(200);
        id = (await noteIds(ext)).find((x) => !before.has(x)) ?? null;
      }
      if (!id) {
        r.problems.push(`${p.name}: not stored`);
        continue;
      }
      r.notes.push({ name: p.name, id, lm: p.lm });
      if (p.lm) lms[p.name] = p.lm;
      await sleep(1700);
    }
    // The probe looks up each note's landmark by name.
    await page.evaluate((l) => sessionStorage.setItem('adprobe-lm', JSON.stringify(l)), lms);
    await sleep(800);
    const d0 = await dump(page);
    const last = d0?.samples.at(-1);
    for (const n of r.notes) {
      const v = last?.n[n.id];
      const lm = last?.lm[n.name];
      n.rel = v?.[4] && lm ? [v[0] - lm[0], v[1] - lm[1]] : null;
      n.writtenShown = !!v?.[4];
    }
    for (let i = 0; i < LOADS; i++) {
      await page.reload({ waitUntil: 'commit', timeout: 45000 });
      await page.waitForLoadState('domcontentloaded').catch(() => {});
      await page.evaluate((y) => scrollTo(0, y), again.scrollY).catch(() => {});
      await sleep(SAMPLE_MS + 1500);
      await page.evaluate((y) => scrollTo(0, y), again.scrollY).catch(() => {});
      const d = await dump(page);
      if (!d) {
        r.problems.push(`load ${i + 1}: the probe did not answer`);
        continue;
      }
      r.loads.push(judge(d, r.notes));
    }
  } catch (e) {
    r.problems.push(String(e?.message ?? e).split('\n')[0]);
  } finally {
    await page.close().catch(() => {});
  }
  return r;
}

function table(r) {
  const lines = [`\n${r.name} (${r.kind})`, r.url];
  if (r.box)
    lines.push(
      `box: ${r.box.tag} ${Math.round(r.box.w)} by ${Math.round(r.box.h)}; consent: ${r.consent ?? 'none taken'}`,
    );
  for (const p of r.problems) lines.push(`problem: ${p}`);
  lines.push('note        load  first ms  after plain  gaps  drift px  shown  landmark  tray');
  for (const [i, l] of r.loads.entries())
    for (const [name, n] of Object.entries(l.notes))
      lines.push(
        `${name.padEnd(11)} ${String(i + 1).padStart(4)}  ${String(n.first ?? '-').padStart(8)}  ${String(n.afterPlain ?? '-').padStart(11)}  ${String(n.gaps.length).padStart(4)}  ${String(n.landmarkFound ? n.drift : '-').padStart(8)}  ${n.shownAtEnd ? 'yes' : 'no '}    ${n.landmarkFound ? 'yes' : 'no '}       ${l.tray}`,
      );
  return lines.join('\n');
}

async function main() {
  mkdirSync(out, { recursive: true });
  const results = [];
  for (const s of SITES) {
    if (ONLY && !s.name.includes(ONLY)) continue;
    // A fresh profile per page, so no page sees another's notes or cookies.
    const profile = mkdtempSync(join(tmpdir(), 'ad-notes-site-'));
    const ctx = await chromium.launchPersistentContext(profile, {
      channel: 'chromium',
      headless: true,
      viewport: { width: 1280, height: 900 },
      args: [`--disable-extensions-except=${extDir},${probeDir}`, `--load-extension=${extDir},${probeDir}`],
    });
    try {
      const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker'));
      const ext = await ctx.newPage();
      await ext.goto(`chrome-extension://${new URL(sw.url()).host}/pdf.html`);
      const r = await site(ctx, ext, s);
      results.push(r);
      console.log(table(r));
    } finally {
      await ctx.close().catch(() => {});
      rmSync(profile, { recursive: true, force: true });
    }
    writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 2));
  }
  writeFileSync(join(out, 'results.json'), JSON.stringify(results, null, 2));
  writeFileSync(join(out, 'tables.txt'), results.map(table).join('\n'));
  console.log(`\nwrote ${join(out, 'results.json')}`);
}

await main();
