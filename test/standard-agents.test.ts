import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { listAgents, runStandardAgent, runtimeFrom, type Connect } from '../integrations/runner-standard-agents/server.ts';
import type { RunnerEvent, RunRequest } from '../integrations/sessions/api.ts';

/** A runtime that speaks just enough of the Thread Client API, and plays a run on the stream. */
function fakeRuntime() {
  const seen: { method: string; path: string; body: any; auth?: string }[] = [];
  let onFrame: ((frame: any) => void) | undefined;
  const threads = new Set(['old-thread']);
  const play = (frames: any[]) => setTimeout(() => frames.forEach(f => onFrame?.(f)), 5);
  let script: any[] = [];
  const server: Server = createServer((req, res) => {
    let raw = '';
    req.on('data', c => (raw += c));
    req.on('end', () => {
      const path = req.url!.replace(/^\/api/, '');
      const body = raw ? JSON.parse(raw) : undefined;
      seen.push({ method: req.method!, path, body, auth: req.headers.authorization });
      const json = (status: number, value: unknown) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
      if (req.headers.authorization !== 'Bearer secret') return json(401, { error: { code: 'auth', message: 'no' } });
      if (path === '/agents?primary=true') return json(200, { agents: [{ id: 'triage', name: 'triage', title: 'Issue triage', primary: true }] });
      if (req.method === 'POST' && path === '/threads') return threads.add('t1'), json(200, { threadId: 't1', agent_id: body.agent_id });
      const thread = path.match(/^\/threads\/([^/]+)/)?.[1];
      if (thread && !threads.has(thread)) return json(404, { error: { code: 'missing', message: 'no thread' } });
      if (req.method === 'POST' && path === '/auth/websocket-ticket') return json(200, { ticket: 'tk', expires_in: 30 });
      if (req.method === 'POST' && path.endsWith('/messages')) return play(script), json(202, { status: 'queued', messageId: 'm0' });
      if (req.method === 'POST' && path.endsWith('/stop')) return json(200, { status: 'stopped' });
      if (req.method === 'GET' && thread) return json(200, { thread: { id: thread }, agent: null, status: { state: 'idle', since: 0 } });
      json(404, { error: { code: 'route', message: path } });
    });
  });
  const connect: Connect = async (url, frame) => {
    seen.push({ method: 'WS', path: url, body: undefined });
    onFrame = frame;
    frame({ type: 'thread_status', status: { state: 'idle', since: 0 } });
    return { close: () => (onFrame = undefined) };
  };
  return {
    seen,
    connect,
    setScript: (frames: any[]) => (script = frames),
    start: () => new Promise<string>(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://localhost:${(server.address() as AddressInfo).port}/api`))),
    stop: () => server.close(),
  };
}

function request(over: Partial<RunRequest> = {}, session: object = {}) {
  const events: RunnerEvent[] = [];
  const run: RunRequest = {
    session: { id: 's1', model: 'triage', ...session } as any,
    prompt: 'Triage issue 42',
    files: [], instructions: 'You work for Jay.',
    history: [],
    readOnly: false,
    network: { allowedHosts: [], localServer: false },
    tools: {},
    env: { SECRET_THING: 'never sent' },
    signal: new AbortController().signal,
    emit: event => void events.push(event),
    ...over,
  };
  return { run, events };
}

const run = (state: string, reason: string | null = null) => ({ type: 'thread_status', status: { state, since: 1, reason } });
const message = (data: object) => ({ type: 'message_data', message_id: (data as any).id, depth: 0, data });

describe('the Standard Agents runner', () => {
  let runtime: ReturnType<typeof fakeRuntime>;
  afterEach(() => runtime?.stop());

  it('lists the primary agents to pick from', async () => {
    runtime = fakeRuntime();
    const rt = runtimeFrom(await runtime.start(), 'secret');
    expect(await listAgents(rt)).toEqual([{ id: 'triage', label: 'Issue triage' }]);
  });

  it('runs a turn on a new thread and relays its text and tool calls', async () => {
    runtime = fakeRuntime();
    const rt = runtimeFrom(await runtime.start(), 'secret');
    runtime.setScript([
      run('running'),
      message({ id: 'a1', role: 'assistant', status: 'pending', content: '' }),
      { type: 'message_chunk', message_id: 'a2', depth: 0, chunk: 'Look' },
      { type: 'event', eventType: 'tool_call_started', data: { id: 'c1', name: 'label_issue', progress: 'Labelling issue 42' }, timestamp: 1 },
      message({ id: 'a1', role: 'assistant', status: 'completed', content: '', tool_calls: JSON.stringify([{ id: 'c1', type: 'function', function: { name: 'label_issue', arguments: '{"label":"bug"}' } }]) }),
      message({ id: 'r1', role: 'tool', status: 'completed', tool_call_id: 'c1', tool_status: 'success', content: 'Labelled' }),
      { type: 'message_data', message_id: 'deep', depth: 1, data: { id: 'deep', role: 'assistant', status: 'completed', content: 'a child said this' } },
      message({ id: 'a2', role: 'assistant', status: 'completed', content: 'Issue 42 is a bug.' }),
      message({ id: 'a2', role: 'assistant', status: 'completed', content: 'Issue 42 is a bug.' }),
      run('idle', 'stop_on_response'),
    ]);
    const { run: req, events } = request();
    const result = await runStandardAgent(rt, req, runtime.connect);

    expect(result).toEqual({ resumeId: 't1' });
    expect(runtime.seen.every(s => s.method === 'WS' || s.auth === 'Bearer secret')).toBe(true);
    expect(runtime.seen.find(s => s.path === '/threads' && s.method === 'POST')?.body).toEqual({ agent_id: 'triage', tags: ['goalkeeper'] });
    expect(runtime.seen.find(s => s.method === 'WS')?.path).toMatch(/^ws:\/\/localhost:\d+\/api\/threads\/t1\/stream\?ticket=tk$/);
    const sent = runtime.seen.find(s => s.path === '/threads/t1/messages')!.body;
    expect(sent.role).toBe('user');
    expect(sent.content).toContain('You work for Jay.');
    expect(sent.content).toContain('Triage issue 42');
    expect(JSON.stringify(sent)).not.toContain('never sent');
    expect(events.filter(e => e.type === 'step').map(e => [(e as any).verb, (e as any).target])).toEqual([
      ['Started', 'a Standard Agents thread (t1)'],
      ['label_issue', 'bug'],
    ]);
    expect(events.filter(e => e.type === 'text')).toEqual([{ type: 'text', text: 'Issue 42 is a bug.' }]);
    expect(events).toContainEqual({ type: 'delta', text: 'Look' });
    expect(events).toContainEqual({ type: 'progress', label: 'Labelling issue 42' });
  });

  it('continues the same thread on the next turn, without resending instructions', async () => {
    runtime = fakeRuntime();
    const rt = runtimeFrom(await runtime.start(), 'secret');
    runtime.setScript([run('running'), message({ id: 'a1', role: 'assistant', status: 'completed', content: 'Done' }), run('idle', 'awaiting_human')]);
    const { run: req } = request({}, { resumeId: 'old-thread' });
    expect(await runStandardAgent(rt, req, runtime.connect)).toEqual({ resumeId: 'old-thread' });
    expect(runtime.seen.some(s => s.path === '/threads' && s.method === 'POST')).toBe(false);
    expect(runtime.seen.find(s => s.path === '/threads/old-thread/messages')!.body.content).toBe('Triage issue 42');
  });

  it('starts a new thread when the old one is gone', async () => {
    runtime = fakeRuntime();
    const rt = runtimeFrom(await runtime.start(), 'secret');
    runtime.setScript([run('running'), run('idle')]);
    const { run: req } = request({}, { resumeId: 'deleted' });
    expect(await runStandardAgent(rt, req, runtime.connect)).toEqual({ resumeId: 't1' });
  });

  it('fails the turn when the run fails', async () => {
    runtime = fakeRuntime();
    const rt = runtimeFrom(await runtime.start(), 'secret');
    runtime.setScript([run('running'), run('failed', 'step_error')]);
    await expect(runStandardAgent(rt, request().run, runtime.connect)).rejects.toThrow('The agent stopped: step_error');
  });

  it('stops the remote run when the session is stopped', async () => {
    runtime = fakeRuntime();
    const rt = runtimeFrom(await runtime.start(), 'secret');
    runtime.setScript([run('running')]);
    const controller = new AbortController();
    const turn = runStandardAgent(rt, request({ signal: controller.signal }).run, runtime.connect);
    await new Promise(r => setTimeout(r, 50));
    controller.abort();
    await expect(turn).rejects.toThrow('Stopped');
    await new Promise(r => setTimeout(r, 20));
    expect(runtime.seen.some(s => s.path === '/threads/t1/stop')).toBe(true);
  });

  it('only sends its token over https, or to this machine', () => {
    expect(() => runtimeFrom('http://agents.example.com/api', 'x')).toThrow(/https/);
    expect(runtimeFrom('https://agents.example.com/api/', 'x').url).toBe('https://agents.example.com/api');
    expect(() => runtimeFrom(undefined, 'x')).toThrow();
  });
});
