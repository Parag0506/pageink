/**
 * Writes small test PDFs by hand: several pages of Helvetica text, no fonts
 * embedded, no third-party files. Same input, same bytes, so the PDF.js
 * fingerprint is stable across runs and file names.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Frame } from '@playwright/test';
import { jbig2 } from './jbig2';

export interface PdfSpec {
  /** One entry per page. Each page is a list of text lines from the top. */
  pages: string[][];
  /** Page size in PDF points. Default US Letter. */
  w?: number;
  h?: number;
  title?: string;
  /** Sixteen bytes as hex for the trailer /ID. */
  id?: string;
  /** Size of single pages, by index from 0, when it differs from w and h. */
  sizes?: Record<number, { w: number; h: number }>;
  /** Link areas. rect is in PDF points from the bottom left. A link has a web address or a page to go to. */
  /**
   * Bytes of filler in an object no page uses, so the file is as large as a scanned paper while
   * PDF.js reads no more than the text. Deterministic, like the rest.
   */
  pad?: number;
  links?: {
    page: number;
    rect: [number, number, number, number];
    uri?: string;
    to?: { page: number; y: number };
  }[];
}

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

export function makePdf(spec: PdfSpec): Buffer {
  const objs: string[] = [];
  const add = (body: string) => {
    objs.push(body);
    return objs.length;
  };
  const catalog = add('');
  const pages = add('');
  const font = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const info = add(`<< /Title (${esc(spec.title ?? 'Test document')}) /Producer (ink tests) >>`);
  // Page objects come first, so links can point at any page.
  const kids: number[] = spec.pages.map(() => add(''));
  spec.pages.forEach((lines, i) => {
    const w = spec.sizes?.[i]?.w ?? spec.w ?? 612;
    const h = spec.sizes?.[i]?.h ?? spec.h ?? 792;
    // Page number big at the top, then the lines.
    const body: string[] = ['BT', `/F1 20 Tf 72 ${h - 72} Td (Page ${i + 1}) Tj`, 'ET'];
    let y = h - 120;
    for (const line of lines) {
      body.push('BT', `/F1 14 Tf 72 ${y} Td (${esc(line)}) Tj`, 'ET');
      y -= 22;
    }
    // A thin frame so a page is easy to spot in screenshots.
    body.push('0.8 G 0.5 w 36 36 m', `${w - 36} 36 l ${w - 36} ${h - 36} l 36 ${h - 36} l h S`);
    const stream = body.join('\n');
    const content = add(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
    const annots = (spec.links ?? [])
      .filter((l) => l.page === i)
      .map((l) => {
        const action = l.uri
          ? `/A << /S /URI /URI (${esc(l.uri)}) >>`
          : `/Dest [${kids[l.to!.page]} 0 R /XYZ 0 ${l.to!.y} 0]`;
        return add(`<< /Type /Annot /Subtype /Link /Rect [${l.rect.join(' ')}] /Border [0 0 0] ${action} >>`);
      });
    const list = annots.length ? ` /Annots [${annots.map((a) => `${a} 0 R`).join(' ')}]` : '';
    objs[kids[i]! - 1] =
      `<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${content} 0 R${list} >>`;
  });
  if (spec.pad) {
    let fill = '';
    let x = 1;
    const chunk: string[] = [];
    for (let i = 0; i < 65536; i++) {
      x = (x * 1103515245 + 12345) >>> 0;
      chunk.push(String.fromCharCode(x >>> 24));
    }
    const block = chunk.join('');
    fill = block.repeat(Math.ceil(spec.pad / block.length)).slice(0, spec.pad);
    add(`<< /Length ${spec.pad} >>\nstream\n${fill}\nendstream`);
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pages} 0 R >>`;
  objs[pages - 1] =
    `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;

  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets: number[] = [];
  objs.forEach((body, i) => {
    offsets.push(Buffer.byteLength(out, 'latin1'));
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  const id = spec.id ?? '00112233445566778899aabbccddeeff';
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R /ID [<${id}> <${id}>] >>\n`;
  out += `startxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

/** Sentences with words that occur once, so tests can find them in the text layer. */
export function paperPages(n: number, tag = 'doc'): string[][] {
  const out: string[][] = [];
  for (let p = 1; p <= n; p++) {
    out.push([
      `Section ${p} of the ${tag} test paper.`,
      `The marker word for this page is quokka${p} and it sits here.`,
      'Lines of plain text fill the page so selection and marks have',
      'something to hold on to. Each line is set in Helvetica at fourteen.',
      `Another line names the zebra${p} so a second target exists.`,
      'The quick brown fox jumps over the lazy dog near the river bank.',
      'Pack my box with five dozen liquor jugs before the night is over.',
    ]);
  }
  return out;
}

/**
 * Where each part of the data test page sits, in PDF points from the bottom left: x, y, w, h.
 * Each part needs a file the viewer reads from its package.
 */
export const DATA_PARTS = {
  /** A JPEG 2000 image (JPXDecode): a blue square on white, decoded by OpenJPEG. */
  jpx: [72, 560, 144, 144],
  /** A JBIG2 image (JBIG2Decode): a black square on white, decoded by the JBIG2 decoder. */
  jbig2: [312, 560, 144, 144],
  /** Text in ZapfDingbats, a standard font PDF.js draws from FoxitDingbats.pfb. */
  dingbats: [72, 380, 240, 60],
  /** Japanese text in a font that is not embedded, through the predefined CMap UniJIS-UCS2-H. */
  cjk: [312, 380, 240, 60],
} as const;

/** Share of a part's box, on the canvas of the 612 by 792 data page, that is blue or dark. */
export const partShare = (v: Frame, part: readonly number[], kind: 'blue' | 'dark') =>
  v.evaluate(
    ([[x, y, w, h], k]) => {
      const c = document.querySelector<HTMLCanvasElement>('.page canvas')!;
      const sx = c.width / 612;
      const sy = c.height / 792;
      const box = [x! * sx, (792 - y! - h!) * sy, w! * sx, h! * sy].map(Math.round) as number[];
      const d = c.getContext('2d')!.getImageData(box[0]!, box[1]!, box[2]!, box[3]!).data;
      let n = 0;
      for (let i = 0; i < d.length; i += 4) {
        const [r, g, b] = [d[i]!, d[i + 1]!, d[i + 2]!];
        if (k === 'blue' ? b > 200 && r < 60 && g < 60 : r < 100 && g < 100 && b < 100) n++;
      }
      return n / (d.length / 4);
    },
    [part, kind] as const,
  );

/** The Japanese words on the data test page. */
export const CJK_TEXT = '日本語';

/**
 * One page that needs every kind of data file the viewer ships: the JPEG 2000 and JBIG2
 * decoders, a standard font and a character map. The JPEG 2000 image is e2e/pdf-data/blue.j2k,
 * made with OpenJPEG's opj_compress (lossless, default settings) from a 32 by 32 picture of a
 * blue square on white. The JBIG2 image is written by e2e/jbig2.ts.
 */
export function makeDataPdf(jpx: Buffer, jbig2: Buffer): Buffer {
  const parts: Buffer[] = [];
  const offsets: number[] = [];
  let size = 0;
  const push = (b: Buffer | string) => {
    const buf = typeof b === 'string' ? Buffer.from(b, 'latin1') : b;
    parts.push(buf);
    size += buf.length;
  };
  const obj = (n: number, dict: string, stream?: Buffer) => {
    offsets[n - 1] = size;
    if (!stream) return push(`${n} 0 obj\n${dict}\nendobj\n`);
    push(`${n} 0 obj\n${dict.replace(/>>$/, `/Length ${stream.length} >>`)}\nstream\n`);
    push(stream);
    push('\nendstream\nendobj\n');
  };
  const ucs2 = Buffer.from(CJK_TEXT, 'utf16le').swap16().toString('hex').toUpperCase();
  const [jx, jy, jw, jh] = DATA_PARTS.jpx;
  const [bx, by, bw, bh] = DATA_PARTS.jbig2;
  const [dx, dy] = DATA_PARTS.dingbats;
  const [cx, cy] = DATA_PARTS.cjk;
  const content = [
    `q ${jw} 0 0 ${jh} ${jx} ${jy} cm /Im1 Do Q`,
    `q ${bw} 0 0 ${bh} ${bx} ${by} cm /Im2 Do Q`,
    // In ZapfDingbats, n is a black square.
    `BT /F2 40 Tf ${dx} ${dy + 12} Td (nnnn) Tj ET`,
    `BT /F3 40 Tf ${cx} ${cy + 12} Td <${ucs2}> Tj ET`,
  ].join('\n');

  push('%PDF-1.5\n%\xe2\xe3\xcf\xd3\n');
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
  obj(
    3,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R ' +
      '/Resources << /XObject << /Im1 5 0 R /Im2 6 0 R >> /Font << /F2 7 0 R /F3 8 0 R >> >> >>',
  );
  obj(4, '<< >>', Buffer.from(content, 'latin1'));
  obj(5, '<< /Type /XObject /Subtype /Image /Width 32 /Height 32 /Filter /JPXDecode >>', jpx);
  obj(
    6,
    '<< /Type /XObject /Subtype /Image /Width 64 /Height 64 /ColorSpace /DeviceGray ' +
      '/BitsPerComponent 1 /Filter /JBIG2Decode >>',
    jbig2,
  );
  obj(7, '<< /Type /Font /Subtype /Type1 /BaseFont /ZapfDingbats >>');
  obj(
    8,
    '<< /Type /Font /Subtype /Type0 /BaseFont /HeiseiMin-W3 /Encoding /UniJIS-UCS2-H /DescendantFonts [9 0 R] >>',
  );
  obj(
    9,
    '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HeiseiMin-W3 ' +
      '/CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 2 >> /FontDescriptor 10 0 R /DW 1000 >>',
  );
  obj(
    10,
    '<< /Type /FontDescriptor /FontName /HeiseiMin-W3 /Flags 6 /FontBBox [0 -141 1000 859] ' +
      '/ItalicAngle 0 /Ascent 859 /Descent -141 /CapHeight 709 /StemV 69 >>',
  );
  const xref = size;
  push(`xref\n0 ${offsets.length + 1}\n0000000000 65535 f \n`);
  for (const o of offsets) push(`${String(o).padStart(10, '0')} 00000 n \n`);
  push(`trailer\n<< /Size ${offsets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return Buffer.concat(parts);
}

/** The data test page, with the JBIG2 image a black square on white. */
export const DATA_DOC = makeDataPdf(
  readFileSync(resolve(import.meta.dirname, 'pdf-data/blue.j2k')),
  jbig2(64, 64, (x, y) => x >= 16 && x < 48 && y >= 16 && y < 48),
);
