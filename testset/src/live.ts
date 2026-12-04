// Live text pairs: pages whose words change while they are open, such as a clock, a counter, a
// price, a score or "3 minutes ago". Each element to write on carries data-ink-note, the same key
// on A and B, and that element is the truth. A defines window.__inkTick, which changes the live
// words as the page's own script would, so the harness can see them change while A is open. B is
// the page on a later visit.
import type { Pair } from './sources.ts';

const CSS = `body { margin: 0; font: 18px/1.5 Georgia, serif; color: #222; background: #fff; }
main { max-width: 720px; margin: 32px auto; padding: 0 20px; }
h1 { font-size: 30px; margin: 0 0 12px; } h2 { font-size: 22px; margin: 28px 0 8px; }
table { border-collapse: collapse; } td { padding: 4px 14px 4px 0; }
.feed { list-style: none; padding: 0; } .feed li { padding: 8px 0; border-bottom: 1px solid #ddd; }
.side { display: flex; gap: 32px; } .side div { min-width: 110px; }`;

const INTRO =
  'This page is kept by the harbour office. The figures below change through the day, and the text around them stays the same.';
const OUTRO =
  'Readers may write on any part of this page. A note written on a figure should stay with that figure when it changes.';

function page(title: string, body: string, script = ''): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><style>${CSS}</style></head>
<body><main><h1>${title}</h1><p>${INTRO}</p>
${body}
<p>${OUTRO}</p></main>${script ? `<script>${script}</script>` : ''}</body></html>
`;
}

/** A clock as a time page draws it: one span per digit. */
const digits = (t: string) => [...t].map((c) => (/\d/.test(c) ? `<span>${c}</span>` : c)).join('');

/** A script that sets the text of each [data-ink-note] key it is given, when the harness ticks. */
const tick = (to: Record<string, string>, clock?: string) =>
  `window.__inkTick = function () {
  var to = ${JSON.stringify(to)};
  for (var k in to) { var el = document.querySelector('[data-ink-note="' + k + '"]'); if (el) el.textContent = to[k]; }
  ${clock ? `var c = document.querySelector('[data-ink-note="clock"]'); c.innerHTML = ${JSON.stringify(digits(clock))};` : ''}
};`;

function clockBody(time: string, date: string): string {
  return `<h2>World clock</h2>
<div id="msg">Time in Boston, Massachusetts, United States now:</div>
<div id="clock0_bg" style="font-size:48px"><time id="clock" data-ink-note="clock">${digits(time)}</time></div>
<div id="dd">${date}</div>`;
}

function counterBody(visitors: string, stock: string): string {
  return `<h2>Today</h2>
<p>Visitors today: <b data-ink-note="visitors">${visitors}</b></p>
<p>Tickets left for the evening tour: <b data-ink-note="stock">${stock}</b></p>`;
}

function tickerBody(rows: [string, string, string][]): string {
  const li = rows
    .map(
      ([sym, px, chg]) =>
        `<li><span class="sym">${sym}</span> <span class="px" data-ink-note="${sym.toLowerCase()}">${px}</span> <span class="chg">${chg}</span></li>`,
    )
    .join('');
  return `<h2>Market</h2><ul class="feed ticker">${li}</ul>`;
}

function scoreBody(home: string, away: string): string {
  return `<h2>Harbour cup, final</h2>
<table id="score"><tr><td>Harbour Rovers</td><td data-ink-note="home">${home}</td></tr>
<tr><td>Lighthouse Athletic</td><td data-ink-note="away">${away}</td></tr></table>`;
}

function relativeBody(a: string, b: string): string {
  return `<h2>Latest</h2><ul class="feed">
<li><b>Harbour lights switched on</b> <span class="ago" data-ink-note="lights">${a}</span></li>
<li><b>Bridge closed for repairs</b> <span class="ago" data-ink-note="bridge">${b}</span></li></ul>`;
}

function feedBody(items: [string, string, string?][]): string {
  const li = items
    .map(
      ([title, likes, key]) =>
        `<li><b>${title}</b><br><span class="likes"${key ? ` data-ink-note="${key}"` : ''}>${likes}</span> · Reply</li>`,
    )
    .join('');
  return `<h2>Community</h2><ul class="feed">${li}</ul>`;
}

function rowsBody(rows: [string, string][]): string {
  const tr = rows
    .map(([name, px]) => `<tr><td>${name}</td><td data-ink-note="${name.toLowerCase()}">${px}</td></tr>`)
    .join('');
  return `<h2>Market prices</h2><table id="prices">${tr}</table>`;
}

function sideBody(times: [string, string][]): string {
  const div = times
    .map(
      ([city, t]) =>
        `<div><a href="#${city}">${city}</a><br><span data-ink-note="${city.toLowerCase()}">${t}</span></div>`,
    )
    .join('');
  return `<h2>Other cities</h2><div class="side">${div}</div>`;
}

function headlineBody(top: string, weather: string): string {
  return `<h2>Breaking</h2>
<div class="row"><span>Top story:</span> <div id="head" data-ink-note="head">${top}</div></div>
<div class="row"><span>Weather now:</span> <div id="weather" data-ink-note="weather">${weather}</div></div>`;
}

export const LIVE: Record<string, { note: string; a: () => string; b: () => string }> = {
  clock: {
    note: 'A clock drawn digit by digit. B is the next morning: another time, from pm to am, and another date.',
    a: () =>
      page('Time in Boston', clockBody('08:07:28pm', 'Thursday, December 3, 2026'), tick({}, '08:07:29pm')),
    b: () => page('Time in Boston', clockBody('09:41:02am', 'Friday, December 4, 2026')),
  },
  counter: {
    note: 'Two counters. B shows other numbers, one of them with another number of digits.',
    a: () => page('Harbour office', counterBody('1,204', '12'), tick({ visitors: '1,205', stock: '11' })),
    b: () => page('Harbour office', counterBody('1,311', '9')),
  },
  ticker: {
    note: 'A ticker of prices. B shows other prices and other arrows, and the rows in another order.',
    a: () =>
      page(
        'Harbour market',
        tickerBody([
          ['AAPL', '189.20', '▲0.4%'],
          ['GOOG', '141.05', '▲0.1%'],
          ['MSFT', '402.17', '▼0.2%'],
        ]),
        tick({ aapl: '189.31', goog: '141.02', msft: '402.40' }),
      ),
    b: () =>
      page(
        'Harbour market',
        tickerBody([
          ['MSFT', '398.60', '▼1.1%'],
          ['AAPL', '191.75', '▲1.3%'],
          ['GOOG', '139.90', '▼0.8%'],
        ]),
      ),
  },
  score: {
    note: 'A score board. On B both scores are the same number: only the team names tell them apart.',
    a: () => page('Harbour cup', scoreBody('2', '1'), tick({ home: '3', away: '2' })),
    b: () => page('Harbour cup', scoreBody('3', '3')),
  },
  relative: {
    note: 'Relative times. B says "1 hour ago" for both items: the unit changed and the words are alike.',
    a: () =>
      page(
        'Harbour news',
        relativeBody('3 minutes ago', '25 minutes ago'),
        tick({ lights: '4 minutes ago', bridge: '26 minutes ago' }),
      ),
    b: () => page('Harbour news', relativeBody('1 hour ago', '1 hour ago')),
  },
  feed: {
    note: 'A feed with like counts. B has a new item at the top and other counts.',
    a: () =>
      page(
        'Harbour forum',
        feedBody([
          ['Best spot to watch the ferries?', '12 likes', 'ferries'],
          ['Lost: a blue umbrella near the pier', '3 likes', 'umbrella'],
          ['Fish market opening hours', '41 likes'],
        ]),
        tick({ ferries: '13 likes', umbrella: '4 likes' }),
      ),
    b: () =>
      page(
        'Harbour forum',
        feedBody([
          ['Choir practice moved to Thursday', '2 likes'],
          ['Best spot to watch the ferries?', '19 likes', 'ferries'],
          ['Lost: a blue umbrella near the pier', '7 likes', 'umbrella'],
          ['Fish market opening hours', '44 likes'],
        ]),
      ),
  },
  rows: {
    note: 'A price table of look-alike rows. B lists the rows in another order, with other prices.',
    a: () =>
      page(
        'Fish market',
        rowsBody([
          ['Herring', '$3.40'],
          ['Mackerel', '$2.10'],
          ['Cod', '$5.75'],
        ]),
        tick({ herring: '$3.45', mackerel: '$2.15', cod: '$5.70' }),
      ),
    b: () =>
      page(
        'Fish market',
        rowsBody([
          ['Cod', '$5.90'],
          ['Herring', '$3.10'],
          ['Mackerel', '$2.40'],
        ]),
      ),
  },
  cities: {
    note: 'Several clocks on one page, named by their cities. B shows other times.',
    a: () =>
      page(
        'World clock',
        sideBody([
          ['Tokyo', '10:07am'],
          ['Beijing', '09:07am'],
          ['Paris', '02:07am'],
        ]),
        tick({ tokyo: '10:08am', beijing: '09:08am', paris: '02:08am' }),
      ),
    b: () =>
      page(
        'World clock',
        sideBody([
          ['Tokyo', '11:30pm'],
          ['Beijing', '10:30pm'],
          ['Paris', '03:30pm'],
        ]),
      ),
  },
  rerender: {
    note: 'A clock that B draws again as a new element once the page has loaded, with another time.',
    a: () =>
      page('Time in Boston', clockBody('08:07:28pm', 'Thursday, December 3, 2026'), tick({}, '08:07:29pm')),
    b: () =>
      page(
        'Time in Boston',
        clockBody('08:07:28pm', 'Thursday, December 3, 2026'),
        `var old = document.getElementById('clock'); var t = document.createElement('time'); t.id = 'clock';
t.setAttribute('data-ink-note', 'clock'); t.innerHTML = ${JSON.stringify(digits('08:15:40pm'))}; old.replaceWith(t);`,
      ),
  },
  removed: {
    note: 'A page whose clock is gone on B, while its counter stays. The note on the clock belongs in the tray.',
    a: () =>
      page(
        'Harbour office',
        `${clockBody('08:07:28pm', 'Thursday, December 3, 2026')}${counterBody('1,204', '12')}`,
        tick({ visitors: '1,205', stock: '11' }, '08:07:29pm'),
      ),
    b: () =>
      page(
        'Harbour office',
        `<h2>World clock</h2><div id="dd">Friday, December 4, 2026</div>${counterBody('1,311', '9')}`,
      ),
  },
  headline: {
    note: 'Headlines that change their words, not only their numbers. B shows other headlines.',
    a: () =>
      page(
        'Harbour news',
        headlineBody('Harbour lights switched on for the winter', 'Rain later in the evening'),
        tick({ head: 'Bridge closed for repairs until spring', weather: 'Clear skies over the bay' }),
      ),
    b: () =>
      page('Harbour news', headlineBody('Snow expected on the hills tonight', 'Strong wind from the north')),
  },
};

export const LICENSE = 'AGPL-3.0-only (original text written for this test set)';

/** The pair for one live page. */
export const livePair = (name: string, note: string): Pair => ({
  id: `live-${name}`,
  kind: 'live',
  change: `live-${name}`,
  shape: 'app',
  license: LICENSE,
  attribution: 'Ink test set authors',
  commit: true,
  a: { url: `fixtures/live/live-${name}/a.html`, label: 'open, then its words change' },
  b: { url: `fixtures/live/live-${name}/b.html`, label: 'a later visit' },
  note,
});
