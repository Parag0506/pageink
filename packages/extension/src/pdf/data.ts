/**
 * The data files the PDF viewer reads from its own package: the cmaps, the standard fonts and
 * the WebAssembly image decoders, as pdfjs-dist ships them (build/pdfjs.ts pdfDataFiles).
 */

/**
 * The files each kind of request may name, as PDF.js names them. The cmaps and fonts are
 * the ones pdfjs-dist ships; the decoders are its WebAssembly builds of OpenJPEG and JBIG2.
 */
const NAMES = new Map<string, RegExp>([
  ['cMapUrl', /^[\w-]+\.bcmap$/],
  ['standardFontDataUrl', /^Foxit\w+\.pfb$/],
  ['wasmUrl', /^(?:openjpeg|jbig2)\.wasm$/],
]);

/**
 * The path of one data file in the package, or null for anything else. The folder is written
 * out for each kind, so the path can only be in one of these three folders.
 */
export function dataPath(kind: string, filename: string): string | null {
  if (!NAMES.get(kind)?.test(filename)) return null;
  return kind === 'cMapUrl'
    ? `/pdf/cmaps/${filename}`
    : kind === 'standardFontDataUrl'
      ? `/pdf/standard_fonts/${filename}`
      : `/pdf/wasm/${filename}`;
}
