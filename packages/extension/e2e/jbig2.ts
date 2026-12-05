/**
 * Writes a small JBIG2 image for the PDF tests (JBIG2Decode), so no third-party file is
 * needed. One page information segment and one immediate generic region coded with the
 * arithmetic coder (ITU-T T.88, template 0, no typical prediction). PDF leaves out the file
 * header and the end of page segment (ISO 32000-1, 7.4.7).
 * The coder follows T.88 Annex E.2. The output is checked against Poppler's decoder once,
 * when this file was written, and by the viewer tests in every engine on every run.
 */

/** Qe, next index after an MPS, next index after an LPS, and whether an LPS switches the MPS (T.88 Table E.1). */
const QE: [number, number, number, number][] = [
  [0x5601, 1, 1, 1],
  [0x3401, 2, 6, 0],
  [0x1801, 3, 9, 0],
  [0x0ac1, 4, 12, 0],
  [0x0521, 5, 29, 0],
  [0x0221, 38, 33, 0],
  [0x5601, 7, 6, 1],
  [0x5401, 8, 14, 0],
  [0x4801, 9, 14, 0],
  [0x3801, 10, 14, 0],
  [0x3001, 11, 17, 0],
  [0x2401, 12, 18, 0],
  [0x1c01, 13, 20, 0],
  [0x1601, 29, 21, 0],
  [0x5601, 15, 14, 1],
  [0x5401, 16, 14, 0],
  [0x5101, 17, 15, 0],
  [0x4801, 18, 16, 0],
  [0x3801, 19, 17, 0],
  [0x3401, 20, 18, 0],
  [0x3001, 21, 19, 0],
  [0x2801, 22, 19, 0],
  [0x2401, 23, 20, 0],
  [0x2201, 24, 21, 0],
  [0x1c01, 25, 22, 0],
  [0x1801, 26, 23, 0],
  [0x1601, 27, 24, 0],
  [0x1401, 28, 25, 0],
  [0x1201, 29, 26, 0],
  [0x1101, 30, 27, 0],
  [0x0ac1, 31, 28, 0],
  [0x09c1, 32, 29, 0],
  [0x08a1, 33, 30, 0],
  [0x0521, 34, 31, 0],
  [0x0441, 35, 32, 0],
  [0x02a1, 36, 33, 0],
  [0x0221, 37, 34, 0],
  [0x0141, 38, 35, 0],
  [0x0111, 39, 36, 0],
  [0x0085, 40, 37, 0],
  [0x0049, 41, 38, 0],
  [0x0025, 42, 39, 0],
  [0x0015, 43, 40, 0],
  [0x0009, 44, 41, 0],
  [0x0005, 45, 42, 0],
  [0x0001, 45, 43, 0],
  [0x5601, 46, 46, 0],
];

/** The MQ arithmetic encoder of T.88 Annex E.2. */
class MqEncoder {
  private a = 0x8000;
  private c = 0;
  private ct = 12;
  /** Output bytes. The first is the byte before the start, which the decoder never reads. */
  private out: number[] = [0];
  private index = new Uint8Array(1 << 16);
  private mps = new Uint8Array(1 << 16);

  private byteOut(): void {
    const last = this.out.length - 1;
    if (this.out[last] === 0xff) {
      this.out.push(this.c >>> 20);
      this.c &= 0xfffff;
      this.ct = 7;
    } else if (this.c < 0x8000000) {
      this.out.push(this.c >>> 19);
      this.c &= 0x7ffff;
      this.ct = 8;
    } else {
      this.out[last]! += 1;
      if (this.out[last] === 0xff) {
        this.c &= 0x7ffffff;
        this.out.push(this.c >>> 20);
        this.c &= 0xfffff;
        this.ct = 7;
      } else {
        this.out.push(this.c >>> 19);
        this.c &= 0x7ffff;
        this.ct = 8;
      }
    }
  }

  private renorm(): void {
    do {
      this.a = (this.a << 1) & 0xffff;
      this.c *= 2;
      this.ct--;
      if (this.ct === 0) this.byteOut();
    } while ((this.a & 0x8000) === 0);
  }

  encode(bit: number, cx: number): void {
    const [qe, nmps, nlps, sw] = QE[this.index[cx]!]!;
    this.a -= qe;
    if (bit === this.mps[cx]) {
      if ((this.a & 0x8000) === 0) {
        if (this.a < qe) this.a = qe;
        else this.c += qe;
        this.index[cx] = nmps;
        this.renorm();
      } else this.c += qe;
    } else {
      if (this.a < qe) this.c += qe;
      else this.a = qe;
      if (sw) this.mps[cx] = 1 - this.mps[cx]!;
      this.index[cx] = nlps;
      this.renorm();
    }
  }

  flush(): number[] {
    const temp = this.c + this.a;
    this.c |= 0xffff;
    if (this.c >= temp) this.c -= 0x8000;
    this.c *= 2 ** this.ct;
    this.byteOut();
    this.c *= 2 ** this.ct;
    this.byteOut();
    if (this.out[this.out.length - 1] !== 0xff) this.out.push(0xff);
    this.out.push(0xac);
    if (this.out[0] !== 0) throw new Error('carry into the byte before the start');
    return this.out.slice(1);
  }
}

/** Template 0: twelve fixed pixels and the four adaptive ones at their usual places (T.88 6.2.5.3). */
const TEMPLATE: [number, number][] = [
  [-1, -2],
  [0, -2],
  [1, -2],
  [-2, -1],
  [-1, -1],
  [0, -1],
  [1, -1],
  [2, -1],
  [-4, 0],
  [-3, 0],
  [-2, 0],
  [-1, 0],
];
const AT: [number, number][] = [
  [3, -1],
  [-3, -1],
  [2, -2],
  [-2, -2],
];

const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];

function segment(num: number, type: number, data: number[]): number[] {
  // Number, flags (type, one-byte page association), no referred segments, page 1, length.
  return [...u32(num), type, 0, 1, ...u32(data.length), ...data];
}

/** An embedded JBIG2 stream (as in a PDF, with no file header) of a w by h image; 1 is black. */
export function jbig2(w: number, h: number, black: (x: number, y: number) => boolean): Buffer {
  const px = (x: number, y: number) => (x >= 0 && y >= 0 && x < w && black(x, y) ? 1 : 0);
  const mq = new MqEncoder();
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let cx = 0;
      for (const [dx, dy] of [...TEMPLATE, ...AT]) cx = (cx << 1) | px(x + dx, y + dy);
      mq.encode(px(x, y), cx);
    }
  }
  const coded = mq.flush();
  const page = [...u32(w), ...u32(h), ...u32(0), ...u32(0), 0, 0, 0];
  const region = [
    ...[...u32(w), ...u32(h), ...u32(0), ...u32(0), 0],
    0,
    ...AT.flatMap(([dx, dy]) => [dx & 0xff, dy & 0xff]),
    ...coded,
  ];
  // 48 page information, 38 immediate generic region.
  return Buffer.from([...segment(0, 48, page), ...segment(1, 38, region)]);
}
