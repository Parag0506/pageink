/**
 * For trials with a real coding agent only. Not built into dist, not in the package files, and
 * not reachable from the shipped CLI.
 *
 * It starts the same server as dist/cli.js, with the same options, but its browser also listens
 * on a debugging port on 127.0.0.1, so a trial script can draw in its window with pen input
 * (test/pen.ts, connectPen). While it runs, any program on this computer could drive that
 * browser. Use it only for trials, with a throwaway profile root.
 *
 *   node --import tsx test/port-server.ts [the options of pageink-mcp]
 */
import { resolve } from 'node:path';
import { ChromiumLink } from '../src/browser';
import { HELP, parseOptions } from '../src/options';
import { serve } from '../src/serve';

class PortLink extends ChromiumLink {
  protected override extraFlags(): string[] {
    return ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0'];
  }
}

const log = (line: string) =>
  process.stderr.write(`pageink-mcp (trial launcher, debugging port on): ${line}\n`);

const opts = parseOptions(process.argv.slice(2), process.env, resolve(import.meta.dirname, '..'));
if (opts.help || opts.version) {
  process.stdout.write(HELP);
} else {
  await serve(
    new PortLink({ extension: opts.extension, headless: opts.headless, profileRoot: opts.profileRoot, log }),
    log,
    opts.policy,
  );
}
