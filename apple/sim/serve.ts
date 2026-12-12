/**
 * Serves the simulator test pages from this Mac. The simulator shares the Mac's network,
 * so Mobile Safari reaches it at 127.0.0.1. Test only: nothing here ships.
 *
 *   tsx apple/sim/serve.ts <port>
 *
 * Pages come from apple/sim/pages, then from the extension's e2e pages. /paper.pdf is a small
 * text PDF made by the e2e helper, so no binary file sits in the repository. /big-5.pdf,
 * /big-20.pdf and /big-60.pdf are the same paper filled out to that many MB, made on first ask.
 * /moved.pdf redirects to /paper-moved.pdf, and /cookie.pdf is served only with the cookie that
 * /cookie.html sets, as a site that needs a sign-in does. A POST to /place,
 * from placelog.html, keeps a diagnostics build's placing decisions in apple/build/sim.
 */
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { makePdf, paperPages } from '../../packages/extension/e2e/pdfs';

const port = Number(process.argv[2] ?? 8765);
const dirs = [resolve(import.meta.dirname, 'pages'), resolve(import.meta.dirname, '../../packages/extension/e2e/pages')];
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
};
const pdf = makePdf({ pages: paperPages(3, 'sim'), title: 'Simulator test paper' });
const big = new Map<number, Buffer>();
const bigPdf = (mb: number): Buffer => {
  let b = big.get(mb);
  if (!b) {
    b = makePdf({ pages: paperPages(3, 'sim'), title: `Simulator test paper of ${mb} MB`, pad: mb * 1024 * 1024 });
    big.set(mb, b);
  }
  return b;
};
const pdfHead = (b: Buffer) => ({ 'content-type': 'application/pdf', 'content-length': String(b.length) });
/** Where the run keeps its logs (sim/run.sh). */
const logs = resolve(import.meta.dirname, '../build/sim');

createServer((req, res) => {
  const path = normalize(decodeURIComponent(new URL(req.url ?? '/', 'http://x').pathname));
  // No caching, so a reload always asks again and the page under test is the one on disk.
  const base = { 'cache-control': 'no-store' };
  // The placing decisions of a diagnostics build, sent by placelog.html: kept with the run's logs.
  if (req.method === 'POST' && path === '/place') {
    const parts: Buffer[] = [];
    req.on('data', (c: Buffer) => parts.push(c));
    req.on('end', () => {
      mkdirSync(logs, { recursive: true });
      writeFileSync(join(logs, `place-${Date.now()}.json`), Buffer.concat(parts));
      res.writeHead(200, base).end('ok');
    });
    return;
  }
  // Screenshots of the simulator taken from this Mac while a test's touch goes on, which the test
  // itself cannot take then: n of them one after the other, each with the times it was taken
  // between, in ms since 1970. Then each one as a picture. Needs the run's device (run.sh). With
  // `for`, shots are taken until that many ms have passed (at most 40), however long each takes.
  if (path === '/shots') {
    const dev = process.env.INK_SIM_DEVICE;
    const q = new URL(req.url ?? '/', 'http://x').searchParams;
    const span = Number(q.get('for') ?? 0);
    const n = span > 0 ? 40 : Math.min(40, Number(q.get('n') ?? 8));
    const from = Date.now();
    if (!dev) return void res.writeHead(404, base).end('no device');
    mkdirSync(logs, { recursive: true });
    const got: { t0: number; t1: number }[] = [];
    const next = (k: number): void => {
      if (k >= n || (span > 0 && Date.now() - from >= span)) return void res.writeHead(200, { ...base, 'content-type': 'application/json' }).end(JSON.stringify(got));
      const t0 = Date.now();
      execFile('xcrun', ['simctl', 'io', dev, 'screenshot', '--type=png', join(logs, `shot-${k}.png`)], () => {
        got.push({ t0, t1: Date.now() });
        next(k + 1);
      });
    };
    return next(0);
  }
  const shot = /^\/shot-(\d+)\.png$/.exec(path);
  if (shot && existsSync(join(logs, `shot-${shot[1]}.png`))) {
    res.writeHead(200, { ...base, 'content-type': 'image/png' }).end(readFileSync(join(logs, `shot-${shot[1]}.png`)));
    return;
  }
  if (path === '/paper.pdf' || path === '/paper-moved.pdf') {
    res.writeHead(200, { ...base, 'content-type': 'application/pdf' }).end(pdf);
    return;
  }
  const size = /^\/big-(5|20|60)\.pdf$/.exec(path);
  if (size) {
    const b = bigPdf(Number(size[1]));
    res.writeHead(200, { ...base, ...pdfHead(b) }).end(b);
    return;
  }
  if (path === '/moved.pdf') {
    res.writeHead(302, { ...base, location: '/paper-moved.pdf' }).end();
    return;
  }
  if (path === '/cookie.html') {
    res
      .writeHead(200, { ...base, 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'inkpdf=1; Path=/; SameSite=Lax' })
      .end('<!doctype html><title>Signed in</title><p>Signed in. <a href="/cookie.pdf">The paper</a></p>');
    return;
  }
  if (path === '/cookie.pdf') {
    if (!/(^|;\s*)inkpdf=1/.test(req.headers.cookie ?? '')) {
      res.writeHead(403, { ...base, 'content-type': 'text/plain' }).end('sign in first');
      return;
    }
    res.writeHead(200, { ...base, 'content-type': 'application/pdf' }).end(pdf);
    return;
  }
  for (const dir of dirs) {
    const file = join(dir, path === '/' ? 'sim.html' : path);
    if (file.startsWith(dir) && existsSync(file)) {
      res.writeHead(200, { ...base, 'content-type': TYPES[extname(file)] ?? 'text/plain' }).end(readFileSync(file));
      return;
    }
  }
  res.writeHead(404, base).end('not found');
}).listen(port, '127.0.0.1', () => console.log(`serving on http://127.0.0.1:${port}`));
