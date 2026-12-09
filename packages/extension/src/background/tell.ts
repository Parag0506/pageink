/**
 * A small note on the page that says, in plain words, what to turn on and where, when the browser
 * keeps PageInk out of part of the page and a person would otherwise be left guessing.
 *
 * - The page itself is closed to PageInk while an app frame in it is open (Safari: the shell's site
 *   is not allowed, other sites are): a pen over the app writes nothing. The frame's PageInk lets
 *   go of the stroke (router.ts upOrOff), and the note shows where the pen was.
 * - The page is open to PageInk but a large app frame in it is not: ink over the app stays on the
 *   page and does not move with it. The note shows by the bar's edge when Draw turns on.
 *
 * Each shows once per document and goes by itself after a while or at a tap. With Draw off
 * nothing shows unless a pen wrote. The note runs in the page through scripting.executeScript,
 * so it holds everything it needs.
 */
import type { Api } from '../api';
import { NAME } from '../brand';

/** Where to turn PageInk on for a site, in the words of each browser. */
export const allowWhere = (t: string): string =>
  t === 'safari'
    ? `open Settings, then Apps, Safari, Extensions, ${NAME}, and allow`
    : t === 'firefox'
      ? `click the puzzle piece by the address bar, then the gear by ${NAME}, and allow`
      : `click the puzzle piece by the address bar, then ${NAME}, and allow`;

/** The page is closed to PageInk: said where the pen wrote, in the app frame. */
export const pageClosed = (t: string): string =>
  `${NAME} is not allowed on this website, so it cannot write here. To write here, ${allowWhere(t)} this website.`;

/** An app frame is closed to PageInk: said in the page round it. */
export const frameClosed = (t: string, host: string): string =>
  `${NAME} is not allowed in the app on this page. What you write on the app stays on the page and does not move with it. To write on the app itself, ${allowWhere(t)} ${host || 'its website'}.`;

/**
 * Shows the note in this document, once. At (x, y) on its screen when given, else by the right
 * edge, where the bar is unless it was moved.
 */
export function noteIn(text: string, x: number | null, y: number | null): boolean {
  const g = globalThis as { __inkTold?: boolean };
  if (g.__inkTold) return false;
  g.__inkTold = true;
  const host = document.createElement('ink-note');
  // The mark of everything of ours (OURS in pageink-core/brand): never under ink.
  host.setAttribute('data-ink', '');
  const set = (e: HTMLElement, rules: [string, string][]) => {
    for (const [k, v] of rules) e.style.setProperty(k, v, 'important');
  };
  set(host, [
    ['all', 'initial'],
    ['position', 'fixed'],
    ['z-index', '2147483647'],
    ['max-width', '280px'],
    ...((x === null || y === null
      ? [
          ['right', '64px'],
          ['top', '40%'],
        ]
      : [
          ['left', `${Math.max(8, Math.min(x - 140, innerWidth - 288))}px`],
          ['top', `${Math.max(8, Math.min(y + 16, innerHeight - 120))}px`],
        ]) as [string, string][]),
  ]);
  const box = document.createElement('div');
  box.setAttribute('role', 'status');
  box.textContent = text;
  set(box, [
    ['display', 'block'],
    ['padding', '10px 12px'],
    ['border-radius', '8px'],
    ['background', '#222'],
    ['color', '#fff'],
    ['font', '14px/1.35 system-ui, -apple-system, sans-serif'],
    ['box-shadow', '0 2px 8px rgba(0,0,0,.35)'],
    ['cursor', 'pointer'],
  ]);
  host.attachShadow({ mode: 'closed' }).append(box);
  const go = () => host.remove();
  box.addEventListener('click', go);
  setTimeout(go, 12000);
  document.documentElement.append(host);
  return true;
}

/** The page is closed to PageInk and a pen wrote in its frame `frameId` at (x, y): the frame says so. */
export async function tellPageClosed(
  api: Api,
  tabId: number,
  frameId: number,
  at?: { x: number; y: number },
) {
  await api.scripting
    ?.executeScript({
      target: { tabId, frameIds: [frameId] },
      func: noteIn,
      args: [pageClosed(__INK_TARGET__), at?.x ?? null, at?.y ?? null],
    })
    .catch(() => {});
}

/**
 * Runs in a page with frames PageInk could not get into, at these places among its frames: the
 * host of the first app frame among them, or null. An app frame is seen (not hidden, not see
 * through), not in a fixed or sticky box (a floating player, a bar, an ad that stays on the
 * screen), and shows over at least half of the window.
 */
export function bigFrame(places: number[]): string | null {
  const els = [...document.querySelectorAll<HTMLIFrameElement>('iframe,frame')];
  const pinned = (e: Element): boolean => {
    for (let x: Element | null = e; x; x = x.parentElement)
      if (/fixed|sticky/.test(getComputedStyle(x).position)) return true;
    return false;
  };
  const seen = (e: Element): boolean => {
    for (let x: Element | null = e; x; x = x.parentElement) {
      const cs = getComputedStyle(x);
      if (Number(cs.opacity) < 0.1 || cs.visibility !== 'visible') return false;
    }
    return true;
  };
  for (const i of places) {
    const el = els.find((e) => e.contentWindow === window.frames[i]);
    if (!el || pinned(el) || !seen(el)) continue;
    const r = el.getBoundingClientRect();
    const w = Math.min(r.right, innerWidth) - Math.max(r.left, 0);
    const h = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0);
    if (w > 0 && h > 0 && w * h * 2 >= innerWidth * innerHeight) {
      try {
        return new URL(el.src, location.href).host;
      } catch {
        return '';
      }
    }
  }
  return null;
}

/** Draw turned on, and frame `frameId` holds frames PageInk cannot get into at these places. */
export async function tellFrameClosed(api: Api, tabId: number, frameId: number, places: number[]) {
  const sc = api.scripting;
  if (!sc?.executeScript) return;
  const target = { tabId, frameIds: [frameId] };
  try {
    const [r] = await sc.executeScript({ target, func: bigFrame, args: [places] });
    const host = r?.result as string | null | undefined;
    if (host === null || host === undefined) return;
    await sc.executeScript({ target, func: noteIn, args: [frameClosed(__INK_TARGET__, host), null, null] });
  } catch {
    // The frame went meanwhile.
  }
}
