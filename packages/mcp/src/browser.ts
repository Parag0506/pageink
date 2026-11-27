/**
 * InkLink over Chromium. One window, one tab the server owns, a fresh profile in the person's
 * own cache folder, and the extension loaded from a folder. Playwright drives the browser over
 * the debugging pipe (--remote-debugging-pipe), so no TCP port is opened. The browser keeps its
 * sandbox on, and runs without the flags of Playwright's that make it less safe (BROWSER_FLAGS).
 *
 * The extension keeps `__ink.agent` in its content script world. Pages cannot see that world.
 * The server finds the world's execution context through the debugging protocol (an isolated
 * world of the tab's top frame whose origin is the extension's own) and calls the AgentApi
 * there, as the extension's e2e test of the agent build does. Only the fixed method
 * names in AgentMethod are called, with plain JSON arguments. Nothing from the page is ever
 * evaluated.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { type BrowserContext, type CDPSession, chromium, type Page } from 'playwright-core';
import { type AgentMethod, type Clip, type InkLink, LinkError, type PageInfo, within } from './link';
import { pngSize } from './png';
import { dropProfile, makeProfile, SUBFOLDER, sweepStale } from './profile';

/** The command that installs the Chromium this package's Playwright version expects, from the repo. */
export const INSTALL_CHROMIUM = 'corepack pnpm exec playwright install chromium';

/**
 * Features Playwright turns off by default, as one flag. It must match Playwright's own list
 * exactly, so it can be left out (`ignoreDefaultArgs`). browser.browser.test.ts reads the flags
 * of the real browser process, so a Playwright update that changes the list fails a test.
 */
const PLAYWRIGHT_DISABLED_FEATURES =
  '--disable-features=AvoidUnnecessaryBeforeUnloadCheckSync,DestroyProfileOnBrowserClose,' +
  'HttpsUpgrades,HttpsFirstBalancedModeAutoEnable,LensOverlay,MediaRouter,PaintHolding,' +
  'ThirdPartyStoragePartitioning,AvoidCorsURLLoaderRestartOnRedirect,TcpPortRandomizationWin,' +
  'OptimizationHints,NetworkTimeServiceQuerying,AimEnabled,PreconnectToSearch,msForceBrowserSignIn,' +
  'msEdgeUpdateLaunchServicesPreferredVersion';

/**
 * The features this server turns off: only those that call home on start or that no one here
 * uses. HTTPS upgrades, storage partitioning, the CORS redirect fix and port randomisation stay
 * on, as in an everyday browser.
 */
const DISABLED_FEATURES =
  '--disable-features=AvoidUnnecessaryBeforeUnloadCheckSync,DestroyProfileOnBrowserClose,' +
  'LensOverlay,MediaRouter,PaintHolding,OptimizationHints,NetworkTimeServiceQuerying,AimEnabled,' +
  'PreconnectToSearch,msForceBrowserSignIn,msEdgeUpdateLaunchServicesPreferredVersion';

/**
 * Default flags of Playwright's that make the browser less safe, left out. The sandbox stays on
 * through `chromiumSandbox`, which keeps out --no-sandbox.
 * - --enable-unsafe-swiftshader: software WebGL that Chromium itself calls unsafe.
 * - --disable-popup-blocking: pages could open windows without a click.
 * - --disable-ipc-flooding-protection: lets a page flood the browser with messages.
 * - --unsafely-disable-devtools-self-xss-warnings: the warning before pasting code into DevTools.
 * - the --disable-features list above, swapped for DISABLED_FEATURES.
 * Kept: --password-store=basic and --use-mock-keychain, so the window never asks for the
 * system keychain. The profile is the server's own and is deleted when it stops.
 */
export const DROPPED_FLAGS = [
  '--enable-unsafe-swiftshader',
  '--disable-popup-blocking',
  '--disable-ipc-flooding-protection',
  '--unsafely-disable-devtools-self-xss-warnings',
  PLAYWRIGHT_DISABLED_FEATURES,
];

/** Features that must stay on in the server's browser. Tests check the real process flags for them. */
export const KEPT_FEATURES = [
  'HttpsUpgrades',
  'HttpsFirstBalancedModeAutoEnable',
  'ThirdPartyStoragePartitioning',
  'AvoidCorsURLLoaderRestartOnRedirect',
  'TcpPortRandomizationWin',
];

export interface ChromiumOptions {
  /** Folder of the unpacked extension: the agent build. */
  extension: string;
  /** Tests run headless. The person draws in a visible window. */
  headless: boolean;
  /** Folder the fresh profile is made in. It is removed when the server stops. */
  profileRoot: string;
  /** Lines for the server's stderr log. */
  log?: (line: string) => void;
}

/** Name of the server's own isolated world, used only to scale pictures. */
const FIT_WORLD = '__pageink_mcp_fit';
const LAUNCH_MS = 60_000;
const LOAD_MS = 30_000;
const SHOT_MS = 15_000;
const CLOSE_MS = 5_000;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const firstLine = (e: unknown) => (e instanceof Error ? e.message : String(e)).split('\n')[0]!.slice(0, 300);

/** Messages of a call that raced a navigation. The call is made again in the new world. */
const RACED =
  /Cannot find context|Execution context was destroyed|Inspected target navigated|context with specified id/i;

interface ContextEvent {
  context: { id: number; origin: string; uniqueId?: string; auxData?: { frameId?: string; type?: string } };
}

export class ChromiumLink implements InkLink {
  private ctx: BrowserContext | null = null;
  private page: Page | null = null;
  private cdp: CDPSession | null = null;
  private frameId = '';
  private agentWorld: { id: number; key: string } | null = null;
  private fitWorld: number | null = null;
  private profile: string | null = null;
  private opened: PageInfo | null = null;
  private starting: Promise<void> | null = null;
  private gone: 'window' | 'tab' | null = null;
  private worlds = 0;
  /** Navigations of the tab's top frame seen so far, new documents and same document moves. */
  private navCount = 0;
  /** The extension's id, from its service worker. Empty until known: then any extension world counts. */
  private extId = '';

  constructor(private readonly opts: ChromiumOptions) {}

  /** The profile folder while the browser runs. Null before and after. */
  profileDir(): string | null {
    return this.profile;
  }

  /** Flags added to the launch. None here. A test kit may add its own in a subclass. */
  protected extraFlags(): string[] {
    return [];
  }

  /**
   * Remove profiles of this tool that a crash on this computer left behind in the profile root.
   * The server does this when it starts, and again before it makes a profile.
   */
  sweepOld(): string[] {
    try {
      return sweepStale(join(this.opts.profileRoot, SUBFOLDER));
    } catch {
      return [];
    }
  }

  /** Remove the profile now, without waiting for the browser. For a process that is about to exit. */
  dropNow(): void {
    if (this.profile) dropProfile(this.profile);
    this.profile = null;
  }

  async open(url: string): Promise<PageInfo> {
    await this.ensure();
    const page = this.page!;
    try {
      await page.goto(url, { waitUntil: 'load', timeout: LOAD_MS });
    } catch (e) {
      this.alive();
      throw new LinkError('failed', `The page did not load: ${firstLine(e)}`);
    }
    this.opened = { url: page.url(), title: await this.title() };
    return this.opened;
  }

  async reload(): Promise<PageInfo> {
    this.alive();
    const page = this.page!;
    try {
      await page.reload({ waitUntil: 'load', timeout: LOAD_MS });
    } catch (e) {
      this.alive();
      throw new LinkError('failed', `The page did not load again: ${firstLine(e)}`);
    }
    this.opened = { url: page.url(), title: await this.title() };
    return this.opened;
  }

  current(): PageInfo | null {
    if (!this.page || !this.opened) return null;
    return { url: this.page.url(), title: this.opened.title };
  }

  running(): boolean {
    return this.ctx !== null;
  }

  navigations(): number {
    return this.navCount;
  }

  world(): string {
    return this.agentWorld?.key ?? '';
  }

  async agent<T>(method: AgentMethod, arg: unknown, timeoutMs: number): Promise<T> {
    const args = arg === undefined ? '' : JSON.stringify(arg);
    const expression =
      '(async () => { const a = globalThis.__ink && globalThis.__ink.agent; ' +
      `if (!a || typeof a.${method} !== 'function') return { __noAgent: true }; ` +
      `return await a.${method}(${args}); })()`;
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      this.alive();
      const w = this.agentWorld;
      if (w) {
        let res: {
          result: { value?: unknown };
          exceptionDetails?: { text: string; exception?: { description?: string } };
        };
        try {
          res = await within(
            this.cdp!.send('Runtime.evaluate', {
              expression,
              contextId: w.id,
              awaitPromise: true,
              returnByValue: true,
            }),
            Math.max(1_000, deadline - Date.now()),
            `the ${method} call`,
          );
        } catch (e) {
          this.alive();
          if (e instanceof LinkError) throw e;
          if (!RACED.test(firstLine(e)))
            throw new LinkError('failed', `The agent link failed: ${firstLine(e)}`);
          if (this.agentWorld === w) this.agentWorld = null;
          continue;
        }
        if (res.exceptionDetails) {
          const d = res.exceptionDetails;
          throw new LinkError(
            'failed',
            `The agent link failed: ${(d.exception?.description ?? d.text).split('\n')[0]}`,
          );
        }
        const v = res.result.value as { __noAgent?: boolean } | undefined;
        if (!(v && v.__noAgent === true)) return v as T;
      }
      if (Date.now() >= deadline) {
        throw new LinkError(
          'no-agent',
          'This page has no agent link. The browser window must load the agent build of the extension ' +
            '(store builds have none), and the extension must run on the page: http and https pages, ' +
            'and file: pages only when file access is allowed for it.',
        );
      }
      await sleep(100);
    }
  }

  async shot(clip?: Clip): Promise<string> {
    this.alive();
    try {
      // A clip is in page px and may lie outside the visible area: it is painted where it is,
      // without scrolling the person's page.
      const params = clip
        ? {
            format: 'png' as const,
            captureBeyondViewport: true,
            clip: { x: clip.x, y: clip.y, width: clip.w, height: clip.h, scale: 1 },
          }
        : { format: 'png' as const };
      const { data } = await within(
        this.cdp!.send('Page.captureScreenshot', params),
        SHOT_MS,
        'the screenshot',
      );
      return data;
    } catch (e) {
      this.alive();
      if (e instanceof LinkError) throw e;
      throw new LinkError('failed', `The screenshot failed: ${firstLine(e)}`);
    }
  }

  async fit(png: string, max: number): Promise<string> {
    const size = pngSize(png);
    if (!size || Math.max(size.w, size.h) <= max) return png;
    this.alive();
    for (let tries = 0; tries < 2; tries++) {
      if (this.fitWorld === null) {
        const made = await this.cdp!.send('Page.createIsolatedWorld', {
          frameId: this.frameId,
          worldName: FIT_WORLD,
        });
        this.fitWorld = made.executionContextId;
      }
      try {
        const res = await within(
          this.cdp!.send('Runtime.evaluate', {
            expression: `(${scaleDown.toString()})(${JSON.stringify(png)}, ${Math.floor(max)})`,
            contextId: this.fitWorld,
            awaitPromise: true,
            returnByValue: true,
          }),
          SHOT_MS,
          'scaling a picture',
        );
        if (res.exceptionDetails) throw new LinkError('failed', 'A picture could not be scaled down.');
        return String(res.result.value);
      } catch (e) {
        this.alive();
        if (e instanceof LinkError || !RACED.test(firstLine(e))) throw e;
        this.fitWorld = null;
      }
    }
    throw new LinkError('failed', 'A picture could not be scaled down.');
  }

  async close(): Promise<void> {
    const ctx = this.ctx;
    this.ctx = null;
    this.page = null;
    this.cdp = null;
    if (ctx) await within(ctx.close(), CLOSE_MS, 'closing').catch(() => {});
    this.dropNow();
  }

  // -------------------------------------------------------------------------

  /** Throw the right LinkError when there is no live tab. */
  private alive(): void {
    if (!this.ctx) {
      throw new LinkError(
        'closed',
        this.gone === 'window'
          ? 'The browser window was closed. Call open_page to open it again.'
          : 'No page is open. Call open_page first.',
      );
    }
    if (!this.page) {
      throw new LinkError('closed', 'The page’s tab was closed. Call open_page to open the page again.');
    }
  }

  private async title(): Promise<string> {
    try {
      return await within(this.page!.title(), 5_000, 'the title');
    } catch {
      return '';
    }
  }

  /** Start the browser, or open a new tab when the person closed the server's one. */
  private async ensure(): Promise<void> {
    if (this.ctx && this.page) return;
    this.starting ??= (this.ctx ? this.newTab() : this.launch()).finally(() => {
      this.starting = null;
    });
    await this.starting;
  }

  private async launch(): Promise<void> {
    const ext = this.opts.extension;
    if (!existsSync(join(ext, 'manifest.json'))) {
      this.opts.log?.(`no extension build in ${ext}`);
      throw new LinkError(
        'no-extension',
        'The extension folder has no build in it. Build the agent build of the extension, or give its ' +
          'folder with --extension or PAGEINK_MCP_EXTENSION, then try again.',
      );
    }
    if (!this.profile) {
      try {
        this.profile = makeProfile(this.opts.profileRoot);
      } catch (e) {
        throw new LinkError('failed', `No browser profile could be made: ${firstLine(e)}`);
      }
    }
    let ctx: BrowserContext;
    try {
      ctx = await chromium.launchPersistentContext(this.profile, {
        channel: 'chromium',
        headless: this.opts.headless,
        viewport: this.opts.headless ? { width: 1280, height: 800 } : null,
        chromiumSandbox: true,
        ignoreDefaultArgs: DROPPED_FLAGS,
        args: [
          DISABLED_FEATURES,
          `--disable-extensions-except=${ext}`,
          `--load-extension=${ext}`,
          ...this.extraFlags(),
        ],
        timeout: LAUNCH_MS,
      });
    } catch (e) {
      this.opts.log?.(`launch failed: ${firstLine(e)}`);
      this.dropNow();
      throw new LinkError('failed', launchFailure(e));
    }
    this.ctx = ctx;
    this.gone = null;
    ctx.on('close', () => {
      if (this.ctx !== ctx) return;
      this.opts.log?.('the browser window was closed');
      this.ctx = null;
      this.page = null;
      this.cdp = null;
      this.opened = null;
      this.gone = 'window';
    });
    // The extension's id, so only its own content script world is taken for the agent link.
    const sw =
      ctx.serviceWorkers().find((w) => w.url().startsWith('chrome-extension://')) ??
      (await ctx.waitForEvent('serviceworker', { timeout: 10_000 }).catch(() => null));
    this.extId = sw ? new URL(sw.url()).host : '';
    const page = ctx.pages()[0] ?? (await ctx.newPage());
    await this.attach(page);
    this.opts.log?.('browser started');
  }

  private async newTab(): Promise<void> {
    await this.attach(await this.ctx!.newPage());
  }

  /** Make the tab the server's one, and follow its extension world through navigations. */
  private async attach(page: Page): Promise<void> {
    this.page = page;
    this.opened = null;
    this.agentWorld = null;
    this.fitWorld = null;
    page.on('close', () => {
      if (this.page !== page) return;
      this.page = null;
      this.cdp = null;
      this.opened = null;
      if (this.ctx) this.gone = 'tab';
    });
    const cdp = await this.ctx!.newCDPSession(page);
    this.cdp = cdp;
    cdp.on('Runtime.executionContextCreated', (e: ContextEvent) => {
      const c = e.context;
      if (c.auxData?.frameId !== this.frameId || c.auxData?.type !== 'isolated') return;
      if (c.origin.startsWith(`chrome-extension://${this.extId}`)) {
        this.agentWorld = { id: c.id, key: c.uniqueId ?? `${c.id}:${++this.worlds}` };
      }
    });
    cdp.on('Runtime.executionContextDestroyed', (e: { executionContextId: number }) => {
      if (this.agentWorld?.id === e.executionContextId) this.agentWorld = null;
      if (this.fitWorld === e.executionContextId) this.fitWorld = null;
    });
    cdp.on('Runtime.executionContextsCleared', () => {
      this.agentWorld = null;
      this.fitWorld = null;
    });
    const tree = await cdp.send('Page.getFrameTree');
    this.frameId = tree.frameTree.frame.id;
    // Counted on the same session the pictures and calls go through, so an event of a navigation
    // that committed before a capture's answer is always counted before that answer arrives.
    cdp.on('Page.frameNavigated', (e: { frame: { id: string; parentId?: string } }) => {
      if (!e.frame.parentId) this.navCount++;
    });
    cdp.on('Page.navigatedWithinDocument', (e: { frameId: string }) => {
      if (e.frameId === this.frameId) this.navCount++;
    });
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
  }
}

/** What to tell the agent when Chromium did not start. The sandbox is never turned off to make it start. */
export function launchFailure(e: unknown, platform = process.platform): string {
  const msg = e instanceof Error ? e.message : String(e);
  if (platform === 'linux' && /sandbox|namespace|setuid|clone|zygote/i.test(msg)) {
    return (
      'Chromium could not start its sandbox on this Linux system, and pageink-mcp does not run ' +
      'the browser without it. Your system blocks the sandbox for programs it does not know. Add ' +
      'an AppArmor profile that lets this one Chromium program use its sandbox (Ubuntu documents ' +
      'how, under "unprivileged user namespace restrictions"), then try again. ' +
      `Chromium said: ${firstLine(e)}`
    );
  }
  return `Chromium did not start: ${firstLine(e)}. Install the Chromium this package uses: from the root of the repo, run "${INSTALL_CHROMIUM}".`;
}

/**
 * Runs in the server's own isolated world, never the page's: scale a base64 PNG so its long
 * side is `max` pixels. Kept free of outside names, since it is sent as source.
 */
async function scaleDown(b64: string, max: number): Promise<string> {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
  const k = max / Math.max(bmp.width, bmp.height);
  const w = Math.max(1, Math.round(bmp.width * k));
  const h = Math.max(1, Math.round(bmp.height * k));
  const canvas = new OffscreenCanvas(w, h);
  const g = canvas.getContext('2d')!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, 0, 0, w, h);
  const out = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
  let s = '';
  for (let i = 0; i < out.length; i += 0x8000) s += String.fromCharCode(...out.subarray(i, i + 0x8000));
  return btoa(s);
}
