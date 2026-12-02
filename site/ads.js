// Tells Google Ads when a visitor who came from one of our ads clicks a store button. For anyone
// else it does nothing: no Google code, no cookie, no request. It is the site's only script, and
// it loads from the site itself.
//
// A visit counts as from an ad when the address carries gclid, gbraid or wbraid, or
// utm_medium=cpc. That is remembered in sessionStorage for the rest of the visit, so a store
// button on a later page still counts. Then the Google tag loads, with consent mode set first:
// no ad personalisation and no analytics for anyone, and no ad cookie in the European Economic
// Area, the United Kingdom and Switzerland. Where the browser's time zone is European, the tag
// loads only after the visitor says yes in a bar at the bottom of the page.

/** The Google tag of our Google Ads account. */
export const TAG = 'AW-18589072849';

/** The "Store button click" conversion. */
export const SEND_TO = 'AW-18589072849/K1amCLjnr8MdENH7-p9F';

/** The stores. A click on a link to one of these hosts is a store button click. */
export const STORE_HOSTS = [
  'chromewebstore.google.com',
  'apps.apple.com',
  'addons.mozilla.org',
  'microsoftedge.microsoft.com',
];

/** The European Economic Area, the United Kingdom and Switzerland, as ISO country codes. */
export const REGIONS = [
  'AT',
  'BE',
  'BG',
  'HR',
  'CY',
  'CZ',
  'DK',
  'EE',
  'FI',
  'FR',
  'DE',
  'GR',
  'HU',
  'IE',
  'IT',
  'LV',
  'LT',
  'LU',
  'MT',
  'NL',
  'PL',
  'PT',
  'RO',
  'SK',
  'SI',
  'ES',
  'SE',
  'IS',
  'LI',
  'NO',
  'GB',
  'CH',
];

/** Time zones in Europe that do not start with "Europe/". */
const MORE_EUROPE = [
  'Atlantic/Reykjavik',
  'Atlantic/Canary',
  'Atlantic/Madeira',
  'Atlantic/Azores',
  'Atlantic/Faroe',
  'Arctic/Longyearbyen',
];

/** sessionStorage keys. VISIT is '1' for a visit from an ad. CHOICE is 'yes', 'no' or 'asked'. */
export const VISIT = 'ad-visit';
export const CHOICE = 'ad-choice';

/** The words of the bar. */
export const ASK =
  'You came here from one of our ads. May we tell Google Ads if you click a store button? This uses a Google cookie.';

/** True when the address of the page says the visitor came from an ad. */
export function fromAd(search) {
  const q = new URLSearchParams(search);
  return ['gclid', 'gbraid', 'wbraid'].some((k) => q.get(k)) || q.get('utm_medium')?.toLowerCase() === 'cpc';
}

/** True for a European time zone. */
export function inEurope(timeZone) {
  return typeof timeZone === 'string' && (timeZone.startsWith('Europe/') || MORE_EUROPE.includes(timeZone));
}

/**
 * What to do on this page: 'nothing', 'load' (load the tag), 'load-granted' (load it, and grant the
 * ad cookie the visitor said yes to) or 'ask' (show the bar).
 */
export function decide({ ad, europe, choice }) {
  if (!ad) return 'nothing';
  if (!europe) return 'load';
  if (choice === 'yes') return 'load-granted';
  // 'no', or the bar was already shown on an earlier page of this visit and left unanswered.
  if (choice) return 'nothing';
  return 'ask';
}

/** True for an https link to one of the stores. */
export function isStore(href) {
  try {
    const u = new URL(href);
    return u.protocol === 'https:' && STORE_HOSTS.includes(u.hostname);
  } catch {
    return false;
  }
}

/** sessionStorage, or nothing where the browser refuses it. */
function session(win) {
  try {
    return win.sessionStorage ?? null;
  } catch {
    return null;
  }
}

function get(storage, key) {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function set(storage, key, value) {
  try {
    storage?.setItem(key, value);
  } catch {
    // Without storage the choice lasts for this page only.
  }
}

/**
 * Runs on every page. `env` is for tests:
 * win          the window, with location, document and gtag.
 * storage      where the visit is remembered. sessionStorage by default.
 * timeZone     the browser's time zone.
 * inject(src)  loads a script. Adds a script element by default.
 * Returns what it decided.
 */
export function start(env) {
  const win = env.win;
  const doc = win.document;
  const storage = 'storage' in env ? env.storage : session(win);
  if (fromAd(win.location.search)) set(storage, VISIT, '1');
  const ad = get(storage, VISIT) === '1' || fromAd(win.location.search);
  const what = decide({ ad, europe: inEurope(env.timeZone), choice: get(storage, CHOICE) });

  const inject =
    env.inject ??
    ((src) => {
      const s = doc.createElement('script');
      s.async = true;
      s.src = src;
      doc.head.append(s);
    });

  const load = (granted) => {
    win.dataLayer = win.dataLayer || [];
    win.gtag = function gtag() {
      // biome-ignore lint/complexity/noArguments: the Google tag reads the arguments object itself.
      win.dataLayer.push(arguments);
    };
    const gtag = win.gtag;
    gtag('consent', 'default', {
      ad_storage: 'granted',
      ad_user_data: 'granted',
      ad_personalization: 'denied',
      analytics_storage: 'denied',
    });
    gtag('consent', 'default', {
      ad_storage: 'denied',
      ad_user_data: 'denied',
      ad_personalization: 'denied',
      analytics_storage: 'denied',
      region: REGIONS,
    });
    // Where the ad cookie is denied, the tag also leaves out the ad click details.
    gtag('set', 'ads_data_redaction', true);
    if (granted) gtag('consent', 'update', { ad_storage: 'granted', ad_user_data: 'granted' });
    gtag('js', new Date());
    gtag('config', TAG);
    inject(`https://www.googletagmanager.com/gtag/js?id=${TAG}`);
    count(win, doc);
  };

  if (what === 'load') load(false);
  else if (what === 'load-granted') load(true);
  else if (what === 'ask') ask(doc, storage, () => load(true));
  return what;
}

/** Sends the conversion on a click of a store link: left, middle or from the keyboard. */
function count(win, doc) {
  // At most once per link per page view. A page brought back from the back-forward cache is a new view.
  let counted = new WeakSet();
  win.addEventListener?.('pageshow', (e) => {
    if (e.persisted) counted = new WeakSet();
  });
  const onClick = (e) => {
    if (e.type === 'click' ? e.button !== 0 : e.button !== 1) return;
    const a = typeof e.target?.closest === 'function' ? e.target.closest('a[href]') : null;
    if (!a || counted.has(a) || !isStore(a.href)) return;
    counted.add(a);
    // No event_callback: the link goes on by itself, also into a new tab, and the beacon outlives the page.
    win.gtag('event', 'conversion', { send_to: SEND_TO, transport_type: 'beacon' });
  };
  // The capture phase, so nothing on the page can stop it. It never calls preventDefault.
  doc.addEventListener('click', onClick, true);
  doc.addEventListener('auxclick', onClick, true);
}

/** The bar that asks first. It shows once per visit. */
function ask(doc, storage, allow) {
  set(storage, CHOICE, 'asked');
  const bar = doc.createElement('section');
  bar.className = 'ad-ask';
  bar.setAttribute('aria-label', 'Google Ads');
  const text = doc.createElement('p');
  text.id = 'ad-ask-text';
  text.textContent = ASK;
  const buttons = doc.createElement('div');
  buttons.className = 'ad-ask-buttons';
  const button = (words, choice) => {
    const b = doc.createElement('button');
    b.type = 'button';
    b.textContent = words;
    b.setAttribute('aria-describedby', text.id);
    b.addEventListener('click', () => {
      set(storage, CHOICE, choice);
      close();
      if (choice === 'yes') allow();
    });
    return b;
  };
  buttons.append(button('Allow', 'yes'), button('No thanks', 'no'));
  bar.append(text, buttons);

  // The page gets room at its end as tall as the bar, and scrolling to a link or a focused
  // button stops above the bar (site.css), so the bar never hides a store button for good.
  const root = doc.documentElement;
  const view = doc.defaultView;
  const room = () => root.style.setProperty('--ad-ask', `${bar.offsetHeight}px`);
  const close = () => {
    bar.remove();
    root.classList.remove('has-ad-ask');
    root.style.removeProperty('--ad-ask');
    view?.removeEventListener('resize', room);
  };
  // First in the page, so the keyboard reaches it early. It shows at the bottom.
  doc.body.prepend(bar);
  root.classList.add('has-ad-ask');
  // Where it would hide a store button the page opens with, as on a phone, it sits at the top
  // of the page instead, above everything, and pushes the page down rather than covering it.
  const edge = bar.getBoundingClientRect().top;
  const hides = [...doc.querySelectorAll('a[href]')].some((a) => {
    const r = a.getBoundingClientRect();
    return r.height > 0 && r.bottom > edge && r.top < (view?.innerHeight ?? 0) && isStore(a.href);
  });
  if (hides) {
    bar.classList.add('ad-ask-top');
    root.classList.remove('has-ad-ask');
    return;
  }
  room();
  view?.addEventListener('resize', room);
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  let timeZone = '';
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
  } catch {
    // An unknown time zone counts as outside Europe.
  }
  start({ win: window, timeZone });
}
