/**
 * The browser profile of one server. It is made fresh with mkdtemp in a pageink-mcp folder
 * inside a folder of the person's own (their cache folder, never a shared fixed path), readable
 * by them alone, and removed when the server stops. A profile left by a server that crashed is
 * removed when the next one starts: only folders this tool made, with a mark that names the
 * computer and the process that used it, and only when that process on this computer is gone.
 * The given folder itself is never changed.
 */
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir, hostname, tmpdir } from 'node:os';
import { join } from 'node:path';

/** Name start of every profile folder this tool makes. */
export const PROFILE_PREFIX = 'profile-';
/** File in each profile that names the computer and the server process using it. */
export const OWNER_FILE = 'pageink-mcp.owner';
/** The folder this tool makes inside the given root, and keeps its profiles in. */
export const SUBFOLDER = 'pageink-mcp';

/**
 * The default root for profiles: the person's own cache folder. macOS: ~/Library/Caches,
 * Windows: %LOCALAPPDATA%, elsewhere $XDG_CACHE_HOME or ~/.cache. The temp folder only when
 * there is no home folder. Profiles go in a pageink-mcp folder inside it.
 */
export function defaultProfileRoot(env: NodeJS.ProcessEnv, platform = process.platform): string {
  const home = env.HOME || env.USERPROFILE || safeHome();
  if (platform === 'darwin' && home) return join(home, 'Library', 'Caches');
  if (platform === 'win32' && env.LOCALAPPDATA) return env.LOCALAPPDATA;
  if (env.XDG_CACHE_HOME?.startsWith('/')) return env.XDG_CACHE_HOME;
  if (home) return join(home, '.cache');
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
 * The pageink-mcp folder inside `root`, made readable by its owner alone when this creates it.
 * The root is made when missing but never changed when it exists. Refuses a pageink-mcp folder
 * that is a link, or that belongs to someone else: a profile holds cookies and must not land
 * where others can reach it. Returns its path.
 */
export function prepareRoot(root: string): string {
  if (!existsSync(root)) mkdirSync(root, { recursive: true, mode: 0o700 });
  const dir = join(root, SUBFOLDER);
  try {
    mkdirSync(dir, { mode: 0o700 });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
  }
  const st = lstatSync(dir);
  if (st.isSymbolicLink() || !st.isDirectory()) {
    throw new Error(`The profile folder ${dir} is not a plain folder.`);
  }
  const uid = process.getuid?.();
  if (uid !== undefined && st.uid !== uid) {
    throw new Error(`The profile folder ${dir} belongs to another user.`);
  }
  return dir;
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

/** The owner mark of this process: "<pid> <host name>". */
export const ownerMark = (): string => `${process.pid} ${hostname()}`;

/** The process and the computer that own a profile folder, or null when it has no owner mark. */
function ownerOf(dir: string): { pid: number; host: string } | null {
  try {
    const m = /^(\d+) (.+)$/.exec(readFileSync(join(dir, OWNER_FILE), 'utf8').trim());
    const pid = m ? Number.parseInt(m[1]!, 10) : 0;
    return m && pid > 0 ? { pid, host: m[2]! } : null;
  } catch {
    return null;
  }
}

/**
 * Remove profiles a server of this tool left behind in its folder `dir`: folders named
 * PROFILE_PREFIX... with an owner mark of this computer whose process is gone. Folders without
 * the mark, folders of another computer (a cache folder synced between computers), and folders
 * of live servers stay. Returns the folders removed.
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
    const owner = ownerOf(dir);
    if (!owner || owner.host !== hostname() || owner.pid === process.pid || alive(owner.pid)) continue;
    rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    gone.push(dir);
  }
  return gone;
}

/** A fresh profile folder (mode 0700, from mkdtemp) in root/pageink-mcp, with this process's owner mark. */
export function makeProfile(root: string): string {
  const home = prepareRoot(root);
  sweepStale(home);
  const dir = mkdtempSync(join(home, PROFILE_PREFIX));
  writeFileSync(join(dir, OWNER_FILE), ownerMark(), { mode: 0o600 });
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
