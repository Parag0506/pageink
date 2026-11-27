import { JOIN_MS } from 'pageink-core/notes';
import { describe, expect, test } from 'vitest';
import {
  checkImageInput,
  checkUrl,
  getBriefInput,
  getImageInput,
  MAX_URL,
  openPageInput,
  QUIET_S,
  resolveInput,
  statusInput,
} from '../src/inputs';

describe('checkUrl', () => {
  test.each([
    ['http://localhost:5173', 'http://localhost:5173/'],
    ['http://127.0.0.1:8080/page.html', 'http://127.0.0.1:8080/page.html'],
    ['https://app.localhost/a?b=1#c', 'https://app.localhost/a?b=1#c'],
    ['localhost:5173', 'http://localhost:5173/'],
    ['127.0.0.1:3000/about', 'http://127.0.0.1:3000/about'],
    ['  http://localhost:5173  ', 'http://localhost:5173/'],
    ['http://[::1]:8080/', 'http://[::1]:8080/'],
  ])('opens %s as %s', (given, url) => {
    expect(checkUrl(given)).toEqual({ ok: true, url });
  });

  test.each([
    ['https://example.org/a?b=1#c', 'https://example.org/a?b=1#c'],
    ['example.org/docs', 'http://example.org/docs'],
  ])('opens %s as %s when the person allows other hosts', (given, url) => {
    expect(checkUrl(given, { files: [], remote: true })).toEqual({ ok: true, url });
    expect(checkUrl(given).ok).toBe(false);
  });

  test.each([
    'javascript:alert(1)',
    'data:text/html,<p>hi</p>',
    'chrome://settings',
    'chrome-extension://abc/page.html',
    'about:blank',
    'view-source:http://localhost/',
    'ftp://example.org/',
    'blob:http://localhost/abc',
    'javascript:1',
    'JavaScript:80/x',
    'data:443',
    'vbscript:1',
  ])('refuses the scheme of %s', (given) => {
    const r = checkUrl(given);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.why).toMatch(/^Only http:, https: and file: addresses can be opened, not /);
  });

  test('refuses empty, overlong, control characters and credentials', () => {
    expect(checkUrl('   ')).toEqual({ ok: false, why: 'The address is empty.' });
    expect(checkUrl(`http://a.b/${'x'.repeat(MAX_URL)}`).ok).toBe(false);
    expect(checkUrl('http://local\nhost/').ok).toBe(false);
    const cred = checkUrl('http://user:secret@localhost:5173/');
    expect(cred.ok).toBe(false);
    if (!cred.ok) expect(cred.why).toMatch(/user name or password/);
  });

  test('refuses text that is no address', () => {
    expect(checkUrl('http://').ok).toBe(false);
    expect(checkUrl('http://exa mple.org').ok).toBe(false);
  });
});

describe('tool input schemas', () => {
  test('open_page needs a url string and nothing else', () => {
    expect(openPageInput.safeParse({ url: 'http://localhost:5173' }).success).toBe(true);
    expect(openPageInput.safeParse({}).success).toBe(false);
    expect(openPageInput.safeParse({ url: 5 }).success).toBe(false);
    expect(openPageInput.safeParse({ url: '' }).success).toBe(false);
    expect(openPageInput.safeParse({ url: 'http://a.b', extra: 1 }).success).toBe(false);
  });

  test('get_ink_brief fills defaults and bounds the wait and the quiet time', () => {
    expect(getBriefInput.parse({})).toEqual({ scope: 'since', images: true, wait: 0, quiet: QUIET_S });
    expect(getBriefInput.parse({ scope: 'selected', images: false, wait: 30, quiet: 10 })).toEqual({
      scope: 'selected',
      images: false,
      wait: 30,
      quiet: 10,
    });
    expect(getBriefInput.safeParse({ quiet: 0 }).success).toBe(false);
    expect(getBriefInput.safeParse({ quiet: 31 }).success).toBe(false);
    // The default quiet time is longer than three of the pauses that still join one note.
    expect(QUIET_S * 1000).toBeGreaterThan(3 * JOIN_MS);
    expect(getBriefInput.safeParse({ wait: 121 }).success).toBe(false);
    expect(getBriefInput.safeParse({ wait: -1 }).success).toBe(false);
    expect(getBriefInput.safeParse({ wait: 1.5 }).success).toBe(false);
    // Only marks since the link started, or the person's own selection: never every note.
    expect(getBriefInput.safeParse({ scope: 'all' }).success).toBe(false);
    expect(getBriefInput.safeParse({ raw: true }).success).toBe(false);
  });

  test('mark ids look like the ones a brief gives', () => {
    expect(getImageInput.safeParse({ mark: 'm1' }).success).toBe(true);
    expect(getImageInput.safeParse({ mark: 'm12', kind: 'ink-crop' }).success).toBe(true);
    for (const bad of ['m0', 'M1', '1', 'm', 'm1; alert(1)', 'n-ring', 'm12345', '']) {
      expect(getImageInput.safeParse({ mark: bad }).success, bad).toBe(false);
    }
    expect(getImageInput.safeParse({ kind: 'full-page' }).success).toBe(false);
  });

  test('a crop needs a mark', () => {
    expect(checkImageInput({ kind: 'ink-crop' })).toMatch(/needs a mark id/);
    expect(checkImageInput({ kind: 'page-crop' })).toMatch(/needs a mark id/);
    expect(checkImageInput({ kind: 'view-annotated' })).toBeNull();
    expect(checkImageInput({ mark: 'm2', kind: 'ink-crop' })).toBeNull();
    expect(checkImageInput({})).toBeNull();
  });

  test('resolve_marks takes 1 to 200 mark ids', () => {
    expect(resolveInput.safeParse({ ids: ['m1', 'm2'] }).success).toBe(true);
    expect(resolveInput.safeParse({ ids: [] }).success).toBe(false);
    expect(resolveInput.safeParse({ ids: 'm1' }).success).toBe(false);
    expect(resolveInput.safeParse({ ids: ['n-ring-cta'] }).success).toBe(false);
    expect(resolveInput.safeParse({ ids: Array.from({ length: 201 }, (_, i) => `m${i + 1}`) }).success).toBe(
      false,
    );
  });

  test('ink_status takes nothing', () => {
    expect(statusInput.safeParse({}).success).toBe(true);
    expect(statusInput.safeParse({ page: 'x' }).success).toBe(false);
  });
});
