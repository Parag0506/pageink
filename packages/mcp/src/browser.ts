/**
 * InkLink over Chromium. One window, one tab the server owns, a fresh profile in the temp
 * folder, and the extension loaded from a folder. Playwright drives the browser over the
 * debugging pipe (--remote-debugging-pipe), so no TCP port is opened.
 *
 * The extension keeps `__ink.agent` in its content script world. Pages cannot see that world.
 * The server finds the world's execution context through the debugging protocol (an isolated
 * world of the tab's top frame whose origin is the extension's own) and calls the AgentApi
 * there, as the extension's e2e test of the agent build does. Only the fixed method
 * names in AgentMethod are called, with plain JSON arguments. Nothing from the page is ever
 * evaluated.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { type BrowserContext, type CDPSession, chromium, type Page } from 'playwright-core';
import { type AgentMethod, type InkLink, LinkError, type PageInfo, within } from './link';
import { pngSize } from './png';

export interface ChromiumOptions {
  /** Folder of the unpacked extension: the agent build. */
  extension: string;
  /** Tests run headless. The person draws in a visible window. */
  headless: boolean;
  /** Folder the fresh profile is made in. It is removed when the server stops. */
  profileRoot: string;
  /** Lines for the server's stderr log. */
  log?: (line: string) => void;
  /**
   * Tests only: the browser also listens on a debugging port on 127.0.0.1 (the port is in the
   * profile's DevToolsActivePort file), so a test can draw in the window with pen input.
   */
  testPort?: boolean;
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
  /** The extension's id, from its service worker. Empty until known: then any extension world counts. */
  private extId = '';

  constructor(private readonly opts: ChromiumOptions) {}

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

  async shot(): Promise<string> {
    this.alive();
    try {
      const { data } = await within(
        this.cdp!.send('Page.captureScreenshot', { format: 'png' }),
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
    if (this.profile) {
      rmSync(this.profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
      this.profile = null;
    }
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
      mkdirSync(this.opts.profileRoot, { recursive: true });
      this.profile = mkdtempSync(join(this.opts.profileRoot, 'profile-'));
    }
    let ctx: BrowserContext;
    try {
      ctx = await chromium.launchPersistentContext(this.profile, {
        channel: 'chromium',
        headless: this.opts.headless,
        viewport: this.opts.headless ? { width: 1280, height: 800 } : null,
        args: [
          `--disable-extensions-except=${ext}`,
          `--load-extension=${ext}`,
          ...(this.opts.testPort
            ? ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0']
            : []),
        ],
        timeout: LAUNCH_MS,
      });
    } catch (e) {
      this.opts.log?.(`launch failed: ${firstLine(e)}`);
      throw new LinkError(
        'failed',
        `Chromium did not start: ${firstLine(e)}. Install it with "npx playwright install chromium".`,
      );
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
    await cdp.send('Runtime.enable');
  }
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
