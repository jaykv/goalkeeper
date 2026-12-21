/** A session run by an AG-UI agent somewhere else: what the protocol says it may send, and what it may do here. */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SessionEvent } from '@goalkeeper/sdk';
import { afterEach, describe, expect, it } from 'vitest';
import type { Sessions } from '../integrations/sessions/api.ts';
import { aguiAgent, toolCall, words } from './agui-agent.ts';
import { gitRepo, product, until } from './helpers.ts';

const closing: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0)) await close();
});

async function remote(script: Parameters<typeof aguiAgent>[0], settings: object = {}) {
  const there = await aguiAgent(script);
  const p = await product(() => {}, { remote: true });
  closing.push(there.close, () => p.kernel.stop());
  for (const id of ['questions', 'shared-state', 'generative-ui', 'runner-ag-ui']) await p.kernel.setEnabled(id, true);
  const agent = await p.call('POST', '/ag-ui-agents', { name: 'Away', url: there.url, token: 'shh', files: true, ...settings });
  const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
  const sessions = (p.kernel as any).services.get('sessions') as Sessions;
  const start = async (prompt: string) => {
    const { id } = await p.call('POST', '/sessions', { prompt, repoId, runner: 'ag-ui', model: agent.id });
    return id as string;
  };
  const steps = (id: string) => sessions.events(id).filter((e): e is Extract<SessionEvent, { type: 'step' }> => e.type === 'step' && e.verb !== 'Set up');
  return { ...p, there, agent, sessions, start, steps };
}
const said = (events: SessionEvent[]) => events.flatMap(e => (e.type === 'text' ? [e.text] : []));

describe('a session on an AG-UI agent', () => {
  it('shows its words, reasoning, calls, helpers, plan and usage, and keeps the conversation for next time', async () => {
    const { there, start, sessions, steps, call, agent } = await remote((input, say, run) => {
      if (run === 2) return words('m9', 'Still here.').forEach(say);
      say({ type: 'REASONING_START', messageId: 'r' });
      say({ type: 'REASONING_MESSAGE_START', messageId: 'r', role: 'reasoning' });
      say({ type: 'REASONING_MESSAGE_CONTENT', messageId: 'r', delta: 'Rain likely.' });
      say({ type: 'REASONING_MESSAGE_END', messageId: 'r' });
      say({ type: 'REASONING_END', messageId: 'r' });
      say({ type: 'REASONING_ENCRYPTED_VALUE', subtype: 'message', entityId: 'r', encryptedValue: 'only-it-can-read' });
      // Pieces without a start or an end, as many agents send them.
      say({ type: 'TEXT_MESSAGE_CHUNK', messageId: 'm1', role: 'assistant', delta: 'Let me ' });
      say({ type: 'TEXT_MESSAGE_CHUNK', messageId: 'm1', delta: 'look.' });
      toolCall('w', 'get_weather', { city: 'Oslo' }).forEach(say);
      say({ type: 'TOOL_CALL_RESULT', messageId: 'w1', toolCallId: 'w', content: '4 degrees' });
      say({ type: 'SUBAGENT_STARTED', subagentRunId: 's', name: 'packer', description: 'Pack a bag' });
      words('m2', 'A coat.', { subagentRunId: 's' }).forEach(say);
      say({ type: 'SUBAGENT_FINISHED', subagentRunId: 's', result: 'Coat packed', outcome: { type: 'success' } });
      say({ type: 'ACTIVITY_SNAPSHOT', messageId: 'p', activityType: 'PLAN', content: { steps: [{ title: 'Pack', status: 'completed' }, { title: 'Go', status: 'pending' }] } });
      say({ type: 'ACTIVITY_DELTA', messageId: 'p', activityType: 'PLAN', patch: [{ op: 'replace', path: '/steps/1/status', value: 'in_progress' }] });
      say({ type: 'RUN_FINISHED', outcome: { type: 'success' }, usage: [{ inputTokens: 10, outputTokens: 2 }] });
    });
    // Adding it does not make it what everything else runs on.
    expect((await call('GET', '/runners')).map((r: { id: string }) => r.id)).toEqual(['scripted', 'ag-ui']);
    const id = await start('Pack for Oslo');
    expect((await sessions.settled(id)).status).toBe('complete');
    const events = sessions.events(id);
    expect(said(events)).toEqual(['Let me look.', 'A coat.']);
    expect(events).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'thought', text: 'Rain likely.' }), expect.objectContaining({ type: 'text', text: 'A coat.', agent: 'helper-s' }), expect.objectContaining({ type: 'turn', usage: expect.objectContaining({ inputTokens: 10, outputTokens: 2 }) })]));
    expect(steps(id)).toMatchObject([
      { verb: 'get_weather', target: 'Oslo', output: '4 degrees' },
      { verb: 'Delegated', target: 'Pack a bag', output: 'Coat packed', call: { subagent: 'packer' } },
      { verb: 'Planned', target: '1 of 2 done', output: '✓ Pack\n○ Go' },
      { verb: 'Planned', output: '✓ Pack\n→ Go' },
    ]);
    expect(there.keys[0]).toBe('Bearer shh');
    expect(there.inputs[0]!.context[0]!.description).toBe('How to work here');
    sessions.follow(id, 'And?');
    await sessions.settled(id);
    expect(JSON.stringify(there.inputs[1]!.messages)).toContain('only-it-can-read');
    expect(there.inputs[1]!.messages.map(m => m.role)).toEqual(expect.arrayContaining(['user', 'assistant', 'tool', 'reasoning']));
    expect(there.inputs[1]!.messages.at(-1)).toMatchObject({ role: 'user', content: 'And?' });
    // The token stays on the server, and does not follow the agent to another address.
    expect(await call('GET', '/ag-ui-agents')).toEqual([expect.not.objectContaining({ token: expect.anything() })]);
    expect(await call('POST', `/ag-ui-agents/${agent.id}`, { url: 'https://elsewhere.test/run' })).toMatchObject({ hasToken: false });
    await expect(call('POST', '/ag-ui-agents', { name: 'x', url: 'http://plain.test' })).rejects.toThrow('https');
  });

  it('lets it work on the session’s files through tools that run here, and nowhere else', async () => {
    const { there, start, sessions, steps } = await remote((input, say, run) => {
      if (run === 1) {
        toolCall('a', 'write_file', { path: 'hello.txt', content: 'hi\n' }).forEach(say);
        toolCall('b', 'execute_command', { command: 'cat hello.txt; echo done' }).forEach(say);
        return say({ type: 'RUN_FINISHED', outcome: { type: 'success', pendingToolCallIds: ['a', 'b'] } });
      }
      if (run === 2) toolCall('c', 'read_file', { path: '../../../../etc/passwd' }).forEach(say);
      if (run === 3) toolCall('d', 'launch_rocket', {}).forEach(say);
      if (run === 4) words('m', 'Wrote it.').forEach(say);
    });
    const id = await start('Say hi in a file');
    const session = await sessions.settled(id);
    expect(there.inputs[0]!.tools.map(t => t.name)).toEqual(expect.arrayContaining(['read_file', 'write_file', 'edit_file', 'execute_command']));
    expect(readFileSync(join(session.workdir, 'hello.txt'), 'utf8')).toBe('hi\n');
    expect(steps(id)).toMatchObject([
      { verb: 'Wrote', target: 'hello.txt' },
      { verb: 'Ran', output: expect.stringContaining('done') },
      { verb: 'Read', call: { failed: true } },
      { verb: 'launch_rocket', output: 'There is no tool "launch_rocket" here' },
    ]);
    expect(there.inputs[1]!.messages.filter(m => m.role === 'tool')).toMatchObject([{ role: 'tool', toolCallId: 'a' }, { role: 'tool', toolCallId: 'b' }]);
    expect(said(sessions.events(id))).toEqual(['Wrote it.']);
  });

  it('gets no file tools unless you say so', async () => {
    const { there, start, sessions } = await remote((_, say) => words('m', 'ok').forEach(say), { files: false });
    const { workdir } = await sessions.settled(await start('Hi'));
    expect(there.inputs[0]!.tools.map(t => t.name)).not.toContain('read_file');
    expect(existsSync(workdir)).toBe(true);
  });

  it('puts its interrupts to the person and resumes with their answer, in the old way of asking too', async () => {
    const { there, start, sessions, call } = await remote((input, say, run) => {
      if (run === 1) return say({ type: 'RUN_FINISHED', outcome: { type: 'interrupt', interrupts: [{ id: 'i', reason: 'input_required', message: 'Which size?', responseSchema: { type: 'object', properties: { size: { type: 'string', enum: ['S', 'M'] } }, required: ['size'] } }] } });
      if (run === 2) return say({ type: 'CUSTOM', name: 'on_interrupt', value: 'Gift wrap?' });
      words('m', 'Ordered.').forEach(say);
    });
    const id = await start('Order a shirt');
    const next = async () => (await until(async () => (await call('GET', `/questions/sessions/${id}`))[0])) as { id: string; title: string; fields: { id: string }[] };
    const first = await next();
    expect(first).toMatchObject({ title: 'Which size?', fields: [{ id: 'size', kind: 'choice', options: ['S', 'M'] }] });
    await call('POST', `/questions/${first.id}`, { answers: { size: 'M' } });
    const second = await until(async () => { const q = await next(); return q.id !== first.id && q; });
    await call('POST', `/questions/${second.id}`, { answers: { answer: 'Yes please' } });
    await sessions.settled(id);
    expect(there.inputs[1]!.resume).toEqual([{ interruptId: 'i', status: 'resolved', payload: { size: 'M' } }]);
    expect(there.inputs[2]!.forwardedProps).toEqual({ command: { resume: 'Yes please' } });
    expect(said(sessions.events(id))).toEqual(['Ordered.']);
  });

  it('shares its state, draws its screens, and hears what is pressed in them', async () => {
    const surface = (components: object[]) => ({ a2ui_operations: [{ version: 'v0.9', createSurface: { surfaceId: 'trip', catalogId: 'x' } }, { version: 'v0.9', updateComponents: { surfaceId: 'trip', components } }, { version: 'v0.9', updateDataModel: { surfaceId: 'trip', value: { days: 2 } } }] });
    const { there, start, sessions, call, steps } = await remote((_, say, run) => {
      if (run === 2) return words('m', 'Booked.').forEach(say);
      say({ type: 'STATE_SNAPSHOT', snapshot: { title: 'Trip' } });
      say({ type: 'STATE_DELTA', delta: [{ op: 'add', path: '/city', value: 'Oslo' }] });
      say({ type: 'ACTIVITY_SNAPSHOT', messageId: 'bad', activityType: 'a2ui-surface', content: surface([{ id: 'root', component: 'Iframe' }]) });
      say({ type: 'ACTIVITY_SNAPSHOT', messageId: 's', activityType: 'a2ui-surface', content: surface([{ id: 'root', component: 'Button', child: 't', action: { event: { name: 'book', context: { days: { path: '/days' } } } } }, { id: 't', component: 'Text', text: 'Book' }]) });
      say({ type: 'ACTIVITY_SNAPSHOT', messageId: 'z', activityType: 'horoscope', content: { sign: 'Leo' } });
    });
    const id = await start('Plan a trip');
    await sessions.settled(id);
    expect(await call('GET', `/shared-state/${id}`)).toEqual({ title: 'Trip', city: 'Oslo' });
    expect(await call('GET', `/sessions/${id}/surfaces`)).toMatchObject([{ id: 'trip', data: { days: 2 } }]);
    expect(steps(id)).toMatchObject([{ verb: 'Showed', output: expect.stringContaining('no component "Iframe"') }, { verb: 'Showed', target: 'horoscope' }]);
    await call('POST', `/sessions/${id}/surfaces/trip`, { component: 'root', name: 'book', context: { days: 3 }, data: { days: 3 } });
    await sessions.settled(id);
    expect(there.inputs[1]!.messages.at(-1)!.content).toMatch(/^A2UI user action:\n[^]*"days": 3/);
    expect(there.inputs[1]!.state).toEqual({ title: 'Trip', city: 'Oslo' });
  });

  it('ends with its error, and stops it when you do', async () => {
    let gone = false;
    const { start, sessions } = await remote(async (_, say, run) => {
      if (run === 1) return say({ type: 'RUN_ERROR', message: 'Out of credit' });
      say(words('m', 'Half')[0]!);
      say(words('m', 'Half')[1]!);
      await new Promise(r => setTimeout(r, 1500));
      gone = true;
    });
    const id = await start('Go');
    expect(await sessions.settled(id)).toMatchObject({ status: 'failed' });
    expect(sessions.events(id).findLast(e => e.type === 'error')).toMatchObject({ text: 'Out of credit' });
    sessions.follow(id, 'Again');
    await until(async () => sessions.partial(id));
    sessions.stop(id);
    await sessions.settled(id);
    expect(gone).toBe(false);
    expect(said(sessions.events(id))).toEqual(['Half']);
  });

  it('shows shared state while the tool that will change it is still being written', async () => {
    let go = () => {};
    const half = new Promise<void>(r => (go = r));
    const { start, sessions, call } = await remote(async (input, say) => {
      if (input.messages.at(-1)!.role === 'tool') return;
      say({ type: 'CUSTOM', name: 'PredictState', value: [{ state_key: 'Letter', tool: 'write_letter', tool_argument: 'text' }] });
      say({ type: 'TOOL_CALL_START', toolCallId: 'w', toolCallName: 'write_letter' });
      say({ type: 'TOOL_CALL_ARGS', toolCallId: 'w', delta: '{"text":"Dear all' });
      await half;
      say({ type: 'TOOL_CALL_ARGS', toolCallId: 'w', delta: ', hello"}' });
      say({ type: 'TOOL_CALL_END', toolCallId: 'w' });
      say({ type: 'TOOL_CALL_RESULT', messageId: 'w1', toolCallId: 'w', content: 'ok' });
      say({ type: 'STATE_SNAPSHOT', snapshot: { Letter: 'Dear all, hello' } });
    });
    const id = await start('Write');
    await until(async () => (await call('GET', `/shared-state/${id}`)).Letter === 'Dear all');
    go();
    await sessions.settled(id);
    expect(await call('GET', `/shared-state/${id}`)).toEqual({ Letter: 'Dear all, hello' });
  });

  it('shows work left running, what it remembers, a helper that stops to ask, and anything it does not know once', async () => {
    const { start, sessions, steps, call } = await remote((input, say, run) => {
      const activity = (id: string, activityType: string, content: object) => say({ type: 'ACTIVITY_SNAPSHOT', messageId: id, activityType, content, replace: true });
      if (run === 1) {
        activity('b', 'mastra-background-task', { taskId: 'b', toolName: 'research', status: 'running', args: { topic: 'Tides' } });
        activity('b', 'mastra-background-task', { taskId: 'b', toolName: 'research', status: 'running', args: { topic: 'Tides' }, elapsedMs: 10 });
        activity('b', 'mastra-background-task', { taskId: 'b', toolName: 'research', status: 'completed', args: { topic: 'Tides' }, result: 'High at noon' });
        activity('o', 'mastra-observational-memory', { phase: 'observation', status: 'completed', observations: 'Likes boats' });
        for (const n of [1, 2, 3]) activity('u', 'weather-map', { n });
        say({ type: 'SUBAGENT_STARTED', subagentRunId: 's', name: 'booker', description: 'Book a boat' });
        say({ type: 'SUBAGENT_FINISHED', subagentRunId: 's', outcome: { type: 'suspended', interruptIds: ['i'] } });
        return say({ type: 'RUN_FINISHED', outcome: { type: 'interrupt', interrupts: [{ id: 'i', reason: 'confirmation', message: 'Book it?' }] } });
      }
      say({ type: 'SUBAGENT_STARTED', subagentRunId: 's', name: 'booker', description: 'Book a boat' });
      say({ type: 'SUBAGENT_FINISHED', subagentRunId: 's', result: 'Booked', outcome: { type: 'success' } });
    });
    const id = await start('Boats');
    const [question] = await until(async () => {
      const open = await call('GET', `/questions/sessions/${id}`);
      return open.length > 0 && open;
    });
    await call('POST', `/questions/${question.id}`, { answers: { answer: 'Yes' } });
    await sessions.settled(id);
    expect(steps(id).map(s => `${s.verb} ${s.target}`)).toEqual(['Left running research: Tides in the background', 'Finished research: Tides in the background', 'Remembered the conversation so far', 'Asked Book it?', 'Delegated Book a boat', 'Showed weather-map']);
    expect(steps(id).at(-1)!.output).toContain('3');
  });
});
