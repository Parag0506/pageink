// Starts the built server as a child process over stdio with the SDK's client, headless, with
// the real agent build of the extension and a profile folder of the test's own.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { PassThrough } from 'node:stream';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import type { InkBrief } from 'pageink-core/brief';

export const pkgDir = resolve(import.meta.dirname, '..');
export const cli = join(pkgDir, 'dist/cli.js');
/** The agent build of the extension, as the server loads it from the repo. */
export const agentBuild = resolve(pkgDir, '../extension/.output/chrome-mv3-agent');
export const demoDir = join(pkgDir, 'demo');

export interface Running {
  client: Client;
  transport: StdioClientTransport;
  pid: number;
  profileRoot: string;
  log: () => string;
  call: (name: string, args?: Record<string, unknown>) => Promise<Result>;
}

export interface Result {
  content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[];
  isError?: boolean;
}

/**
 * `testPort`: the browser also listens on a debugging port on 127.0.0.1, so the test can draw in
 * its window (test/pen.ts). The test of listening sockets starts the server without it.
 */
export async function start(o: { testPort?: boolean } = {}): Promise<Running> {
  if (!existsSync(cli)) throw new Error('Build first: corepack pnpm --filter pageink-mcp build');
  if (!existsSync(join(agentBuild, 'manifest.json')))
    throw new Error('Build the agent build first: corepack pnpm --filter pageink-extension build:agent');
  const profileRoot = mkdtempSync(join(tmpdir(), 'pageink-mcp-test-'));
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  Object.assign(env, {
    PAGEINK_MCP_EXTENSION: agentBuild,
    PAGEINK_MCP_HEADLESS: '1',
    PAGEINK_MCP_PROFILE_ROOT: profileRoot,
  });
  delete env.PAGEINK_MCP_TEST_PORT;
  if (o.testPort) env.PAGEINK_MCP_TEST_PORT = '1';
  const transport = new StdioClientTransport({ command: process.execPath, args: [cli], env, stderr: 'pipe' });
  let log = '';
  (transport.stderr as PassThrough | null)?.on('data', (d: Buffer) => {
    log += d.toString();
  });
  const client = new Client({ name: 'pageink-mcp-test', version: '0.0.0' });
  await client.connect(transport);
  const pid = transport.pid;
  if (!pid) throw new Error('no server process');
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args }, { timeout: 90_000 })) as Result;
  return { client, transport, pid, profileRoot, log: () => log, call };
}

/** The process and every process below it. */
export function tree(pid: number): number[] {
  const out = [pid];
  for (let i = 0; i < out.length; i++) {
    let kids = '';
    try {
      kids = execFileSync('pgrep', ['-P', String(out[i])], { encoding: 'utf8' });
    } catch {
      // pgrep exits 1 when there are none.
    }
    for (const k of kids.split('\n').filter(Boolean)) out.push(Number(k));
  }
  return out;
}

/** Listening TCP sockets and bound UDP sockets of these processes, as lsof prints them. */
export function listening(pids: number[]): string[] {
  const run = (args: string[]) => {
    try {
      return execFileSync('lsof', ['-nP', '-a', ...args, '-p', pids.join(',')], { encoding: 'utf8' });
    } catch (e) {
      // lsof exits 1 when it finds nothing.
      if ((e as { status?: number }).status === 1) return '';
      throw e;
    }
  };
  const lines = `${run(['-iTCP', '-sTCP:LISTEN'])}\n${run(['-iUDP'])}`.split('\n');
  return lines.filter((l) => l && !l.startsWith('COMMAND'));
}

export const texts = (r: Result) =>
  r.content.filter((c) => c.type === 'text').map((c) => (c as { text: string }).text);
export const pics = (r: Result) =>
  r.content.filter((c) => c.type === 'image') as { data: string; mimeType: string }[];
export const briefOf = (r: Result): InkBrief =>
  JSON.parse(texts(r).find((t) => t.startsWith('{"format"'))!) as InkBrief;

/** Wait until the process has exited. */
export async function gone(pid: number, ms = 10_000): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      process.kill(pid, 0);
    } catch {
      return true;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
}
