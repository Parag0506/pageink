/** Command line flags and environment variables of the server. */
import { existsSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { allowedFolder, type Policy } from './policy';
import { defaultProfileRoot } from './profile';

export interface Options {
  /** Folder of the unpacked extension to load. */
  extension: string;
  headless: boolean;
  /** Folder the fresh browser profile is made in. */
  profileRoot: string;
  /** Which addresses may be opened and read. */
  policy: Policy;
  help: boolean;
  version: boolean;
}

export const HELP = `Usage: pageink-mcp [options]

A local MCP server on stdio. It opens no network port. On the first open_page call it starts a
Chromium window with the agent build of the extension, in a fresh profile in your cache folder.

Options:
  --extension <dir>     Folder of the agent build of the extension.
                        Also PAGEINK_MCP_EXTENSION. Default: ext/ next to this package, then
                        packages/extension/.output/chrome-mv3-agent in the repo.
  --headless            Run the browser without a window (for tests). Also PAGEINK_MCP_HEADLESS=1.
  --profile-root <dir>  Where the fresh profile is made. Also PAGEINK_MCP_PROFILE_ROOT.
                        Default: your cache folder. Profiles go in a pageink-mcp folder inside it.
                        The profile is removed when the server stops, and a profile a crash left
                        is removed on the next start.
  --allow-remote        Also open pages that are not on this computer. Also
                        PAGEINK_MCP_ALLOW_REMOTE=1. Off by default: only localhost, *.localhost,
                        127.0.0.0/8 and ::1. With it, page text from any site reaches your agent,
                        and the agent can load any address.
  --allow-files <dir>   Also open local files inside this folder (file: addresses). May be given
                        more than once. Also PAGEINK_MCP_ALLOW_FILES, folders separated by "${delimiter}".
                        Off by default. The root of a disk and your home folder are refused.
  --help                Show this text.
  --version             Show the version.
`;

/** Folders tried for the extension when none is given, first match wins. */
export function defaultExtensions(pkgDir: string): string[] {
  return [join(pkgDir, 'ext'), resolve(pkgDir, '../extension/.output/chrome-mv3-agent')];
}

const yes = (v: string | undefined) => v === '1' || v === 'true';

export function parseOptions(argv: string[], env: NodeJS.ProcessEnv, pkgDir: string): Options {
  const { values } = parseArgs({
    args: argv,
    options: {
      extension: { type: 'string' },
      headless: { type: 'boolean' },
      'profile-root': { type: 'string' },
      'allow-remote': { type: 'boolean' },
      'allow-files': { type: 'string', multiple: true },
      help: { type: 'boolean' },
      version: { type: 'boolean' },
    },
    strict: true,
    allowPositionals: false,
  });
  const given = values.extension ?? env.PAGEINK_MCP_EXTENSION;
  const candidates = defaultExtensions(pkgDir);
  const extension = given
    ? resolve(given)
    : (candidates.find((d) => existsSync(join(d, 'manifest.json'))) ?? candidates[0]!);
  return {
    extension,
    headless: values.headless ?? yes(env.PAGEINK_MCP_HEADLESS),
    profileRoot: resolve(values['profile-root'] ?? env.PAGEINK_MCP_PROFILE_ROOT ?? defaultProfileRoot(env)),
    policy: {
      remote: values['allow-remote'] ?? yes(env.PAGEINK_MCP_ALLOW_REMOTE),
      files: [
        ...(values['allow-files'] ?? []),
        ...(env.PAGEINK_MCP_ALLOW_FILES ?? '').split(delimiter).filter(Boolean),
      ].map(allowedFolder),
    },
    help: values.help ?? false,
    version: values.version ?? false,
  };
}
