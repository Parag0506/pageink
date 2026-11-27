/** Serving MCP on stdio over one browser link, and stopping cleanly. */
import { StdioServerTransport } from '@modelcontextprotocol/server/stdio';
import type { ChromiumLink } from './browser';
import { LOCAL_ONLY, type Policy } from './policy';
import { createServer } from './server';
import { Session } from './tools';
import { VERSION } from './version';

/**
 * Serve MCP on stdio over a link, and stop cleanly: the browser closes and its profile is
 * removed on SIGINT, SIGTERM, SIGHUP, and when stdin ends or closes. If the process exits any
 * other way, the profile is still removed on exit, and a crash leaves it for the next start.
 */
export async function serve(
  link: ChromiumLink,
  logLine: (line: string) => void,
  policy: Policy = LOCAL_ONLY,
): Promise<void> {
  for (const d of link.sweepOld()) logLine(`removed a profile a crash left behind: ${d}`);
  const server = createServer(new Session(link, { policy }));
  const transport = new StdioServerTransport();

  let stopping = false;
  const stop = async (why: string) => {
    if (stopping) return;
    stopping = true;
    logLine(`stopping (${why})`);
    await link.close().catch(() => {});
    await server.close().catch(() => {});
    process.exit(0);
  };
  transport.onclose = () => void stop('the client closed the connection');
  process.stdin.on('end', () => void stop('stdin ended'));
  process.stdin.on('close', () => void stop('stdin closed'));
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => void stop(sig));
  process.on('exit', () => link.dropNow());

  await server.connect(transport);
  logLine(`ready, version ${VERSION}, stdio only`);
}
