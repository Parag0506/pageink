// The whole loop with a scripted stand-in for the agent, and no model: read the brief, change
// the demo page's source to match it, reload, see the page changed, and clear the marks.
// The stand-in agent follows fixed rules: a ring round an element with handwriting beside it
// means "make it blue", and a cross over an element means "remove it".
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { InkBrief } from 'pageink-core/brief';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { serve } from '../scripts/demo.mjs';
import { inkBrief } from '../src/brief-schema';
import { decodePng } from './brief-sample';
import { briefOf, demoDir, pics, type Running, start, texts } from './server-kit';

const BLUE = '#1d4ed8';
let site: { url: string; close: () => Promise<void> };
let srv: Running;
let dir: string;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'pageink-mcp-loop-'));
  cpSync(demoDir, dir, { recursive: true });
  site = await serve(dir);
  srv = await start();
});

afterAll(async () => {
  await srv?.client.close().catch(() => {});
  if (srv) rmSync(srv.profileRoot, { recursive: true, force: true });
  await site?.close();
  rmSync(dir, { recursive: true, force: true });
});

/** The scripted agent: turn the brief into edits of index.html and style.css. Returns the marks it handled. */
function apply(brief: InkBrief): string[] {
  const handled: string[] = [];
  let html = readFileSync(join(dir, 'index.html'), 'utf8');
  let css = readFileSync(join(dir, 'style.css'), 'utf8');
  for (const intent of brief.intents) {
    const main = brief.marks.find((m) => m.id === intent.main)!;
    const t = main.targets[0];
    if (!t) continue;
    if (main.gesture.kind === 'ring' && intent.labels.length > 0) {
      css += `\n${t.selector} {\n  background: ${BLUE};\n}\n`;
      handled.push(...intent.marks);
    } else if (main.gesture.kind === 'cross') {
      // Find the element's opening tag by its id or first class, then cut to its closing tag.
      const attr = t.hints.id ? `id="${t.hints.id}"` : `class="${t.hints.classes![0]}"`;
      const start = html.lastIndexOf(`<${t.tag}`, html.indexOf(attr));
      const end = html.indexOf(`</${t.tag}>`, start) + `</${t.tag}>`.length;
      expect(start).toBeGreaterThan(0);
      html = html.slice(0, start) + html.slice(end);
      handled.push(...intent.marks);
    }
  }
  writeFileSync(join(dir, 'index.html'), html);
  writeFileSync(join(dir, 'style.css'), css);
  return handled;
}

/** The colour of the view picture just inside the left edge of a box, viewport px. */
function colourAt(png: string, box: { x: number; y: number; h: number }): number[] {
  return decodePng(png).at(Math.round(box.x + 6), Math.round(box.y + box.h / 2));
}

const isBlue = ([r, g, b]: number[]) => b! > 180 && r! < 80 && g! < 120;

test('brief, edit, reload, check, clear', async () => {
  // 1. Open the page and read what the person drew.
  await srv.call('open_page', { url: site.url });
  const first = await srv.call('get_ink_brief', {});
  const brief = briefOf(first);
  expect(inkBrief.safeParse(brief).success).toBe(true);
  expect(brief.marks).toHaveLength(3);
  const cta = brief.marks.find((m) => m.gesture.kind === 'ring')!.targets[0]!;
  expect(cta.selector).toBe('#cta');
  expect(isBlue(colourAt(pics(first)[0]!.data, cta.box.viewport!))).toBe(false);

  // 2. Change the source to match the brief: #cta blue, the testimonials gone.
  const handled = apply(brief);
  expect(handled.sort()).toEqual(['m1', 'm2', 'm3']);
  expect(readFileSync(join(dir, 'index.html'), 'utf8')).not.toContain('class="testimonials"');

  // 3. Reload, and see the change in the browser.
  const reloaded = await srv.call('reload_page');
  expect(reloaded.isError).toBeUndefined();
  // The cross's element is gone, so its note is no longer placed: two marks show now.
  expect(texts(await srv.call('ink_status'))[0]).toContain('2 marks on this page');
  const view = await srv.call('get_ink_image', {});
  expect(isBlue(colourAt(pics(view)[0]!.data, cta.box.viewport!))).toBe(true);

  // 4. Clear the handled marks, by the ids of the brief that was read.
  const done = await srv.call('resolve_marks', { ids: handled });
  expect(done.isError).toBeUndefined();
  expect(texts(done)[0]).toMatch(/^Cleared m1, m2, m3 \(3 notes\)/);

  // 5. Nothing is left: no marks, and no notes left out.
  const last = briefOf(await srv.call('get_ink_brief', { images: false }));
  expect(last.marks).toEqual([]);
  expect(last.scope.left_out).toBe(0);
});
