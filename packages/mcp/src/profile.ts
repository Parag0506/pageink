/**
 * The browser profile of one server. It is made fresh with mkdtemp in a folder of the person's
 * own (their cache folder, never a shared fixed path), readable by them alone, and removed when
 * the server stops. A profile left by a server that crashed is removed when the next one starts:
 * only folders this tool made, with a mark that names the process that used it, and only when
 * that process is gone.
 */
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

/** Name start of every profile folder this tool makes. */
export const PROFILE_PREFIX = 'profile-';
/** File in each profile that names the server process using it. */
export const OWNER_FILE = 'pageink-mcp.owner';

/**
 * The default folder for profiles: the person's own cache folder. macOS: ~/Library/Caches,
 * Windows: %LOCALAPPDATA%, elsewhere $XDG_CACHE_HOME or ~/.cache. The temp folder only when
 * there is no home folder.
 */
export function defaultProfileRoot(env: NodeJS.ProcessEnv, platform = process.platform): string {
  const home = env.HOME || env.USERPROFILE || safeHome();
  if (platform === 'darwin' && home) return join(home, 'Library', 'Caches', 'pageink-mcp');
  if (platform === 'win32' && env.LOCALAPPDATA) return join(env.LOCALAPPDATA, 'pageink-mcp');
  if (env.XDG_CACHE_HOME?.startsWith('/')) return join(env.XDG_CACHE_HOME, 'pageink-mcp');
  if (home) return join(home, '.cache', 'pageink-mcp');
  return join(tmpdir(), `pageink-mcp-${process.getuid?.() ?? 'user'}`);
}

function safeHome(): string {
  try {
    return homedir();
  } catch {
    return '';
  }
}

/**
 * Make the root folder, readable by its owner alone. Refuses a root that is a link, or that
 * belongs to someone else: a profile holds cookies and must not land where others can reach it.
 */
export function prepareRoot(root: string): void {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const st = lstatSync(root);
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error(`The profile folder ${root} is not a plain folder.`);
  }
  const uid = process.getuid?.();
  if (uid !== undefined && st.uid !== uid) {
    throw new Error(`The profile folder ${root} belongs to another user.`);
  }
  if (process.platform !== 'win32' && (st.mode & 0o077) !== 0) chmodSync(root, 0o700);
}

/** True while a process with this id runs. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** The process that owns a profile folder, or null when it has no owner mark. */
function ownerOf(dir: string): number | null {
  try {
    const pid = Number.parseInt(readFileSync(join(dir, OWNER_FILE), 'utf8'), 10);
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

/**
 * Remove profiles a server of this tool left behind: folders named PROFILE_PREFIX... with an
 * owner mark whose process is gone. Folders without the mark, and folders of live servers, stay.
 * Returns the folders removed.
 */
export function sweepStale(root: string): string[] {
  if (!existsSync(root)) return [];
  const gone: string[] = [];
  for (const name of readdirSync(root)) {
    if (!name.startsWith(PROFILE_PREFIX)) continue;
    const dir = join(root, name);
    try {
      if (!lstatSync(dir).isDirectory()) continue;
    } catch {
      continue;
    }
    const pid = ownerOf(dir);
    if (pid === null || pid === process.pid || alive(pid)) continue;
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    gone.push(dir);
  }
  return gone;
}

/** A fresh profile folder (mode 0700, from mkdtemp) with this process's owner mark. */
export function makeProfile(root: string): string {
  prepareRoot(root);
  sweepStale(root);
  const dir = mkdtempSync(join(root, PROFILE_PREFIX));
  writeFileSync(join(dir, OWNER_FILE), String(process.pid), { mode: 0o600 });
  return dir;
}

/** Remove a profile folder. Never throws. */
export function dropProfile(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Nothing more can be done here. The next start removes it.
  }
}
