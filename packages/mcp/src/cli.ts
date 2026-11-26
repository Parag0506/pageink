/**
 * Entry point. Speaks MCP on stdin and stdout, logs to stderr, and binds nothing. The browser
 * starts on the first tool call that needs it, so listing the tools opens no window.
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ChromiumLink } from './browser';
import { HELP, parseOptions } from './options';
import { serve } from './serve';
import { VERSION } from './version';

const log = (line: string) => process.stderr.write(`pageink-mcp: ${line}\n`);

async function main(): Promise<void> {
  // dist/cli.js or src/cli.ts: the package folder is one up either way.
  const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  let opts: ReturnType<typeof parseOptions>;
  try {
    opts = parseOptions(process.argv.slice(2), process.env, pkgDir);
  } catch (e) {
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n\n${HELP}`);
    process.exit(2);
  }
  if (opts.help) {
    process.stdout.write(HELP);
    return;
  }
  if (opts.version) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }

  const link = new ChromiumLink({
    extension: opts.extension,
    headless: opts.headless,
    profileRoot: opts.profileRoot,
    log,
  });
  if (opts.policy.remote) log('pages on other hosts may be opened (--allow-remote)');
  for (const d of opts.policy.files) log(`local files may be opened inside ${d}`);
  await serve(link, log, opts.policy);
}

main().catch((e) => {
  log(`failed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
