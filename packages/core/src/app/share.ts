/**
 * What the tools do now and then, never while a stroke is drawn: the picture of the page, files,
 * the clipboard for chat and the thumbnail of a note on the screen. A chunk of its own, which the
 * tools load the first time one of these is used.
 */
import type { Rect, SvgToPng, ViewerInternals } from '../types';

/** Longest text copied for chat. */
const CHAT_TEXT_MAX = 6000;
/** Thumbnails for viewport anchors stay under this many characters. FORMAT says 8 KB. */
const THUMB_MAX = 8 * 1024;

/** What the tools hand over. The PNG maker stays with the tools: the brief chunk uses it too. */
export interface Share {
  v: ViewerInternals;
  png: SvgToPng;
  /** The tools went away. */
  dead(): boolean;
  /** The start of a file's name, from the page's title, and the date. */
  base(): string;
  stamp(): string;
}

const winOf = (s: Share) => (s.v.doc.defaultView ?? window) as Window & typeof globalThis;

/** Decode a data URL without any network API. */
function dataUrlBlob(url: string): Blob | null {
  const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(url);
  if (!m) return null;
  const type = m[1] ?? 'application/octet-stream';
  if (!m[2]) return new Blob([decodeURIComponent(m[3] ?? '')], { type });
  const bin = atob(m[3] ?? '');
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type });
}

function loadImage(doc: Document, src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = doc.createElement('img');
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('The picture could not be read.'));
    img.src = src;
  });
}

export const saveFile = async (s: Share, name: string, data: Blob): Promise<void> => {
  const hooks = s.v.opts.hooks ?? {};
  if (hooks.saveFile) return hooks.saveFile(name, data);
  const a = s.v.doc.createElement('a');
  const url = URL.createObjectURL(data);
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  a.click();
  winOf(s).setTimeout(() => URL.revokeObjectURL(url), 30_000);
};

export const toPng = async (s: Share, b: Blob): Promise<Blob> => {
  if (b.type === 'image/png') return b;
  const bmp = await createImageBitmap(b);
  const c = s.v.doc.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  c.getContext('2d')?.drawImage(bmp, 0, 0);
  return new Promise((res, rej) => c.toBlob((x) => (x ? res(x) : rej(new Error('PNG failed'))), 'image/png'));
};

/** Picture of the visible page with its ink. Without a host hook, the ink alone. */
export const viewImage = async (s: Share): Promise<Blob> => {
  const win = winOf(s);
  const url = await s.v.opts.hooks?.captureVisible?.().catch(() => undefined);
  const shot = url ? dataUrlBlob(url) : null;
  if (shot) return shot;
  const area = { x: win.scrollX, y: win.scrollY, w: win.innerWidth, h: win.innerHeight };
  return s.png(s.v.layer.toSVG(area), area.w, area.h, win.devicePixelRatio || 1);
};

/** Plain text of the blocks in view, in reading order. */
const sectionText = (s: Share): string => {
  const { v } = s;
  const doc = v.doc;
  const win = winOf(s);
  const vh = win.innerHeight;
  const blocks = doc.body?.querySelectorAll<HTMLElement>(
    'h1,h2,h3,h4,h5,h6,p,li,pre,blockquote,figcaption,td,th,dt,dd',
  );
  const picked = new Set<Element>();
  const parts: string[] = [];
  let len = 0;
  for (const el of blocks ?? []) {
    if (len > CHAT_TEXT_MAX) break;
    const r = el.getBoundingClientRect();
    if (r.bottom <= 0 || r.top >= vh || r.width === 0) continue;
    let p = el.parentElement;
    let nested = false;
    for (; p; p = p.parentElement) {
      if (picked.has(p)) {
        nested = true;
        break;
      }
    }
    if (nested) continue;
    picked.add(el);
    const t = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (!t) continue;
    parts.push(t);
    len += t.length;
  }
  let text = parts.join('\n\n');
  if (text.length > CHAT_TEXT_MAX) text = `${text.slice(0, CHAT_TEXT_MAX)}…`;
  const marks = v
    .record()
    .notes.filter((n) => n.kind === 'textmark' && v.placer.get(n.id))
    .filter((n) => {
      const b = v.placer.get(n.id)!.bbox;
      return b.y + b.h > win.scrollY && b.y < win.scrollY + vh;
    })
    .map((n) => `> ${n.anchor.quote.exact}`);
  const head = `${doc.title}\n${win.location.href}`;
  return [head, text, marks.length ? `Marked:\n${marks.join('\n')}` : ''].filter(Boolean).join('\n\n');
};

export async function exportImage(s: Share): Promise<void> {
  const img = await viewImage(s);
  const ext = img.type === 'image/jpeg' ? 'jpg' : 'png';
  await saveFile(s, `${s.base()}-${s.stamp()}.${ext}`, img);
}

export async function copyForChat(s: Share): Promise<void> {
  const win = winOf(s);
  const text = sectionText(s);
  const clip = win.navigator.clipboard;
  if (!clip) return;
  const png = await viewImage(s)
    .then((b) => toPng(s, b))
    .catch(() => null);
  const Item = (win as { ClipboardItem?: typeof ClipboardItem }).ClipboardItem;
  if (png && Item && clip.write) {
    try {
      await clip.write([
        new Item({ 'text/plain': new Blob([text], { type: 'text/plain' }), 'image/png': png }),
      ]);
      return;
    } catch {
      // Some browsers take only one type at a time. Text is the part that matters.
    }
  }
  await clip.writeText(text);
}

/** Small picture of what was under a viewport note. At most THUMB_MAX characters. */
export async function addThumb(s: Share, noteId: string, box: Rect): Promise<void> {
  const { v } = s;
  const hooks = v.opts.hooks ?? {};
  if (!hooks.captureVisible) return;
  const win = winOf(s);
  const doc = v.doc;
  try {
    // Wait for the live stroke to clear, so the picture shows the page. The browser can refuse a
    // picture for a moment (Chrome gives two a second), so an empty answer is asked for again.
    let url: string | undefined;
    for (const wait of [120, 600, 1500]) {
      await new Promise((r) => win.setTimeout(r, wait));
      if (s.dead()) return;
      url = await hooks.captureVisible().catch(() => undefined);
      if (url) break;
    }
    if (!url || s.dead()) return;
    const img = await loadImage(doc, url);
    const k = img.naturalWidth / (win.innerWidth || img.naturalWidth || 1);
    const pad = 24;
    const sx = Math.max(0, (box.x - win.scrollX - pad) * k);
    const sy = Math.max(0, (box.y - win.scrollY - pad) * k);
    const sw = Math.min(img.naturalWidth - sx, (box.w + 2 * pad) * k);
    const sh = Math.min(img.naturalHeight - sy, (box.h + 2 * pad) * k);
    if (sw <= 0 || sh <= 0) return;
    let thumb = '';
    for (const max of [160, 120, 80, 56]) {
      const f = Math.min(1, max / Math.max(sw, sh));
      const c = doc.createElement('canvas');
      c.width = Math.max(1, Math.round(sw * f));
      c.height = Math.max(1, Math.round(sh * f));
      const g2 = c.getContext('2d');
      if (!g2) return;
      g2.drawImage(img, sx, sy, sw, sh, 0, 0, c.width, c.height);
      for (const q of [0.7, 0.5, 0.35]) {
        const t = c.toDataURL('image/jpeg', q);
        if (t.length <= THUMB_MAX) {
          thumb = t;
          break;
        }
      }
      if (thumb) break;
    }
    const note = v.record().notes.find((n) => n.id === noteId);
    if (!thumb || !note || s.dead() || v.config.thumbs === false) return;
    // Not an undo step: the reader did not do this.
    v.commit({ update: [{ ...note, thumb }] });
  } catch {
    // A note without a thumbnail is still a note.
  }
}
