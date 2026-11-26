/** Command line flags and environment variables of the server. */
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

export interface Options {
  /** Folder of the unpacked extension to load. */
  extension: string;
  headless: boolean;
  /** Folder the fresh browser profile is made in. */
  profileRoot: string;
  /** Tests only: the browser also listens on a local debugging port, so a test can draw in it. */
  testPort: boolean;
  help: boolean;
  version: boolean;
}

export const HELP = `Usage: pageink-mcp [options]

A local MCP server on stdio. It opens no network port. On the first open_page call it starts a
Chromium window with the agent build of the extension, in a fresh profile in the temp folder.

Options:
  --extension <dir>     Folder of the agent build of the extension.
                        Also PAGEINK_MCP_EXTENSION. Default: ext/ next to this package, then
                        packages/extension/.output/chrome-mv3-agent in the repo.
  --headless            Run the browser without a window (for tests). Also PAGEINK_MCP_HEADLESS=1.
  --profile-root <dir>  Where the fresh profile is made. Also PAGEINK_MCP_PROFILE_ROOT.
                        Default: <temp>/pageink-mcp. The profile is removed when the server stops.
  PAGEINK_MCP_TEST_PORT=1
                        For tests only: the browser also listens on a debugging port on
                        127.0.0.1, so a test can draw in its window with pen input. Off by default.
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
    profileRoot: resolve(
      values['profile-root'] ?? env.PAGEINK_MCP_PROFILE_ROOT ?? join(tmpdir(), 'pageink-mcp'),
    ),
    testPort: yes(env.PAGEINK_MCP_TEST_PORT),
    help: values.help ?? false,
    version: values.version ?? false,
  };
}
