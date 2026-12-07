/**
 * PDF.js set up for an extension page that may not use the network.
 * The worker, the cmaps, the standard fonts and the image decoders are files
 * in the extension's package (build/pdfjs.ts), copied unchanged from pdfjs-dist.
 * The page reads them from its own origin, from three folders only: the page
 * policy allows connect-src 'self' (the package) besides the cloud hosts, and
 * the no-network test pins this one read to these folders.
 */
import { GlobalWorkerOptions, getDocument, type PDFDocumentProxy } from 'pdfjs-dist';
import { dataPath } from './data';

const ROOT = '/pdf/';

/**
 * Hands the worker cmaps, fonts and decoders from the package. PDF.js calls this method
 * `fetch`; the build renames that method to inkReadObj (build/pdfjs.ts), so this class uses
 * the new name. The read is of the page's own origin only, which serves only the package.
 */
export class BundledData {
  async inkReadObj({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    const path = dataPath(kind, filename);
    if (!path) throw new Error(`No bundled data for ${kind} ${filename}`);
    // The page's own address as the base, not location.origin: Safari refused the read built on
    // location.origin ("Load failed") and loaded the same path built on the page's address.
    const res = await fetch(new URL(path, location.href));
    if (!res.ok) throw new Error(`No bundled data for ${kind} ${filename}`);
    return new Uint8Array(await res.arrayBuffer());
  }
}

let worker: Worker | null = null;

function ensureWorker(): void {
  if (worker) return;
  worker = new Worker(`${ROOT}worker.js`, { type: 'module' });
  GlobalWorkerOptions.workerPort = worker;
}

/** Open a PDF from its bytes. The buffer is handed to the worker and becomes empty here. */
export function openPdf(bytes: ArrayBuffer | Uint8Array): Promise<PDFDocumentProxy> {
  ensureWorker();
  const base = new URL(ROOT, location.href).href;
  const task = getDocument({
    data: bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
    cMapUrl: `${base}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
    // The worker cannot fetch (build/pdfjs.ts). It asks this page, which reads the package.
    useWorkerFetch: false,
    // Safari keeps the plain script decoders and its page policy has no wasm-unsafe-eval
    // (build/targets.ts usesWasm).
    useWasm: __INK_TARGET__ !== 'safari',
    BinaryDataFactory: BundledData,
    isOffscreenCanvasSupported: true,
    enableXfa: false,
  });
  return task.promise;
}
