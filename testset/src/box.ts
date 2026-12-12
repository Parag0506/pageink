// Box pairs: ink over embedded boxes whose content the page does not control, such as an ad frame,
// a video player, a picture, a slot that is mainly a frame. Each box to write on carries
// data-ink-box, the same key on A and B, and that box is the truth, not its words or its address.
// B is the page on a later visit: the ad has a new address and new words, the player a new title
// and a new video element, the picture a new source. A note is right when it keeps its place on its
// box. In one pair the card with the picture is gone, and the note belongs in the tray.
//
// A note over an ad frame is the page's: it is held by the page's own part round the slot (the
// stable ancestor the box chunk keeps, here <main>), at the distance it was written at. It never
// follows an ad and never goes when one does (the decision of 0.2.3). In the pairs where slots move
// or go, that part carries data-ink-held with the box's key, and the truth is that part, not the ad.
import type { Pair } from './sources.ts';

const CSS = `body { margin: 0; font: 18px/1.5 Georgia, serif; color: #222; background: #fff; }
main { max-width: 760px; margin: 32px auto; padding: 0 20px; }
h1 { font-size: 30px; margin: 0 0 12px; } h2 { font-size: 22px; margin: 28px 0 8px; }
.slot { width: 300px; height: 250px; margin: 12px 0; } .slot iframe { border: 0; display: block; }
.player { position: relative; width: 480px; height: 270px; margin: 12px 0; }
.player video { width: 480px; height: 270px; background: #223; display: block; }
.player .title { position: absolute; top: 8px; left: 10px; color: #fff; font: 20px Arial, sans-serif; }
.player .timer { position: absolute; bottom: 8px; left: 10px; color: #fff; font: 18px Arial, sans-serif; }
.cards { display: flex; flex-wrap: wrap; gap: 16px; } .card { width: 220px; } .card img { display: block; background: #ddd; }`;

const INTRO =
  'This page is kept by the harbour office. Boxes on it come from elsewhere and change on every visit, and the text around them stays the same.';
const OUTRO =
  'Readers may write on any part of this page. A note written on a box should stay with that box.';

function page(title: string, body: string, held = ''): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><style>${CSS}</style></head>
<body><main${held ? ` data-ink-held="${held}"` : ''}><h1>${title}</h1><p>${INTRO}</p>
${body}
<p>${OUTRO}</p></main></body></html>
`;
}

/** An ad: a frame of another address with its own words. */
const ad = (n: number, key = '') =>
  `<iframe width="300" height="250"${key ? ` data-ink-box="${key}"` : ''} src="about:blank#ad-${n}" srcdoc="<p style='font:20px Arial;margin:10px'>Offer ${n}: save ${n % 70}% on boots</p><p style='font:14px Arial;margin:10px'>Ends in 0:${String(n % 60).padStart(2, '0')}</p>"></iframe>`;

const slot = (n: number, key = '', id = '') =>
  `<div class="slot"${id ? ` id="${id}"` : ''}>${ad(n, key)}</div>`;

const player = (title: string, t: string) => `<div class="player"><video data-ink-box="player" muted></video>
<div class="title">${title}</div><div class="timer">${t} / 0:15</div></div>`;

const card = (i: number, src: string, key: boolean) =>
  `<div class="card"><img width="220" height="140" src="${src}" alt="Dish ${i}"${key ? ' data-ink-box="dish"' : ''}><h3>Recipe card ${'ABCDEF'[i]} of the week</h3></div>`;

const cards = (order: number[], src: (i: number) => string, key: number) =>
  `<h2>Recipes</h2><div class="cards">${order.map((i) => card(i, src(i), i === key)).join('')}</div>`;

interface BoxCase {
  note: string;
  a: () => string;
  b: () => string;
}

const P1 = '<p>Roses need sun for six hours a day and water at the roots in the morning.</p>';
const P2 = '<p>Tomatoes grow best against a warm wall and like a deep weekly soak.</p>';
const P3 = '<p>Mulch keeps the soil moist through the dry weeks of late summer.</p>';

export const BOXES: Record<string, BoxCase> = {
  'ad-frame': {
    note: 'An ad frame in a slot with an id. B has a new address and new words in it.',
    a: () => page('Gardening weekly', `${P1}${slot(17, 'ad', 'ad-right')}${P2}`),
    b: () => page('Gardening weekly', `${P1}${slot(4242, 'ad', 'ad-right')}${P2}`),
  },
  'ad-twins': {
    note: 'Two look-alike ad slots with no id. The note is on the second. B has one more slot above both. The note stays where it was written on the page, held by the page round the slots, and does not follow a slot.',
    a: () => page('Gardening weekly', `${P1}${slot(1)}${P2}${slot(2, 'ad2')}${P3}`, 'ad2'),
    b: () => page('Gardening weekly', `${slot(99)}${P1}${slot(5)}${P2}${slot(6, 'ad2')}${P3}`, 'ad2'),
  },
  'ad-gone': {
    note: 'The ad slot and the paragraphs round it are gone on B, and the page round them is there. The note stays where it was written on the page, held by that page; it goes to the tray only when that page is gone.',
    a: () => page('Gardening weekly', `${P1}${slot(3)}${P2}${slot(8, 'ad')}${P3}`, 'ad'),
    b: () =>
      page('Gardening weekly', `${P1}${slot(30)}<p>A new paragraph now follows the only slot.</p>`, 'ad'),
  },
  player: {
    note: 'A video player whose title and timer sit over the video. B has another title, another time, and a new video element.',
    a: () =>
      page(
        'World clocks',
        `<p>Tokyo time now is shown at the top of every hour.</p>${player("China: Weihe River's Role in Shaping Chinese Civilization", '0:02')}${P3}`,
      ),
    b: () =>
      page(
        'World clocks',
        `<p>Tokyo time now is shown at the top of every hour.</p>${player('Ten bridges of Paris at night', '0:11')}${P3}`,
      ),
  },
  'picture-src': {
    note: 'A picture in a list of cards. B shows new pictures with new text, in another order.',
    a: () =>
      page(
        'Recipes',
        cards([0, 1, 2, 3], (i) => `/no-such/dish-a${i}.png`, 2),
      ),
    b: () =>
      page(
        'Recipes',
        cards([3, 2, 1, 0], (i) => `/no-such/photo-b${i}.png`, 2).replaceAll(/alt="Dish \d"/g, 'alt="Photo"'),
      ),
  },
  'picture-gone': {
    note: 'The card with the picture is gone on B. The note belongs in the tray, never on another card.',
    a: () =>
      page(
        'Recipes',
        cards([0, 1, 2, 3], (i) => `/no-such/dish-a${i}.png`, 2),
      ),
    b: () =>
      page(
        'Recipes',
        cards([0, 1, 3], (i) => `/no-such/photo-b${i}.png`, 2).replaceAll(/alt="Dish \d"/g, 'alt="Photo"'),
      ),
  },
};

export const LICENSE = 'AGPL-3.0-only (original text written for this test set)';

/** The pair for one box page. */
export const boxPair = (name: string, note: string): Pair => ({
  id: `box-${name}`,
  kind: 'box',
  change: `box-${name}`,
  shape: 'app',
  license: LICENSE,
  attribution: 'Ink test set authors',
  commit: true,
  a: { url: `fixtures/box/box-${name}/a.html`, label: 'written on' },
  b: { url: `fixtures/box/box-${name}/b.html`, label: 'a later visit' },
  note,
});
