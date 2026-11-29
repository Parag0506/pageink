/**
 * The agent link, in the agent build only (docs/CONTRACT.md section 7). It keeps
 * `globalThis.__ink.agent` (AgentApi) in the content script world, where a local helper
 * program reads it through the debugging protocol. Pages cannot see that world.
 *
 * Store builds carry none of this file. The loader calls it only behind __INK_AGENT__, a
 * compile-time constant, and the one statement this file runs on load is behind it too, so
 * the bundler drops the whole file from every other build (test/agent-absent.test.ts).
 *
 * What must last across page loads is kept in extension storage.local, which content scripts
 * can read and pages cannot:
 * - LINK_KEY: when the link began and whether the person turned it off. One link per browser
 *   profile, and the agent build runs in a profile of its own.
 * - SEEN_PREFIX + the page record's key: ids of the notes a brief returned on that page, so
 *   resolve still clears them after the page reloads, even notes whose element is gone.
 * storage.session is not used: it holds the sign-in secrets and is closed to content scripts.
 */
import type {
  AgentApi,
  AgentBrief,
  AgentBriefOptions,
  AgentImageOptions,
  AgentOff,
  AgentPicture,
  AgentStatus,
  BriefImageKind,
  BriefOptions,
  BriefScopeKind,
  InkBrief,
  InkMark,
} from 'pageink-core/brief';
import { stripCredentials } from 'pageink-core/hash';
import { showsInk } from 'pageink-core/store';
import type { AttachTools, Note, ViewerInternals, ViewerOptions } from 'pageink-core/types';
import type { InkViewer } from 'pageink-core/view';
import type { Api } from '../api';
import { world } from './modules';

/** Storage key of the link: `{ since, off }`. */
export const LINK_KEY = 'agent:link';
/** Storage key prefix of the note ids a brief returned on one page. The page record's key follows. */
export const SEEN_PREFIX = 'agent:seen:';
/** Most note ids kept per page. The oldest go first. */
export const SEEN_MAX = 2000;
/** How long a call waits for the viewer to start on this page. */
const START_MS = 15_000;
/** How long a status call waits for the viewer before it answers that the page is starting. */
export const STATUS_WAIT_MS = 3_000;
/** How long a call waits for the viewer to place notes that came in since its last pass. */
const PLACE_WAIT_MS = 3_000;

/**
 * The brief code is the brief chunk, content/brief.js, which the tools also load for "Copy for
 * agent". The link asks for it once the tools are in, so the loader carries none of it.
 */
type BriefModule = typeof import('pageink-core/brief');
let bm: BriefModule | null = null;
async function briefModule(): Promise<BriefModule> {
  const need = world().need;
  if (!need) throw new Error('No module loader in this world.');
  bm ??= (await need('brief')) as BriefModule;
  if (!bm) throw new Error('The brief module did not load.');
  return bm;
}

export interface LinkState {
  /** Epoch ms the link began. */
  since: number;
  /** The person turned the link off. */
  off: boolean;
}

/**
 * What the agent build puts on ViewerOptions.agent, for the bar's agent chip: when the link
 * began, whether it is off, and the person's commands. Every field is set, and the object
 * stays on the options while the link is off.
 */
export type AgentLinkOptions = Required<NonNullable<ViewerOptions['agent']>>;

const SCOPES: BriefScopeKind[] = ['since', 'selected', 'all'];
const KINDS: BriefImageKind[] = ['view-annotated', 'ink-crop', 'page-crop'];

const offAnswer = (): AgentOff => ({ off: true });

function asLink(v: unknown): LinkState | null {
  const o = v as Partial<LinkState> | null | undefined;
  if (!o || typeof o.since !== 'number' || !Number.isFinite(o.since)) return null;
  return { since: o.since, off: o.off === true };
}

const isStr = (x: unknown): x is string => typeof x === 'string';

/** A list of strings from the caller, or an error that says what was wrong. */
function strings(v: unknown, what: string): string[] {
  if (!Array.isArray(v) || !v.every(isStr)) throw new TypeError(`${what} must be a list of strings.`);
  return [...new Set(v)];
}

/**
 * The page address as BriefPage.url gives it. Before the brief module is in, it is cut the same
 * way; an address the browser made holds none of the characters cleanText takes out.
 */
const cleanUrl = (u: string): string =>
  bm ? bm.cleanText(stripCredentials(u), 2048) : stripCredentials(u).slice(0, 2048);

const time = (t: number): string => {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** The one-line note the bar shows when the link starts or changes. */
export const linkTip = (l: LinkState): string =>
  l.off
    ? 'Agent link off. Your agent cannot read ink on this page.'
    : `Agent link on. Your agent reads ink made on this page since ${time(l.since)}.`;

/** The viewer this world runs, once it is up. */
interface Live {
  v: InkViewer;
  /** Null when ink is off for this site: the viewer is a stand-in that shows nothing. */
  vi: ViewerInternals | null;
  opts: ViewerOptions;
  top: boolean;
}

interface Last {
  brief: InkBrief;
  opts: BriefOptions;
}

export interface Agent {
  api: AgentApi;
  /** Start a viewer with the link attached. The loader calls this in the agent build. */
  attach(
    opts: ViewerOptions,
    top: boolean,
    create: (o: ViewerOptions) => Promise<InkViewer>,
  ): Promise<InkViewer>;
}

/** The agent link of one content script world. */
export function createAgent(api: Api, win: Window = window): Agent {
  const local = api.storage.local;
  let link: LinkState | null = null;
  let siteOff = false;
  let live: Live | null = null;
  let last: Last | null = null;
  const waiting = new Set<() => void>();

  const writeLink = async (patch: Partial<LinkState>): Promise<LinkState> => {
    const now = asLink((await local.get(LINK_KEY))[LINK_KEY]) ?? { since: Date.now(), off: false };
    const next = { ...now, ...patch };
    link = next;
    await local.set({ [LINK_KEY]: next });
    changed();
    return next;
  };

  const readLink = async (): Promise<LinkState> => {
    const got = asLink((await local.get(LINK_KEY))[LINK_KEY]);
    if (got) {
      link = got;
      return got;
    }
    // The first page of this profile starts the link.
    return writeLink({});
  };
  let linkRead = readLink();
  linkRead.catch(() => {});

  const offList = (cfg: unknown): boolean => {
    const off = (cfg as { off?: unknown } | undefined)?.off;
    return Array.isArray(off) && off.includes(win.location.hostname);
  };
  void local.get('cfg').then(
    (r) => {
      siteOff = offList(r.cfg);
    },
    () => {},
  );

  const options: AgentLinkOptions = {
    since: 0,
    off: false,
    stop: () => void writeLink({ off: true }).catch(() => {}),
    start: () => void writeLink({ off: false }).catch(() => {}),
    fresh: () => void writeLink({ since: Date.now() }).catch(() => {}),
  };

  /** Keep the chip's options and the bar's note in step with the link. */
  function changed(): void {
    if (!link) return;
    const moved = options.since !== link.since || options.off !== link.off;
    options.since = link.since;
    options.off = link.off;
    const l = live;
    if (!moved || !l?.vi) return;
    if (l.top) l.vi.setState({ tip: linkTip(link) });
    else l.vi.setState({});
  }

  api.storage.onChanged.addListener((c, area) => {
    if (area !== 'local') return;
    if ('cfg' in c) siteOff = offList(c.cfg?.newValue);
    if (!(LINK_KEY in c)) return;
    const got = asLink(c[LINK_KEY]?.newValue);
    if (got) {
      link = got;
      changed();
    } else {
      // Storage was cleared: a new link starts.
      linkRead = writeLink({ since: Date.now(), off: false });
      linkRead.catch(() => {});
    }
  });

  /** Wait up to `ms` for the viewer to start. True when it is up. */
  const viewerUp = (ms: number): Promise<boolean> =>
    live
      ? Promise.resolve(true)
      : new Promise<boolean>((done) => {
          const t = win.setTimeout(() => {
            waiting.delete(go);
            done(false);
          }, ms);
          const go = (): void => {
            win.clearTimeout(t);
            done(true);
          };
          waiting.add(go);
        });

  // Pointers down on the page now, so a caller can tell a stroke is being drawn. Only input the
  // browser made counts. Capture stops a stroke's events at the window, so the link listens
  // through the front, the stub's first window listeners, ahead of capture (see attach).
  const down = new Set<number>();
  const onDown = (e: Event): void => {
    if (e.isTrusted) down.add((e as PointerEvent).pointerId);
  };
  const onUp = (e: Event): void => {
    if (e.isTrusted) down.delete((e as PointerEvent).pointerId);
  };
  let tracking = false;
  const track = (front: ViewerOptions['front']): void => {
    if (tracking) return;
    tracking = true;
    if (front) {
      front.on('pointerdown', onDown);
      front.on('pointerup', onUp);
      front.on('pointercancel', onUp);
    } else {
      win.addEventListener('pointerdown', onDown, true);
      win.addEventListener('pointerup', onUp, true);
      win.addEventListener('pointercancel', onUp, true);
    }
    win.addEventListener('blur', () => down.clear());
  };

  /** True when `p` settles within `ms`. */
  const within = (p: Promise<unknown>, ms: number): Promise<boolean> =>
    new Promise<boolean>((done) => {
      const t = win.setTimeout(() => done(false), ms);
      p.then(
        () => {
          win.clearTimeout(t);
          done(true);
        },
        () => {
          win.clearTimeout(t);
          done(true);
        },
      );
    });

  /** The live viewer with its internals, or null when the link or ink is off here. */
  async function ready(): Promise<Live | null> {
    if ((link ?? (await linkRead)).off) return null;
    if (!live) {
      if (siteOff || offList((await local.get('cfg')).cfg)) return null;
      if (!(await viewerUp(START_MS))) throw new Error('The viewer has not started on this page.');
    }
    if (link?.off || !live) return null;
    // Ink switched back on for the site wakes a full viewer behind the stand-in. Its tools load here.
    if (!live.vi) await live.v.tools().catch(() => {});
    if (!live.vi) return null;
    await briefModule();
    await placed(live);
    return live;
  }

  const frameUrl = (l: Live): string | undefined => l.opts.frame?.url;

  /**
   * Wait until the viewer has placed, put in the tray or hidden every note here. A note that Undo,
   * Redo or another tab brings in is placed in a pass two frames later, and until then a brief
   * would leave it out. A hidden page, in a tab behind another one or a covered window, has no
   * frames, so the viewer places nothing there until it shows: the call does not wait for it.
   */
  async function placed(l: Live): Promise<void> {
    const vi = l.vi!;
    const end = Date.now() + PLACE_WAIT_MS;
    const open = (): boolean => {
      const away = new Set([...vi.placer.unplaced(), ...(vi.placer.hidden?.() ?? [])].map((n) => n.id));
      return notesHere(vi, frameUrl(l)).some((n) => showsInk(n) && !away.has(n.id) && !vi.placer.get(n.id));
    };
    while (vi.doc.visibilityState !== 'hidden' && open() && Date.now() < end)
      await new Promise<void>((go) => {
        win.requestAnimationFrame(() => go());
        win.setTimeout(go, 50);
      });
  }

  /** This frame's notes on this page, placed or not. */
  const notesHere = (vi: ViewerInternals, frame: string | undefined): Note[] =>
    vi.record().notes.filter((n) => (frame ? n.anchor.frame?.url === frame : !n.anchor.frame));

  /** Notes a brief with scope 'since' would hold now. */
  function sinceCount(l: Live, since: number): number {
    const vi = l.vi;
    if (!vi) return 0;
    const away = new Set([...vi.placer.unplaced(), ...(vi.placer.hidden?.() ?? [])].map((n) => n.id));
    return notesHere(vi, frameUrl(l)).filter(
      (n) => showsInk(n) && n.updatedAt >= since && !away.has(n.id) && !!vi.placer.get(n.id),
    ).length;
  }

  /** When the ink on this page in this frame last changed: a note made, changed or removed. */
  function inkAt(l: Live): number {
    const vi = l.vi;
    if (!vi) return 0;
    let t = 0;
    for (const n of notesHere(vi, frameUrl(l))) t = Math.max(t, n.updatedAt);
    for (const d of vi.record().deleted ?? []) t = Math.max(t, d.t);
    return t;
  }

  // ---- the ids a brief returned, per page --------------------------------------------

  let writes: Promise<unknown> = Promise.resolve();
  const seenKey = (vi: ViewerInternals): string => SEEN_PREFIX + vi.record().key;

  async function readSeen(vi: ViewerInternals): Promise<string[]> {
    await writes.catch(() => {});
    const k = seenKey(vi);
    const v = (await local.get(k))[k];
    return Array.isArray(v) ? v.filter(isStr) : [];
  }

  /** Keep the note ids of a brief, after the ones kept before. Writes run one at a time. */
  function remember(vi: ViewerInternals, b: InkBrief): Promise<unknown> {
    const ids = b.marks.map((m) => m.note);
    if (!ids.length) return writes;
    const k = seenKey(vi);
    writes = writes
      .catch(() => {})
      .then(async () => {
        const v = (await local.get(k))[k];
        const had = Array.isArray(v) ? v.filter(isStr) : [];
        const fresh = new Set(ids);
        const all = [...had.filter((id) => !fresh.has(id)), ...fresh].slice(-SEEN_MAX);
        await local.set({ [k]: all });
      });
    return writes;
  }

  // ---- briefs and pictures -------------------------------------------------------------

  async function make(l: Live, opts: BriefOptions): Promise<InkBrief> {
    const b = await bm!.buildBrief(l.vi!, opts);
    last = { brief: b, opts };
    return b;
  }

  const checkShot = (s: unknown): void => {
    if (s !== undefined && !isStr(s)) throw new TypeError('shot must be a base64 PNG string.');
  };
  const shotOf = (s: string | undefined): Blob | undefined =>
    s === undefined ? undefined : bm!.base64ToBlob(s);

  const render = async (
    l: Live,
    b: InkBrief,
    ids: string[] | undefined,
    shot?: Blob,
  ): Promise<AgentPicture[]> => {
    const pics = await bm!.briefImages(l.vi!, b, { ...(ids ? { ids } : {}), ...(shot ? { shot } : {}) });
    return Promise.all(pics.map(bm!.toAgentPicture));
  };

  /** True when the window scrolled or changed size since the brief was made. Measured as the build measures. */
  const moved = (b: InkBrief): boolean => {
    const v = bm!.viewOf(viewWin().document);
    return (
      Math.round(v.sx) !== b.page.scroll.x ||
      Math.round(v.sy) !== b.page.scroll.y ||
      Math.round(v.vw) !== b.page.viewport.w ||
      Math.round(v.vh) !== b.page.viewport.h
    );
  };
  const viewWin = (): Window => live?.vi?.doc.defaultView ?? win;

  /** Scroll so the mark's box is in view, centred where it fits. */
  function scrollTo(m: InkMark): void {
    const w = viewWin();
    const v = bm!.viewOf(w.document);
    const b = m.box.page;
    const left = b.w > v.vw || (b.x >= v.sx && b.x + b.w <= v.sx + v.vw) ? v.sx : b.x + b.w / 2 - v.vw / 2;
    const top = b.y + b.h / 2 - v.vh / 2;
    w.scrollTo({ left: Math.max(0, left), top: Math.max(0, top), behavior: 'instant' });
  }

  /** The same mark in another brief of the same notes: same note, same place among that note's marks. */
  function sameMark(m: InkMark, from: InkBrief, to: InkBrief): InkMark | undefined {
    const i = from.marks.filter((x) => x.note === m.note).indexOf(m);
    return to.marks.filter((x) => x.note === m.note)[Math.max(0, i)];
  }

  const agentApi: AgentApi = {
    async brief(o: AgentBriefOptions = {}): Promise<AgentBrief | AgentOff> {
      const scope = o.scope ?? 'since';
      if (!SCOPES.includes(scope)) throw new TypeError(`scope must be one of ${SCOPES.join(', ')}.`);
      checkShot(o.shot);
      const l = await ready();
      if (!l) return offAnswer();
      const shot = shotOf(o.shot);
      const opts: BriefOptions = { scope, since: link!.since };
      if (o.ids !== undefined) opts.ids = strings(o.ids, 'ids');
      if (o.raw) opts.raw = true;
      const b = await make(l, opts);
      await remember(l.vi!, b);
      const pictures = o.images ? await render(l, b, undefined, shot) : [];
      return { brief: b, pictures };
    },

    async images(o: AgentImageOptions = {}): Promise<AgentPicture[] | AgentOff> {
      if (o.kind !== undefined && !KINDS.includes(o.kind))
        throw new TypeError(`kind must be one of ${KINDS.join(', ')}.`);
      if (o.mark !== undefined && !isStr(o.mark)) throw new TypeError('mark must be a mark id.');
      if (o.note !== undefined && !isStr(o.note)) throw new TypeError('note must be a note id.');
      checkShot(o.shot);
      const l = await ready();
      if (!l) return offAnswer();
      const shot = shotOf(o.shot);
      if (!last) await make(l, { scope: 'since', since: link!.since });
      let cur: Last = last!;
      let m: InkMark | undefined;
      // A note id names the same note after a reload. A mark id is valid in one brief only.
      if (o.note !== undefined) {
        m = cur.brief.marks.find((x) => x.note === o.note);
        if (!m && (await readSeen(l.vi!)).includes(o.note)) {
          const opts: BriefOptions = { scope: 'selected', ids: [o.note] };
          const b = await bm!.buildBrief(l.vi!, opts);
          cur = { brief: b, opts };
          m = b.marks[0];
        }
        if (!m) return [];
      } else if (o.mark !== undefined) {
        m = cur.brief.marks.find((x) => x.id === o.mark);
        if (!m) return [];
      }
      const kind = o.kind ?? (m ? 'page-crop' : 'view-annotated');
      if (kind === 'ink-crop') return m ? render(l, cur.brief, [`crop-${m.id}`]) : [];
      if (kind === 'view-annotated' || !m) {
        // A picture of the view now, with the discs where the marks are now.
        const b = moved(cur.brief) ? await bm!.buildBrief(l.vi!, cur.opts) : cur.brief;
        return render(l, b, ['view'], shot);
      }
      // Where the mark is now: the page may have scrolled since the brief.
      let b = cur.brief;
      if (moved(b)) {
        b = await bm!.buildBrief(l.vi!, cur.opts);
        m = sameMark(m, cur.brief, b);
        if (!m) return [];
      }
      if (m.in_view) return render(l, b, [`page-crop-${m.id}`], shot);
      // Out of view: scroll it in, and take the picture with the capture hook.
      scrollTo(m);
      const fresh = await bm!.buildBrief(l.vi!, cur.opts);
      const m2 = sameMark(m, b, fresh);
      return m2 ? render(l, fresh, [`page-crop-${m2.id}`]) : [];
    },

    async resolve(noteIds: string[]): Promise<{ cleared: string[] } | AgentOff> {
      const asked = strings(noteIds, 'noteIds');
      const l = await ready();
      if (!l) return offAnswer();
      const vi = l.vi!;
      const seen = new Set(await readSeen(vi));
      const here = new Set(notesHere(vi, frameUrl(l)).map((n) => n.id));
      const ids = asked.filter((id) => seen.has(id) && here.has(id));
      if (!ids.length) return { cleared: [] };
      // Whole notes, in one change, so one Undo brings them all back.
      const cmd = await l.v.tools();
      cmd.clearSelection();
      cmd.deleteNotes(ids);
      const left = new Set(vi.record().notes.map((n) => n.id));
      return { cleared: ids.filter((id) => !left.has(id)) };
    },

    async since(t?: number): Promise<AgentStatus> {
      if (t !== undefined && (typeof t !== 'number' || !Number.isFinite(t)))
        throw new TypeError('since takes epoch milliseconds.');
      if (!(link ?? (await linkRead)).off) await writeLink({ since: t ?? Date.now() });
      return agentApi.status();
    },

    async status(): Promise<AgentStatus> {
      await linkRead.catch(() => {});
      // Right after a page load the viewer starts a moment later, and places its notes in its
      // first pass. A short wait for both gives a true count.
      const end = Date.now() + STATUS_WAIT_MS;
      if (!live && !link?.off && !siteOff) await viewerUp(STATUS_WAIT_MS);
      const l = live;
      const placed = l ? await within(l.v.ready, Math.max(0, end - Date.now())) : false;
      const since = link?.since ?? 0;
      const off = !!link?.off || (!l && siteOff) || (!!l && !l.vi);
      return {
        off,
        since,
        url: cleanUrl(l?.vi ? l.vi.identity().url : win.location.href),
        marks: l && !off ? sinceCount(l, since) : 0,
        starting: !off && (!l || !placed),
        inkAt: l && !off ? inkAt(l) : 0,
        pen: down.size > 0,
      };
    },
  };

  async function attach(
    opts: ViewerOptions,
    top: boolean,
    create: (o: ViewerOptions) => Promise<InkViewer>,
  ): Promise<InkViewer> {
    // Before the viewer and its tools, so the link hears pointer events ahead of capture.
    track(opts.front);
    const l0 = await linkRead.catch(() => null);
    if (l0) changed();
    opts.agent = options;
    const me: Live = { v: null as unknown as InkViewer, vi: null, opts, top };
    // The viewer loads the tools through this, so the link gets the same internals the tools get.
    const load =
      opts.loadTools ??
      (async () => {
        const need = world().need;
        if (!need) throw new Error('No module loader in this world.');
        return (await need('tools')) as { attachTools: AttachTools };
      });
    opts.loadTools = async () => {
      const m = await load();
      return {
        attachTools: (x) => {
          me.vi = x;
          return m.attachTools(x);
        },
      };
    };
    const v = await create(opts);
    me.v = v;
    // The tools come now, so the bar can show the link and every call can read and resolve.
    // A viewer for a site where ink is off gives commands that do nothing, and no internals.
    await v.tools().catch(() => {});
    live = me;
    last = null;
    for (const go of [...waiting]) go();
    waiting.clear();
    if (me.vi && top && link) me.vi.setState({ tip: linkTip(link) });
    return {
      ...v,
      destroy() {
        if (live === me) live = null;
        v.destroy();
      },
    };
  }

  return { api: agentApi, attach };
}

let agent: Agent | null = null;

/** This world's agent link, made once. */
export function agentOf(api: Api): Agent {
  if (!agent) {
    agent = createAgent(api);
    world().agent = agent.api;
  }
  return agent;
}

/** The loader's start in the agent build: the viewer, with the link attached. */
export function agentViewer(
  api: Api,
  opts: ViewerOptions,
  top: boolean,
  create: (o: ViewerOptions) => Promise<InkViewer>,
): Promise<InkViewer> {
  return agentOf(api).attach(opts, top, create);
}

/**
 * On load, in the agent build: `__ink.agent` is there at once, and the top frame asks for the
 * viewer in every frame of the tab, so the link is up before the person draws. A page with no
 * ink would otherwise load nothing until a pen touches it.
 */
function boot(): void {
  // The agent build is for Chrome only.
  const api = (globalThis as { chrome?: Api }).chrome;
  if (!api?.runtime?.id) return;
  agentOf(api);
  if (window !== window.top) return;
  void api.runtime.sendMessage({ ink: 'wakeFrames' }).catch(() => {});
}

if (__INK_AGENT__) boot();
