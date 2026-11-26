/** Reading the size of a base64 PNG without decoding it, and the limits pictures are held to. */

/**
 * Longest side of the view and page crops. Common model image limits scale larger pictures
 * down anyway, so sending more only costs tokens.
 */
export const VIEW_MAX = 1568;
/** Longest side of an ink crop, as the contract caps it. */
export const CROP_MAX = 512;
/** Largest base64 PNG sent in one image block, well under the 5 MB an API image may be. */
export const MAX_IMAGE_B64 = 3_500_000;
/** Most ink crops sent with one brief. The rest are named, and get_ink_image fetches them. */
export const MAX_CROPS = 8;
/** Most page crops of marks out of view sent with one brief. The rest are named. */
export const MAX_PAGE_CROPS = 4;
/** Room round a mark in its page crop, CSS px. */
export const PAGE_CROP_PAD = 48;

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Width and height of a base64 PNG, or null when it is not a PNG. */
export function pngSize(b64: string): { w: number; h: number } | null {
  if (typeof b64 !== 'string' || b64.length < 44) return null;
  const head = Buffer.from(b64.slice(0, 44), 'base64');
  if (head.length < 24) return null;
  for (let i = 0; i < SIGNATURE.length; i++) if (head[i] !== SIGNATURE[i]) return null;
  if (head.toString('latin1', 12, 16) !== 'IHDR') return null;
  return { w: head.readUInt32BE(16), h: head.readUInt32BE(20) };
}
