/** goalkeeper's agents run from another app, by AG-UI's own client: what it refuses would break every such app. */
import { join } from 'node:path';
import { HttpAgent, type AgentSubscriber } from '@ag-ui/client';
import type { AGUIEvent, Interrupt, Message, Tool } from '@ag-ui/core';
import { serve, type ServerType } from '@hono/node-server';
import type { Session } from '@goalkeeper/sdk';
import { afterEach, describe, expect, it } from 'vitest';
import type { AguiApp } from '../integrations/ag-ui/api.ts';
import type { Sessions } from '../integrations/sessions/api.ts';
import { createApp } from '../packages/server/src/app.ts';
import { gitRepo, product, until, useTool } from './helpers.ts';

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

async function other(script: Parameters<typeof product>[0], settings: Partial<AguiApp> = {}) {
  const p = await product(script);
  await p.kernel.setEnabled('ag-ui', true);
  const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
  const app = await p.call<AguiApp>('POST', '/ag-ui', { name: 'Shop', repoId, ...settings });
  const server: ServerType = serve({ fetch: createApp(p.kernel, 'tok').fetch, port: 0, hostname: '127.0.0.1' });
  await new Promise(r => server.once('listening', r));
  close = async () => {
    server.close();
    (server as any).closeAllConnections?.();
    await p.kernel.stop();
  };
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}/in/ag-ui`;
  const headers = { Authorization: `Bearer ${app.key}` };
  const agent = new HttpAgent({ url, headers, threadId: 't1' });
  const events: AGUIEvent[] = [];
  const watch: AgentSubscriber = { onEvent: ({ event }) => void events.push(event as AGUIEvent) };
  const ask = (content: string, extra: object = {}) => {
    agent.addMessage({ id: crypto.randomUUID(), role: 'user', content });
    return agent.runAgent(extra, watch);
  };
  const post = (path: string, body: unknown) => fetch(`${url}${path}`, { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const read = async (path: string, body: unknown): Promise<AGUIEvent[]> =>
    (await (await post(path, body)).text()).split('\n\n').flatMap(p => (p.startsWith('data: ') ? [JSON.parse(p.slice(6))] : []));
  const session = async () => (await p.call<Session[]>('GET', '/sessions'))[0]!;
  return { ...p, sessions: (p.kernel as any).services.get('sessions') as Sessions, app, agent, events, watch, ask, post, read, session, url };
}
const outcome = (events: AGUIEvent[]) => (events.findLast(e => e.type === 'RUN_FINISHED') as { outcome?: any })?.outcome;
const said = (messages: Message[]) => messages.filter(m => m.role === 'assistant' && m.content).map(m => m.content);

describe('an app that runs agents here over AG-UI', () => {
  it('shows the pages of tools, and passes on what they ask their server', async () => {
    const { ask, agent, events, sessions } = await other(async ({ tools, emit }) => {
      await useTool(tools.weather!, 'forecast', { city: 'Oslo' });
      emit({ type: 'text', text: 'There.' });
    });
    sessions.addTools(() => ({ weather: { command: process.execPath, args: [join(import.meta.dirname, 'mcp-app-server.mjs')], outside: true } }));
    await ask('Weather');
    const { content } = events.find(e => e.type === 'ACTIVITY_SNAPSHOT' && e.activityType === 'mcp-apps') as { content: any };
    expect(content).toMatchObject({ resourceUri: 'ui://weather/forecast.html', serverId: 'weather', toolInput: { city: 'Oslo' }, result: { structuredContent: { city: 'Oslo' } } });
    const proxied = (method: string, params: object, serverHash = content.serverHash) => agent.runAgent({ forwardedProps: { __proxiedMCPRequest: { serverHash, serverId: 'weather', method, params } } });
    expect((await proxied('resources/read', { uri: content.resourceUri })).result.contents[0].text).toContain('ui/initialize');
    expect((await proxied('tools/call', { name: 'refresh', arguments: { city: 'Rome' } })).result.structuredContent.city).toBe('Rome');
    expect((await proxied('tools/call', { name: 'refresh' }, 'other')).result.error).toContain('No view');
  });

  it('takes files with a message and hands on where an answer comes from', async () => {
    const got: { prompt: string; files: string[] }[] = [];
    const { ask, events } = await other(({ prompt, files, emit }) => {
      got.push({ prompt, files: files.map(f => `${f.type} ${f.data()}`) });
      emit({ type: 'text', text: 'A cat.', sources: [{ title: 'Cats', url: 'https://cats.example', quote: 'Meow' }] });
    });
    const parts = [
      { type: 'document', source: { type: 'data', value: Buffer.from('hi').toString('base64'), mimeType: 'text/plain' }, metadata: { filename: 'a.txt' } },
      { type: 'image', source: { type: 'url', value: 'http://169.254.169.254/latest' } },
    ];
    await ask(parts as never);
    expect(got[0]!.files).toEqual(['text/plain hi']);
    expect(got[0]!.prompt).toContain('Linked, not downloaded: image: http://169.254.169.254/latest');
    expect(events.find(e => e.type === 'TEXT_MESSAGE_END')).toMatchObject({ metadata: { citations: [{ title: 'Cats', location: { type: 'web', url: 'https://cats.example' }, sourceContent: [{ text: 'Meow' }] }] } });
  });

  it('chats across runs in one session: words, reasoning, tool calls, helpers, a plan and what it used', async () => {
    const heard: string[] = [];
    const { ask, agent, events, session, call } = await other(({ emit, prompt, instructions }) => {
      heard.push(prompt, instructions);
      emit({ type: 'thinking', text: 'Hm.' });
      emit({ type: 'thought', text: 'Hm.' });
      emit({ type: 'delta', text: 'On ' });
      emit({ type: 'text', text: 'On it.' });
      emit({ type: 'call', id: 'h', tool: 'Task' });
      emit({ type: 'call-ready', id: 'h', input: { description: 'Look' }, subagent: 'Explore' });
      emit({ type: 'text', text: 'Looking', agent: 'h' });
      emit({ type: 'step', id: 'h', verb: 'Delegated', target: 'Look', output: 'Found it' });
      emit({ type: 'step', verb: 'Planned', target: '0 of 1 done', output: '→ Fix' });
      emit({ type: 'text', text: 'Done.' });
      return { inputTokens: 3, outputTokens: 4 };
    });
    await ask('Fix the cart', { context: [{ description: 'Page', value: '/cart' }] });
    expect(outcome(events)).toEqual({ type: 'success' });
    expect(events.at(-1)).toMatchObject({ type: 'RUN_FINISHED', usage: [{ inputTokens: 3, outputTokens: 4 }] });
    expect(said(agent.messages)).toEqual(['On it.', 'Looking', 'Done.']);
    expect(agent.messages.filter(m => m.role === 'user')).toHaveLength(1);
    expect(agent.messages.find(m => m.role === 'activity')).toMatchObject({ activityType: 'PLAN', content: { steps: [{ title: 'Fix', status: 'in_progress' }] } });
    expect(events.map(e => e.type)).toEqual(expect.arrayContaining(['REASONING_MESSAGE_CONTENT', 'SUBAGENT_STARTED', 'SUBAGENT_FINISHED', 'TOOL_CALL_RESULT']));
    expect(heard[1]).toContain('Page: /cart');
    await ask('And the total');
    expect(heard[2]).toBe('And the total');
    expect((await call<Session[]>('GET', '/sessions')).length).toBe(1);
    expect((await session()).title).toBe('Fix the cart');
  });

  it('stops for an approval as an interrupt, and the run that answers it carries on the same turn', async () => {
    const ran: unknown[] = [];
    const { ask, agent, events, watch, read } = await other(async ({ emit, toolHooks }) => {
      const input = { command: 'rm -rf dist' };
      emit({ type: 'call', id: 'c1', tool: 'Bash' });
      emit({ type: 'call-ready', id: 'c1', input });
      const answer = await toolHooks!.before({ tool: 'Bash', input });
      ran.push(answer);
      emit({ type: 'step', id: 'c1', verb: 'Ran', target: 'rm', output: 'gone' });
      emit({ type: 'text', text: 'Cleaned.' });
    });
    await ask('Clean up');
    const { interrupts } = outcome(events) as { interrupts: Interrupt[] };
    expect(interrupts).toMatchObject([{ reason: 'tool_call', toolCallId: 'c1', message: 'Run rm -rf dist?', responseSchema: { required: ['approved'] }, metadata: { 'ag-ui:tool-execution': 'server' } }]);
    // Asking for something else first, or answering another question, is refused.
    const input = { threadId: 't1', messages: agent.messages, tools: [], context: [], state: {} };
    expect(await read('', { ...input, runId: 'r', messages: [{ id: 'x', role: 'user', content: 'hi' }] })).toMatchObject([{ type: 'RUN_STARTED' }, { type: 'RUN_ERROR', code: 'interrupt_pending' }]);
    expect((await read('', { ...input, runId: 'r', resume: [{ interruptId: 'nope', status: 'cancelled' }] })).at(-1)).toMatchObject({ type: 'RUN_ERROR', code: 'invalid_resume' });
    expect((await read('', { ...input, runId: 'r', resume: [{ interruptId: interrupts[0]!.id, status: 'resolved', payload: {} }] })).at(-1)).toMatchObject({ type: 'RUN_ERROR', code: 'invalid_resume' });
    await agent.runAgent({ resume: [{ interruptId: interrupts[0]!.id, status: 'resolved', payload: { approved: true, editedArgs: { command: 'rm -rf dist/js' } } }] }, watch);
    expect(ran).toEqual([{ input: { command: 'rm -rf dist/js' } }]);
    expect(outcome(events)).toEqual({ type: 'success' });
    expect(said(agent.messages)).toEqual(['Cleaned.']);
    expect(agent.messages.find(m => m.role === 'tool')).toMatchObject({ toolCallId: 'c1', content: 'gone' });
  });

  it('lets the app ask again, change an earlier message, or go on from an earlier run, and keeps what it left', async () => {
    const heard: string[][] = [];
    const { ask, agent, sessions, call, read, events } = await other(({ prompt, history, emit }) => {
      heard.push([...history.flatMap(e => (e.type === 'user' ? [e.text] : [])), prompt]);
      emit({ type: 'text', text: `Answer ${heard.length}` });
    });
    await ask('One');
    const first = (events[0] as { runId: string }).runId;
    await ask('Two');
    const messages = structuredClone(agent.messages);
    const run = (list: Message[], extra: object = {}) => read('', { threadId: 't1', runId: crypto.randomUUID(), messages: list, tools: [], context: [], state: {}, forwardedProps: {}, ...extra });
    const two = messages.findIndex(m => m.role === 'user' && m.content === 'Two');
    // Again: the list ends with a message already answered.
    await run(messages.slice(0, two + 1));
    expect(heard[2]).toEqual(['One', 'Two']);
    // Changed: an earlier message is gone and another stands in its place.
    await run([...messages.slice(0, two), { id: 'new', role: 'user', content: 'Two, but better' }]);
    expect(heard[3]).toEqual(['One', 'Two, but better']);
    await run([{ id: 'other', role: 'user', content: 'From the first run' }], { parentRunId: first });
    expect(heard[4]).toEqual(['One', 'From the first run']);
    // Going on as usual is no branch.
    await run([{ id: 'more', role: 'user', content: 'And more' }]);
    expect(heard[5]).toEqual(['One', 'From the first run', 'And more']);
    const all = await call<Session[]>('GET', '/sessions');
    expect(all).toHaveLength(4);
    expect(all.some(s => sessions.events(s.id).filter(e => e.type === 'user').map(e => (e as { text: string }).text).join() === 'One,Two')).toBe(true);
  });

  it('says a helper is waiting when it stops to ask, and goes on with the same one', async () => {
    const { ask, agent, events, watch } = await other(async ({ emit, toolHooks }) => {
      emit({ type: 'call', id: 'h', tool: 'Task' });
      emit({ type: 'call-ready', id: 'h', input: { description: 'Tidy' }, subagent: 'Tidier' });
      emit({ type: 'call', id: 'c', tool: 'Bash', agent: 'h' });
      emit({ type: 'call-ready', id: 'c', input: { command: 'ls' } });
      await toolHooks!.before({ tool: 'Bash', input: { command: 'ls' } });
      emit({ type: 'step', id: 'c', verb: 'Ran', target: 'ls', agent: 'h' });
      emit({ type: 'step', id: 'h', verb: 'Delegated', target: 'Tidy', output: 'Tidied' });
    });
    await ask('Tidy up');
    const { interrupts } = outcome(events) as { interrupts: Interrupt[] };
    expect(events.filter(e => e.type.startsWith('SUBAGENT'))).toMatchObject([{ type: 'SUBAGENT_STARTED', subagentRunId: 'h' }, { type: 'SUBAGENT_FINISHED', subagentRunId: 'h', outcome: { type: 'suspended' } }]);
    await agent.runAgent({ resume: [{ interruptId: interrupts[0]!.id, status: 'resolved', payload: { approved: true } }] }, watch);
    expect(events.filter(e => e.type.startsWith('SUBAGENT')).slice(2)).toMatchObject([{ type: 'SUBAGENT_STARTED', subagentRunId: 'h' }, { type: 'SUBAGENT_FINISHED', result: 'Tidied' }]);
  });

  it('gives the agent the app’s own tools, and carries on with what the app answers', async () => {
    let heard: unknown;
    const { ask, agent, events, watch } = await other(async ({ emit, tools }) => {
      heard = await useTool(tools.client!, 'set_theme', { theme: 'dark' });
      emit({ type: 'text', text: 'Dark it is.' });
    });
    const tools: Tool[] = [{ name: 'set_theme', description: 'Change the theme', parameters: { type: 'object', properties: { theme: { type: 'string' } } } }];
    await ask('Go dark', { tools });
    const { pendingToolCallIds } = outcome(events);
    const call = agent.messages.flatMap(m => (m.role === 'assistant' ? (m.toolCalls ?? []) : []))[0]!;
    expect(call).toMatchObject({ id: pendingToolCallIds[0], function: { name: 'set_theme', arguments: '{"theme":"dark"}' } });
    agent.addMessage({ id: 'tool-1', role: 'tool', toolCallId: call.id, content: 'Changed to dark' });
    await agent.runAgent({ tools }, watch);
    expect(heard).toEqual({ text: 'Changed to dark', failed: false });
    expect(said(agent.messages)).toEqual(['Dark it is.']);
  });

  it('shares state both ways', async () => {
    let start: unknown;
    const { ask, agent } = await other(async ({ tools, emit }) => {
      start = JSON.parse((await useTool(tools.draft!, 'draft_read', {})).text);
      await useTool(tools.draft!, 'draft_write', { key: 'title', value: 'Soup' });
      emit({ type: 'text', text: 'ok' });
    });
    agent.setState({ servings: 4 });
    await ask('Name it');
    expect(start).toEqual({ servings: 4 });
    expect(agent.state).toEqual({ servings: 4, title: 'Soup' });
  });

  it('says a failure as an error and a stop as a cancel, and tells a returning reader everything', async () => {
    let fail = true;
    const { ask, events, read, post, sessions, session } = await other(async ({ emit, signal }) => {
      if (fail) throw new Error('No such file');
      emit({ type: 'delta', text: 'Half ' });
      await new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
    });
    await ask('Break').catch(() => {});
    expect(events.at(-1)).toMatchObject({ type: 'RUN_ERROR', message: 'No such file' });
    fail = false;
    const second = ask('Wait');
    await until(async () => sessions.partial((await session()).id));
    const back = read('/connect', { threadId: 't1' });
    await new Promise(r => setTimeout(r, 100));
    expect(await (await post('/stop', { threadId: 't1' })).json()).toEqual({ stopped: true });
    await second;
    expect(outcome(events)).toEqual({ type: 'cancelled' });
    const replayed = await back;
    const snapshot = replayed.find(e => e.type === 'MESSAGES_SNAPSHOT') as { messages: Message[] };
    expect(snapshot.messages.map(m => m.content)).toEqual(['Break', 'Wait']);
    expect(replayed.filter(e => e.type === 'TEXT_MESSAGE_CONTENT').map(e => (e as { delta: string }).delta).join('')).toBe('Half ');
    expect(await read('/connect', { threadId: 'never' })).toMatchObject([{ type: 'RUN_STARTED' }, { type: 'MESSAGES_SNAPSHOT', messages: [] }, { type: 'RUN_FINISHED' }]);
  });

  it('turns away a wrong key and a malformed run, and keeps to what the app may do', async () => {
    const tried: unknown[] = [];
    const { url, post, ask, agent, call, app, sessions } = await other(async ({ session: s, toolHooks }) => {
      tried.push([s.mode, await toolHooks!.before({ tool: 'Bash', input: { command: 'touch x' } })]);
    }, { readOnly: true, answers: false });
    expect((await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer nope' }, body: '{}' })).status).toBe(401);
    expect((await post('', { threadId: 't' })).status).toBe(422);
    const caps = await (await post('/capabilities', {})).json();
    expect(caps).toMatchObject({ identity: { name: 'Shop' }, humanInTheLoop: { interrupts: false }, execution: { codeExecution: false } });
    await ask('Look');
    expect(tried).toEqual([['app-ask', expect.not.objectContaining({ refused: expect.anything() })]]);
    // It may not answer for you: the run waits until you do, here.
    await call('POST', `/ag-ui/${app.id}`, { readOnly: false });
    agent.threadId = 't2';
    agent.setMessages([]);
    const run = ask('Change');
    const waiting = await until(async () => (await call('GET', '/ask-first')).waiting[0]);
    await call('POST', `/ask-first/asks/${waiting.id}`, { answer: 'allow' });
    await run;
    expect(tried).toHaveLength(2);
    await call('DELETE', `/ag-ui/${app.id}`);
    expect((await post('/capabilities', {})).status).toBe(401);
    expect(sessions.list()).toHaveLength(2);
  });
});
