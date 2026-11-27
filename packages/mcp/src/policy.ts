/**
 * Which addresses the server may open, and read page content from. By default only pages on
 * this computer: localhost, *.localhost, 127.0.0.0/8 and [::1], over http or https. The person
 * may allow any http or https host (--allow-remote), and local files inside folders they name
 * (--allow-files). The same rule is checked against the tab's address before any tool returns
 * page content, so a page that navigates by itself cannot lead the server elsewhere.
 */
import { realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface Policy {
  /** Real paths of the folders local files may come from. Empty: no local files. */
  files: string[];
  /** Any http or https host may be opened, not only this computer. */
  remote: boolean;
}

/** The default: pages on this computer only, and no local files. */
export const LOCAL_ONLY: Policy = { files: [], remote: false };

export type Allowed = { ok: true } | { ok: false; why: string };

export const REMOTE_REFUSED =
  'This address is not on this computer. pageink-mcp opens only pages on this computer ' +
  '(localhost, 127.0.0.1 or ::1) unless the person starts it with --allow-remote ' +
  '(or PAGEINK_MCP_ALLOW_REMOTE=1) in their MCP settings.';

export const FILES_REFUSED =
  'Local files are not opened unless the person allows their folder: they start pageink-mcp with ' +
  '--allow-files <folder> (or PAGEINK_MCP_ALLOW_FILES) in their MCP settings. Or serve the folder ' +
  'over http on this computer and open that address.';

const OUTSIDE =
  'This file is not inside a folder the person allowed with --allow-files, or it is not a file.';

/** True for a host on this computer: localhost, *.localhost, 127.0.0.0/8 or ::1. */
export function isLocalHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  if (h === 'localhost' || h.endsWith('.localhost')) return true;
  if (h === '[::1]') return true;
  // The URL parser has already turned decimal, hex and short forms into dotted quads.
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h);
  return !!m && Number(m[1]) === 127 && m.slice(2).every((x) => Number(x) <= 255);
}

/** The real path of a file: address, or null when it names no file on this computer. */
function realFile(url: URL): string | null {
  try {
    const path = realpathSync.native(fileURLToPath(url));
    return statSync(path).isFile() ? path : null;
  } catch {
    return null;
  }
}

/** True when `path` is `dir` or inside it. Both are real paths. */
function inside(path: string, dir: string): boolean {
  const rel = relative(dir, path);
  return rel === '' || (!rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel));
}

/** May the server open this address, or return content from a page at it. */
export function pageAllowed(href: string, policy: Policy): Allowed {
  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return { ok: false, why: 'The address is not an address.' };
  }
  if (url.protocol === 'http:' || url.protocol === 'https:') {
    if (policy.remote || isLocalHost(url.hostname)) return { ok: true };
    return { ok: false, why: REMOTE_REFUSED };
  }
  if (url.protocol === 'file:') {
    if (!policy.files.length) return { ok: false, why: FILES_REFUSED };
    const path = realFile(url);
    if (path && policy.files.some((d) => inside(path, d))) return { ok: true };
    return { ok: false, why: OUTSIDE };
  }
  return { ok: false, why: 'Only http, https and allowed file addresses are read.' };
}

/**
 * A folder the person allows local files from, as its real path. Throws when it is not a
 * folder, or when it is the root of a disk, the home folder itself or a folder that holds it
 * (such as /Users): those would allow almost every file the person has.
 */
export function allowedFolder(given: string): string {
  let real: string;
  try {
    real = realpathSync.native(resolve(given));
  } catch {
    throw new Error(`--allow-files: ${given} does not exist.`);
  }
  if (!statSync(real).isDirectory()) throw new Error(`--allow-files: ${given} is not a folder.`);
  if (parse(real).root === real) throw new Error('--allow-files: the root of a disk cannot be allowed.');
  let home = '';
  try {
    home = realpathSync.native(homedir());
  } catch {
    // No home folder to compare with.
  }
  if (home && real === home) throw new Error('--allow-files: the home folder itself cannot be allowed.');
  if (home && inside(home, real)) {
    throw new Error('--allow-files: a folder that holds the home folder cannot be allowed.');
  }
  return real;
}
