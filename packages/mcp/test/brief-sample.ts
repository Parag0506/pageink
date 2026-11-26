// Test data: a brief written to the contract types, and PNG helpers.
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import {
  BRIEF_FORMAT,
  BRIEF_INSTRUCTIONS,
  type InkBrief,
  type InkMark,
  type Target,
} from 'pageink-core/brief';

const style = {
  color: 'rgb(255, 255, 255)',
  background: 'rgb(200, 100, 59)',
  font: 'system-ui',
  size: '17px',
  weight: '600',
  line: '27px',
  radius: '999px',
  padding: '14px 26px',
  margin: '0px',
  display: 'inline-block',
  border: '0px none rgb(255, 255, 255)',
};

const cta: Target = {
  why: 'inside',
  selector: '#cta',
  selector_kind: 'id',
  xpath: '/html[1]/body[1]/main[1]/section[1]/div[1]/div[1]/a[1]',
  tag: 'a',
  role: 'link',
  name: 'Get started',
  text: 'Get started',
  box: { page: { x: 32, y: 300, w: 140, h: 54 }, viewport: { x: 32, y: 300, w: 140, h: 54 } },
  style,
  hints: { id: 'cta', classes: ['button', 'button-primary'] },
};

function mark(i: number, note: string, kind: InkMark['gesture']['kind'], targets: Target[]): InkMark {
  const box = { page: { x: 20 * i, y: 290, w: 160, h: 74 }, viewport: { x: 20 * i, y: 290, w: 160, h: 74 } };
  return {
    id: `m${i}`,
    note,
    label: i,
    made: '2026-11-27T10:00:00.000Z',
    tool: 'pen',
    color: { name: 'ink-1', hex: '#d1453b' },
    strokes: 1,
    box,
    in_view: true,
    path: [
      [
        [20 * i, 290],
        [20 * i + 160, 364],
      ],
    ],
    gesture: { kind, confidence: 0.75, rule: kind === 'handwriting' ? 'writing:shape' : `closed:${kind}` },
    targets,
  };
}

/** A fresh brief each call: a ring round #cta with handwriting beside it, and a cross. */
export function sampleBrief(): InkBrief {
  const word = mark(2, 'n-word', 'handwriting', []);
  word.crop = 'crop-m2';
  return {
    format: BRIEF_FORMAT,
    instructions: BRIEF_INSTRUCTIONS,
    made: '2026-11-27T10:00:05.000Z',
    page: {
      url: 'http://127.0.0.1:5173/',
      title: 'Little Kiln',
      viewport: { w: 1280, h: 800 },
      scroll: { x: 0, y: 0 },
      dpr: 1,
      doc: { w: 1280, h: 2000 },
      lang: 'en',
    },
    scope: { kind: 'since', since: '2026-11-27T09:59:00.000Z', left_out: 0 },
    marks: [mark(1, 'n-ring', 'ring', [cta]), word, mark(3, 'n-cross', 'cross', [])],
    intents: [
      {
        id: 'i1',
        marks: ['m1', 'm2'],
        main: 'm1',
        labels: ['m2'],
        rule: 'label:near+time',
        summary: 'ring round a "Get started" (#cta), with handwriting m2',
      },
      { id: 'i2', marks: ['m3'], main: 'm3', labels: [], rule: 'alone', summary: 'cross m3' },
    ],
    images: [
      { id: 'view', kind: 'view-annotated', covers: { x: 0, y: 0, w: 1280, h: 800 }, scale: 1, labels: true },
      {
        id: 'crop-m2',
        kind: 'ink-crop',
        mark: 'm2',
        covers: { x: 24, y: 274, w: 192, h: 106 },
        scale: 2,
        labels: false,
      },
    ],
  };
}

/** A solid-colour RGB PNG of the given size, as base64. */
export function solidPng(w: number, h: number, rgb: [number, number, number] = [255, 255, 255]): string {
  const row = Buffer.alloc(1 + w * 3);
  for (let x = 0; x < w; x++) row.set(rgb, 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]).toString('base64');
}

/** Decode an 8-bit RGB or RGBA PNG without interlace, as Chromium writes screenshots. */
export function decodePng(b64: string): { w: number; h: number; at: (x: number, y: number) => number[] } {
  const buf = Buffer.from(b64, 'base64');
  let p = 8;
  let w = 0;
  let h = 0;
  let type = 0;
  const idat: Buffer[] = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p);
    const t = buf.toString('latin1', p + 4, p + 8);
    const data = buf.subarray(p + 8, p + 8 + len);
    if (t === 'IHDR') {
      w = data.readUInt32BE(0);
      h = data.readUInt32BE(4);
      if (data[8] !== 8 || data[12] !== 0) throw new Error('only 8-bit, non-interlaced PNGs');
      type = data[9]!;
    } else if (t === 'IDAT') idat.push(data);
    p += 12 + len;
  }
  const bpp = type === 6 ? 4 : type === 2 ? 3 : 0;
  if (!bpp) throw new Error(`colour type ${type} is not read here`);
  const raw = inflateSync(Buffer.concat(idat));
  const stride = w * bpp;
  const out = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)]!;
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[y * stride + x - bpp]! : 0;
      const b = y > 0 ? out[(y - 1) * stride + x]! : 0;
      const c = x >= bpp && y > 0 ? out[(y - 1) * stride + x - bpp]! : 0;
      let v = src[x]!;
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const pp = a + b - c;
        const pa = Math.abs(pp - a);
        const pb = Math.abs(pp - b);
        const pc = Math.abs(pp - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[y * stride + x] = v & 0xff;
    }
  }
  return {
    w,
    h,
    at: (x, y) => [...out.subarray(y * stride + x * bpp, y * stride + x * bpp + 3)],
  };
}
