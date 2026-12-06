/**
 * The document text brought up to date block by block (patch in anchor/live.ts) is the text a
 * full walk builds: the same characters, text nodes, offsets, blocks and media, after any change
 * to content. Checked over many random changes on a page with nested blocks, inline elements,
 * media, hidden parts and odd white space.
 */
import { afterEach, expect, test } from 'vitest';
import type { AnchorContext } from '../types';
import { rng, sentence } from './fixtures';
import { patch } from './live';
import { dropModel, getModel, TextModel } from './text';

afterEach(() => {
  dropModel(document);
  document.body.innerHTML = '';
});

const ctx: AnchorContext = { doc: document, isOurs: (el) => el.localName === 'ink-layer' };

/** What a model holds, in a form two models can be compared by. */
function shape(m: TextModel) {
  return {
    text: m.text,
    segs: m.segs.map((g) => [g.node, g.start, g.len, g.raw, g.block, g.map ? [...g.map].join() : '']),
    starts: [...m.starts],
    index: m.segs.map((g) => m.nodeIndex.get(g.node)),
    blocks: new Map([...m.blocks].map(([el, q]) => [el, [q.start, q.end]])),
    blockList: m.blockList,
    media: m.media.map((x) => [x.el, x.at]),
    own: m.blockList.map((el) => m.ownSegs(el).join()),
  };
}

/** The nodes changes were made in, as the placer collects them. */
function watch(): () => Node[] {
  const out: Node[] = [];
  const mo = new MutationObserver((rs) => {
    for (const r of rs) if (r.type !== 'attributes') out.push(r.target);
  });
  mo.observe(document.documentElement, { childList: true, characterData: true, subtree: true });
  return () => {
    for (const r of mo.takeRecords()) if (r.type !== 'attributes') out.push(r.target);
    mo.disconnect();
    return out;
  };
}

function page(r: () => number): void {
  const blocks: string[] = [];
  for (let i = 0; i < 12; i++) {
    const kind = Math.floor(r() * 6);
    if (kind === 0) blocks.push(`<div id="b${i}"><p>${sentence(r, 6)}</p>  <p> ${sentence(r, 4)} </p></div>`);
    else if (kind === 1)
      blocks.push(
        `<p id="b${i}">${sentence(r, 5)} <b>${sentence(r, 2)}</b> <img alt="x">${sentence(r, 3)}</p>`,
      );
    else if (kind === 2)
      blocks.push(`<ul id="b${i}"><li>${sentence(r, 3)}</li><li><span>${sentence(r, 2)}</span></li></ul>`);
    else if (kind === 3)
      blocks.push(
        `<p id="b${i}">${sentence(r, 4)}<br>${sentence(r, 3)}<span hidden>${sentence(r, 2)}</span></p>`,
      );
    else if (kind === 4)
      blocks.push(
        `<section id="b${i}"><h3>${sentence(r, 2)}</h3><table><tr><td>${sentence(r, 2)}</td></tr></table></section>`,
      );
    else blocks.push(`<div id="b${i}">   ${sentence(r, 5)}<div>${sentence(r, 3)}</div>tail </div>`);
  }
  document.body.innerHTML = `<main><h1>Title here</h1>${blocks.join('\n')}<p id="end">The end.</p></main>`;
}

/** One random change to content, somewhere on the page. */
function change(r: () => number): void {
  const all = [...document.querySelectorAll('main *')].filter((el) => !el.closest('[hidden]'));
  const el = all[Math.floor(r() * all.length)]!;
  const words = sentence(r, 1 + Math.floor(r() * 4));
  switch (Math.floor(r() * 10)) {
    case 0: {
      const t = [...el.childNodes].find((n) => n.nodeType === 3) as Text | undefined;
      if (t) t.data = r() < 0.3 ? '  ' : r() < 0.5 ? ` ${words} ` : words;
      else el.append(words);
      break;
    }
    case 1:
      el.textContent = r() < 0.2 ? '' : words;
      break;
    case 2:
      el.innerHTML = `<span>${words}</span> <em>${sentence(r, 1)}</em> `;
      break;
    case 3:
      el.append(Object.assign(document.createElement('p'), { textContent: words }));
      break;
    case 4:
      if (el.parentElement?.closest('main')) el.remove();
      break;
    case 5:
      el.insertAdjacentHTML('afterbegin', `<img alt="${words}"> `);
      break;
    case 6: {
      const n = el.nextElementSibling;
      if (n) el.parentElement!.insertBefore(n, el);
      break;
    }
    case 7:
      el.append(document.createElement('br'), words);
      break;
    case 8:
      el.insertAdjacentHTML('beforeend', `<span style="display:none">${words}</span>`);
      break;
    default:
      el.prepend(`${words} `);
  }
}

test('the text brought up to date after random changes is the text a full walk builds', () => {
  let patched = 0;
  let declined = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const r = rng(seed);
    page(r);
    dropModel(document);
    getModel(ctx);
    for (let step = 0; step < 6; step++) {
      const done = watch();
      const k = 1 + Math.floor(r() * 3);
      for (let i = 0; i < k; i++) change(r);
      const nodes = done();
      const m = getModel(ctx);
      if (!patch(ctx, nodes)) {
        declined++;
        dropModel(document);
        getModel(ctx);
        continue;
      }
      patched++;
      const got = shape(m);
      const want = shape(new TextModel(ctx));
      for (const key of Object.keys(want) as (keyof typeof want)[])
        expect(got[key], `seed ${seed} step ${step}: ${key}`).toEqual(want[key]);
    }
  }
  // Most changes are inside a block below <body>, and those are brought up to date.
  expect(patched).toBeGreaterThan(declined * 3);
});

test('a change in <head>, or in a node no longer in the page, leaves the text as it is', () => {
  document.body.innerHTML = '<main><p id="a">One two three.</p></main>';
  dropModel(document);
  const m = getModel(ctx);
  const text = m.text;
  const gone = document.createElement('p');
  expect(patch(ctx, [document.head, gone])).toBe(true);
  expect(getModel(ctx)).toBe(m);
  expect(m.text).toBe(text);
});

test('a change right in <body>, or with no text built, is left to a full walk', () => {
  document.body.innerHTML = '<p id="a">One two three.</p>';
  dropModel(document);
  expect(patch(ctx, [document.body])).toBe(false);
  getModel(ctx);
  expect(patch(ctx, [document.body])).toBe(false);
  expect(patch(ctx, [document.querySelector('#a')!])).toBe(true);
});
