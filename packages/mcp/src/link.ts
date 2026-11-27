/**
 * The one seam between the tools and the browser. The tools only ever call this interface.
 * browser.ts implements it with Chromium over the debugging pipe, and the unit tests with a
 * fake. Which extension Chromium loads is an option of browser.ts: the agent build of the
 * extension.
 */

/** The AgentApi methods the server calls. Nothing else is ever evaluated in the extension's world. */
export type AgentMethod = 'brief' | 'images' | 'resolve' | 'since' | 'status';

/** An area of the page, page px. */
export interface Clip {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PageInfo {
  /** The address the tab shows now. */
  url: string;
  /** The document title. Page content. */
  title: string;
}

export interface InkLink {
  /** Start the browser when it is not running, and show the address in the server's one tab. */
  open(url: string): Promise<PageInfo>;
  /** Load the server's tab again. */
  reload(): Promise<PageInfo>;
  /** The server's tab, or null when no page is open. */
  current(): PageInfo | null;
  /**
   * Call one AgentApi method in the extension's content script world of the tab's top frame.
   * `arg` is plain JSON. Throws LinkError.
   */
  agent<T>(method: AgentMethod, arg: unknown, timeoutMs: number): Promise<T>;
  /**
   * A screenshot, base64 PNG: the visible area, or with `clip` that area of the page, painted
   * where it is without scrolling the page.
   */
  shot(clip?: Clip): Promise<string>;
  /** The PNG scaled down so its long side is at most `max` pixels. Returned unchanged when it fits. */
  fit(png: string, max: number): Promise<string>;
  /**
   * How many times the tab's top frame has navigated (a new document, or a move within the same
   * document). A tool that reads page content compares it before and after, and returns nothing
   * when it changed in between.
   */
  navigations(): number;
  /** Changes whenever the tab's extension world is replaced, as on a reload or a navigation. */
  world(): string;
  /** True while a browser is running. */
  running(): boolean;
  close(): Promise<void>;
}

/**
 * closed: the person closed the window or the tab. no-page: no open_page yet.
 * no-extension: the extension folder is missing. no-agent: the page has no agent link.
 * timeout: the browser did not answer in time. failed: anything else.
 */
export type LinkErrorCode = 'closed' | 'no-page' | 'no-extension' | 'no-agent' | 'timeout' | 'failed';

export class LinkError extends Error {
  constructor(
    readonly code: LinkErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'LinkError';
  }
}

/** Run `p`, or throw a timeout LinkError after `ms`. */
export async function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new LinkError(
            'timeout',
            `The browser did not answer ${what} within ${Math.round(ms / 1000)} s. ` +
              'If the window was closed, call open_page to start it again.',
          ),
        ),
      ms,
    );
  });
  try {
    return await Promise.race([p, late]);
  } finally {
    clearTimeout(timer);
  }
}
