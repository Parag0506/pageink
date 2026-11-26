// The browser profile folder: made private, owned, and removed again when its server is gone.
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import {
  defaultProfileRoot,
  dropProfile,
  makeProfile,
  OWNER_FILE,
  PROFILE_PREFIX,
  prepareRoot,
  sweepStale,
} from '../src/profile';

let base: string;
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'pageink-mcp-profile-test-'));
});
afterEach(() => {
  rmSync(base, { recursive: true, force: true });
});

/** The id of a process that has ended. */
function deadPid(): number {
  const r = spawnSync(process.execPath, ['-e', 'process.stdout.write(String(process.pid))'], {
    encoding: 'utf8',
  });
  return Number(r.stdout);
}

const mode = (p: string) => statSync(p).mode & 0o777;

test('a profile is made with mkdtemp in a root only its owner can read, with an owner mark', () => {
  const root = join(base, 'root');
  const dir = makeProfile(root);
  expect(dir.startsWith(join(root, PROFILE_PREFIX))).toBe(true);
  expect(mode(root)).toBe(0o700);
  expect(mode(dir)).toBe(0o700);
  expect(readFileSync(join(dir, OWNER_FILE), 'utf8')).toBe(String(process.pid));
  // Two servers never share a folder.
  expect(makeProfile(root)).not.toBe(dir);
  dropProfile(dir);
  expect(existsSync(dir)).toBe(false);
});

test('a root others could read is made private again', () => {
  const root = join(base, 'open');
  mkdirSync(root, { mode: 0o755 });
  prepareRoot(root);
  expect(mode(root)).toBe(0o700);
});

test('a root that is a link is refused', () => {
  const real = join(base, 'real');
  mkdirSync(real);
  const link = join(base, 'link');
  symlinkSync(real, link);
  expect(() => prepareRoot(link)).toThrow(/not a plain folder/);
});

test('at start, profiles left by servers that are gone are removed, and nothing else', () => {
  const root = join(base, 'root');
  prepareRoot(root);
  const make = (name: string, owner?: number) => {
    const d = join(root, name);
    mkdirSync(d);
    writeFileSync(join(d, 'Cookies'), 'secret');
    if (owner !== undefined) writeFileSync(join(d, OWNER_FILE), String(owner));
    return d;
  };
  const crashed = make(`${PROFILE_PREFIX}crashed`, deadPid());
  const live = make(`${PROFILE_PREFIX}live`, process.ppid);
  const mine = make(`${PROFILE_PREFIX}mine`, process.pid);
  const unmarked = make(`${PROFILE_PREFIX}unmarked`);
  const other = make('someone-elses', deadPid());
  expect(sweepStale(root)).toEqual([crashed]);
  expect(existsSync(crashed)).toBe(false);
  for (const d of [live, mine, unmarked, other]) expect(existsSync(d), d).toBe(true);
  // makeProfile sweeps first too.
  const again = make(`${PROFILE_PREFIX}again`, deadPid());
  makeProfile(root);
  expect(existsSync(again)).toBe(false);
});

test('the default root is the person’s own cache folder, never a shared fixed path', () => {
  expect(defaultProfileRoot({ HOME: '/Users/a' }, 'darwin')).toBe('/Users/a/Library/Caches/pageink-mcp');
  expect(defaultProfileRoot({ HOME: '/home/a' }, 'linux')).toBe('/home/a/.cache/pageink-mcp');
  expect(defaultProfileRoot({ HOME: '/home/a', XDG_CACHE_HOME: '/home/a/.c' }, 'linux')).toBe(
    '/home/a/.c/pageink-mcp',
  );
  expect(
    defaultProfileRoot(
      { LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local', USERPROFILE: 'C:\\Users\\a' },
      'win32',
    ),
  ).toMatch(/AppData.Local.pageink-mcp$/);
  expect(defaultProfileRoot({ HOME: '/home/a' }, 'linux').startsWith('/tmp')).toBe(false);
});
