// Local files and pages that move: a file inside an allowed folder opens and is read; a page
// that navigates by itself to a file outside that folder gives no picture and no brief.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { allowedFolder } from '../src/policy';
import { type InProcess, startInProcess } from './inproc';
import { boxOf, centre, ring, stroke } from './pen';
import { briefOf, pics, texts } from './server-kit';

let dir: string;
let outside: string;
let srv: InProcess;

beforeAll(async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'pageink-mcp-files-')));
  dir = join(base, 'site');
  outside = join(base, 'secret.html');
  mkdirSync(dir);
  writeFileSync(outside, '<!doctype html><title>Secret</title><p id="s">Secret words</p>');
  const page = (body: string) =>
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Local</title></head>` +
    `<body style="margin:0;font:18px sans-serif"><main style="padding:80px">${body}</main></body></html>`;
  writeFileSync(
    join(dir, 'index.html'),
    page('<button id="b" style="font-size:20px;padding:10px 20px">Local</button>'),
  );
  writeFileSync(
    join(dir, 'away.html'),
    page(
      `<p>Leaving</p><script>setTimeout(() => { location.href = ${JSON.stringify(pathToFileURL(outside).href)}; }, 1500);</script>`,
    ),
  );
  srv = await startInProcess({ files: [allowedFolder(dir)], remote: false });
});

afterAll(async () => {
  await srv?.close();
  rmSync(join(dir, '..'), { recursive: true, force: true });
});

test('a file inside the allowed folder opens, and its ink is read', async () => {
  const url = pathToFileURL(join(dir, 'index.html')).href;
  const opened = await srv.call('open_page', { url });
  expect(opened.isError).toBeUndefined();
  expect(texts(opened)[0]).toContain('The agent link is on');
  const page = await srv.pen.page(url);
  const b = await boxOf(page, '#b');
  await stroke(page, ring(centre(b), b.w / 2 + 14, b.h / 2 + 12));
  const r = await srv.call('get_ink_brief', { wait: 20, quiet: 1 });
  expect(briefOf(r).marks).toHaveLength(1);
  expect(pics(r).length).toBeGreaterThan(0);
});

test('a file outside the folder is refused, and a page that goes there by itself is not read', async () => {
  const direct = await srv.call('open_page', { url: pathToFileURL(outside).href });
  expect(direct.isError).toBe(true);
  expect(texts(direct)[0]).toMatch(/not inside a folder/);

  const url = pathToFileURL(join(dir, 'away.html')).href;
  const opened = await srv.call('open_page', { url });
  expect(opened.isError).toBeUndefined();
  const page = await srv.pen.page(url);
  await page.waitForURL(/secret\.html$/, { timeout: 10_000 });
  for (const [tool, args] of [
    ['get_ink_brief', {}],
    ['get_ink_image', {}],
    ['ink_status', {}],
    ['reload_page', {}],
  ] as const) {
    const r = await srv.call(tool, args);
    expect(r.isError, tool).toBe(true);
    expect(pics(r), tool).toEqual([]);
    const all = texts(r).join('\n');
    expect(all, tool).toMatch(/may not read, so nothing from the page is returned/);
    expect(all, tool).not.toMatch(/Secret/);
  }
});
