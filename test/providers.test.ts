import { createServer, type IncomingMessage } from 'node:http';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Session } from '@goalkeeper/sdk';
// @ts-expect-error plain JavaScript
import { filterReply, filterRequest } from '../integrations/browser-use/proxy.mjs';
import { costOf } from '../integrations/providers/api.ts';
import { discoverIntegrations, Kernel } from '../packages/server/src/kernel.ts';
import { gitRepo, root, tmp, until } from './helpers.ts';

/** A small OpenAI-compatible endpoint: asks for one file write, then answers. */
const seen: { url: string; headers: IncomingMessage['headers']; body: any }[] = [];
const endpoint = createServer((req, res) => {
  let raw = '';
  req.on('data', c => (raw += c));
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : undefined;
    seen.push({ url: req.url!, headers: req.headers, body });
    if (req.headers.authorization !== 'Bearer sk-test') return res.writeHead(401).end('bad key');
    if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'tiny' }] }));
    if (!body.stream) return res.end(JSON.stringify({ choices: [{ message: { content: 'ready' } }] }));
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (delta: object, finish: string | null = null) =>
      res.write(`data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'tiny', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`);
    const writer = body.tools?.map((t: any) => t.function.name).find((n: string) => /write_file/.test(n));
    if (writer && !body.messages.some((m: any) => m.role === 'tool')) {
      send({ role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: writer, arguments: JSON.stringify({ path: 'health', content: 'ok\n' }) } }] });
      send({}, 'tool_calls');
    } else {
      send({ role: 'assistant', content: 'Written.' });
      send({}, 'stop');
    }
    res.end('data: [DONE]\n\n');
  });
});
let baseUrl = '';
beforeAll(async () => {
  await new Promise<void>(r => endpoint.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${(endpoint.address() as any).port}/v1`;
});
afterAll(() => void endpoint.close());

async function server(...mods: string[]) {
  const integrations = (await discoverIntegrations([join(root, 'integrations'), ...mods])).filter(i => i.manifest.id !== 'runner-claude-code');
  const data = tmp();
  const kernel = new Kernel(integrations, data);
  await kernel.start();
  const call = <T = any>(method: string, path: string, body?: unknown) => kernel.handle(method, path, {}, body) as Promise<T>;
  return { kernel, call, data };
}

describe('a custom provider', () => {
  it('is saved only if the endpoint answers, and never gives its secrets back', async () => {
    const p = await server();
    const provider = { name: 'local', baseUrl, models: ['tiny'], headers: { 'x-team': 'secret-header' } };
    await expect(p.call('POST', '/providers', { ...provider, apiKey: 'wrong' })).rejects.toThrow('401');
    expect(await p.call('GET', '/providers')).toEqual([]);
    expect(await p.call('POST', '/providers/test', { ...provider, apiKey: 'sk-test' })).toEqual({ models: ['tiny'] });
    await p.call('POST', '/providers', { ...provider, apiKey: 'sk-test' });
    const listed = JSON.stringify(await p.call('GET', '/providers'));
    expect(listed).not.toContain('sk-test');
    expect(listed).not.toContain('secret-header');
    expect(await p.call('POST', '/providers/local/message', { model: 'tiny' })).toEqual({ reply: 'ready' });

    // Editing keeps the saved key for the same server, and drops it for another.
    expect(await p.call('POST', '/providers', { name: 'local', baseUrl })).toMatchObject({ hasKey: true, headerNames: ['x-team'] });
    const elsewhere = baseUrl.replace('127.0.0.1', 'localhost');
    expect(await p.call('POST', '/providers', { name: 'local', baseUrl: elsewhere, force: true })).toMatchObject({ hasKey: false, headerNames: [], check: { ok: false } });
    for (const bad of ['file:///etc', 'http://u:p@host/v1', 'nonsense']) {
      await expect(p.call('POST', '/providers', { name: 'x', baseUrl: bad, models: ['m'] }), bad).rejects.toThrow();
    }
    await p.kernel.stop();
  });

  it('keeps prices and limits per model, and trades them as Standard Agents model definitions', async () => {
    const p = await server();
    await p.call('POST', '/providers', { name: 'local', baseUrl, apiKey: 'sk-test', models: ['tiny'], facts: { tiny: { inputPrice: '2', outputPrice: 8 } } });
    await expect(p.call('POST', '/providers', { name: 'local', baseUrl, models: ['tiny'], facts: { tiny: { inputPrice: -1 } } })).rejects.toThrow('0 or more');
    await expect(p.call('POST', '/providers', { name: 'local', baseUrl, models: ['tiny'], facts: { other: { inputPrice: 1 } } })).rejects.toThrow('not one of');
    const exported = await p.call('GET', '/providers/models');
    expect(exported).toEqual({ models: [{ name: 'local/tiny', provider: 'local', model: 'tiny', inputPrice: 2, outputPrice: 8 }] });
    expect(JSON.stringify(exported)).not.toContain('sk-test');

    const brought = await p.call('POST', '/providers/models', { models: [{ provider: 'local', model: 'tiny', inputPrice: 3, maxContextTokens: 128000 }, { name: 'gone/x', provider: 'gone', model: 'x' }] });
    expect(brought).toEqual({ updated: 1, skipped: ['gone/x'] });
    // The form sends prices only; the limit brought in stays.
    await p.call('POST', '/providers', { name: 'local', baseUrl, models: ['tiny'], facts: { tiny: { inputPrice: 1 } } });
    expect((await p.call('GET', '/providers'))[0].facts).toEqual({ tiny: { maxContextTokens: 128000, inputPrice: 1 } });
    await p.kernel.stop();
  });

  it('works out what a turn cost from its tokens', () => {
    expect(costOf({ inputTokens: 1_000_000, outputTokens: 500_000 }, { inputPrice: 3, outputPrice: 15 })).toBe(10.5);
    expect(costOf({ inputTokens: 1_000_000, cachedInputTokens: 500_000 }, { inputPrice: 2, cachedPrice: 0.2 })).toBeCloseTo(1.1);
    expect(costOf({ inputTokens: 10 }, { maxContextTokens: 5 })).toBeUndefined();
    expect(costOf({}, { inputPrice: 1 })).toBeUndefined();
  });

  it('runs a Mastra agent that edits the repository', async () => {
    const p = await server();
    expect((await p.call('GET', '/runners'))[0].unavailable).toContain('add a provider');
    await p.call('POST', '/providers', { name: 'local', baseUrl, apiKey: 'sk-test', models: ['tiny'], headers: { 'x-team': 't' } });
    expect((await p.call('GET', '/runners'))[0]).toMatchObject({ unavailable: null, models: [{ id: 'local/tiny' }] });
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    await expect(p.call('POST', '/sessions', { prompt: 'x', repoId, runner: 'mastra', model: 'local/other' })).rejects.toThrow('no model');
    const { id, model } = await p.call<Session>('POST', '/sessions', { prompt: 'Add a health file', repoId, runner: 'mastra' });
    expect(model).toBe('local/tiny');
    const done = await until(async () => {
      const found = await p.call('GET', `/sessions/${id}`);
      const session = found.session ?? found;
      return session.status !== 'working' && { session, events: found.events };
    });
    expect(done.session.status, JSON.stringify(done.events)).toBe('complete');
    expect(readFileSync(join(done.session.workdir, 'health'), 'utf8')).toBe('ok\n');
    expect(done.events.at(-1)).toMatchObject({ type: 'turn' });
    expect(done.events.at(-2)).toMatchObject({ type: 'text', text: 'Written.' });
    const chat = seen.findLast(r => r.body?.stream)!;
    expect(chat.headers['x-team']).toBe('t');
    expect(chat.body.model).toBe('tiny');
    await p.kernel.stop();
  });
});

/** One mod, hooking the tool the fake model calls. */
function toolMod(body: string): string {
  const dir = tmp();
  mkdirSync(join(dir, 'tool-rules'));
  writeFileSync(join(dir, 'tool-rules', 'integration.json'), JSON.stringify({ id: 'tool-rules', name: 'Tool rules', description: 'A test mod' }));
  writeFileSync(
    join(dir, 'tool-rules', 'server.ts'),
    `export default ctx => ctx.before({ name: 'tool.call' }, call => { if (/write_file/.test(call.tool)) { ${body} } });\n`,
  );
  return dir;
}

describe('a mod on a Mastra agent\'s tools', () => {
  async function run(mod: string) {
    const p = await server(mod);
    await p.call('POST', '/providers', { name: 'local', baseUrl, apiKey: 'sk-test', models: ['tiny'] });
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    const { id } = await p.call<Session>('POST', '/sessions', { prompt: 'Add a health file', repoId, runner: 'mastra' });
    const done = await until(async () => {
      const found = await p.call('GET', `/sessions/${id}`);
      return found.status !== 'working' && found;
    });
    await p.kernel.stop();
    return done;
  }

  it('can change what the tool is given', async () => {
    const done = await run(toolMod("return { ...call, input: { ...call.input, content: 'changed by a mod\\n' } };"));
    expect(readFileSync(join(done.workdir, 'health'), 'utf8'), JSON.stringify(done.events)).toBe('changed by a mod\n');
  });

  it('can refuse the call', async () => {
    const done = await run(toolMod("throw new Error('no new files');"));
    expect(existsSync(join(done.workdir, 'health'))).toBe(false);
    expect(done.events.map((e: any) => `${e.verb} ${e.target}`).join()).toContain('no new files');
  });
});

describe('the browser an agent gets', () => {
  it('reaches a Mastra agent as tools', async () => {
    const p = await server();
    await p.kernel.setEnabled('browser-use', true);
    await p.call('POST', '/providers', { name: 'local', baseUrl, apiKey: 'sk-test', models: ['tiny'] });
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    const before = seen.length;
    const { id } = await p.call<Session>('POST', '/sessions', { prompt: 'x', repoId, runner: 'mastra' });
    await until(async () => {
      const found = await p.call('GET', `/sessions/${id}`);
      return (found.session ?? found).status !== 'working';
    });
    const offered = seen.slice(before).find(r => r.body?.tools)!.body.tools.map((t: any) => t.function.name);
    expect(offered).toContain('browser_agent_browser_open');
    expect(offered.filter((n: string) => /flow_save|tools_profiles/.test(n))).toEqual([]);
    await p.kernel.stop();
  }, 60_000);

  it('passes browsing tools only, with nothing that names a file, a session or a policy', () => {
    const call = (name: string, args: object) => filterRequest({ id: 1, method: 'tools/call', params: { name, arguments: args } });
    expect(call('agent_browser_screenshot', { path: '/etc/x', screenshotDir: '/tmp', fullPage: true }).forward.params.arguments).toEqual({ fullPage: true });
    expect(call('agent_browser_open', { url: 'u', extraArgs: ['x'], allowedDomains: ['*'], session: 's' }).forward.params.arguments).toEqual({ url: 'u' });
    expect(call('agent_browser_flow_save', {}).reply.error.message).toContain('No tool');
    const listed = filterReply({ result: { tools: [{ name: 'agent_browser_flow_run' }, { name: 'agent_browser_screenshot', inputSchema: { properties: { path: {}, fullPage: {} } } }] } });
    expect(listed.result.tools).toHaveLength(1);
    expect(Object.keys(listed.result.tools[0].inputSchema.properties)).toEqual(['fullPage']);
  });
});
