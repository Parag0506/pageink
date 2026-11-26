/**
 * Entry point. Speaks MCP on stdin and stdout, logs to stderr, and binds nothing. The browser
 * starts on the first tool call that needs it, so listing the tools opens no window.
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import { ChromiumLink } from './browser';
import { HELP, parseOptions } from './options';
import { createServer } from './server';
import { Session } from './tools';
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
    ...(opts.testPort ? { testPort: true } : {}),
  });
  const server = createServer(new Session(link));
  const transport = new StdioServerTransport();

  let stopping = false;
  const stop = async (why: string) => {
    if (stopping) return;
    stopping = true;
    log(`stopping (${why})`);
    await link.close().catch(() => {});
    await server.close().catch(() => {});
    process.exit(0);
  };
  transport.onclose = () => void stop('the client closed the connection');
  process.stdin.on('end', () => void stop('stdin ended'));
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => void stop(sig));

  await server.connect(transport);
  log(`ready, version ${VERSION}, stdio only`);
}

main().catch((e) => {
  log(`failed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
