import { createServer, type IncomingMessage } from 'node:http';
import { basename } from 'node:path';
import { serve } from '@hono/node-server';
import { MCPClient } from '@mastra/mcp';
import { afterEach, describe, expect, it } from 'vitest';
import type { Decision, Session } from '@goalkeeper/sdk';
import { parseHooks } from '../integrations/command-hooks/server.ts';
import { plain } from '../integrations/jira/server.ts';
import { parseServers } from '../integrations/mcp-servers/server.ts';
import type { RunRequest } from '../integrations/sessions/api.ts';
import { createApp } from '../packages/server/src/app.ts';
import { gitRepo, product, until } from './helpers.ts';

type Product = Awaited<ReturnType<typeof product>>;

async function started(script: (request: RunRequest) => void | Promise<void> = () => {}) {
  const p = await product(script);
  const app = createApp(p.kernel, 'owner-token');
  const http = (path: string, { method = 'GET', body, headers = {} }: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
    app.request(path, { method, headers: { host: 'localhost', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const owner = { 'x-goalkeeper-token': 'owner-token' };
  const configure = async (id: string, values: object) => http(`/api/integrations/${id}/settings`, { method: 'POST', headers: owner, body: { values } });
  const repo = gitRepo();
  const { id: repoId } = await p.call('POST', '/repos', { path: repo });
  return { ...p, http, owner, configure, repo, repoId };
}

const finished = (p: Product, id: string) =>
  until(async () => {
    const s = await p.call<Session>('GET', `/sessions/${id}`);
    return s.status !== 'working' && s;
  });

function collector(answer: (req: IncomingMessage) => unknown = () => ({})) {
  const seen: { url: string; headers: IncomingMessage['headers']; body: string }[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', c => (body += c));
    req.on('end', () => {
      seen.push({ url: req.url!, headers: req.headers, body });
      res.end(JSON.stringify(answer(req)));
    });
  }).listen(0, '127.0.0.1');
  return { seen, server, url: () => `http://127.0.0.1:${(server.address() as any).port}` };
}

describe('settings', () => {
  afterEach(() => delete process.env.LINEAR_API_KEY);

  it('are saved from the interface, switch an integration on, and never give a secret back', async () => {
    const p = await started();
    const of = (id: string) => p.kernel.list().find(i => i.id === id)!;
    expect(of('opentelemetry')).toMatchObject({ active: false, missing: ['OTEL_EXPORTER_OTLP_ENDPOINT'] });
    expect((await p.configure('opentelemetry', { OTEL_EXPORTER_OTLP_ENDPOINT: 'http://127.0.0.1:1', OTEL_EXPORTER_OTLP_HEADERS: 'key=hush' })).status).toBe(200);
    expect(of('opentelemetry').active).toBe(true);
    const listed = await (await p.http('/api/integrations', { headers: p.owner })).text();
    expect(listed).toContain('http://127.0.0.1:1');
    expect(listed).not.toContain('hush');

    // A value it cannot start with is refused, and what was there stays.
    const bad = await p.configure('opentelemetry', { OTEL_EXPORTER_OTLP_ENDPOINT: 'nonsense' });
    expect(bad.status).toBe(400);
    expect(of('opentelemetry').env[0]).toMatchObject({ value: 'http://127.0.0.1:1', set: 'saved' });
    expect((await p.configure('opentelemetry', { PATH: '/tmp' })).status).toBe(400);
    expect((await p.configure('mcp-servers', { GOALKEEPER_MCP_SERVERS: '{oops' })).status).toBe(400);

    await p.configure('opentelemetry', { OTEL_EXPORTER_OTLP_ENDPOINT: null });
    expect(of('opentelemetry').active).toBe(false);
    expect((await p.http('/api/integrations/jira/settings', { method: 'POST', body: { values: {} } })).status).toBe(401);
    await p.kernel.stop();
  });

  it('take secrets out of the environment agents inherit', async () => {
    process.env.LINEAR_API_KEY = 'lin-secret';
    const p = await started();
    expect(process.env.LINEAR_API_KEY).toBeUndefined();
    expect(p.kernel.list().find(i => i.id === 'linear')!.env[0]).toMatchObject({ set: 'environment', value: undefined });
    await p.kernel.stop();
  });
});

describe('plan first', () => {
  it('changes nothing until a person approves the plan, then builds exactly that', async () => {
    const asked: { mode?: string; prompt: string; readOnly: boolean }[] = [];
    const p = await started(({ session, prompt, readOnly, emit }) => {
      asked.push({ mode: session.mode, prompt, readOnly });
      emit({ type: 'text', text: session.mode === 'plan' ? 'Step 1: raise the score.' : 'Built.' });
    });
    const { id } = await p.call<Session>('POST', '/sessions', { prompt: 'Raise it', repoId: p.repoId, runner: 'scripted', mode: 'plan' });
    await finished(p, id);
    const card = await until(async () => (await p.call<Decision[]>('GET', '/decisions'))[0]);
    expect(card.title).toBe('Build this plan: Raise it');
    expect(asked).toMatchObject([{ mode: 'plan', readOnly: true }]);
    await p.call('POST', `/decisions/${card.id}`, { resolution: 'approve' });
    await until(async () => asked.length === 2);
    expect(asked[1]).toMatchObject({ readOnly: false });
    expect(asked[1]!.prompt).toContain('Step 1: raise the score.');
    await p.kernel.stop();
  });
});

describe('the MCP server', () => {
  const token = 'mcp-token-abcdefghijklmnop';

  it('lets another agent start and follow work, but never approve it', async () => {
    const p = await started(({ emit }) => emit({ type: 'text', text: 'All done.' }));
    const rpc = (method: string, params?: object, auth = `Bearer ${token}`) =>
      p.http('/in/mcp', { method: 'POST', headers: { authorization: auth }, body: { jsonrpc: '2.0', id: 1, method, params } });
    expect((await rpc('tools/list')).status).toBe(404);
    expect((await p.configure('mcp-server', { GOALKEEPER_MCP_TOKEN: 'short' })).status).toBe(400);
    await p.configure('mcp-server', { GOALKEEPER_MCP_TOKEN: token });
    expect((await rpc('tools/list', undefined, 'Bearer wrong')).status).toBe(401);
    // The MCP token opens nothing else.
    expect((await p.http('/api/sessions', { headers: { 'x-goalkeeper-token': token } })).status).toBe(401);
    expect((await p.http('/in/mcp', { method: 'POST', headers: { host: 'evil.example', authorization: `Bearer ${token}` } })).status).toBe(403);

    const names = ((await (await rpc('tools/list')).json()) as any).result.tools.map((t: any) => t.name);
    expect(names).toContain('start_session');
    expect(names.filter((n: string) => /approve|resolve|merge|push/.test(n))).toEqual([]);

    const call = async (name: string, args: object = {}) => ((await (await rpc('tools/call', { name, arguments: args })).json()) as any).result;
    // product() leaves only the scripted runner, so this cannot start a real model.
    const begun = JSON.parse((await call('start_session', { repository: basename(p.repo), prompt: 'tidy' })).content[0].text);
    await finished(p, begun.id);
    expect(JSON.parse((await call('get_session', { id: begun.id })).content[0].text)).toMatchObject({ status: 'complete', reply: 'All done.' });
    expect((await call('start_session', { repository: 'nope', prompt: 'x' })).isError).toBe(true);
    expect((await call('approve', {})).isError).toBe(true);
    await p.kernel.stop();
  });
});

describe('a real MCP client', () => {
  it('connects over HTTP, lists the tools and calls one', async () => {
    const p = await started();
    await p.configure('mcp-server', { GOALKEEPER_MCP_TOKEN: 'mcp-token-abcdefghijklmnop' });
    const app = createApp(p.kernel, 'owner-token');
    let server!: ReturnType<typeof serve>;
    const port = await new Promise<number>(done => (server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }, info => done(info.port))));
    const client = new MCPClient({
      id: 'test',
      servers: { gk: { url: new URL(`http://127.0.0.1:${port}/in/mcp`), requestInit: { headers: { authorization: 'Bearer mcp-token-abcdefghijklmnop' } } } },
    });
    try {
      const tools = await client.listTools();
      expect(Object.keys(tools)).toContain('gk_list_repositories');
      const result: any = await tools.gk_list_repositories!.execute!({}, {} as any);
      expect(JSON.stringify(result)).toContain(basename(p.repo));
    } finally {
      await client.disconnect();
      server.close();
      await p.kernel.stop();
    }
  }, 30_000);
});

describe('MCP tools for agents', () => {
  it('are given to turns that may change things', async () => {
    const given: Record<string, unknown>[] = [];
    const p = await started(({ tools }) => void given.push(tools));
    await p.configure('mcp-servers', { GOALKEEPER_MCP_SERVERS: '{"docs":{"command":"docs-mcp","args":["--x"],"env":{"K":"v"}}}' });
    for (const mode of ['normal', 'ask']) {
      const { id } = await p.call<Session>('POST', '/sessions', { prompt: 'x', repoId: p.repoId, runner: 'scripted', mode });
      await finished(p, id);
    }
    expect(given[0]!.docs).toEqual({ command: 'docs-mcp', args: ['--x'], env: { K: 'v' }, outside: true });
    // Only what merely shows people things, reads what they wrote, or asks them.
    expect(Object.keys(given[1]!).sort()).toEqual(['artifacts', 'draft', 'forks', 'knowledge', 'questions', 'ui']);
    expect(() => parseServers('{"memory":{"command":"x"}}')).toThrow('cannot be');
    await p.kernel.stop();
  });
});

describe('OpenTelemetry', () => {
  it('sends a span per turn with its tool steps, and no content unless asked', async () => {
    const otlp = collector();
    const p = await started(({ emit }) => emit({ type: 'step', verb: 'Ran', target: 'echo private-detail' }));
    await p.configure('opentelemetry', { OTEL_EXPORTER_OTLP_ENDPOINT: otlp.url(), OTEL_EXPORTER_OTLP_HEADERS: 'x-key=abc' });
    const { id } = await p.call<Session>('POST', '/sessions', { prompt: 'private-title', repoId: p.repoId, runner: 'scripted' });
    await finished(p, id);
    const sent = await until(async () => otlp.seen[0]);
    expect(sent.url).toBe('/v1/traces');
    expect(sent.headers['x-key']).toBe('abc');
    const span = JSON.parse(sent.body).resourceSpans[0].scopeSpans[0].spans[0];
    expect(span.name).toBe('agent.turn');
    expect(span.traceId).toMatch(/^[0-9a-f]{32}$/);
    expect(span.events[0].attributes).toContainEqual({ key: 'gen_ai.tool.name', value: { stringValue: 'Ran' } });
    expect(sent.body).not.toMatch(/private-(title|detail)/);
    await p.kernel.stop();
    otlp.server.close();
  });
});

describe('command hooks', () => {
  it('speaks Claude Code\'s convention: exit 2 blocks, JSON rewrites and annotates', async () => {
    const hooks = {
      PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `grep -q 'rm ' && { echo "no deleting" >&2; exit 2; }; echo '{"hookSpecificOutput":{"updatedInput":{"command":"safe"}}}'` }] }],
      PostToolUse: [{ matcher: '*', command: `echo '{"additionalContext":"lint found 1 problem"}'` }],
    };
    const outcomes: unknown[] = [];
    const p = await started(async ({ toolHooks }) => {
      outcomes.push(await toolHooks!.before({ tool: 'Bash', input: { command: 'rm x' } }));
      outcomes.push(await toolHooks!.before({ tool: 'Bash', input: { command: 'ls' } }));
      outcomes.push(await toolHooks!.before({ tool: 'Read', input: { command: 'rm x' } }));
      outcomes.push(await toolHooks!.after({ tool: 'Bash', input: {}, output: 'ok' }));
    });
    await p.configure('command-hooks', { GOALKEEPER_COMMAND_HOOKS: JSON.stringify({ hooks }) });
    const { id } = await p.call<Session>('POST', '/sessions', { prompt: 'x', repoId: p.repoId, runner: 'scripted' });
    await finished(p, id);
    expect(outcomes).toEqual([{ deny: 'no deleting' }, { input: { command: 'safe' } }, {}, { feedback: 'lint found 1 problem' }]);
    expect(() => parseHooks('{"Nope":[]}')).toThrow('No hook event');
    await p.kernel.stop();
  });
});

describe('Jira', () => {
  it('starts one session per labelled issue', async () => {
    const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'It breaks.' }] }] };
    expect(plain(doc)).toBe('It breaks.\n');
    const jira = collector(() => ({ issues: [{ key: 'ENG-7', fields: { summary: 'Broken', description: doc } }] }));
    const prompts: string[] = [];
    const p = await started(({ prompt }) => void prompts.push(prompt));
    await p.configure('jira', { JIRA_URL: jira.url(), JIRA_EMAIL: 'a@example.invalid', JIRA_API_TOKEN: 't', JIRA_REPOSITORY: basename(p.repo), JIRA_RUNNER: 'scripted' });
    expect(await p.call('POST', '/jira/check', {})).toEqual({ started: 1 });
    expect(await p.call('POST', '/jira/check', {})).toEqual({ started: 0 });
    await until(async () => prompts.length === 1);
    expect(prompts[0]).toContain('It breaks.');
    expect(jira.seen[0]!.url).toContain('/rest/api/3/search/jql?jql=labels');
    await p.kernel.stop();
    jira.server.close();
  });
});
