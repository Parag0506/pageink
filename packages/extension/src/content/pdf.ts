/**
 * The PDF chunk. The stub loads it in the top frame of a document whose type
 * is application/pdf, on a site where ink is on, and it starts itself. It reads the same address once more (served from the
 * cache), swaps the built-in viewer for a full-size frame of the extension's
 * viewer page and hands the bytes over (CONTRACT 6). The address bar keeps
 * the PDF address, so reload and history work as before.
 * When the reader turned this off, or the read fails, the built-in viewer
 * stays and a small button offers the extension's viewer. The popup's
 * button for this PDF asks for the same ({ ink: 'pdf-open' }).
 */
import { type Api, pickApi } from '../api';
import { NAME, OURS, PDF_FRAME_TITLE } from '../brand';
import type { ToBackground } from '../messages';
import { type CfgWithPdf, pdfOn } from '../pdf/cfg';
import { fromViewer, looksLikePdf, partsOf, type ToViewer, toBase64, viewerAddress } from '../pdf/handoff';

/** The viewer must say it is ready within this long, or the built-in viewer comes back. */
const READY_MS = 15_000;

let started = false;
/** The extension's viewer is in the page, or on its way. */
let shown = false;

export function start(api: Api): void {
  if (started) return;
  started = true;
  // Only this extension's own messages reach here.
  api.runtime.onMessage.addListener((m: { ink?: string } | undefined) => {
    if (m?.ink === 'pdf-open') void take(api);
  });
  void api.storage.local
    .get('cfg')
    .catch(() => ({}))
    .then((r: { cfg?: CfgWithPdf }) => {
      const go = () => (pdfOn(r.cfg) ? void take(api) : offer(`Open with ${NAME}`, () => take(api)));
      if (document.readyState === 'loading')
        document.addEventListener('DOMContentLoaded', go, { once: true });
      else go();
    });
}

/** The one network read in the product: this same address again. */
async function read(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url, { cache: 'force-cache', credentials: 'include' });
  if (!res.ok) throw new Error(`read failed: ${res.status}`);
  const buf = await res.arrayBuffer();
  if (!looksLikePdf(buf)) throw new Error('not a PDF');
  return buf;
}

async function take(api: Api): Promise<void> {
  if (shown) return;
  shown = true;
  removeOffer();
  const url = location.href;
  let bytes: ArrayBuffer;
  try {
    bytes = await read(url);
  } catch {
    shown = false;
    // Local files and some servers refuse a second read. The viewer page can still open the file.
    offer(`Open in ${NAME}`, () => {
      window.open(api.runtime.getURL('/pdf.html'), '_blank', 'noopener');
    });
    return;
  }
  if (__INK_TARGET__ === 'safari') return void open(api, url, bytes);
  mount(api, url, bytes);
}

/**
 * Safari: the viewer page takes the tab's place, at the top. The background keeps the bytes for
 * this tab; the viewer asks for them, and loads this address again when they are gone.
 */
async function open(api: Api, url: string, bytes: ArrayBuffer): Promise<void> {
  // In parts, one after the other: one message of a large PDF never arrived.
  const parts = partsOf(toBase64(bytes));
  let ok: unknown = true;
  for (let part = 0; ok === true && part < parts.length; part++)
    ok = await api.runtime
      .sendMessage({
        ink: 'pdfKeep',
        url,
        data: parts[part]!,
        part,
        parts: parts.length,
      } satisfies ToBackground)
      .catch(() => false);
  if (ok !== true) {
    shown = false;
    offer(`Open in ${NAME}`, () => {
      window.open(api.runtime.getURL('/pdf.html'), '_blank', 'noopener');
    });
    return;
  }
  location.replace(viewerAddress(api.runtime.getURL('/pdf.html'), url));
}

function mount(api: Api, url: string, bytes: ArrayBuffer): void {
  const doc = document;
  const extOrigin = new URL(api.runtime.getURL('/')).origin;
  const old = doc.body;
  const oldTitle = doc.title;
  const frame = doc.createElement('iframe');
  frame.src = viewerAddress(api.runtime.getURL('/pdf.html'), url);
  frame.title = PDF_FRAME_TITLE;
  frame.allow = 'clipboard-write; fullscreen';
  Object.assign(frame.style, {
    position: 'fixed',
    inset: '0',
    width: '100%',
    height: '100%',
    border: '0',
    margin: '0',
    display: 'block',
  });
  const body = doc.createElement('body');
  Object.assign(body.style, { margin: '0', overflow: 'hidden', background: '#525659' });
  body.append(frame);

  let pending: ArrayBuffer | null = bytes;
  /** Puts the built-in viewer back. The offer is left out when the viewer cannot run here at all. */
  const restore = (again = true) => {
    shown = false;
    removeEventListener('message', onMsg);
    clearTimeout(timer);
    if (body.isConnected && old) body.replaceWith(old);
    doc.title = oldTitle;
    if (!again) return;
    offer(`Open in ${NAME}`, () => {
      window.open(api.runtime.getURL('/pdf.html'), '_blank', 'noopener');
    });
  };
  const onMsg = (e: MessageEvent) => {
    const m = fromViewer(e, frame.contentWindow, extOrigin);
    if (!m) return;
    if (m.ink === 'pdf-ready') {
      clearTimeout(timer);
      if (!pending || !frame.contentWindow) return;
      const msg: ToViewer = { ink: 'pdf-bytes', url, bytes: pending };
      frame.contentWindow.postMessage(msg, extOrigin, [pending]);
      pending = null;
      frame.focus();
    } else if (m.ink === 'pdf-title') {
      if (m.title) doc.title = m.title;
    } else restore(m.ink !== 'pdf-unsupported');
  };
  addEventListener('message', onMsg);
  const timer = setTimeout(() => restore(), READY_MS);
  if (old) old.replaceWith(body);
  else doc.documentElement.append(body);
}

let button: HTMLElement | null = null;

function removeOffer(): void {
  button?.remove();
  button = null;
}

/** A small button in the corner, in its own shadow root so page styles do not reach it. */
function offer(label: string, act: () => void): void {
  removeOffer();
  const host = document.createElement('ink-pdf-offer');
  host.setAttribute(OURS, '');
  const root = host.attachShadow({ mode: 'open' });
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  Object.assign(b.style, {
    position: 'fixed',
    right: '16px',
    bottom: '16px',
    zIndex: '2147483647',
    font: '13px/1.2 system-ui, sans-serif',
    padding: '8px 12px',
    borderRadius: '8px',
    border: '1px solid rgba(0,0,0,.2)',
    background: '#ffffff',
    color: '#1d1d1f',
    boxShadow: '0 2px 8px rgba(0,0,0,.25)',
    cursor: 'pointer',
    opacity: '0.92',
  });
  b.addEventListener('click', () => {
    removeOffer();
    act();
  });
  root.append(b);
  document.documentElement.append(host);
  button = host;
}

start(pickApi());
