// A page on this computer that keeps leaving for an address that is not allowed, and coming
// back. Whatever the timing, no tool result may carry anything from the other page.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { decodePng } from './brief-sample';
import { type InProcess, startInProcess } from './inproc';
import { pics, texts } from './server-kit';

let http: Server;
let port = 0;
let srv: InProcess;

const page = (title: string, bg: string, body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head>` +
  `<body style="margin:0;background:${bg};min-height:100vh">${body}</body></html>`;

beforeAll(async () => {
  http = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://x').pathname;
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.setHeader('cache-control', 'no-store');
    // The local page leaves after 300 ms for the same server under an address that is not
    // allowed, which comes back after 10 ms.
    if (path === '/L')
      return res.end(
        page(
          'LOCAL',
          '#00c000',
          `<script>setTimeout(() => location.replace('http://[::ffff:7f00:1]:${port}/R'), 300)</script>`,
        ),
      );
    if (path === '/R')
      return res.end(
        page(
          'OTHER-TITLE',
          '#ff0000',
          `<h1>OTHER-BODY</h1><script>requestAnimationFrame(() => setTimeout(() => location.replace('http://127.0.0.1:${port}/L'), 10))</script>`,
        ),
      );
    res.end('');
  }).listen(0, '::');
  await new Promise((r) => http.once('listening', r));
  port = (http.address() as AddressInfo).port;
  srv = await startInProcess();
});

afterAll(async () => {
  await srv?.close();
  await new Promise((r) => http.close(r));
});

/** Share of red pixels in a picture: the other page is red, the local one green. */
function red(png: string): number {
  const p = decodePng(png);
  let n = 0;
  let k = 0;
  for (let y = 0; y < p.h; y += 16)
    for (let x = 0; x < p.w; x += 16) {
      const [r, g, b] = p.at(x, y);
      k++;
      if (r! > 200 && g! < 60 && b! < 60) n++;
    }
  return k ? n / k : 0;
}

test('no result carries the other page, over many rounds', { timeout: 240_000 }, async () => {
  const opened = await srv.call('open_page', { url: `http://127.0.0.1:${port}/L` });
  expect(opened.isError).toBeUndefined();
  let ok = 0;
  let refused = 0;
  for (let i = 0; i < 80; i++) {
    for (const [tool, args] of [
      ['get_ink_image', {}],
      ['get_ink_brief', { images: true }],
      ['ink_status', {}],
    ] as const) {
      const r = await srv.call(tool, args);
      const all = texts(r).join('\n');
      if (r.isError) {
        refused++;
        expect(pics(r)).toEqual([]);
      } else ok++;
      expect(all, tool).not.toMatch(/OTHER-|::ffff/);
      for (const p of pics(r)) expect(red(p.data), tool).toBeLessThan(0.05);
    }
  }
  // Both kinds of answer happened, so the test saw the page in both states.
  console.info(`race: ${ok} results, ${refused} refused`);
  expect(ok).toBeGreaterThan(0);
  expect(refused).toBeGreaterThan(0);
});
