/** One connection to each MCP server a session uses, shared by its agent and the views that server's tools open. */
import { createHash } from 'node:crypto';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import type { ToolServer } from '../sessions/api.ts';
import type { Json } from './api.ts';

const IDLE_MS = 10 * 60_000;
/** As long as a tool that waits for a person may take. */
const CALL_MS = 30 * 60_000;
const MIME = 'text/html;profile=mcp-app';

interface Tool {
  name: string;
  description?: string;
  inputSchema: object;
  _meta?: Json;
}
const uiOf = (tool: Tool) => (tool._meta?.ui ?? {}) as { resourceUri?: unknown; visibility?: unknown };
/** The page a tool shows its result in, by either name the extension has given it. */
export const pageOf = (tool: Tool): string | undefined => [uiOf(tool).resourceUri, tool._meta?.['ui/resourceUri']].find((u): u is string => typeof u === 'string' && u.startsWith('ui://'));
export const visibleTo = (tool: Tool, who: 'model' | 'app') => {
  const { visibility } = uiOf(tool);
  return !Array.isArray(visibility) || visibility.includes(who);
};

export const hashOf = (server: ToolServer) => createHash('sha256').update(JSON.stringify([server.command, server.args, server.url])).digest('hex').slice(0, 32);

interface Connection {
  server: ToolServer;
  client?: Promise<Client>;
  idle?: NodeJS.Timeout;
  busy: number;
  tools: Tool[];
}

export function createConnections() {
  const all = new Map<string, Connection>();
  /** Servers without a single view: they are left to the agent, and not asked again. */
  const plain = new Set<string>();
  const keyOf = (sessionId: string, name: string) => `${sessionId}:${name}`;

  async function connect({ command, args, env, url, headers }: ToolServer): Promise<Client> {
    const client = new Client({ name: 'goalkeeper', version: '1' }, { capabilities: { extensions: { 'io.modelcontextprotocol/ui': { mimeTypes: [MIME] } } } });
    // A redirect would carry its headers somewhere else.
    await client.connect(url ? new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers, redirect: 'error' } }) : new StdioClientTransport({ command, args, env, stderr: 'ignore' }));
    return client;
  }

  async function use<T>(connection: Connection, act: (client: Client) => Promise<T>): Promise<T> {
    clearTimeout(connection.idle);
    connection.busy++;
    try {
      connection.client ??= connect(connection.server).then(client => {
        client.onclose = () => (connection.client = undefined);
        return client;
      });
      connection.client.catch(() => (connection.client = undefined));
      return await act(await connection.client);
    } finally {
      if (!--connection.busy) {
        connection.idle = setTimeout(() => void close(connection), IDLE_MS);
        connection.idle.unref();
      }
    }
  }
  async function close(connection: Connection) {
    clearTimeout(connection.idle);
    const client = connection.client;
    connection.client = undefined;
    await client?.then(c => c.close()).catch(() => {});
  }
  const known = (sessionId: string, name: string) => {
    const connection = all.get(keyOf(sessionId, name));
    if (!connection) throw new Error('Its server is not running any more. Send the agent a message to start it again.');
    return connection;
  };

  return {
    /** Its tools, when at least one comes with a view. */
    async open(sessionId: string, name: string, server: ToolServer): Promise<Tool[] | undefined> {
      const hash = hashOf(server);
      if (plain.has(hash)) return undefined;
      const key = keyOf(sessionId, name);
      const was = all.get(key);
      const same = was && JSON.stringify([was.server.command, was.server.args, was.server.env, was.server.url, was.server.headers]) === JSON.stringify([server.command, server.args, server.env, server.url, server.headers]);
      if (was && !same) await close(was);
      const connection: Connection = same ? was : { server, busy: 0, tools: [] };
      connection.tools = (await use(connection, client => client.listTools())).tools as Tool[];
      if (connection.tools.some(pageOf)) {
        all.set(key, connection);
        return connection.tools;
      }
      plain.add(hash);
      all.delete(key);
      await close(connection);
      return undefined;
    },
    tools: (sessionId: string, name: string) => known(sessionId, name).tools,
    call: (sessionId: string, name: string, tool: string, args: Json) => use(known(sessionId, name), client => client.callTool({ name: tool, arguments: args }, { timeout: CALL_MS, resetTimeoutOnProgress: true })) as Promise<Json>,
    read: (sessionId: string, name: string, uri: string) => use(known(sessionId, name), client => client.readResource({ uri })) as Promise<Json>,
    resources: (sessionId: string, name: string) => use(known(sessionId, name), client => client.listResources()) as Promise<Json>,
    async stop() {
      await Promise.all([...all.values()].map(close));
      all.clear();
    },
  };
}
