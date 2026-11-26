// The browser profile folder: made private, owned, and removed again when its server is gone.
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import {
  defaultProfileRoot,
  dropProfile,
  makeProfile,
  OWNER_FILE,
  PROFILE_PREFIX,
  prepareRoot,
  SUBFOLDER,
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

test('a profile is made with mkdtemp in a pageink-mcp folder only its owner can read, with an owner mark', () => {
  const root = join(base, 'root');
  const dir = makeProfile(root);
  const home = join(root, SUBFOLDER);
  expect(dir.startsWith(join(home, PROFILE_PREFIX))).toBe(true);
  expect(mode(home)).toBe(0o700);
  expect(mode(dir)).toBe(0o700);
  expect(readFileSync(join(dir, OWNER_FILE), 'utf8')).toBe(`${process.pid} ${hostname()}`);
  // Two servers never share a folder.
  expect(makeProfile(root)).not.toBe(dir);
  dropProfile(dir);
  expect(existsSync(dir)).toBe(false);
});

test('a folder that exists, such as a home folder others can read, is never changed', () => {
  const fakeHome = join(base, 'home');
  mkdirSync(fakeHome, { mode: 0o755 });
  chmodSync(fakeHome, 0o755);
  const dir = makeProfile(fakeHome);
  expect(mode(fakeHome)).toBe(0o755);
  expect(mode(join(fakeHome, SUBFOLDER))).toBe(0o700);
  expect(dir.startsWith(join(fakeHome, SUBFOLDER))).toBe(true);
});

test('a pageink-mcp folder that is a link is refused', () => {
  const root = join(base, 'root');
  mkdirSync(root);
  const elsewhere = join(base, 'elsewhere');
  mkdirSync(elsewhere);
  symlinkSync(elsewhere, join(root, SUBFOLDER));
  expect(() => prepareRoot(root)).toThrow(/not a plain folder/);
});

test('at start, profiles left by servers on this computer that are gone are removed, and nothing else', () => {
  const root = join(base, 'root');
  const home = prepareRoot(root);
  const make = (name: string, owner?: string) => {
    const d = join(home, name);
    mkdirSync(d);
    writeFileSync(join(d, 'Cookies'), 'secret');
    if (owner !== undefined) writeFileSync(join(d, OWNER_FILE), owner);
    return d;
  };
  const here = hostname();
  const crashed = make(`${PROFILE_PREFIX}crashed`, `${deadPid()} ${here}`);
  const live = make(`${PROFILE_PREFIX}live`, `${process.ppid} ${here}`);
  const mine = make(`${PROFILE_PREFIX}mine`, `${process.pid} ${here}`);
  const unmarked = make(`${PROFILE_PREFIX}unmarked`);
  const oldMark = make(`${PROFILE_PREFIX}old-mark`, String(deadPid()));
  const otherComputer = make(`${PROFILE_PREFIX}other`, `${deadPid()} another-computer.example`);
  const other = make('someone-elses', `${deadPid()} ${here}`);
  expect(sweepStale(home)).toEqual([crashed]);
  expect(existsSync(crashed)).toBe(false);
  for (const d of [live, mine, unmarked, oldMark, otherComputer, other]) expect(existsSync(d), d).toBe(true);
  // makeProfile sweeps first too.
  const again = make(`${PROFILE_PREFIX}again`, `${deadPid()} ${here}`);
  makeProfile(root);
  expect(existsSync(again)).toBe(false);
});

test('the default root is the person’s own cache folder, never a shared fixed path', () => {
  expect(defaultProfileRoot({ HOME: '/Users/a' }, 'darwin')).toBe('/Users/a/Library/Caches');
  expect(defaultProfileRoot({ HOME: '/home/a' }, 'linux')).toBe('/home/a/.cache');
  expect(defaultProfileRoot({ HOME: '/home/a', XDG_CACHE_HOME: '/home/a/.c' }, 'linux')).toBe('/home/a/.c');
  expect(
    defaultProfileRoot(
      { LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local', USERPROFILE: 'C:\\Users\\a' },
      'win32',
    ),
  ).toMatch(/AppData.Local$/);
  expect(defaultProfileRoot({ HOME: '/home/a' }, 'linux').startsWith('/tmp')).toBe(false);
});
