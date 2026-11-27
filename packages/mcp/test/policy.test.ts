// Which addresses open_page takes, and which tab addresses the tools read: pages on this computer
// by default, other hosts only with --allow-remote, local files only inside allowed folders.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { checkUrl } from '../src/inputs';
import { parseOptions } from '../src/options';
import { allowedFolder, isLocalHost, LOCAL_ONLY, type Policy, pageAllowed } from '../src/policy';

let base: string;
let allowed: string;
let inFile: string;
let outFile: string;
let files: Policy;

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'pageink-mcp-policy-')));
  allowed = join(base, 'site');
  mkdirSync(join(allowed, 'sub'), { recursive: true });
  inFile = join(allowed, 'sub', 'index.html');
  writeFileSync(inFile, '<p>in</p>');
  outFile = join(base, 'secret.txt');
  writeFileSync(outFile, 'secret');
  symlinkSync(outFile, join(allowed, 'link.txt'));
  symlinkSync(base, join(allowed, 'up'));
  files = { files: [allowedFolder(allowed)], remote: false };
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

const refused = (given: string, policy: Policy = LOCAL_ONLY) => {
  const r = checkUrl(given, policy);
  return r.ok ? '' : r.why;
};

describe('local files', () => {
  test.each([
    '/etc/hosts',
    ' /etc/hosts',
    '~/secret.txt',
    'C:\\Windows\\win.ini',
    'file:///etc/hosts',
    'FILE:///etc/hosts',
    'File:///etc/hosts',
    'file://localhost/etc/hosts',
    ' file:///etc/hosts',
    'file:///Users/x/../../etc/hosts',
    'file:///tmp/',
    'file:/etc/hosts',
  ])('refuses %j by default, and says how to allow a folder', (given) => {
    expect(refused(given)).toMatch(/--allow-files/);
  });

  test('opens a file inside an allowed folder, in each form of its address', () => {
    const url = pathToFileURL(inFile).href;
    expect(checkUrl(url, files)).toEqual({ ok: true, url });
    expect(checkUrl(url.replace('file:///', 'FILE://localhost/'), files).ok).toBe(true);
    expect(checkUrl(pathToFileURL(join(allowed, 'sub', '..', 'sub', 'index.html')).href, files).ok).toBe(
      true,
    );
  });

  test('refuses what leads out of the folder, and what is not a file', () => {
    expect(refused(pathToFileURL(outFile).href, files)).toMatch(/not inside a folder/);
    expect(refused(pathToFileURL(join(allowed, 'link.txt')).href, files)).toMatch(/not inside a folder/);
    expect(refused(`${pathToFileURL(join(allowed, 'up')).href}/secret.txt`, files)).toMatch(/not inside/);
    expect(refused(`${pathToFileURL(allowed).href}/../secret.txt`, files)).toMatch(/not inside/);
    expect(refused(pathToFileURL(join(allowed, 'sub')).href, files)).toMatch(/not a file/);
    expect(refused(pathToFileURL(join(allowed, 'none.html')).href, files)).toMatch(/not a file/);
    expect(refused('file:///etc/hosts', files)).toMatch(/not inside/);
    // A bare path stays refused even with a folder allowed: only a file: address is opened.
    expect(refused(inFile, files)).toMatch(/not an address/);
  });

  test('a folder must exist, and may be neither the root of a disk nor the home folder', () => {
    expect(() => allowedFolder('/')).toThrow(/root of a disk/);
    expect(() => allowedFolder(homedir())).toThrow(/home folder/);
    expect(() => allowedFolder(dirname(realpathSync(homedir())))).toThrow(/holds the home folder/);
    expect(() => allowedFolder(join(base, 'missing'))).toThrow(/does not exist/);
    expect(() => allowedFolder(outFile)).toThrow(/not a folder/);
    expect(allowedFolder(join(allowed, 'up'))).toBe(base);
  });

  test('the options take --allow-files more than once and from the environment', () => {
    const o = parseOptions(
      ['--allow-files', allowed],
      { PAGEINK_MCP_ALLOW_FILES: join(allowed, 'sub') },
      base,
    );
    expect(o.policy).toEqual({ files: [allowed, join(allowed, 'sub')], remote: false });
    expect(parseOptions([], {}, base).policy).toEqual(LOCAL_ONLY);
    expect(() => parseOptions(['--allow-files', '/'], {}, base)).toThrow(/root of a disk/);
  });
});

describe('hosts', () => {
  test.each([
    'http://localhost:5173/',
    'http://LOCALHOST/',
    'http://app.localhost/',
    'http://127.0.0.1:5173/',
    'http://127.1.2.3/',
    'http://2130706433/',
    'http://0x7f000001/',
    'http://0177.0.0.1/',
    'http://[::1]/',
  ])('opens %s, on this computer', (given) => {
    expect(checkUrl(given).ok).toBe(true);
    expect(pageAllowed(given, LOCAL_ONLY).ok).toBe(true);
  });

  test.each([
    'http://169.254.169.254/latest/meta-data/',
    'http://2852039166/',
    'http://0xa9fea9fe/',
    'http://192.168.1.10/',
    'http://10.0.0.1/',
    'http://localhost.evil.example/',
    'http://127.0.0.1.evil.example/',
    'http://evil.example/',
    'https://example.org/',
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:a9fe:a9fe]/',
    'http://[fe80::1]/',
    'http://0.0.0.0/',
  ])('refuses %s by default, and names the option that allows it', (given) => {
    expect(refused(given)).toMatch(/--allow-remote/);
    expect(checkUrl(given, { files: [], remote: true }).ok).toBe(true);
  });

  test('a host name is local only when it is localhost or ends in .localhost', () => {
    expect(isLocalHost('localhost.')).toBe(true);
    expect(isLocalHost('notlocalhost')).toBe(false);
    expect(isLocalHost('127.0.0.256')).toBe(false);
  });

  test('the options take --allow-remote and its environment variable', () => {
    expect(parseOptions(['--allow-remote'], {}, base).policy.remote).toBe(true);
    expect(parseOptions([], { PAGEINK_MCP_ALLOW_REMOTE: '1' }, base).policy.remote).toBe(true);
  });
});

describe('the tab address before anything is returned', () => {
  test('a page that went to another host or to a file is not read', () => {
    expect(pageAllowed('https://evil.example/', LOCAL_ONLY).ok).toBe(false);
    expect(pageAllowed('file:///etc/hosts', LOCAL_ONLY).ok).toBe(false);
    expect(pageAllowed('about:blank', LOCAL_ONLY).ok).toBe(false);
    expect(pageAllowed('chrome-error://chromewebdata/', LOCAL_ONLY).ok).toBe(false);
    expect(pageAllowed(pathToFileURL(inFile).href, files).ok).toBe(true);
  });
});
