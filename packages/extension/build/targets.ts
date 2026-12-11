/**
 * Build settings per browser target. The manifest policy lives here so the
 * config and the bundle test read the same intent, while the test keeps its
 * own literal copy to catch drift.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DESCRIPTION,
  DESCRIPTION_CHROME,
  DESCRIPTION_SAFARI,
  FIREFOX_ID,
  NAME,
  STORE_NAME,
  STORE_NAME_CHROME,
  STORE_NAME_FIREFOX,
} from '../src/brand.ts';
import { toolbarIcons } from './icons.ts';

export type Target = 'chrome' | 'edge' | 'firefox' | 'safari';

const here = dirname(fileURLToPath(import.meta.url));
export const pkgDir = resolve(here, '..');

/**
 * The test build (INK_CLOUD_FAKE=1) talks to a local fake of each cloud. It goes to its own
 * folder (.output/test-<target>-mv3), says so in its name, and cannot be zipped, so it never
 * reaches a store. A test checks that the release builds hold no trace of it.
 */
export const isFake = (): boolean => process.env.INK_CLOUD_FAKE === '1';

/** The mode of the agent build: `wxt build --mode agent`. */
export const AGENT_MODE = 'agent';

/**
 * The agent build keeps an agent link in the content script world (`__ink.agent`), which a
 * local helper program reads through the debugging protocol. It is Chrome only, goes to its own
 * folder (.output/chrome-mv3-agent), says so in its name and version name, and cannot be
 * zipped, so it never reaches a store. A test checks that the store builds hold no trace of it.
 */
export const isAgent = (mode?: string): boolean => mode === AGENT_MODE;

/** The extension's version, from its package.json. */
const version = (): string =>
  (JSON.parse(readFileSync(resolve(pkgDir, 'package.json'), 'utf8')) as { version: string }).version;

/**
 * The cloud addresses the background may connect to: Google's token and file addresses,
 * Microsoft's token address and Graph, and the hosts Graph sends file downloads to. The
 * sign-in pages (accounts.google.com, login.microsoftonline.com/.../authorize) open in the
 * browser's sign-in window, which this policy does not govern. Checked in Chromium: a
 * connect-src in this policy does govern the service worker's fetch.
 */
export const CLOUD_CONNECT = [
  'https://oauth2.googleapis.com',
  'https://www.googleapis.com',
  'https://login.microsoftonline.com',
  'https://graph.microsoft.com',
  'https://*.files.1drv.com',
  'https://*.sharepoint.com',
  'https://my.microsoftpersonalcontent.com',
];

/** Where the test build's fake providers listen. */
export const FAKE_CONNECT = 'http://127.0.0.1:*';

/**
 * Targets whose PDF viewer decodes JPEG 2000, JBIG2 and CCITT fax images with the WebAssembly
 * decoders PDF.js ships (pdf/wasm/openjpeg.wasm and jbig2.wasm), so their packages leave out
 * the decoders' plain script copies, which hold the decoders' start-up memory as base64.
 *
 * Safari keeps the plain script decoders and no WebAssembly: WebKit bug 290153 (Safari 18,
 * fixed in WebKit in April 2025) refused WebAssembly in a Safari web extension whose policy
 * allowed it, and the app supports Safari from 17.
 */
export const usesWasm = (t: Target): boolean => t !== 'safari';

/**
 * Extension pages: no remote code; network only to the cloud addresses, and none on Safari.
 *
 * connect-src 'self' lets an extension page read a file of its own package, and nothing else:
 * 'self' is the extension's own origin, which serves only the files in the package. The PDF
 * viewer reads the cmaps, standard fonts and image decoders this way (src/pdf/pdfjs.ts), only
 * from pdf/cmaps/, pdf/standard_fonts/ and pdf/wasm/, which the no-network test pins.
 *
 * 'wasm-unsafe-eval' lets those pages start WebAssembly from bytes, which the viewer does only
 * for the two image decoders in pdf/wasm/. Manifest V3 in Chrome, Edge and Firefox allows it in
 * extension_pages; it does not allow loading code from anywhere but the package.
 */
export function extensionCsp(t: Target, fake = isFake()): string {
  const connect = t === 'safari' ? ["'self'"] : ["'self'", ...CLOUD_CONNECT, ...(fake ? [FAKE_CONNECT] : [])];
  const script = usesWasm(t) ? "'self' 'wasm-unsafe-eval'" : "'self'";
  return (
    `default-src 'self'; script-src ${script}; object-src 'none'; connect-src ${connect.join(' ')}; ` +
    "img-src 'self' data: blob:; style-src 'self'; font-src 'self'; worker-src 'self'; " +
    "frame-src 'self'; base-uri 'none'; form-action 'none'"
  );
}

export const PERMISSIONS = ['storage', 'unlimitedStorage'];

/**
 * identity opens the providers' sign-in window. Chrome and Edge ask for it only when the
 * reader clicks a cloud (optional_permissions; it shows no prompt). Firefox does not allow
 * identity as an optional permission, so it is listed, and it shows no warning on install.
 * Safari has no identity API: its app signs in.
 *
 * Every build has `scripting`: the background registers the viewer as a content script on
 * hosts that have ink, and injects the viewer and the tools elsewhere when they are needed,
 * so no content script file has to be web accessible. Safari has had the API since 16.4
 * (registered scripts) and 15.4 (injection); its floor below is 17.
 */
export function permissionsFor(t: Target): { permissions: string[]; optional?: string[] } {
  const base = [...PERMISSIONS, 'scripting'];
  if (t === 'safari') return { permissions: [...base, 'nativeMessaging'] };
  if (t === 'firefox') return { permissions: [...base, 'identity'] };
  return { permissions: base, optional: ['identity'] };
}

/**
 * Builds for the tests (INK_NO_LOCAL_IDS=1, and every fake build) leave out the git-ignored
 * cloud-ids.local.json, so the tests see the same build on every machine.
 */
export const useLocalIds = (fake = isFake()): boolean => !fake && process.env.INK_NO_LOCAL_IDS !== '1';

/**
 * Client ids: cloud-ids.json, overridden by the git-ignored cloud-ids.local.json. The agent
 * build is handed to people outside the stores, so it never takes the local file.
 */
export function cloudIds(fake = isFake(), agent = false): { google: string; microsoft: string } {
  const read = (f: string) => {
    const p = resolve(pkgDir, f);
    if (!existsSync(p)) return {};
    const v = JSON.parse(readFileSync(p, 'utf8')) as Record<string, unknown>;
    return Object.fromEntries(
      ['google', 'microsoft'].filter((k) => typeof v[k] === 'string' && v[k]).map((k) => [k, String(v[k])]),
    );
  };
  const local = useLocalIds(fake) && !agent ? read('cloud-ids.local.json') : {};
  const ids = { google: '', microsoft: '', ...read('cloud-ids.json'), ...local };
  if (fake) {
    ids.google ||= 'fake-google-client';
    ids.microsoft ||= 'fake-microsoft-client';
  }
  return ids;
}

/**
 * The public half of the development key (scripts/dev-key.mjs), only with INK_DEV_KEY=1.
 * It keeps the extension id the same on every machine, so the sign-in addresses registered
 * with Google and Microsoft keep working in development. Never in a release build or a store
 * zip: the stores set the id.
 */
export function devKey(): string | undefined {
  const p = resolve(pkgDir, 'dev-key.pub');
  if (process.env.INK_DEV_KEY !== '1' || process.argv.includes('zip')) return undefined;
  if (!existsSync(p)) throw new Error('INK_DEV_KEY=1 needs dev-key.pub. Run node scripts/dev-key.mjs first.');
  return readFileSync(p, 'utf8').trim() || undefined;
}

/** The iPad build blocks the first Pencil touch from scrolling before tools load. */
export const penReadyDefault = (t: Target): boolean => t === 'safari';

export const chromium = (t: Target): boolean => t === 'chrome' || t === 'edge';

/**
 * The oldest browser each target supports. Firefox's is in the manifest below.
 * Safari's follows the app's deployment target (iOS 17, macOS 14): Safari 17 has every
 * scripting call the extension makes (docs/CONTRACT.md 4.2). Chrome 119
 * is the floor the PDF viewer is checked against: src/pdf/compat.ts adds the
 * newer built-ins PDF.js needs, and test/builtins.test.ts checks the rest. The Edge store refuses minimum_chrome_version, so Edge
 * states no floor in its manifest; the same number is the policy for it.
 */
export const MIN_VERSION: Record<Target, number> = { chrome: 119, edge: 119, firefox: 140, safari: 17 };

/**
 * The bench builds with `wxt build --mode bench`, into .output/<target>-mv3-bench. Only that
 * build keeps the performance marks and measures the bench reads. Release builds have none.
 */
export const isBench = (mode?: string): boolean => mode === 'bench';

/** Folder under .output for a diagnostics build, apart from the builds that ship. */
export const DIAG_DIR = 'diag';
/** File at the root of a diagnostics build. The Release build of the app refuses a bundle with it. */
export const DIAG_FILE = 'DIAGNOSTICS.txt';

/** Loopback, private and link-local IPv4 addresses, and names on the local network. */
const LOCAL_HOST =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|169\.254\.\d+\.\d+|[\w-]+\.local)$/;

/**
 * The origin of the device check page (apple/device) when this is a diagnostics build, else
 * null. A diagnostics build is made only when INK_DIAG_ORIGIN is set, only for Safari, only
 * for a plain http page on this network, and never with INK_RELEASE=1. Store zips refuse it
 * (wxt.config.ts) and so does the Release build of the app (apple/sync-extension.sh).
 */
export function diagOrigin(t: Target, env: Record<string, string | undefined> = process.env): string | null {
  const v = env.INK_DIAG_ORIGIN;
  if (!v) return null;
  if (env.INK_RELEASE === '1')
    throw new Error('A release build cannot carry diagnostics. Unset INK_DIAG_ORIGIN.');
  if (t !== 'safari') throw new Error('Diagnostics builds are made for Safari only.');
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    throw new Error(`INK_DIAG_ORIGIN is not an address: ${v}`);
  }
  if (u.protocol !== 'http:' || !LOCAL_HOST.test(u.hostname) || u.origin !== v.replace(/\/$/, '')) {
    throw new Error(
      `INK_DIAG_ORIGIN must be a plain http origin on this network, such as http://192.168.1.5:8790. Got ${v}`,
    );
  }
  return u.origin;
}

/**
 * The manifest name per store. Store search matches on the name, so Chrome, Edge and Firefox
 * get one that says what the extension does. Safari keeps the plain name: the app, Safari's
 * extension list, Settings and the app's UI tests all show it. Every build has NAME as its
 * `short_name` and toolbar title, and the extension's own pages say NAME.
 */
export function storeName(t: Target): string {
  if (t === 'safari') return NAME;
  if (t === 'chrome') return STORE_NAME_CHROME;
  return t === 'firefox' ? STORE_NAME_FIREFOX : STORE_NAME;
}

/**
 * Where "Rate PageInk" in the popup goes: this browser's own store page for the extension,
 * opened in a new tab when the reader clicks. Nothing is fetched, and the page opens only from
 * that click. Each build carries only its own address, and the no-network test pins it.
 * Safari has none: Apple allows only its own review prompt (App Store Review Guideline 5.6.1),
 * so the app asks through StoreKit instead (apple/Shared/ReviewRule.swift).
 */
export const RATE_URL: Record<Target, string> = {
  chrome: 'https://chromewebstore.google.com/detail/pageink/okegfngejejaddeaobgpamojcdddlmgf/reviews',
  edge: 'https://microsoftedge.microsoft.com/addons/detail/pageink/nocfjhikfelnnjakadlpchhppdihamdo',
  firefox: 'https://addons.mozilla.org/firefox/addon/pageink/reviews/',
  safari: '',
};

/** Refuses an agent build for any target but Chrome, and mixed with the test or diagnostics builds. */
export function checkAgent(
  t: Target,
  mode?: string,
  env: Record<string, string | undefined> = process.env,
): void {
  if (!isAgent(mode)) return;
  if (t !== 'chrome') throw new Error('The agent build is made for Chrome only.');
  if (env.INK_CLOUD_FAKE === '1' || env.INK_DIAG_ORIGIN)
    throw new Error('The agent build cannot be a test or diagnostics build too.');
  if (env.INK_RELEASE === '1') throw new Error('A release build cannot be an agent build.');
}

/**
 * The commit a diagnostics build is made from, with "+changes" when the work tree has changes,
 * for the line the build shows on every page. Only a diagnostics build asks.
 */
export function diagCommit(): string {
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: pkgDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    return `${git('rev-parse', '--short', 'HEAD')}${git('status', '--porcelain') ? '+changes' : ''}`;
  } catch {
    return 'unknown';
  }
}

export function defines(t: Target, mode?: string): Record<string, string> {
  checkAgent(t, mode);
  const diag = diagOrigin(t);
  const agent = isAgent(mode);
  return {
    __INK_TARGET__: JSON.stringify(t),
    __INK_RATE_URL__: JSON.stringify(RATE_URL[t]),
    __INK_PEN_READY__: JSON.stringify(penReadyDefault(t)),
    __INK_BENCH__: JSON.stringify(isBench(mode)),
    __INK_CLOUD_IDS__: JSON.stringify(
      t === 'safari' ? { google: '', microsoft: '' } : cloudIds(isFake(), agent),
    ),
    __INK_CLOUD_FAKE__: JSON.stringify(isFake()),
    __INK_DIAG__: JSON.stringify(diag !== null),
    __INK_DIAG_ORIGIN__: JSON.stringify(diag ?? ''),
    __INK_DIAG_BUILD__: JSON.stringify(diag === null ? '' : diagCommit()),
    __INK_AGENT__: JSON.stringify(agent),
  };
}

/**
 * Only the PDF page, which the PDF chunk shows in a frame. Content scripts are
 * registered or injected by the background, never loaded by address, so a page
 * cannot find the extension by probing for them. Chromium gets use_dynamic_url,
 * so the page's address changes every session. Firefox and Safari do not know it.
 */
export function webAccessible(t: Target): Record<string, unknown>[] {
  const all = ['<all_urls>'];
  if (!chromium(t)) return [{ resources: ['pdf.html'], matches: all }];
  return [{ resources: ['pdf.html'], matches: all, use_dynamic_url: true }];
}

/** The agent build's name and version name, so it is never taken for the store build. */
export const AGENT_NAME = `${NAME} (agent build)`;
export const agentVersionName = (v = version()): string => `${v} agent build, not for stores`;

/**
 * The agent build also loads the viewer in the top frame of every page once it has loaded, so
 * the agent link is there before the person draws. Same permissions as the store build.
 */
export const AGENT_SCRIPT = {
  matches: ['<all_urls>'],
  js: ['content/loader.js'],
  run_at: 'document_idle',
};

/**
 * The stub, in every frame of every page. A frame with no address of its own, which a script fills
 * (about:blank), whose page is written inline (srcdoc), or made from a blob or a data address,
 * gets it too when the page that made it is one the stub runs on (match_origin_as_fallback;
 * match_about_blank for browsers that know only that). Ads are often such frames. These keys add
 * no permission and no warning: the stub already runs on every address. Chrome and Edge have them
 * since 99, Firefox since 128 and Safari since 18.4. Older Safari ignores them, and those frames
 * are then covered by the top page (content/cover.ts).
 */
export const STUB_SCRIPT = {
  matches: ['<all_urls>'],
  js: ['stub.js'],
  run_at: 'document_start',
  all_frames: true,
  match_about_blank: true,
  match_origin_as_fallback: true,
};

/** Manifest fields beyond what WXT derives from the entrypoints. */
export function manifestFor(t: Target, mode?: string): Record<string, unknown> {
  checkAgent(t, mode);
  const agent = isAgent(mode);
  const war = webAccessible(t);
  const perms = permissionsFor(t);
  const m: Record<string, unknown> = {
    name: agent ? AGENT_NAME : isFake() ? `${storeName(t)} (test build)` : storeName(t),
    short_name: NAME,
    ...(agent ? { version_name: agentVersionName() } : {}),
    description: t === 'safari' ? DESCRIPTION_SAFARI : t === 'chrome' ? DESCRIPTION_CHROME : DESCRIPTION,
    permissions: perms.permissions,
    ...(perms.optional ? { optional_permissions: perms.optional } : {}),
    host_permissions: ['<all_urls>'],
    content_security_policy: { extension_pages: extensionCsp(t) },
    content_scripts: [{ ...STUB_SCRIPT }, ...(agent ? [AGENT_SCRIPT] : [])],
    web_accessible_resources: war,
    commands: {
      'toggle-draw': {
        suggested_key: { default: 'Alt+Shift+D', mac: 'Alt+Shift+D' },
        description: 'Draw on this page',
      },
    },
    action: { default_title: NAME, default_icon: toolbarIcons(t) },
  };
  if (t === 'chrome') m.minimum_chrome_version = String(MIN_VERSION.chrome);
  const key = chromium(t) && !isFake() && !agent ? devKey() : undefined;
  if (key) m.key = key;
  if (t === 'firefox') {
    m.browser_specific_settings = {
      // data_collection_permissions arrived in Firefox 140 and Firefox for Android 142.
      gecko: {
        id: FIREFOX_ID,
        strict_min_version: `${MIN_VERSION.firefox}.0`,
        // Nothing leaves the device unless the reader connects their own Google Drive or
        // OneDrive. Then page addresses and the words notes sit on go there, and only there.
        // Asked for at that click (src/ui/connect.ts).
        data_collection_permissions: { required: ['none'], optional: ['browsingActivity', 'websiteContent'] },
      },
      gecko_android: { strict_min_version: '142.0' },
    };
  }
  return m;
}
