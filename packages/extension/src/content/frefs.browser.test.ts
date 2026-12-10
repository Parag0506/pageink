/**
 * A note on an app's content shows only while what it was written on is shown (./frefs.ts with
 * ./held.ts). The app switches views inside its frame: a section hidden by its attribute or by
 * display none, a mount whose content is replaced, a hash change, a render that makes the same
 * nodes again. The note hides before the next frame is painted when its words go, and comes back
 * on them when they come back. After a change of the frame's width its ink is on its words again
 * within 1 px, in the frame of the change.
 */
import type { FrameRef, Held, Point } from 'pageink-core/types';
import { afterEach, expect, test } from 'vitest';
import { frefs } from './frefs';
import { type Holder, holder } from './held';

afterEach(() => {
  document.body.innerHTML = '';
});

const filler = (n: number, f: (i: number) => string) =>
  Array.from({ length: n }, (_, i) => `<p>${f(i + 1)}</p>`).join('');

/**
 * View A and view B of an app: made-up words, a sticky header, a document that scrolls. Both have
 * "12 crates" inside a line of other words, and "Total 12 crates" as a line of its own; view C has
 * that line with the same words round it as view A.
 */
const A = `<h2>Orchard notes</h2><p id="a1">The plum trees along the north wall need pruning before spring.</p>${filler(6, (i) => `Orchard bed ${i} was mulched and its stakes checked after the storm.`)}<p id="a2">Total 12 crates</p><p id="a3">Orchard total: 12 crates of pears this week.</p><p>Picked by the two of us over three days.</p>`;
const B = `<h2>Harbour log</h2><p id="b1">Three boats came in late, each with a full hold of mackerel.</p>${filler(6, (i) => `Mooring ${i} lost a fender; the lantern on the quay was lit at dusk.`)}<p id="b2">Total 12 crates</p><p id="b3">Harbour total: 12 crates of mackerel this week.</p><p>Landed at the east steps before the tide turned.</p>`;

async function app(width = 420): Promise<HTMLIFrameElement> {
  const f = document.createElement('iframe');
  f.style.cssText = `width:${width}px;height:320px;border:0;display:block`;
  const loaded = new Promise((r) => f.addEventListener('load', r, { once: true }));
  f.srcdoc =
    `<!doctype html><style>body{margin:0;font:16px/22px sans-serif;background:#fff}` +
    `header{position:sticky;top:0;height:48px;background:#eef;z-index:5}main{padding:0 12px}</style>` +
    `<header>App</header><main><section id="va">${A}</section><section id="vb" hidden>${B}</section>` +
    `<div id="mount"></div></main>`;
  document.body.append(f);
  await loaded;
  return f;
}

const raf = (w: Window) => new Promise<number>((r) => w.requestAnimationFrame(r));
/** Once the frame's next frame is painted: a task the frame's animation frame queues. */
const painted = (w: Window) =>
  new Promise<void>((r) =>
    w.requestAnimationFrame(() => {
      const ch = new (w as unknown as typeof globalThis).MessageChannel();
      ch.port1.onmessage = () => r();
      ch.port2.postMessage(0);
    }),
  );

/** The box of some words of an element on the frame's screen: their first line, where they wrap. */
function words(d: Document, id: string, text: string): DOMRect {
  const el = d.getElementById(id)!;
  const t = el.firstChild as Text;
  const i = t.data.indexOf(text);
  const r = d.createRange();
  r.setStart(t, i);
  r.setEnd(t, i + text.length);
  return r.getClientRects()[0]!;
}

/**
 * A pen stroke under some words, written as the page would give it back to the frame to draw: a
 * group at the stroke's place in the document. Returns the holder, the ink's offset from the words,
 * and the placements it was told.
 */
async function write(
  f: HTMLIFrameElement,
  id: string,
  text: string,
  o: { ref?: (pts: Point[]) => FrameRef | undefined; th?: 'light' | 'dark' } = {},
) {
  const w = f.contentWindow!;
  const d = f.contentDocument!;
  const r = words(d, id, text);
  // A line through the middle of the words.
  const mid = r.top + r.height / 2;
  const pts = Array.from({ length: 10 }, (_, i) => ({
    x: r.left + (r.width * i) / 9,
    y: mid - 1 + (i % 2) * 2,
  }));
  const ref = o.ref ? o.ref(pts) : frefs.at(d, pts, { x: w.scrollX, y: w.scrollY });
  const x = r.left + w.scrollX;
  const y = mid - 1 + w.scrollY;
  const held: Held = {
    v: 1,
    b: 'multiply',
    g: [[0, `translate(${x} ${y})`, ['#123456', `M0 0L${r.width} 0L${r.width} 3L0 3Z`]]],
    i: ['n1'],
    n: { n1: { ...(ref ? { r: ref } : {}), ...(o.th ? { th: o.th } : {}), w: [x, y] } },
  };
  const hold = holder(d);
  hold(held);
  const told: { p: Record<string, unknown>; n: Record<string, FrameRef> }[] = [];
  const fol = frefs.follow(d, hold.notes, hold.box, (p, n) => {
    hold.at(p);
    told.push({ p, n });
  });
  await raf(w);
  return { hold, fol, told, d, w, dx: x - w.scrollX - r.left, dy: y - w.scrollY - r.top };
}

/** How far the note's ink is from where it was written on its words, px; undefined when hidden. */
function off(t: { hold: Holder; d: Document; dx: number; dy: number }, id: string, text: string) {
  const at = t.hold.where('n1');
  if (!at) return undefined;
  const r = words(t.d, id, text);
  return Math.hypot(at.left - (r.left + t.dx), at.top - (r.top + t.dy));
}

const show = (d: Document, v: 'a' | 'b') => {
  d.getElementById('va')!.hidden = v !== 'a';
  d.getElementById('vb')!.hidden = v !== 'b';
};

test('a view hidden by its attribute: the note hides in the frame of the switch and comes back on its words', async () => {
  const f = await app();
  const t = await write(f, 'a1', 'plum trees');
  expect(off(t, 'a1', 'plum trees')).toBeLessThan(1);
  // The app shows view B and scrolls to its top, as it does on a switch.
  show(t.d, 'b');
  t.w.scrollTo(0, 0);
  // Before the browser paints again.
  await Promise.resolve();
  expect(t.hold.where('n1')).toBeUndefined();
  await raf(t.w);
  expect(t.hold.where('n1')).toBeUndefined();
  expect(t.told.at(-1)!.p).toEqual({ n1: 0 });
  show(t.d, 'a');
  await Promise.resolve();
  expect(off(t, 'a1', 'plum trees')).toBeLessThan(1);
  t.fol.stop();
});

test('a view hidden by display none, and a view that scrolled: on its words', async () => {
  const f = await app();
  f.contentWindow!.scrollTo(0, 60);
  const t = await write(f, 'a1', 'north wall');
  const va = t.d.getElementById('va')!;
  va.style.display = 'none';
  t.d.getElementById('vb')!.hidden = false;
  await Promise.resolve();
  expect(t.hold.where('n1')).toBeUndefined();
  va.style.display = '';
  t.d.getElementById('vb')!.hidden = true;
  await Promise.resolve();
  expect(off(t, 'a1', 'north wall')).toBeLessThan(1);
  t.fol.stop();
});

test('a mount whose content is replaced, and made again with equal nodes: hidden on the other view, never off its words', async () => {
  const f = await app();
  const d = f.contentDocument!;
  d.getElementById('va')!.hidden = true;
  const mount = d.getElementById('mount')!;
  mount.innerHTML = A.replaceAll('id="a', 'id="m');
  const t = await write(f, 'm1', 'north wall');
  expect(off(t, 'm1', 'north wall')).toBeLessThan(1);
  // The same view rendered again: new nodes, the same words. Measured in each frame.
  const seen: (number | undefined)[] = [];
  for (let i = 0; i < 6; i++) {
    mount.innerHTML = A.replaceAll('id="a', 'id="m');
    await Promise.resolve();
    seen.push(off(t, 'm1', 'north wall'));
    await raf(t.w);
    seen.push(off(t, 'm1', 'north wall'));
  }
  expect(seen.every((x) => x !== undefined && x < 1)).toBe(true);
  // Another view in the mount.
  mount.innerHTML = B.replaceAll('id="b', 'id="m');
  await Promise.resolve();
  expect(t.hold.where('n1')).toBeUndefined();
  mount.innerHTML = A.replaceAll('id="a', 'id="m');
  await Promise.resolve();
  expect(off(t, 'm1', 'north wall')).toBeLessThan(1);
  t.fol.stop();
});

test('a hash change inside the frame switches the view: hidden, then back with the hash', async () => {
  const f = await app();
  const w = f.contentWindow!;
  w.addEventListener('hashchange', () => {
    show(f.contentDocument!, w.location.hash === '#b' ? 'b' : 'a');
    w.scrollTo(0, 0);
  });
  w.scrollTo(0, 120);
  const t = await write(f, 'a1', 'pruning');
  w.location.hash = '#b';
  await new Promise((r) => w.addEventListener('hashchange', r, { once: true }));
  await Promise.resolve();
  expect(t.hold.where('n1')).toBeUndefined();
  w.location.hash = '#a';
  await new Promise((r) => w.addEventListener('hashchange', r, { once: true }));
  await Promise.resolve();
  expect(off(t, 'a1', 'pruning')).toBeLessThan(1);
  t.fol.stop();
});

test('two views with the same short words: the rules for repeats in the anchoring decide', async () => {
  const f = await app();
  const d = f.contentDocument!;
  d.getElementById('mount')!.innerHTML = '';
  // Short words inside a line whose other words differ in each view: the words round them must
  // agree, and they do not. The note does not go to view B.
  const t = await write(f, 'a3', '12 crates');
  show(t.d, 'b');
  await Promise.resolve();
  await raf(t.w);
  expect(t.hold.where('n1')).toBeUndefined();
  show(t.d, 'a');
  await Promise.resolve();
  expect(off(t, 'a3', '12 crates')).toBeLessThan(1);
  t.fol.stop();
  // A line of its own, "Total 12 crates", whole and the same in view B: the rule that a block
  // whose whole text is unchanged is the same block takes it, as on a page, when it is the only
  // one shown. The note shows on it there.
  const t2 = await write(f, 'a2', 'Total 12 crates');
  show(t2.d, 'b');
  await Promise.resolve();
  expect(off(t2, 'b2', 'Total 12 crates')).toBeLessThan(1);
  // Both views shown at once: the words round its own line agree, so it is on its own line.
  d.getElementById('va')!.hidden = false;
  await Promise.resolve();
  expect(off(t2, 'a2', 'Total 12 crates')).toBeLessThan(1);
  t2.fol.stop();
});

test('the view switched while the pen was down: the note is on the content the pen went down on', async () => {
  const f = await app();
  const d = f.contentDocument!;
  const w = f.contentWindow!;
  frefs.watch(d);
  const r = words(d, 'a1', 'plum trees');
  d.getElementById('a1')!.dispatchEvent(
    new PointerEvent('pointerdown', {
      bubbles: true,
      isPrimary: true,
      clientX: r.left + 2,
      clientY: r.bottom + 2,
    }),
  );
  // The app shows view B while the pen is still down; then the pen lifts.
  show(d, 'b');
  const t = await write(f, 'b1', 'Three boats', {
    ref: (pts) => frefs.at(d, pts, { x: w.scrollX, y: w.scrollY }),
  });
  expect(t.hold.where('n1')).toBeUndefined();
  show(d, 'a');
  await Promise.resolve();
  expect(t.hold.where('n1')).toBeDefined();
  t.fol.stop();
});

test('a note written before references: laid on the content under it when that agrees, else it waits', async () => {
  const f = await app();
  const t = await write(f, 'a1', 'plum trees', { ref: () => undefined, th: 'light' });
  // The view showing agrees: the note is laid there, and its references go to the page.
  expect(off(t, 'a1', 'plum trees')).toBeLessThan(1);
  expect(t.told.at(-1)!.n.n1?.a.quote.exact).toContain('plum');
  show(t.d, 'b');
  await Promise.resolve();
  expect(t.hold.where('n1')).toBeUndefined();
  t.fol.stop();
  // Written on a dark view: the light view showing now is not what it was written on.
  document.body.innerHTML = '';
  const f2 = await app();
  const t2 = await write(f2, 'a1', 'plum trees', { ref: () => undefined, th: 'dark' });
  expect(t2.hold.where('n1')).toBeUndefined();
  expect(t2.told.at(-1)!.n).toEqual({});
  t2.fol.stop();
});

test('a note written before references, scrolled down: a view that cannot scroll that far is not it, and it waits for one that can', async () => {
  // View A: 60 rows. View B: 20 rows, 600 px, which a frame 320 px high scrolls 280 px at most.
  const rows = (n: number, w: string) =>
    Array.from(
      { length: n },
      (_, i) =>
        `<p id="${w}${i + 1}">${w === 'a' ? 'Orchard' : 'Harbour'} row ${i + 1} with a few words on it</p>`,
    ).join('');
  const f = document.createElement('iframe');
  f.style.cssText = 'width:420px;height:320px;border:0;display:block';
  const loaded = new Promise((r) => f.addEventListener('load', r, { once: true }));
  f.srcdoc =
    '<!doctype html><style>body{margin:0;font:16px/22px sans-serif;background:#fff}p{margin:0;height:30px}</style>' +
    `<section id="va" hidden>${rows(60, 'a')}</section><section id="vb">${rows(20, 'b')}</section>`;
  document.body.append(f);
  await loaded;
  const w = f.contentWindow!;
  const d = f.contentDocument!;
  // Written on view A at a scroll of 400, on row 16 (document y 450 to 480): view B shows now,
  // scrolled to its end, with a row of words under that place too.
  w.scrollTo(0, 280);
  const x = 20;
  const y = 462;
  const held: Held = {
    v: 1,
    b: 'multiply',
    g: [[0, `translate(${x} ${y})`, ['#123456', 'M0 0L120 0L120 3L0 3Z']]],
    i: ['n1'],
    n: { n1: { th: 'light', w: [x, y], s: [0, 400] } },
  };
  const hold = holder(d);
  hold(held);
  const told: Record<string, FrameRef>[] = [];
  const fol = frefs.follow(d, hold.notes, hold.box, (p, n) => {
    hold.at(p);
    told.push(n);
  });
  await raf(w);
  // Before, it was laid on view B, which only reaches a scroll of 280.
  expect(hold.where('n1')).toBeUndefined();
  expect(told.at(-1) ?? {}).toEqual({});
  // View A, scrolled where it was written: laid there.
  d.getElementById('vb')!.hidden = true;
  d.getElementById('va')!.hidden = false;
  w.scrollTo(0, 400);
  await raf(w);
  await raf(w);
  expect(JSON.stringify(told.at(-1)?.n1?.a)).toContain('Orchard row 16');
  expect(hold.where('n1')).toBeDefined();
  fol.stop();
});

test('a width change of the frame: on its words within 1 px in every frame, words that wrap included', async () => {
  const f = await app(420);
  const t = await write(f, 'a1', 'before spring');
  const w = f.contentWindow!;
  const seen: number[] = [];
  const tops: number[] = [];
  let hidden = 0;
  for (const width of [300, 240, 520, 420, 260]) {
    f.style.width = `${width}px`;
    // Each frame from the change on, as painted.
    for (let i = 0; i < 3; i++) {
      await painted(w);
      const o = off(t, 'a1', 'before spring');
      if (o === undefined) hidden++;
      else seen.push(o);
    }
    tops.push(words(t.d, 'a1', 'before spring').left);
  }
  // The words did move: they wrap at another place in each width.
  expect(Math.max(...tops) - Math.min(...tops)).toBeGreaterThan(20);
  console.log(
    `width changes: largest distance ${Math.max(...seen).toFixed(2)} px over ${seen.length} frames, hidden ${hidden}`,
  );
  expect(hidden).toBe(0);
  expect(Math.max(...seen)).toBeLessThan(1);
  t.fol.stop();
});
