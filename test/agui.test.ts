import { serve } from '@hono/node-server';
import type { AGUIEvent } from '@ag-ui/core';
import { EventSchemas } from '@ag-ui/core/schemas';
import type { Session } from '@goalkeeper/sdk';
import { describe, expect, it } from 'vitest';
import { createApp } from '../packages/server/src/app.ts';
import { toMessages } from '../integrations/sessions/agui.ts';
import { emptyFeed, partOf, read } from '../integrations/sessions/feed.ts';
import { gitRepo, product, until } from './helpers.ts';

/** Reads the app's own stream over HTTP until `done` says so. */
async function listen(kernel: Parameters<typeof createApp>[0], path: string, done: (events: AGUIEvent[]) => boolean) {
  const server = serve({ fetch: createApp(kernel, 'tok').fetch, port: 0, hostname: '127.0.0.1' });
  await new Promise(r => server.once('listening', r));
  const { port } = server.address() as { port: number };
  const abort = new AbortController();
  const events: AGUIEvent[] = [];
  const response = await fetch(`http://127.0.0.1:${port}/api${path}`, { headers: { 'x-goalkeeper-token': 'tok' }, signal: abort.signal });
  expect(response.headers.get('content-type')).toBe('text/event-stream');
  let rest = '';
  const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
  for (;;) {
    const { done: ended, value } = await reader.read();
    if (ended) break;
    const parts = (rest + value).split('\n\n');
    rest = parts.pop()!;
    for (const part of parts) if (part.startsWith('data: ')) events.push(JSON.parse(part.slice(6)));
    if (done(events)) break;
  }
  abort.abort();
  server.close();
  return events;
}
const over = (events: AGUIEvent[]) => events.some(e => e.type === 'CUSTOM' && e.name === 'goalkeeper.session' && ['complete', 'failed'].includes(e.value.status));

describe('a session as AG-UI events', () => {
  it('streams every part of a turn, and what a page builds from it is the record', async () => {
    let go!: () => void;
    const started = new Promise<void>(r => (go = r));
    const { kernel, call } = await product(async ({ emit }) => {
      emit({ type: 'thinking', text: 'Hm, ' });
      await started;
      emit({ type: 'thinking', text: 'yes.' });
      emit({ type: 'thought', text: 'Hm, yes.' });
      emit({ type: 'delta', text: 'On ' });
      emit({ type: 'delta', text: 'it.' });
      emit({ type: 'text', text: 'On it.' });
      emit({ type: 'call', id: 'h', tool: 'Task' });
      emit({ type: 'call-ready', id: 'h', input: { description: 'Look' }, subagent: 'Explore' });
      emit({ type: 'call', id: 'c', tool: 'Bash', agent: 'h' });
      emit({ type: 'call-args', id: 'c', text: '{"command":' });
      emit({ type: 'call-args', id: 'c', text: '"ls"}' });
      emit({ type: 'call-ready', id: 'c', input: { command: 'ls' } });
      emit({ type: 'call-output', id: 'c', text: 'a.ts\n' });
      await new Promise(r => setTimeout(r, 80));
      emit({ type: 'step', id: 'c', verb: 'Ran', target: 'ls', output: 'a.ts' });
      emit({ type: 'step', id: 'h', verb: 'Delegated', target: 'Look', output: 'One file.' });
      emit({ type: 'step', verb: 'Planned', target: '0 of 1 done', output: '→ Fix' });
      emit({ type: 'step', verb: 'Planned', target: '1 of 1 done', output: '✓ Fix' });
      return { inputTokens: 5, outputTokens: 7 };
    });
    const { id: repoId } = await call('POST', '/repos', { path: gitRepo() });
    const { id } = await call<Session>('POST', '/sessions', { prompt: 'go', repoId });
    await until(async () => (await call('GET', `/sessions/${id}`)).live[0]?.kind === 'thought');
    // Someone who arrives partway is caught up first.
    const listening = listen(kernel, `/sessions/${id}/stream?from=0`, over);
    setTimeout(go, 200);
    const events = await listening;
    for (const e of events) expect(EventSchemas.safeParse(e).success, JSON.stringify(e)).toBe(true);
    const types = events.map(e => e.type);
    for (const type of ['TEXT_MESSAGE_CONTENT', 'REASONING_MESSAGE_CONTENT', 'TOOL_CALL_ARGS', 'TOOL_CALL_RESULT', 'SUBAGENT_STARTED', 'SUBAGENT_FINISHED', 'ACTIVITY_SNAPSHOT', 'ACTIVITY_DELTA']) expect(types).toContain(type);
    expect(events.find(e => e.type === 'TOOL_CALL_START' && e.toolCallId === 'c')).toMatchObject({ subagentRunId: 'h' });
    expect(events.filter(e => e.type === 'TOOL_CALL_ARGS' && e.toolCallId === 'c').map(e => (e as { delta: string }).delta).join('')).toBe('{"command":"ls"}');
    const feed = events.reduce(read, emptyFeed([]));
    const record = await call('GET', `/sessions/${id}`);
    expect(feed).toMatchObject({ live: [], session: { status: 'complete' } });
    expect(feed.events).toEqual(record.events);
    expect(record.events.find((e: any) => e.id === 'c')).toMatchObject({ agent: 'h', call: { tool: 'Bash', input: '{"command":"ls"}', ms: expect.any(Number) } });
    expect(record.events.at(-1)).toMatchObject({ type: 'turn', usage: { inputTokens: 5 } });
    const messages = toMessages(record.events);
    expect(messages.map(m => m.role)).toEqual(['user', 'reasoning', 'assistant', 'assistant', 'tool', 'assistant', 'tool', 'assistant', 'tool', 'assistant', 'tool', 'activity']);
    await kernel.stop();
  });

  it('never streams a secret, even one that arrives in pieces', async () => {
    const { kernel, call } = await product(async ({ emit }) => {
      for (const text of ['The key ', 'is hun', 'ter2hun', 'ter2 ok']) {
        emit({ type: 'delta', text });
        await new Promise(r => setTimeout(r, 60));
      }
      emit({ type: 'text', text: 'The key is hunter2hunter2 ok' });
    });
    await call('POST', '/secrets', { name: 'KEY', value: 'hunter2hunter2', hosts: 'example.com' });
    const { id: repoId } = await call('POST', '/repos', { path: gitRepo() });
    const { id } = await call<Session>('POST', '/sessions', { prompt: 'go', repoId });
    const events = await listen(kernel, `/sessions/${id}/stream`, over);
    expect(JSON.stringify(events)).not.toMatch(/hun|ter2/);
    expect(events.flatMap(e => (e.type === 'TEXT_MESSAGE_CONTENT' && e.messageId !== 'e0' ? [e.delta] : [])).join('')).toBe('The key is [KEY] ok');
    await kernel.stop();
  });

  it('keeps what was written when you stop it partway', async () => {
    const { kernel, call } = await product(({ emit, signal }) => {
      emit({ type: 'delta', text: 'Half an ans' });
      return new Promise<void>((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
    });
    const { id: repoId } = await call('POST', '/repos', { path: gitRepo() });
    const { id } = await call<Session>('POST', '/sessions', { prompt: 'go', repoId });
    await until(async () => (await call('GET', `/sessions/${id}`)).partial);
    await call('POST', `/sessions/${id}/stop`);
    const done = await until(async () => {
      const s = await call('GET', `/sessions/${id}`);
      return s.status === 'failed' && s;
    });
    expect(done.events.slice(-2)).toMatchObject([{ type: 'text', text: 'Half an ans' }, { type: 'error', text: 'Stopped' }]);
    await kernel.stop();
  });

  it('reads an argument out of JSON that has not finished arriving', () => {
    expect(partOf('{"file_path":"src/a.ts","content":"one\\ntw', 'content')).toBe('one\ntw');
    expect(partOf('{"content":"caf\\u00', 'content')).toBe('caf');
    expect(partOf('{"file', 'content')).toBeUndefined();
  });
});
