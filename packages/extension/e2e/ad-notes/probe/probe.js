// Tests only. Watches the notes PageInk draws in its closed layer and the page's own landmarks.
// It writes nothing to the page. Every 50 ms, right after a frame is painted and before the page
// changes again, it reads each note:
// its box, whether it shows, and how many of its strokes show. It also reads the box of every
// landmark (elements with data-lm, also inside frames the page can read, the selectors in
// sessionStorage "adprobe-lm", the blocks whose words start as in "adprobe-lmtext", and the start
// of words inside a block as in "adprobe-lmrange") and the
// moved notes count and markers. It keeps a sample only when something changed. For the first
// 15 s it also checks every frame, so the time a note first shows is exact to a frame.
// The page asks with postMessage({ adProbe: 'dump' }) or ({ adProbe: 'clear' }).
(() => {
  const SAMPLE_MS = 50;
  const FIRST_MS = 15000;
  const MAX = 6000;
  let samples = [];
  let taken = 0;
  let last = '';
  const first = {};
  let root = null;

  const layer = () => {
    if (root?.host?.isConnected) return root;
    root = null;
    const html = document.documentElement;
    if (!html) return null;
    for (const c of html.children) {
      if (c.localName !== 'ink-layer') continue;
      const r = chrome.dom.openOrClosedShadowRoot(c);
      if (r) root = r;
    }
    return root;
  };

  const r1 = (v) => Math.round(v * 10) / 10;

  // False when the element or one above it in the layer is not painted.
  const painted = (el, top) => {
    let alpha = 1;
    for (let e = el; e && e !== top; e = e.parentNode) {
      if (e.nodeType !== 1) break;
      const cs = getComputedStyle(e);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      alpha *= Number(cs.opacity || 1);
      if (alpha <= 0.01) return false;
    }
    const host = top.host;
    if (host) {
      const cs = getComputedStyle(host);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity || 1) <= 0.01)
        return false;
    }
    return true;
  };

  // The client box a clip-path on the element or above it leaves, or null for none.
  const clipOf = (el, top) => {
    let box = null;
    for (let e = el; e && e !== top && e.nodeType === 1; e = e.parentNode) {
      const ref = e.getAttribute?.('clip-path');
      const m = ref && /url\(#([^)]+)\)/.exec(ref);
      if (!m) continue;
      const rect = top.getElementById?.(m[1])?.querySelector('rect');
      const ctm = e.getScreenCTM?.();
      if (!rect || !ctm) continue;
      const x = Number(rect.getAttribute('x') || 0);
      const y = Number(rect.getAttribute('y') || 0);
      const w = Number(rect.getAttribute('width') || 0);
      const h = Number(rect.getAttribute('height') || 0);
      const p = (px, py) => ({ x: ctm.a * px + ctm.c * py + ctm.e, y: ctm.b * px + ctm.d * py + ctm.f });
      const a = p(x, y);
      const b = p(x + w, y + h);
      const c = {
        l: Math.min(a.x, b.x),
        t: Math.min(a.y, b.y),
        r: Math.max(a.x, b.x),
        b: Math.max(a.y, b.y),
      };
      box = box
        ? {
            l: Math.max(box.l, c.l),
            t: Math.max(box.t, c.t),
            r: Math.min(box.r, c.r),
            b: Math.min(box.b, c.b),
          }
        : c;
    }
    return box;
  };

  // Each note: [x, y, w, h, shown, strokes shown, strokes in all], client px.
  const readNotes = (top) => {
    const acc = new Map();
    for (const g of top.querySelectorAll('g[data-note]')) {
      const id = g.dataset.note;
      if (!id) continue;
      const parts = g.querySelectorAll('path[data-stroke], [data-mark]');
      if (!parts.length) continue;
      const a = acc.get(id) ?? { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity, vis: 0, all: 0 };
      acc.set(id, a);
      const clip = clipOf(g, top);
      for (const p of parts) {
        a.all++;
        const r = p.getBoundingClientRect();
        if (r.width <= 0 && r.height <= 0) continue;
        if (!painted(p, top)) continue;
        if (clip && (r.right <= clip.l || r.left >= clip.r || r.bottom <= clip.t || r.top >= clip.b))
          continue;
        a.vis++;
        a.l = Math.min(a.l, r.left);
        a.t = Math.min(a.t, r.top);
        a.r = Math.max(a.r, r.right);
        a.b = Math.max(a.b, r.bottom);
      }
    }
    const out = {};
    for (const [id, a] of acc) {
      out[id] = a.vis
        ? [r1(a.l), r1(a.t), r1(a.r - a.l), r1(a.b - a.t), 1, a.vis, a.all]
        : [0, 0, 0, 0, 0, 0, a.all];
    }
    return out;
  };

  // Text landmarks: blocks of the page's own words found again by how their words start.
  const BLOCKS = 'p, h1, h2, h3, h4, li, td, th, figcaption, dd, dt, blockquote';
  const norm = (t) => (t ?? '').replace(/\s+/g, ' ').trim();
  const found = new Map();
  const byText = (snippet) => {
    const had = found.get(snippet);
    if (had?.isConnected && norm(had.textContent).startsWith(snippet)) return had;
    for (const el of document.querySelectorAll(BLOCKS))
      if (norm(el.textContent).startsWith(snippet)) {
        found.set(snippet, el);
        return el;
      }
    found.delete(snippet);
    return null;
  };

  const landmarks = () => {
    const out = {};
    const add = (name, el, dx = 0, dy = 0) => {
      if (!el || name in out) return;
      const r = el.getBoundingClientRect();
      out[name] = [r1(r.left + dx), r1(r.top + dy), r1(r.width), r1(r.height)];
    };
    for (const el of document.querySelectorAll('[data-lm]')) add(el.getAttribute('data-lm'), el);
    // Landmarks inside frames this page can read, in the page's coordinates.
    for (const f of document.querySelectorAll('iframe')) {
      let d = null;
      try {
        d = f.contentDocument;
      } catch {}
      if (!d) continue;
      const fr = f.getBoundingClientRect();
      for (const el of d.querySelectorAll('[data-lm]'))
        add(el.getAttribute('data-lm'), el, fr.left + f.clientLeft, fr.top + f.clientTop);
    }
    try {
      const more = JSON.parse(sessionStorage.getItem('adprobe-lm') || '{}');
      for (const [name, sel] of Object.entries(more)) add(name, document.querySelector(sel));
      const text = JSON.parse(sessionStorage.getItem('adprobe-lmtext') || '{}');
      for (const [name, snippet] of Object.entries(text)) add(name, byText(snippet));
      // Word landmarks: the start of some words inside a block, wherever they wrap to.
      const ranges = JSON.parse(sessionStorage.getItem('adprobe-lmrange') || '{}');
      for (const [name, { sel, text: words }] of Object.entries(ranges)) {
        const el = document.querySelector(sel);
        if (!el || name in out) continue;
        const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = w.nextNode(); n; n = w.nextNode()) {
          const i = n.textContent.indexOf(words);
          if (i < 0) continue;
          const r = document.createRange();
          r.setStart(n, i);
          r.setEnd(n, i + words.length);
          const q = r.getClientRects()[0];
          if (q) out[name] = [r1(q.left), r1(q.top), r1(q.width), r1(q.height)];
          break;
        }
      }
    } catch {}
    return out;
  };

  // [badge shown, badge text, ids of moved note markers, tray count]
  const tray = (top) => {
    const b = top.querySelector('.badge');
    const shown = !!b && !b.hidden && getComputedStyle(b).display !== 'none';
    const mk = [...top.querySelectorAll('.mks button.mk')].map((m) => m.dataset.note ?? '');
    const cnt = top.querySelector('.iu [aria-controls="iu-tray"] .cnt')?.textContent ?? '';
    return [shown ? 1 : 0, shown ? (b.textContent ?? '') : '', mk, cnt];
  };

  const take = () => {
    const t = r1(performance.now());
    const top = layer();
    const n = top ? readNotes(top) : {};
    for (const [id, v] of Object.entries(n)) if (v[4] && first[id] === undefined) first[id] = t;
    const s = { n, lm: landmarks(), tr: top ? tray(top) : [0, '', [], ''] };
    taken++;
    const key = JSON.stringify(s);
    if (key === last) return;
    last = key;
    samples.push({ t, ...s });
    if (samples.length > MAX) samples = samples.slice(-MAX);
  };

  // The page changed after the last painted frame: what a read sees now was never painted, and
  // PageInk places its notes only in the next frame. Such a sample is skipped (three in a row at
  // most). Changes inside PageInk's own layer do not count.
  let dirty = false;
  let skipped = 0;
  const own = (n) => {
    for (let e = n; e; e = e.parentNode) if (e.localName === 'ink-layer') return true;
    return false;
  };
  const mo = new MutationObserver((recs) => {
    for (const r of recs)
      if (!own(r.target)) {
        dirty = true;
        return;
      }
  });
  const watchDoc = () => {
    if (document.documentElement)
      mo.observe(document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
  };
  if (document.documentElement) watchDoc();
  else
    new MutationObserver((_, o) => {
      if (!document.documentElement) return;
      o.disconnect();
      watchDoc();
    }).observe(document, { childList: true });
  addEventListener('resize', () => {
    dirty = true;
  });
  // The browser can apply a new window size or zoom after a frame is painted and before the read.
  // The read then lays out the page at the new size, but the resize event and PageInk's pass only
  // come in the next frame. So the size the frame saw is kept and compared at the read.
  const size = () => {
    const v = visualViewport;
    return `${innerWidth},${innerHeight},${v?.width},${v?.height},${v?.scale}`;
  };
  let seen = '';
  let skips = 0;
  let sized = 0;

  // A sample right after the next painted frame, or now when no frame comes in time.
  let pending = false;
  const tick = () => {
    if (pending) return;
    pending = true;
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      pending = false;
      const resized = size() !== seen;
      if ((dirty || resized) && skipped < 3) {
        skipped++;
        skips++;
        if (resized) sized++;
        return;
      }
      skipped = 0;
      take();
    };
    requestAnimationFrame(() => {
      dirty = false;
      seen = size();
      setTimeout(go, 0);
    });
    setTimeout(go, SAMPLE_MS * 2);
  };
  setInterval(tick, SAMPLE_MS);

  // Every frame for the first seconds: the first time each note shows.
  const watch = (ft) => {
    const top = layer();
    if (top) {
      const n = readNotes(top);
      for (const [id, v] of Object.entries(n)) if (v[4] && first[id] === undefined) first[id] = r1(ft);
    }
    if (performance.now() < FIRST_MS) requestAnimationFrame(watch);
  };
  requestAnimationFrame(watch);

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || typeof e.data.adProbe !== 'string') return;
    if (e.data.adProbe === 'clear') {
      samples = [];
      last = '';
      window.postMessage({ adProbeCleared: true }, '*');
      return;
    }
    if (e.data.adProbe === 'dump') {
      take();
      window.postMessage(
        { adProbeData: { first, samples, taken, skips, sized, now: performance.now() } },
        '*',
      );
    }
  });
})();
