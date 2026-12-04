/** Streamable HTTP, answering with plain JSON: no streams and no server-side session. */
import { timingSafeEqual } from 'node:crypto';
import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import { InboxService } from '../needs-you/api.ts';
import { ReposService } from '../repos/api.ts';
import { lastReply, SessionsService } from '../sessions/api.ts';

const string = { type: 'string' };
const tool = (name: string, description: string, properties: Record<string, object> = {}, required: string[] = []) => ({
  name,
  description,
  inputSchema: { type: 'object', properties, required },
});

const TOOLS = [
  tool('list_repositories', 'The repositories work can be started on.'),
  tool('start_session', 'Start an agent on a task in its own copy of a repository. A person must approve before anything is merged.', { repository: string, prompt: string, mode: { type: 'string', enum: ['normal', 'ask', 'plan'] } }, ['repository', 'prompt']),
  tool('list_sessions', 'Recent sessions and their status.'),
  tool('get_session', 'The status and last reply of a session.', { id: string }, ['id']),
  tool('send_message', 'Follow up on a session that is not working.', { id: string, text: string }, ['id', 'text']),
  tool('list_needs_you', 'What is waiting for a person. Read only: answering is for people.'),
];

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  const repos = ctx.use(ReposService);
  const inbox = ctx.use(InboxService);
  const token = ctx.env('GOALKEEPER_MCP_TOKEN')!;
  if (token.length < 24) throw new Error('GOALKEEPER_MCP_TOKEN needs 24 characters or more');

  const brief = (id: string) => {
    const s = sessions.get(id);
    return { id: s.id, title: s.title, status: s.status, activity: s.activity, hasChanges: !!s.hasChanges, branch: s.branch };
  };

  function call(name: string, args: Record<string, string>): unknown {
    const need = (key: string) => {
      if (typeof args[key] !== 'string' || !args[key].trim()) throw new HttpError(400, `"${key}" is required`);
      return args[key];
    };
    if (name === 'list_repositories') return repos.list().map(r => r.name);
    if (name === 'start_session') {
      const repo = repos.list().find(r => r.name === need('repository'));
      if (!repo) throw new HttpError(404, `No repository "${args.repository}"`);
      const mode = sessions.modes().find(m => m.id === args.mode && m.pickable)?.id;
      if (args.mode && args.mode !== 'normal' && !mode) throw new HttpError(400, `No mode "${args.mode}"`);
      return brief(sessions.create({ repoId: repo.id, prompt: need('prompt'), mode }).id);
    }
    if (name === 'list_sessions') return sessions.list().filter(s => !s.hidden).slice(0, 30).map(s => brief(s.id));
    if (name === 'get_session') return { ...brief(need('id')), reply: lastReply(sessions.events(args.id!)).slice(0, 6000) };
    if (name === 'send_message') return brief(sessions.send(need('id'), need('text')).id);
    if (name === 'list_needs_you') {
      return inbox.list().filter(d => d.status === 'open').map(({ kind, title, detail }) => ({ kind, title, detail: detail.slice(0, 1000) }));
    }
    throw new HttpError(404, `No tool "${name}"`);
  }

  ctx.inbound('mcp', ({ method, headers, raw }) => {
    if (!same(headers.authorization ?? '', `Bearer ${token}`)) return { status: 401, body: { error: 'unauthorized' } };
    if (method !== 'POST') return { status: 405 };
    let message: { id?: unknown; method?: string; params?: any };
    try {
      message = JSON.parse(raw);
    } catch {
      return { status: 400, body: { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Not JSON' } } };
    }
    const { id, params } = message;
    // Notifications get no answer.
    if (id === undefined) return { status: 202 };
    const reply = (result: object) => ({ body: { jsonrpc: '2.0', id, result } });
    if (message.method === 'initialize') {
      return reply({ protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'goalkeeper', version: '1' } });
    }
    if (message.method === 'ping') return reply({});
    if (message.method === 'tools/list') return reply({ tools: TOOLS });
    if (message.method === 'tools/call') {
      try {
        return reply({ content: [{ type: 'text', text: JSON.stringify(call(String(params?.name), params?.arguments ?? {})) }] });
      } catch (error) {
        return reply({ content: [{ type: 'text', text: (error as Error).message }], isError: true });
      }
    }
    return { body: { jsonrpc: '2.0', id, error: { code: -32601, message: `No method "${message.method}"` } } };
  });
};
export default setup;
