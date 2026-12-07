/**
 * A player that floats: when its slot scrolls out of view, the player pops out into a corner of
 * the screen, smaller, and stays there while the page scrolls; scrolled back, it returns to its
 * slot. Sites do it four ways: (a) the same element made fixed and smaller, with or without a
 * placeholder of its height left in the slot; (b) the player moved into a fixed box; (c) a second
 * player in a fixed box while the first is hidden or paused; (d) the player in a frame, and the
 * frame element made fixed. A note written over or across the player in its slot belongs to the
 * slot: it stays there and scrolls with the page while the player floats, and is over the player
 * again when it comes back. A note written on the floating player belongs to its corner of the
 * screen and is shown only while the player floats (docs/ANCHORING.md, "Players that float").
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { closeAll, drawn, openViewer, type Rig, until, wait } from '../app/testkit';
import type { memoryKV } from '../store/memory';
import type { Note, Placed, Rect } from '../types';
import { dropModel } from './text';
import { $, box, chunks, noteAt, STYLE, seed } from './written.testkit';

beforeAll(async () => {
  await page.viewport(820, 900);
});
afterAll(async () => {
  await page.viewport(414, 896);
});
afterEach(() => {
  closeAll();
  document.body.innerHTML = '';
  dropModel(document);
  scrollTo(0, 0);
});

/** How a site floats its player. */
type Kind = 'a' | 'a-bare' | 'a-row' | 'b' | 'b-bare' | 'c' | 'c-paused' | 'd' | 'd-bare' | 'd-row';
const KINDS: Kind[] = ['a', 'a-bare', 'a-row', 'b', 'b-bare', 'c', 'c-paused', 'd', 'd-bare', 'd-row'];

/** A player a script builds: a video, its title and its timer. */
const PLAYER = (id: string) =>
  `<div id="${id}" class="pl"><video style="display:block;width:100%;height:100%;background:#3a5a7a"></video><div class="ui" style="position:absolute;left:8px;bottom:6px;color:#fff;font-size:13px">0:02 / 0:30</div></div>`;
/** A player in a frame of another site. */
const FRAME = '<iframe id="pl" class="pl" title="Video" style="border:0;background:#3a5a7a"></iframe>';
const CSS = `<style>
  .pl{position:relative;display:block;width:480px;height:270px}
  .float{position:fixed!important;right:16px;bottom:16px;width:240px!important;height:135px!important;z-index:9}
  #dock{position:fixed;right:16px;bottom:16px;width:240px;height:135px;z-index:9}
  #dock .pl{width:240px;height:135px}
  .ph{height:270px}
  figure{margin:0}
</style>`;

/**
 * The page: a heading, words, the player's slot with its caption, then a long article. Returns
 * how the site floats the player and brings it back.
 */
function lab(kind: Kind) {
  const frame = kind.startsWith('d');
  const player = frame ? FRAME : PLAYER('pl');
  // A row as on a clock site: a still ad and the player side by side, wrappers with no ids, and
  // nothing kept in the player's place when it floats.
  const row = kind.endsWith('row');
  document.body.innerHTML = `${STYLE}${CSS}<main>
    <h1 id="h">Clock news of the day</h1>
    <p id="p1">The towns along the line set their clocks by one observatory once the railway came.</p>
    <h2 id="vh">A short clip about clocks</h2>
    ${
      row
        ? `<div class="row" style="display:flex;justify-content:space-between;height:280px;margin:0 -100px"><div class="still"><iframe title="Advertisement" style="border:0;display:block;width:300px;height:250px"></iframe></div><div class="spot">${player}</div></div><div id="fig"></div>`
        : `<figure id="fig"><div id="slot">${player}</div><figcaption id="cap">A clip that another site plays.</figcaption></figure>`
    }
    ${Array.from({ length: 30 }, (_, i) => `<p id="q${i}">Paragraph ${i + 1} of the article goes on about clocks, railways and the time of day in many towns.</p>`).join('')}
    </main>`;
  const pl = () => $('#pl');
  const bare = kind.endsWith('bare') || row;
  let ph: HTMLElement | null = null;
  const placeholder = () => {
    if (bare) return;
    ph = document.createElement('div');
    ph.className = 'ph';
    $('#slot').append(ph);
  };
  const float = () => {
    if (kind.startsWith('a') || kind.startsWith('d')) {
      placeholder();
      pl().classList.add('float');
    } else if (kind === 'b' || kind === 'b-bare') {
      const dock = document.createElement('div');
      dock.id = 'dock';
      document.body.append(dock);
      placeholder();
      dock.append(pl());
    } else {
      // A second player in a fixed box; the first is hidden, or paused where it is.
      const dock = document.createElement('div');
      dock.id = 'dock';
      dock.innerHTML = PLAYER('pl2');
      document.body.append(dock);
      if (kind === 'c') pl().style.visibility = 'hidden';
    }
  };
  const back = () => {
    if (kind === 'b' || kind === 'b-bare') $('#slot').prepend(pl());
    else if (kind === 'c' || kind === 'c-paused') pl().style.visibility = '';
    else pl().classList.remove('float');
    ph?.remove();
    ph = null;
    document.getElementById('dock')?.remove();
  };
  /** The player that shows while it floats. */
  const floating = () => (kind.startsWith('c') ? $('#pl2') : pl());
  return { float, back, floating };
}

/** The slot's top on the page: the place the page's own content gives it. */
const slotTop = () => $('#vh').getBoundingClientRect().bottom + scrollY;

/** Scroll so the slot is above the screen, as when a reader reads on. */
const past = (by = 120) => scrollTo(0, $('#fig').getBoundingClientRect().bottom + scrollY + by);

/** Opens a viewer and records every pass: placed notes, hidden ones and the tray. */
async function watch(kv: ReturnType<typeof memoryKV>) {
  const passes: { placed: Map<string, Placed>; hidden: Set<string>; tray: Set<string> }[] = [];
  const rig = await openViewer(kv, {
    hooks: {
      onPass(placed, hidden: readonly Note[], tray: readonly Note[]) {
        passes.push({
          placed: new Map(placed.map((p) => [p.id, p])),
          hidden: new Set(hidden.map((n) => n.id)),
          tray: new Set(tray.map((n) => n.id)),
        });
      },
    },
  });
  await rig.cmd();
  const now = () => passes.at(-1);
  const trayed = (id: string) => passes.some((p) => p.tray.has(id));
  return { rig, passes, now, trayed };
}

/** The notes written over the player in its slot: inside it and across its left edge. */
function slotNotes(): { inside: Note; edge: Note; words: Note } {
  const r = $('#pl').getBoundingClientRect();
  return {
    inside: noteAt({ x: r.left + scrollX + 180, y: r.top + scrollY + 90, w: 100, h: 60 }, chunks),
    // Half over the page and half over the player, one stroke.
    edge: noteAt({ x: r.left + scrollX - 60, y: r.top + scrollY + 120, w: 120, h: 50 }, chunks),
    words: noteAt(box($('#p1'), 40, 2, 120, 18)),
  };
}

/** Where a note is drawn, in document space, rounded. */
const at = (rig: Rig, id: string): Rect | null => {
  const d = drawn(rig, id);
  return d && { x: Math.round(d.x), y: Math.round(d.y), w: Math.round(d.w), h: Math.round(d.h) };
};
/** The largest difference between two rects, px; Infinity when one is missing. */
const off = (a: Rect | null, b: Rect | null): number =>
  a && b
    ? Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.w - b.w), Math.abs(a.h - b.h))
    : Infinity;

/**
 * Every frame for `ms`: the most the note was off from `want`, and the frames it was not drawn.
 * Run right after the page changed, it counts the frames of the switch.
 */
async function frames(rig: Rig, id: string, want: () => Rect | null, ms: number) {
  let worst = 0;
  let out = 0;
  const t0 = performance.now();
  while (performance.now() - t0 < ms) {
    await new Promise((r) => requestAnimationFrame(r));
    const d = at(rig, id);
    if (!d) out++;
    else worst = Math.max(worst, off(d, want()));
  }
  return { worst, out };
}

describe('a note written over a player in its slot', () => {
  test('stays at the slot and scrolls with the page while the player floats, and is over the player again when it comes back, in every kind of float', async () => {
    const seen: Record<string, unknown> = {};
    for (const kind of KINDS) {
      closeAll();
      lab(kind);
      const n = slotNotes();
      const kv = await seed([n.inside, n.edge, n.words]);
      const site = lab(kind);
      const w = await watch(kv);
      await until(() => !!at(w.rig, n.inside.id) && !!at(w.rig, n.edge.id), `${kind}: placed`);
      await wait(200);
      const top0 = slotTop();
      const was = { inside: at(w.rig, n.inside.id)!, edge: at(w.rig, n.edge.id)! };
      /** Where a note belongs now: as written, moved with the slot's place on the page. */
      const want = (r: Rect) => () => ({ ...r, y: r.y + Math.round(slotTop() - top0) });
      // Scrolled past the slot, the player floats.
      past();
      await wait(100);
      site.float();
      const sw = await frames(w.rig, n.inside.id, want(was.inside), 400);
      const swEdge = await frames(w.rig, n.edge.id, want(was.edge), 100);
      const p = w.now()!;
      const during = {
        inside: off(at(w.rig, n.inside.id), want(was.inside)()),
        edge: off(at(w.rig, n.edge.id), want(was.edge)()),
      };
      // Read on further: the player stays in its corner, the notes stay with the page.
      scrollBy(0, 300);
      await wait(200);
      const further = {
        inside: off(at(w.rig, n.inside.id), want(was.inside)()),
        edge: off(at(w.rig, n.edge.id), want(was.edge)()),
      };
      // Back at the top, the player returns to its slot.
      scrollTo(0, 0);
      await wait(100);
      site.back();
      const bk = await frames(w.rig, n.inside.id, want(was.inside), 400);
      const after = {
        inside: off(at(w.rig, n.inside.id), was.inside),
        edge: off(at(w.rig, n.edge.id), was.edge),
      };
      seen[kind] = {
        during,
        further,
        after,
        switchWorst: Math.max(sw.worst, swEdge.worst),
        switchOut: sw.out + swEdge.out,
        backWorst: bk.worst,
        backOut: bk.out,
        tray: w.trayed(n.inside.id) || w.trayed(n.edge.id),
        hidden: p.hidden.has(n.inside.id) || p.hidden.has(n.edge.id),
        method: `${p.placed.get(n.inside.id)?.method}/${p.placed.get(n.edge.id)?.method}`,
      };
    }
    const ok = (v: number) => v <= 2;
    const verdict = Object.fromEntries(
      Object.entries(seen).map(([k, v]) => {
        const s = v as Record<string, Record<string, number> | number | boolean | string>;
        const all = (o: unknown) => Object.values(o as Record<string, number>).every(ok);
        return [
          k,
          {
            during: all(s.during),
            further: all(s.further),
            after: all(s.after),
            switch: ok(s.switchWorst as number) && s.switchOut === 0,
            back: ok(s.backWorst as number) && s.backOut === 0,
            tray: s.tray,
            hidden: s.hidden,
          },
        ];
      }),
    );
    expect(verdict, JSON.stringify(seen)).toEqual(
      Object.fromEntries(
        KINDS.map((k) => [
          k,
          { during: true, further: true, after: true, switch: true, back: true, tray: false, hidden: false },
        ]),
      ),
    );
  }, 90_000);

  test('loaded while the player already floats, it is at the slot, out of the tray', async () => {
    const seen: Record<string, unknown> = {};
    for (const kind of KINDS) {
      closeAll();
      lab(kind);
      const n = slotNotes();
      // Where the slot's notes are drawn as written, with the player in its slot.
      const kv = await seed([n.inside, n.edge, n.words]);
      lab(kind);
      let w = await watch(kv);
      await until(() => !!at(w.rig, n.inside.id) && !!at(w.rig, n.edge.id), `${kind}: placed`);
      const was = { inside: at(w.rig, n.inside.id)!, edge: at(w.rig, n.edge.id)!, top: slotTop() };
      closeAll();
      // A load scrolled past the slot: the player floats from the start.
      const site = lab(kind);
      past();
      site.float();
      w = await watch(kv);
      await until(() => w.now()?.placed.has(n.words.id) ?? false, `${kind}: the page note`);
      await wait(400);
      const dy = Math.round(slotTop() - was.top);
      const want = (r: Rect) => ({ ...r, y: r.y + dy });
      seen[kind] = {
        inside: off(at(w.rig, n.inside.id), want(was.inside)),
        edge: off(at(w.rig, n.edge.id), want(was.edge)),
        tray: w.trayed(n.inside.id) || w.trayed(n.edge.id),
      };
    }
    expect(seen).toEqual(Object.fromEntries(KINDS.map((k) => [k, { inside: 0, edge: 0, tray: false }])));
  }, 60_000);
});

describe('a note written on the floating player', () => {
  /** A note on the player in its corner, written while it floats. */
  const write = (kind: Kind) => {
    const site = lab(kind);
    past();
    site.float();
    const r = site.floating().getBoundingClientRect();
    const n = noteAt({ x: r.left + scrollX + 60, y: r.top + scrollY + 40, w: 80, h: 40 }, chunks);
    return { n, screen: { x: Math.round(r.left + 60), y: Math.round(r.top + 40) } };
  };
  /** Where a note's ink is on the screen. */
  const onScreen = (rig: Rig, id: string) => {
    const d = drawn(rig, id);
    return d && { x: Math.round(d.x - scrollX), y: Math.round(d.y - scrollY) };
  };

  test('keeps the corner of the screen it was written in', () => {
    const seen: Record<string, unknown> = {};
    for (const kind of KINDS) {
      const { n } = write(kind);
      seen[kind] = n.anchor.refs?.map((f) => `${f.k}${f.k === 4 ? f.e : ''}${f.f ? 'f' : ''}`).join(' ');
      document.body.innerHTML = '';
      scrollTo(0, 0);
    }
    expect(seen).toEqual(Object.fromEntries(KINDS.map((k) => [k, '4brf'])));
  });

  test('is shown only while the player floats, at its corner, also on a load already scrolled past the slot', async () => {
    const seen: Record<string, unknown> = {};
    for (const kind of KINDS) {
      closeAll();
      const { n } = write(kind);
      const kv = await seed([n]);
      // Where it was written on the screen: its ink, drawn while the player floats.
      let site = lab(kind);
      past();
      site.float();
      let w = await watch(kv);
      await until(() => !!onScreen(w.rig, n.id), `${kind}: drawn while it floats`);
      await wait(200);
      const corner = onScreen(w.rig, n.id)!;
      scrollBy(0, 300);
      await wait(300);
      const further = onScreen(w.rig, n.id);
      // Back at the top: the player is in its slot, and the note is not shown, nor in the tray.
      scrollTo(0, 0);
      site.back();
      await wait(400);
      const atTop = { drawn: !!at(w.rig, n.id), hidden: !!w.now()?.hidden.has(n.id) };
      // Floats again.
      past();
      site.float();
      await wait(400);
      const again = onScreen(w.rig, n.id);
      const tray1 = w.trayed(n.id);
      closeAll();
      // A load at the top: the player is in its slot.
      site = lab(kind);
      w = await watch(kv);
      await wait(600);
      const loadTop = { drawn: !!at(w.rig, n.id), hidden: !!w.now()?.hidden.has(n.id) };
      const tray2 = w.trayed(n.id);
      closeAll();
      // A load already scrolled past the slot, the player floating from the start.
      site = lab(kind);
      past();
      site.float();
      w = await watch(kv);
      await until(() => !!onScreen(w.rig, n.id), `${kind}: drawn on a load while it floats`);
      const loadFloat = onScreen(w.rig, n.id);
      const near = (a: { x: number; y: number } | null) =>
        !!a && Math.abs(a.x - corner.x) <= 2 && Math.abs(a.y - corner.y) <= 2;
      seen[kind] = {
        further: near(further),
        atTop,
        again: near(again),
        loadTop,
        loadFloat: near(loadFloat),
        tray: tray1 || tray2 || w.trayed(n.id),
      };
    }
    const want = {
      further: true,
      atTop: { drawn: false, hidden: true },
      again: true,
      loadTop: { drawn: false, hidden: true },
      loadFloat: true,
      tray: false,
    };
    expect(seen).toEqual(Object.fromEntries(KINDS.map((k) => [k, want])));
  }, 90_000);
});
