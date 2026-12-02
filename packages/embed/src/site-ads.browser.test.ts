/**
 * site/ads.js, the web site's one script, in Chromium, WebKit and Firefox. Each test runs it as a
 * page of the site would, in a fresh document, with its own session storage and time zone, and
 * with the loading of the Google tag recorded instead of done. site-ads.test.ts runs the built site.
 */
import { describe, expect, test } from 'vitest';
// @ts-expect-error: the site's script is plain JavaScript without types. Its shape is written out below.
import * as raw from '../../../site/ads.js';

interface Store {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
interface Win {
  location: { search: string };
  document: Document;
  addEventListener(type: string, fn: (e: Event) => void): void;
  dataLayer?: IArguments[];
  gtag?: (...args: unknown[]) => void;
}
interface Ads {
  TAG: string;
  SEND_TO: string;
  REGIONS: string[];
  VISIT: string;
  CHOICE: string;
  ASK: string;
  fromAd(search: string): boolean;
  inEurope(timeZone: string): boolean;
  decide(o: { ad: boolean; europe: boolean; choice: string | null }): string;
  isStore(href: string): boolean;
  start(env: { win: Win; storage?: Store | null; timeZone: string; inject?: (src: string) => void }): string;
}
const ads = raw as Ads;

const CHROME = 'https://chromewebstore.google.com/detail/pageink/okegfngejejaddeaobgpamojcdddlmgf';
const APPLE = 'https://apps.apple.com/app/id6837846057';

/** Session storage of one visit. */
function visit(): Store & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}

/** One page of the site: a fresh document with store links and other links, and ads.js run on it. */
function page(search: string, storage: Store | null, timeZone = 'America/New_York') {
  const doc = document.implementation.createHTMLDocument('page');
  doc.body.innerHTML = `<main>
<ul class="stores"><li><a id="chrome" href="${CHROME}">Chrome Web Store</a></li>
<li><a id="apple" href="${APPLE}"><span id="inner">App Store</span></a></li>
<li><a id="mozilla" href="https://addons.mozilla.org/firefox/addon/pageink/">Firefox Add-ons</a></li>
<li><a id="edge" href="https://microsoftedge.microsoft.com/addons/detail/pageink/x">Edge Add-ons</a></li></ul>
<a id="source" href="https://github.com/Parag0506/pageink">Source code</a>
<a id="privacy" href="https://parag0506.github.io/pageink/privacy/">Privacy</a>
<a id="plain" href="http://chromewebstore.google.com/detail/x">Not https</a>
<a id="lookalike" href="https://chromewebstore.google.com.example.org/x">Look alike</a>
</main>`;
  const win: Win = { location: { search }, document: doc, addEventListener: () => {} };
  const loaded: string[] = [];
  const decided = ads.start({ win, storage, timeZone, inject: (src) => loaded.push(src) });
  const calls = () => (win.dataLayer ?? []).map((a) => Array.from(a));
  const conversions = () => calls().filter((c) => c[0] === 'event' && c[1] === 'conversion');
  const bar = () => doc.querySelector('.ad-ask');
  const button = (words: string) =>
    [...doc.querySelectorAll('.ad-ask button')].find((b) => b.textContent === words) as HTMLButtonElement;
  const click = (id: string, button = 0, type = button === 0 ? 'click' : 'auxclick') => {
    const e = new MouseEvent(type, { bubbles: true, cancelable: true, button });
    doc.getElementById(id)?.dispatchEvent(e);
    return e;
  };
  return { doc, win, decided, loaded, calls, conversions, bar, button, click };
}

const TAG_URL = 'https://www.googletagmanager.com/gtag/js?id=AW-18589072849';

describe('what counts as a visit from an ad', () => {
  test.each([
    ['?gclid=abc', true],
    ['?gbraid=abc', true],
    ['?wbraid=abc', true],
    ['?utm_source=google&utm_medium=cpc', true],
    ['?utm_medium=CPC', true],
    ['', false],
    ['?gclid=', false],
    ['?utm_medium=email', false],
    ['?q=gclid', false],
  ])('%s is %s', (search, ad) => expect(ads.fromAd(search)).toBe(ad));

  test.each([
    ['Europe/Berlin', true],
    ['Europe/London', true],
    ['Atlantic/Reykjavik', true],
    ['Atlantic/Canary', true],
    ['Atlantic/Madeira', true],
    ['Atlantic/Azores', true],
    ['Atlantic/Faroe', true],
    ['Arctic/Longyearbyen', true],
    ['America/New_York', false],
    ['Asia/Kolkata', false],
    ['Atlantic/Bermuda', false],
    ['', false],
  ])('the time zone %s is European: %s', (tz, europe) => expect(ads.inEurope(tz)).toBe(europe));

  test('the regions with the ad cookie off by default are the EEA, the UK and Switzerland', () => {
    expect(ads.REGIONS).toHaveLength(32);
    expect(new Set(ads.REGIONS).size).toBe(32);
    for (const c of ['DE', 'FR', 'IE', 'NO', 'IS', 'LI', 'GB', 'CH']) expect(ads.REGIONS).toContain(c);
    for (const c of ['US', 'IN', 'UK', 'EU']) expect(ads.REGIONS).not.toContain(c);
  });

  test('the decision', () => {
    expect(ads.decide({ ad: false, europe: false, choice: null })).toBe('nothing');
    expect(ads.decide({ ad: false, europe: true, choice: 'yes' })).toBe('nothing');
    expect(ads.decide({ ad: true, europe: false, choice: null })).toBe('load');
    expect(ads.decide({ ad: true, europe: true, choice: null })).toBe('ask');
    expect(ads.decide({ ad: true, europe: true, choice: 'yes' })).toBe('load-granted');
    expect(ads.decide({ ad: true, europe: true, choice: 'no' })).toBe('nothing');
    expect(ads.decide({ ad: true, europe: true, choice: 'asked' })).toBe('nothing');
  });

  test('store links are https links to the four stores', () => {
    expect(ads.isStore(CHROME)).toBe(true);
    expect(ads.isStore(APPLE)).toBe(true);
    expect(ads.isStore('https://addons.mozilla.org/firefox/addon/pageink/')).toBe(true);
    expect(ads.isStore('https://microsoftedge.microsoft.com/addons/detail/pageink/x')).toBe(true);
    expect(ads.isStore('http://chromewebstore.google.com/x')).toBe(false);
    expect(ads.isStore('https://chromewebstore.google.com.example.org/x')).toBe(false);
    expect(ads.isStore('https://github.com/Parag0506/pageink')).toBe(false);
    expect(ads.isStore('not a url')).toBe(false);
  });
});

describe('an ordinary visitor', () => {
  test('gets nothing: no tag, no gtag, nothing stored, no bar', () => {
    const s = visit();
    const p = page('', s);
    expect(p.decided).toBe('nothing');
    expect(p.loaded).toEqual([]);
    expect(p.win.gtag).toBeUndefined();
    expect(p.win.dataLayer).toBeUndefined();
    expect(s.data.size).toBe(0);
    expect(p.bar()).toBeNull();
    p.click('chrome');
    expect(p.win.dataLayer).toBeUndefined();
  });

  test('in a European time zone gets no bar either', () => {
    const s = visit();
    const p = page('?utm_medium=email', s, 'Europe/Paris');
    expect(p.decided).toBe('nothing');
    expect(p.bar()).toBeNull();
    expect(s.data.size).toBe(0);
  });
});

describe('a visitor from an ad outside Europe', () => {
  test('gets the tag, with consent set before it loads', () => {
    const s = visit();
    const p = page('?gclid=test', s);
    expect(p.decided).toBe('load');
    expect(p.loaded).toEqual([TAG_URL]);
    expect(p.bar()).toBeNull();
    const calls = p.calls();
    expect(calls[0]).toEqual([
      'consent',
      'default',
      {
        ad_storage: 'granted',
        ad_user_data: 'granted',
        ad_personalization: 'denied',
        analytics_storage: 'denied',
      },
    ]);
    expect(calls[1]).toEqual([
      'consent',
      'default',
      {
        ad_storage: 'denied',
        ad_user_data: 'denied',
        ad_personalization: 'denied',
        analytics_storage: 'denied',
        region: ads.REGIONS,
      },
    ]);
    expect(calls.some((c) => c[0] === 'consent' && c[1] === 'update')).toBe(false);
    const config = calls.findIndex((c) => c[0] === 'config');
    expect(calls[config]).toEqual(['config', ads.TAG]);
    expect(config).toBeGreaterThan(1);
    expect(s.data.get(ads.VISIT)).toBe('1');
  });

  test('is still from an ad on the next page of the visit, and a new visit is not', () => {
    const s = visit();
    page('?gbraid=x', s);
    const next = page('', s);
    expect(next.decided).toBe('load');
    expect(next.loaded).toEqual([TAG_URL]);
    expect(page('', visit()).decided).toBe('nothing');
  });

  test('gets the tag on the page itself when the browser refuses storage', () => {
    expect(page('?wbraid=x', null).decided).toBe('load');
    expect(page('', null).decided).toBe('nothing');
  });
});

describe('a store button click', () => {
  test('sends exactly one conversion per link, with the right send_to, and lets the link go on', () => {
    const p = page('?gclid=test', visit());
    const e = p.click('chrome');
    expect(e.defaultPrevented).toBe(false);
    expect(p.conversions()).toEqual([
      ['event', 'conversion', { send_to: 'AW-18589072849/K1amCLjnr8MdENH7-p9F', transport_type: 'beacon' }],
    ]);
    expect(ads.SEND_TO).toBe('AW-18589072849/K1amCLjnr8MdENH7-p9F');
    p.click('chrome');
    p.click('chrome', 1);
    expect(p.conversions()).toHaveLength(1);
    // Each store link counts once. A click on the words inside a link is a click on the link.
    p.click('inner');
    p.click('mozilla', 1);
    p.click('edge');
    expect(p.conversions()).toHaveLength(4);
  });

  test('counts a middle click, and not a right click', () => {
    const p = page('?gclid=test', visit());
    p.click('chrome', 2);
    expect(p.conversions()).toHaveLength(0);
    p.click('chrome', 1);
    expect(p.conversions()).toHaveLength(1);
  });

  test('on any other link sends nothing', () => {
    const p = page('?gclid=test', visit());
    for (const id of ['source', 'privacy', 'plain', 'lookalike']) {
      p.click(id);
      p.click(id, 1);
    }
    expect(p.conversions()).toEqual([]);
  });
});

describe('a visitor from an ad in a European time zone', () => {
  const tz = 'Europe/Berlin';

  test('gets nothing from Google before Allow, and the tag with the ad cookie granted after', () => {
    const s = visit();
    const p = page('?gclid=test', s, tz);
    expect(p.decided).toBe('ask');
    expect(p.loaded).toEqual([]);
    expect(p.win.gtag).toBeUndefined();
    expect(p.win.dataLayer).toBeUndefined();
    p.click('chrome');
    expect(p.win.dataLayer).toBeUndefined();

    const bar = p.bar() as HTMLElement;
    expect(bar.textContent).toContain(ads.ASK);
    expect(bar.getAttribute('aria-label')).toBeTruthy();
    expect([...bar.querySelectorAll('button')].map((b) => [b.textContent, b.type])).toEqual([
      ['Allow', 'button'],
      ['No thanks', 'button'],
    ]);

    p.button('Allow').click();
    expect(p.bar()).toBeNull();
    expect(p.doc.documentElement.classList.contains('has-ad-ask')).toBe(false);
    expect(p.loaded).toEqual([TAG_URL]);
    expect(s.data.get(ads.CHOICE)).toBe('yes');
    const calls = p.calls();
    const update = calls.findIndex((c) => c[1] === 'update');
    expect(calls[update]).toEqual(['consent', 'update', { ad_storage: 'granted', ad_user_data: 'granted' }]);
    expect(update).toBeGreaterThan(calls.findLastIndex((c) => c[1] === 'default'));
    expect(update).toBeLessThan(calls.findIndex((c) => c[0] === 'config'));
    p.click('chrome');
    expect(p.conversions()).toHaveLength(1);

    // The yes lasts for the visit, without the bar.
    const next = page('', s, tz);
    expect(next.decided).toBe('load-granted');
    expect(next.bar()).toBeNull();
    expect(next.loaded).toEqual([TAG_URL]);
    expect(next.calls().some((c) => c[1] === 'update')).toBe(true);
  });

  test('gets nothing after No thanks, on this page or the next', () => {
    const s = visit();
    const p = page('?gclid=test', s, tz);
    p.button('No thanks').click();
    expect(p.bar()).toBeNull();
    expect(p.loaded).toEqual([]);
    expect(p.win.dataLayer).toBeUndefined();
    expect(s.data.get(ads.CHOICE)).toBe('no');
    p.click('chrome');
    expect(p.win.dataLayer).toBeUndefined();
    const next = page('?gclid=test', s, tz);
    expect(next.decided).toBe('nothing');
    expect(next.bar()).toBeNull();
    expect(next.loaded).toEqual([]);
  });

  test('sees the bar once per visit, even when it is left unanswered', () => {
    const s = visit();
    expect(page('?gclid=test', s, tz).bar()).not.toBeNull();
    const next = page('', s, tz);
    expect(next.decided).toBe('nothing');
    expect(next.bar()).toBeNull();
    expect(next.loaded).toEqual([]);
  });
});
