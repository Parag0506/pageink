// The server in this process: the real ChromiumLink with headless Chromium and the agent build,
// the real tools and MCP server, and the SDK's client over the SDK's in-memory transport. Tests
// draw through the link's own tab (penOn), so the browser needs no debugging port.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { ChromiumLink } from '../src/browser';
import type { Policy } from '../src/policy';
import { createServer } from '../src/server';
import { Session } from '../src/tools';
import { type Pen, penOn } from './pen';
import { agentBuild, type Result } from './server-kit';

export interface InProcess {
  client: Client;
  link: ChromiumLink;
  pen: Pen;
  profileRoot: string;
  call: (name: string, args?: Record<string, unknown>) => Promise<Result>;
  close: () => Promise<void>;
}

export async function startInProcess(policy?: Policy): Promise<InProcess> {
  const profileRoot = mkdtempSync(join(tmpdir(), 'pageink-mcp-inproc-'));
  const link = new ChromiumLink({ extension: agentBuild, headless: true, profileRoot });
  const server = createServer(new Session(link, policy ? { policy } : {}));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: 'pageink-mcp-test', version: '0.0.0' });
  await client.connect(clientSide);
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args }, { timeout: 150_000 })) as Result;
  return {
    client,
    link,
    pen: penOn(link),
    profileRoot,
    call,
    close: async () => {
      await client.close().catch(() => {});
      await server.close().catch(() => {});
      await link.close();
      rmSync(profileRoot, { recursive: true, force: true });
    },
  };
}
