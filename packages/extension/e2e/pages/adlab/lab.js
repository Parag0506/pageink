// The ad lab: a news page with ad slots and embedded frames that can play every case.
// The setup comes from localStorage "adlab" (JSON), so the page's address never changes between
// cases. ?ads=<origin> names the origin the ads come from (another port is another origin).
// Each slot (sa, sb: two side by side; sc: in the text; sd: in the scrolling box; se: in the
// sticky bar; sp: a player the page's own script builds from ordinary elements) takes these
// options:
//   at: ms before it fills, or "never", or "scroll" (fills on the first scroll)
//   creative: "fixed" (default), "random" (another ad each load), or a number
//   size: "fixed" (default), "random" (another size each load), or [w, h]
//   frame: "cross" (default), "same", "blank", "sandbox", "nest2", "nest3", "silent", or "div":
//     no frame, but elements a script puts into the page, whose inner markup and words change
//     while they play and differ on each load (the default for sp)
//   collapse, expand, move, remove: ms after it filled; replace: every that many ms
//   insert: "random" (sc only: between another pair of paragraphs each load)
//   boot: ms (it starts 15 px high and grows to its size after that long, in a slot that keeps room)
// Page options: swap (ms: sa and sb trade places), reserve (false: slots keep no room),
// banner { at, h, off } (a cookie banner above everything), inner { at, h } (a block inside the
// slots' section, right above them), notice { h, off } (a notice bar
// there at load), image (ms: a picture with no set size above the boxes), font (ms: a font swap),
// tick (clocks, a counter and a price change every second), same (Beijing shows Tokyo's time),
// reorder (ms: the Tokyo clock moves to the front of the row), rtl, rerender (ms: the boxes' section
// is built again with the same content), gone (ms: the boxes' section is removed for good),
// video { at }, doc { change, gone } (ms: a line is added at the top of the document frame; gone:
// it holds other words), doc2 { change } (the same for the document frame of another origin), rail
// { at, drop } (the "most viewed" list a script builds, in another order on each load),
// silent (address for the "silent" frame kind), float { kind } (a player that floats in a corner
// while its slot is out of view, below), band (a sticky banner with an ad at the end of the article,
// stuck to the bottom of the screen above the bar while the page above it scrolls).
// window.adlab: route(name) and home() for a page app route, log of what happened and when.
(() => {
  const q = new URLSearchParams(location.search);
  const ads = q.get('ads') || location.origin;
  let cfg = {};
  try {
    cfg = JSON.parse(localStorage.getItem('adlab') || '{}');
  } catch {}
  const loads = Number(localStorage.getItem('adlab-loads') || 0) + 1;
  localStorage.setItem('adlab-loads', String(loads));
  const log = [];
  const note = (ev, what) => log.push({ t: Math.round(performance.now()), ev, what });
  const $ = (id) => document.getElementById(id);

  if (cfg.rtl) document.documentElement.dir = 'rtl';
  if (cfg.reserve === false) document.body.classList.remove('reserve');

  const SIZES = {
    sa: [
      [300, 250],
      [250, 250],
      [336, 280],
      [300, 100],
      [300, 600],
    ],
    sb: [
      [300, 250],
      [250, 250],
      [336, 280],
      [300, 100],
      [300, 600],
    ],
    sc: [
      [728, 90],
      [468, 60],
      [728, 250],
      [600, 120],
    ],
    sd: [
      [300, 100],
      [320, 50],
      [300, 250],
    ],
    se: [
      [728, 90],
      [320, 50],
      [468, 60],
    ],
    sp: [
      [480, 200],
      [400, 225],
      [480, 120],
    ],
  };
  const sizeOf = (id, o) => {
    if (Array.isArray(o.size)) return o.size;
    const list = SIZES[id];
    if (o.size === 'random') return list[loads % list.length];
    return list[0];
  };
  const creativeOf = (o, k) => {
    if (typeof o.creative === 'number') return o.creative;
    if (o.creative === 'random') return Math.floor(Math.random() * 1e6);
    return 100 + k;
  };
  const markup = (n, w, h) => {
    const hue = (n * 47) % 360;
    const things = ['hot dogs', 'garden tools', 'winter boots', 'river cruises', 'coffee beans', 'bicycles'];
    return (
      '<!doctype html><html><head><meta charset="utf-8"><style>' +
      `body{margin:0;width:${w}px;height:${h}px;overflow:hidden;font:15px/1.4 sans-serif;` +
      `background:hsl(${hue} 60% 88%)}b{display:block;font-size:18px;padding:8px}p{margin:0 8px}</style></head>` +
      `<body><b>Offer ${n}: ${things[n % things.length]}</b><p>Save ${n % 90}% this week only.</p></body></html>`
    );
  };
  const srcOf = (base, n, w, h) => `${base}/adlab/creative.html?n=${n}&w=${w}&h=${h}`;

  // Elements a script builds into the page, as an ad network or a video player does: their markup
  // has another shape on each load, and their words and elements change while they play.
  const injected = (n, w, h) => {
    const d = document.createElement('div');
    d.className = 'adc';
    d.style.cssText = `width:${w}px;height:${h}px;overflow:hidden;position:relative;background:hsl(${(n * 47) % 360} 50% 30%);color:#fff;font:14px/1.4 sans-serif`;
    let t = 0;
    const build = () => {
      const parts = [];
      const k = 1 + ((n + t) % 3);
      for (let i = 0; i < k; i++)
        parts.push(`<span class="p${(n + i + t) % 5}">Live ${n % 97}.${t}.${i}</span>`);
      d.innerHTML =
        `<div class="ttl t${n % 7}">Now playing: clip ${n} part ${t}</div>` +
        `<div class="bd">${parts.join(' ')}</div>` +
        `<div class="ctl" style="position:absolute;left:8px;bottom:6px">0:${String(t % 60).padStart(2, '0')} / 3:12</div>`;
    };
    build();
    const iv = setInterval(() => {
      if (!d.isConnected && t > 0) return clearInterval(iv);
      t++;
      build();
    }, 400);
    return d;
  };
  const setSize = (f, w, h) => {
    if (f.localName === 'iframe') {
      f.width = String(w);
      f.height = String(h);
    } else {
      f.style.width = `${w}px`;
      f.style.height = `${h}px`;
    }
  };
  const sizeNow = (f) =>
    f.localName === 'iframe' ? [Number(f.width), Number(f.height)] : [f.offsetWidth, f.offsetHeight];

  // One ad frame of a kind.
  const frameOf = (kind, n, w, h) => {
    if (kind === 'div') return injected(n, w, h);
    const f = document.createElement('iframe');
    f.width = String(w);
    f.height = String(h);
    f.setAttribute('scrolling', 'no');
    f.title = 'Advertisement';
    if (kind === 'same') f.src = srcOf(location.origin, n, w, h);
    else if (kind === 'sandbox') {
      f.setAttribute('sandbox', '');
      f.srcdoc = markup(n, w, h);
    } else if (kind === 'nest2' || kind === 'nest3')
      f.src = `${ads}/adlab/nest.html?depth=${kind === 'nest2' ? 1 : 2}&n=${n}&w=${w}&h=${h}`;
    else if (kind === 'silent') f.src = cfg.silent || 'about:blank';
    else if (kind !== 'blank') f.src = srcOf(ads, n, w, h);
    return f;
  };

  const slots = cfg.slots || {};
  const timers = [];
  const later = (ms, fn) => timers.push(setTimeout(fn, ms));
  let filled = 0;

  const fill = (id) => {
    const el = $(id);
    if (!el) return;
    const o = slots[id] || {};
    const [w, h] = sizeOf(id, o);
    const kind = o.frame || (id === 'sp' ? 'div' : 'cross');
    const f = frameOf(kind, creativeOf(o, filled++), w, h);
    el.replaceChildren(f);
    // A frame that boots small and grows to its size, as a code sandbox's preview does: inside a
    // box that hugs it and a padded box round that, so both wrappers grow with it too.
    if (o.boot !== undefined) {
      const pad = document.createElement('div');
      pad.className = 'pad';
      const hug = document.createElement('div');
      hug.className = 'hug';
      el.replaceChildren(pad);
      pad.append(hug);
      hug.append(f);
      setSize(f, w - 64, 15);
      later(o.boot, () => setSize(f, w - 64, h - 64));
    }
    if (kind === 'blank') {
      const d = f.contentDocument;
      d.open();
      d.write(markup(creativeOf(o, filled), w, h));
      d.close();
    }
    note('fill', id);
  };

  const behave = (id) => {
    const o = slots[id] || {};
    if (o.collapse !== undefined)
      later(o.collapse, () => {
        const el = $(id);
        if (!el) return;
        el.style.minHeight = '0';
        el.style.minWidth = '0';
        const f = el.firstElementChild;
        if (f) setSize(f, 0, 0);
        note('collapse', id);
      });
    if (o.expand !== undefined)
      later(o.expand, () => {
        const f = $(id)?.firstElementChild;
        if (!f) return;
        const [w, h] = sizeNow(f);
        setSize(f, w + 60, h + 200);
        note('expand', id);
      });
    if (o.replace) timers.push(setInterval(() => fill(id), o.replace));
    if (o.move !== undefined)
      later(o.move, () => {
        const el = $(id);
        if (!el) return;
        $('p6').after(el);
        note('move', id);
      });
    if (o.remove !== undefined)
      later(o.remove, () => {
        $(id)?.remove();
        note('remove', id);
      });
  };

  const start = (id) => {
    const o = slots[id] || {};
    const at = o.at ?? 0;
    if (at === 'never') return;
    const go = () => {
      fill(id);
      behave(id);
    };
    if (at === 'scroll') {
      const once = () => {
        removeEventListener('scroll', once, true);
        go();
      };
      addEventListener('scroll', once, true);
    } else if (at === 0) go();
    else later(at, go);
  };

  // The in-text slot between another pair of paragraphs on each load.
  if (slots.sc?.insert === 'random') {
    const after = ['p3', 'p4', 'p5', 'p6'][loads % 4];
    $(after).after($('sc'));
    note('insert', after);
  }
  // The pristine boxes' section and page, before any ad is in, for the cases that build them again.
  const pristine = { pairsec: $('pairsec').cloneNode(true), main: $('main').cloneNode(true) };

  const startAll = () => {
    for (const id of ['sa', 'sb', 'sc', 'sd', 'se', 'sp']) start(id);
  };
  startAll();

  // The video-like frame and the document frame.
  const video = () => {
    const v = $('video');
    if (v) v.src = `${ads}/adlab/video.html`;
  };
  const docQuery = (o) => {
    const q = new URLSearchParams();
    if (o?.change !== undefined) q.set('change', String(o.change));
    if (o?.gone) q.set('gone', '1');
    return q.size ? `?${q}` : '';
  };
  const docFrame = () => {
    const d = $('doc');
    if (d) d.src = `/adlab/doc.html${docQuery(cfg.doc)}`;
    const d2 = $('doc2');
    if (d2) d2.src = `${ads}/adlab/doc.html${docQuery(cfg.doc2)}`;
  };
  // A list a script builds after load, as a news site's "most viewed" is: in another order on each
  // load (rail { at: ms, drop: true to leave out the "Harbour lights" item }).
  const RAIL = [
    'Harbour lights that kept the clock towers honest',
    'Why railway time won over sun time',
    'A watchmaker remembers the telegraph signal',
    'The meridian meeting that settled it',
    'Two clocks on one tower, for a generation',
  ];
  later(cfg.rail?.at ?? 800, () => {
    const ol = $('rail');
    if (!ol) return;
    const items = RAIL.filter((t) => !(cfg.rail?.drop && t.startsWith('Harbour')));
    const k = loads % items.length;
    ol.replaceChildren(
      ...[...items.slice(k), ...items.slice(0, k)].map((t) => {
        const li = document.createElement('li');
        li.textContent = t;
        return li;
      }),
    );
    note('rail', String(k));
  });
  if (cfg.video?.at) later(cfg.video.at, video);
  else video();
  docFrame();

  if (cfg.swap !== undefined)
    later(cfg.swap, () => {
      const a = $('sa');
      const b = $('sb');
      const mark = document.createElement('i');
      a.replaceWith(mark);
      b.replaceWith(a);
      mark.replaceWith(b);
      note('swap', 'sa sb');
    });

  if (cfg.band) {
    const b = document.createElement('div');
    b.id = 'band';
    b.dataset.lm = 'band';
    b.style.cssText =
      'position:sticky;bottom:110px;height:70px;margin-top:12px;background:#e8f0ff;display:flex;align-items:center;justify-content:center';
    b.innerHTML = `<iframe id="bandad" title="Advertisement" src="${ads}/adlab/creative.html?n=7&w=320&h=50" style="border:0;display:block;width:320px;height:50px"></iframe>`;
    $('main').append(b);
  }
  if (cfg.notice) {
    const n = document.createElement('div');
    n.className = 'banner';
    n.id = 'notice';
    n.style.height = `${cfg.notice.h ?? 60}px`;
    n.textContent = 'Notice: the site will be down for an hour tonight.';
    document.body.prepend(n);
    if (cfg.notice.off !== undefined)
      later(cfg.notice.off, () => {
        n.remove();
        note('notice-off', '');
      });
  }
  if (cfg.banner)
    later(cfg.banner.at ?? 1000, () => {
      const b = document.createElement('div');
      b.className = 'banner';
      b.id = 'cookie';
      b.style.height = `${cfg.banner.h ?? 90}px`;
      b.textContent = 'This site uses cookies. Accept or decline.';
      document.body.prepend(b);
      note('banner', '');
      if (cfg.banner.off !== undefined)
        later(cfg.banner.off - (cfg.banner.at ?? 1000), () => {
          b.remove();
          note('banner-off', '');
        });
    });
  // A block that comes inside the slots' own section, above the slots, after the first paint.
  if (cfg.inner)
    later(cfg.inner.at ?? 300, () => {
      const b = document.createElement('div');
      b.id = 'inner-block';
      b.className = 'banner';
      b.style.height = `${cfg.inner.h ?? 81}px`;
      b.textContent = 'Before you begin: read the overview of keys and quotas.';
      $('pair')?.before(b);
      note('inner', '');
    });
  if (cfg.image !== undefined)
    later(cfg.image, () => {
      const img = document.createElement('img');
      img.id = 'late-img';
      img.alt = 'Clock tower';
      img.style.display = 'block';
      img.src =
        'data:image/svg+xml,' +
        encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="120"><rect width="600" height="120" fill="#cde"/></svg>',
        );
      $('pairsec').before(img);
      note('image', '');
    });
  if (cfg.font !== undefined)
    later(cfg.font, () => {
      document.body.style.fontFamily = 'Georgia, serif';
      document.body.style.fontSize = '17px';
      note('font', '');
    });
  if (cfg.tick) {
    let k = 0;
    timers.push(
      setInterval(() => {
        k++;
        for (const t of document.querySelectorAll('#clocks .t')) {
          const [h, m] = t.textContent.split(':');
          const mm = (Number.parseInt(m, 10) + 1) % 60;
          t.textContent = `${h}:${String(mm).padStart(2, '0')}${m.slice(2)}`;
        }
        if (cfg.same) {
          const tk = document.querySelector('#c-tk .t');
          const bj = document.querySelector('#c-bj .t');
          if (tk && bj) bj.textContent = tk.textContent;
        }
        const c = $('count');
        if (c) c.textContent = String(1204 + k * 3);
        const p = $('price');
        if (p) p.textContent = `$2,${315 + (k % 7)}.${String((k * 13) % 100).padStart(2, '0')}`;
      }, 1000),
    );
  }
  if (cfg.same) {
    const tk = document.querySelector('#c-tk .t');
    const bj = document.querySelector('#c-bj .t');
    if (tk && bj) bj.textContent = tk.textContent;
  }
  if (cfg.reorder !== undefined)
    later(cfg.reorder, () => {
      $('clocks').prepend($('c-tk'));
      note('reorder', 'c-tk');
    });
  if (cfg.rerender !== undefined)
    later(cfg.rerender, () => {
      $('pairsec').replaceWith(pristine.pairsec.cloneNode(true));
      for (const id of ['sa', 'sb']) fill(id);
      note('rerender', '');
    });
  if (cfg.gone !== undefined)
    later(cfg.gone, () => {
      $('pairsec').remove();
      note('gone', '');
    });

  // A player that floats, as on time.is and many news sites: when its slot scrolls out of view the
  // player pops out into the bottom right corner, smaller, above the sticky bar, and stays there
  // while the page scrolls; when the slot shows again it goes back. float { kind }:
  //   "a": the same element made fixed, with a placeholder of its height left in the slot
  //   "a-bare": the same, with no placeholder: the slot keeps no room and the page below moves up
  //   "b", "b-bare": the player moved into a fixed box, with or without a placeholder
  //   "c": a second player in a fixed box while the first is hidden; "c-paused": the first stays
  //   "d", "d-bare": the video frame element made fixed, with or without a placeholder
  //   "e", "e-bare": the same element made fixed flush across the top of the screen, as a sticky
  //     player on a phone, with or without a placeholder
  //   swap: ms after the first float, the floating video frame is swapped for a video element
  // a, b and c float the player the page's script builds (sp), d the video frame. A mark of the
  // page's own at the screen's bottom right corner (corner) measures a note on the floating player.
  // turn: the page as on a tablet that turns: the video frame sits at the right of its column, and
  // below 900 px wide it is 0.8 times as big, as sites size their players with the screen.
  if (cfg.turn) {
    const t = document.createElement('style');
    t.textContent =
      '#video { margin-left: auto; } @media (max-width: 900px) { #video { width: 384px; height: 216px; } }';
    document.head.append(t);
  }
  if (cfg.float) {
    const kind = cfg.float.kind || 'a';
    const frame = kind[0] === 'd';
    const bare = kind.endsWith('bare');
    const css = document.createElement('style');
    css.textContent =
      '.afloat{position:fixed!important;right:16px;bottom:120px;width:240px!important;height:135px!important;z-index:9;margin:0}' +
      '#dock{position:fixed;right:16px;bottom:120px;width:240px;height:135px;z-index:9}' +
      '#dock>*{width:240px!important;height:135px!important}' +
      '#corner{position:fixed;right:0;bottom:0;width:2px;height:2px}' +
      '.aedge{position:fixed!important;left:0;right:0;top:0;width:auto!important;height:180px!important;z-index:9;margin:0}';
    document.head.append(css);
    const corner = document.createElement('div');
    corner.id = 'corner';
    corner.dataset.lm = 'corner';
    document.body.append(corner);
    const slot = $(frame ? 'vidfig' : 'sp');
    let on = false;
    let ph = null;
    let first = null;
    let swapped = false;
    const float = () => {
      const pl = frame ? $('video') : slot.firstElementChild;
      if (!pl) return;
      on = true;
      first = pl;
      if (!bare && kind[0] !== 'c') {
        ph = document.createElement('div');
        ph.style.height = `${pl.offsetHeight}px`;
        pl.before(ph);
      }
      if (bare) slot.style.minHeight = '0';
      if (kind[0] === 'a' || frame) pl.classList.add('afloat');
      else if (kind[0] === 'e') pl.classList.add('aedge');
      else {
        const dock = document.createElement('div');
        dock.id = 'dock';
        document.body.append(dock);
        if (kind[0] === 'b') dock.append(pl);
        else {
          dock.append(injected(500, 240, 135));
          if (kind === 'c') pl.style.visibility = 'hidden';
        }
      }
      note('float', kind);
      // float.swap: that many ms after it floats, the floating player's frame is swapped for a video
      // element of another id, as a player swaps an ad break for the video.
      if (cfg.float.swap !== undefined && !swapped) {
        swapped = true;
        setTimeout(() => {
          if (!on || !first || first.localName !== 'iframe') return;
          const f = document.createElement('video');
          f.className = first.className;
          f.style.cssText = 'display:block;background:#2a3a2a';
          f.id = `${first.id}2`;
          first.replaceWith(f);
          first = f;
          note('swap', kind);
        }, cfg.float.swap);
      }
    };
    const back = () => {
      on = false;
      if (kind[0] === 'b' && first) slot.prepend(first);
      first?.classList.remove('afloat', 'aedge');
      if (first) first.style.visibility = '';
      ph?.remove();
      ph = null;
      slot.style.minHeight = '';
      $('dock')?.remove();
      note('back', kind);
    };
    const check = () => {
      const r = slot.getBoundingClientRect();
      if (!on && r.bottom < 0) float();
      else if (on && r.bottom >= 0) back();
    };
    addEventListener('scroll', check, { passive: true });
    // A load scrolled past the slot, as a reload keeps the place: the player floats from the start.
    addEventListener('load', check);
    check();
  }

  // A page app route: another view in place of the article, and back.
  const route = (name) => {
    if (name === 'home') {
      const m = pristine.main.cloneNode(true);
      $('main').replaceWith(m);
      startAll();
      video();
      docFrame();
    } else {
      const m = document.createElement('main');
      m.id = 'main';
      m.innerHTML = `<h1>${name}</h1><p>Another view of the page app, with words of its own.</p>`;
      $('main').replaceWith(m);
    }
    note('route', name);
  };
  addEventListener('popstate', () => route(location.hash.startsWith('#/') ? location.hash.slice(2) : 'home'));
  window.adlab = {
    log,
    loads,
    route: (name) => {
      history.pushState(null, '', `#/${name}`);
      route(name);
    },
    home: () => history.back(),
  };
})();
