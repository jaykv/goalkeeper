import { randomUUID } from 'node:crypto';
import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import { PanelsService } from '../generative-ui/api.ts';
import { ACTIVITY, McpAppsService } from '../mcp-apps/api.ts';
import { QuestionsService } from '../questions/api.ts';
import { hiddenFrom } from '../repos/api.ts';
import { SessionsService, type AgentRunner } from '../sessions/api.ts';
import { SharedStateService } from '../shared-state/api.ts';
import { StoreService } from '../store/api.ts';
import type { RemoteAgent } from './api.ts';
import { askMcp, runAgui, type Kept } from './run.ts';

/** Only https, or plain http to this machine: a token goes with every run. */
function addressOf(given: unknown): string {
  let url: URL;
  try {
    url = new URL(String(given ?? ''));
  } catch {
    throw new HttpError(400, 'Give the address its runs are posted to');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new HttpError(400, 'Use an https address (plain http only to this machine)');
  return url.toString();
}

const setup: ServerSetup = ctx => {
  const store = ctx.use(StoreService);
  const agents = store.collection<RemoteAgent>('agui-remotes');
  const threads = store.collection<Kept & { id: string; agentId: string }>('agui-remote-threads');
  const sessions = ctx.use(SessionsService);
  const questions = ctx.use(QuestionsService);
  const shared = ctx.optional(SharedStateService);
  const panels = ctx.optional(PanelsService);

  const views = ctx.optional(McpAppsService);
  // A view its agent opened talks to a server only that agent can reach.
  views?.through('ag-ui', ({ sessionId, server, serverHash }, method, params) => {
    const remote = agents.get(threads.get(sessionId)?.agentId ?? sessions.get(sessionId).model ?? '');
    if (!remote) throw new HttpError(404, 'The agent it came from was removed');
    return askMcp(remote, sessionId, { serverId: server, serverHash, method, params });
  });

  const runner: AgentRunner = {
    id: 'ag-ui',
    label: 'AG-UI agent',
    elsewhere: true,
    models: () => agents.all().map(a => ({ id: a.id, label: a.name })),
    unavailable: () => (agents.all().length ? undefined : 'add one in Settings → AG-UI agents'),
    run(request) {
      const { id, model } = request.session;
      const remote = model ? agents.get(model) : agents.all()[0];
      if (!remote) throw new Error('That AG-UI agent was removed: choose another');
      const kept = threads.get(id);
      return runAgui(remote, request, {
        kept: kept?.agentId === remote.id ? kept : undefined,
        keep: now => void threads.put({ id, agentId: remote.id, ...now }),
        ask: (title, fields, callId) => questions.ask(id, title, fields, callId),
        state: shared && { get: () => shared.get(id), put: state => void shared.put(id, state, 'agent') },
        draw(name, type, content) {
          if (type !== ACTIVITY || !views) return !!panels?.draw(id, name, type, content);
          void views.show(id, name, content, 'ag-ui').catch(error => console.error(`Showing a view from ${remote.name}:`, (error as Error).message));
          return true;
        },
        hidden: hiddenFrom(ctx.privatePaths),
      });
    },
  };
  sessions.registerRunner(runner);

  const shown = ({ token, ...agent }: RemoteAgent) => ({ ...agent, hasToken: !!token });
  const asked = (body: any, was?: RemoteAgent) => ({
    name: String(body.name ?? was?.name ?? '').trim().slice(0, 60) || 'An agent',
    url: body.url === undefined && was ? was.url : addressOf(body.url),
    token: body.token === undefined ? was?.token : String(body.token).trim() || undefined,
    files: body.files === undefined ? (was?.files ?? false) : body.files === true,
  });
  ctx.route('GET', '/ag-ui-agents', () => agents.all().map(shown));
  ctx.route('POST', '/ag-ui-agents', ({ body }) => shown(agents.put({ id: randomUUID().slice(0, 8), ...asked(body) })));
  ctx.route('POST', '/ag-ui-agents/:id', ({ params, body }) => {
    const was = agents.get(params.id!);
    if (!was) throw new HttpError(404, 'No such agent');
    // A token was given for one place; it does not follow the agent to another.
    const moved = body.url !== undefined && new URL(addressOf(body.url)).origin !== new URL(was.url).origin;
    return shown(agents.put({ id: was.id, ...asked(moved ? { ...body, token: body.token ?? '' } : body, was) }));
  });
  ctx.route('DELETE', '/ag-ui-agents/:id', ({ params }) => {
    agents.delete(params.id!);
    for (const t of threads.all()) if (t.agentId === params.id) threads.delete(t.id);
  });
};
export default setup;
