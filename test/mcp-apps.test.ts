/** Tools that come with a page of their own: the page opens with the whole result, and may ask only what it should. */
import { join } from 'node:path';
import type { Session } from '@goalkeeper/sdk';
import { afterEach, describe, expect, it } from 'vitest';
import { policy, sealed } from '../integrations/mcp-apps/policy.ts';
import type { View } from '../integrations/mcp-apps/api.ts';
import type { RunRequest, Sessions, ToolServer } from '../integrations/sessions/api.ts';
import { aguiAgent, words } from './agui-agent.ts';
import { gitRepo, product, until, useTool } from './helpers.ts';

const closing: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0)) await close();
});
const server = join(import.meta.dirname, 'mcp-app-server.mjs');

async function start(script: (request: RunRequest) => unknown, options: { remote?: boolean } = {}) {
  const p = await product(async request => void (await script(request)), options);
  closing.push(() => p.kernel.stop());
  if (options.remote) await p.kernel.setEnabled('runner-ag-ui', true);
  const services = () => (p.kernel as any).services;
  const sessions = services().get('sessions') as Sessions;
  // As an integration would hand an agent someone else's server.
  const servers: Record<string, ToolServer> = { weather: { command: process.execPath, args: [server], outside: true }, plain: { command: process.execPath, args: [server, 'plain'], outside: true } };
  sessions.addTools(() => structuredClone(servers));
  const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
  return { ...p, repoId, sessions };
}

describe('a tool with a page of its own', () => {
  it('opens in the chat with its whole result, while the agent reads only the words', async () => {
    const heard: any[] = [];
    let given: Record<string, ToolServer> = {};
    let instructions = '';
    const { call, repoId, sessions } = await start(async request => {
      given = request.tools;
      instructions = request.instructions;
      if (request.prompt.startsWith('Weather')) heard.push(await useTool(request.tools.weather!, 'forecast', { city: 'Oslo' }));
    });
    const { id } = await call<Session>('POST', '/sessions', { prompt: 'Weather', repoId });
    await sessions.settled(id);
    expect(heard[0].text).toBe('Call 1 for Oslo');
    // One without pages goes to the agent as it was.
    expect(given.plain!.args).toEqual([server, 'plain']);
    const [view] = await call<View[]>('GET', `/sessions/${id}/views`);
    expect(view).toMatchObject({ server: 'weather', tool: 'forecast', input: { city: 'Oslo' }, result: { structuredContent: { city: 'Oslo' } } });
    const { html, csp } = await call('GET', `/sessions/${id}/views/${view!.id}/page`);
    expect(sealed(html, csp)).toContain('connect-src https://api.met.example;');
    expect(policy(csp)).not.toContain('script-src *');

    const ask = (method: string, params: object) => call('POST', `/sessions/${id}/views/${view!.id}`, { method, params });
    // The same running server, so what the agent did there is what the page goes on from.
    expect(await ask('tools/call', { name: 'refresh', arguments: { city: 'Oslo' } })).toMatchObject({ content: [{ text: 'Call 2 for Oslo' }] });
    await expect(ask('tools/call', { name: 'secret', arguments: {} })).rejects.toThrow('for views');
    await expect(ask('prompts/list', {})).rejects.toThrow('cannot ask');
    await ask('ui/update-model-context', { content: [{ type: 'text', text: 'Looking at Friday' }] });
    sessions.follow(id, 'Go on');
    await sessions.settled(id);
    expect(instructions).toContain('forecast: Looking at Friday');
    // A rule about a tool holds for its page too.
    await call('POST', '/principles', { kind: 'forbid', pattern: 'mcp__weather__refresh', text: 'Do not look twice' });
    await expect(ask('tools/call', { name: 'refresh', arguments: {} })).rejects.toThrow('Do not look twice');
  });

  it('shows from an AG-UI agent elsewhere, and asks its server through that agent', async () => {
    const there = await aguiAgent((input, say) => {
      const asked = input.forwardedProps?.__proxiedMCPRequest;
      if (asked?.method === 'resources/read') return say({ type: 'RUN_FINISHED', result: { contents: [{ uri: asked.params.uri, text: '<p>Away</p>' }] } });
      if (asked) return say({ type: 'RUN_FINISHED', result: { content: [{ type: 'text', text: `${asked.serverId} ran ${asked.params.name}` }] } });
      say({ type: 'ACTIVITY_SNAPSHOT', messageId: 'v', activityType: 'mcp-apps', content: { result: { content: [] }, resourceUri: 'ui://there/page', serverHash: 'abc', serverId: 'maps', toolInput: { q: 1 } } });
      words('m', 'Here.').forEach(say);
    });
    closing.push(there.close);
    const { call, repoId, sessions } = await start(() => {}, { remote: true });
    const agent = await call('POST', '/ag-ui-agents', { name: 'Away', url: there.url });
    const { id } = await call<Session>('POST', '/sessions', { prompt: 'Map', repoId, runner: 'ag-ui', model: agent.id });
    await sessions.settled(id);
    const [view] = await until(async () => (await call<View[]>('GET', `/sessions/${id}/views`)).length > 0 && call<View[]>('GET', `/sessions/${id}/views`));
    expect(view).toMatchObject({ server: 'maps', input: { q: 1 } });
    expect(await call('GET', `/sessions/${id}/views/${view!.id}/page`)).toMatchObject({ html: '<p>Away</p>' });
    expect(await call('POST', `/sessions/${id}/views/${view!.id}`, { method: 'tools/call', params: { name: 'pan' } })).toMatchObject({ content: [{ text: 'maps ran pan' }] });
  });
});
