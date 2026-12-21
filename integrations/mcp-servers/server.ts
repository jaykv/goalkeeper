import type { ServerSetup } from '@goalkeeper/sdk/server';
import { SessionsService, type ToolServer } from '../sessions/api.ts';

const RESERVED = ['board', 'memory', 'browser', 'secrets', 'artifacts', 'ui', 'draft', 'questions', 'client'];

export function parseServers(text: string): Record<string, ToolServer> {
  const listed = JSON.parse(text) as Record<string, ToolServer>;
  return Object.fromEntries(
    Object.entries(listed).map(([name, server]) => {
      if (!/^[a-z0-9_-]{1,30}$/i.test(name) || RESERVED.includes(name)) throw new Error(`"${name}" cannot be an MCP server's name`);
      if (typeof server?.url === 'string') {
        if (!/^https:\/\/|^http:\/\/(localhost|127\.0\.0\.1|\[::1\])[:/]/.test(server.url)) throw new Error(`"${name}": use an https address (plain http only to this machine)`);
        return [name, { command: '', args: [], url: server.url, headers: server.headers, outside: true }];
      }
      if (typeof server?.command !== 'string' || !server.command) throw new Error(`"${name}" needs a command or a url`);
      if (server.args !== undefined && !Array.isArray(server.args)) throw new Error(`"${name}": args must be a list`);
      return [name, { command: server.command, args: (server.args ?? []).map(String), env: server.env, outside: true }];
    }),
  );
}

const setup: ServerSetup = ctx => {
  const servers = parseServers(ctx.env('GOALKEEPER_MCP_SERVERS')!);
  // Like every tool server, only in turns that may change things.
  ctx.use(SessionsService).addTools(() => structuredClone(servers));
};
export default setup;
