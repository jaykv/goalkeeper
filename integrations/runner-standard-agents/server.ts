/**
 * A Standard Agents runtime (https://standardagentspec.org) as a runner, through the spec's Thread
 * Client API: list agents, make a thread, send the turn, follow the thread's stream until the run
 * settles. The agent runs on that runtime, away from the session's copy of the repository, with its
 * own tools: we see what it reports and cannot refuse a call before it happens.
 */
import type { ServerSetup } from '@goalkeeper/sdk/server';
import { SessionsService, transcript, type AgentRunner, type RunRequest } from '../sessions/api.ts';

interface Runtime {
  /** The runtime's prefix, such as https://agents.example.com/api. */
  url: string;
  token: string;
}

/** Opens a thread stream and hands each frame on; resolves once connected. */
export type Connect = (url: string, onFrame: (frame: any) => void, onClose: () => void) => Promise<{ close(): void }>;

/** Only https, or plain http to this machine: the token goes with every request. */
export function runtimeFrom(url: string | undefined, token: string | undefined): Runtime {
  if (!url || !token) throw new Error('Set the runtime address and token');
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`"${url}" is not an address`);
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && local)) throw new Error('Use an https address (plain http only to this machine)');
  return { url: url.replace(/\/+$/, ''), token };
}

async function call<T>(rt: Runtime, method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${rt.url}${path}`, {
    method,
    headers: { Authorization: `Bearer ${rt.token}`, ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    // A redirect would carry the token somewhere else.
    redirect: 'error',
  });
  const text = await response.text();
  if (!response.ok) {
    let message = text.slice(0, 300);
    try {
      message = JSON.parse(text)?.error?.message ?? message;
    } catch {}
    throw Object.assign(new Error(`The runtime answered ${response.status}: ${message}`), { status: response.status });
  }
  return text ? JSON.parse(text) : (undefined as T);
}

/** The agents a person would pick from: primary ones only. */
export async function listAgents(rt: Runtime): Promise<{ id: string; label: string }[]> {
  const { agents } = await call<{ agents: { id: string; title?: string; name: string; description?: string | null }[] }>(rt, 'GET', '/agents?primary=true');
  return agents.map(a => ({ id: a.id, label: a.title || a.name }));
}

const websocket: Connect = (url, onFrame, onClose) =>
  new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    socket.addEventListener('open', () => resolve({ close: () => socket.close() }), { once: true });
    socket.addEventListener('error', () => reject(new Error('Could not open the thread stream')), { once: true });
    socket.addEventListener('message', event => {
      if (typeof event.data !== 'string' || event.data === 'stream_pong') return;
      try {
        onFrame(JSON.parse(event.data));
      } catch {}
    });
    socket.addEventListener('close', onClose);
  });

/** A tool call's arguments in a few words, for the step's target. */
const brief = (args: string | undefined) => {
  if (!args) return '';
  try {
    const parsed = JSON.parse(args);
    const first = Object.values(parsed ?? {}).find(v => typeof v === 'string') as string | undefined;
    return (first ?? args).slice(0, 120);
  } catch {
    return args.slice(0, 120);
  }
};

export async function runStandardAgent(rt: Runtime, request: RunRequest, connect: Connect = websocket): Promise<{ resumeId: string }> {
  const { session, emit, signal } = request;
  const agent = session.model;
  if (!agent) throw new Error('Choose which Standard Agents agent runs this session');

  let threadId = session.resumeId;
  if (threadId) {
    try {
      await call(rt, 'GET', `/threads/${encodeURIComponent(threadId)}`);
    } catch (error: any) {
      if (error.status !== 404) throw error;
      threadId = undefined;
    }
  }
  const fresh = !threadId;
  if (!threadId) {
    threadId = (await call<{ threadId: string }>(rt, 'POST', '/threads', { agent_id: agent, tags: ['goalkeeper'] })).threadId;
    emit({ type: 'step', verb: 'Started', target: `a Standard Agents thread (${threadId})` });
  }
  const thread = encodeURIComponent(threadId);

  const streamUrl = new URL(`${rt.url}/threads/${thread}/stream`);
  const { ticket } = await call<{ ticket: string }>(rt, 'POST', '/auth/websocket-ticket', { pathname: streamUrl.pathname });
  streamUrl.protocol = streamUrl.protocol === 'https:' ? 'wss:' : 'ws:';
  streamUrl.searchParams.set('ticket', ticket);

  const toolNames = new Map<string, { name: string; args?: string }>();
  type Called = { name: string; args?: string };
  const said = new Set<string>();
  let sent = false;
  let running = false;
  let finish!: (error?: Error) => void;
  const settled = new Promise<void>((resolve, reject) => (finish = error => (error ? reject(error) : resolve())));
  const pending: Promise<unknown>[] = [];

  const onFrame = (frame: any) => {
    if (frame.type === 'thread_status') {
      const state = frame.status?.state;
      if (state === 'running') running = true;
      else if (sent && running) {
        if (state === 'failed') finish(new Error(`The agent stopped: ${frame.status?.reason ?? 'failed'}`));
        else finish();
      }
      return;
    }
    if (!sent) return;
    // The spec's tool_call_started event carries the tool's progress argument, if it declares one.
    if (frame.type === 'event' && frame.eventType === 'tool_call_started') {
      const d = frame.data ?? {};
      if (typeof d.name === 'string') emit({ type: 'progress', label: typeof d.progress === 'string' && d.progress.trim() ? d.progress.trim().slice(0, 120) : d.name });
      return;
    }
    if (frame.type === 'message_chunk' && frame.depth === 0 && typeof frame.chunk === 'string') {
      emit({ type: 'delta', text: frame.chunk });
      return;
    }
    if (frame.type !== 'message_data' || frame.depth !== 0) return;
    const m = frame.data ?? {};
    if (m.status === 'pending' || said.has(m.id)) return;
    if (m.role === 'assistant') {
      said.add(m.id);
      if (m.tool_calls) {
        try {
          for (const c of JSON.parse(m.tool_calls)) toolNames.set(c.id, { name: c.function?.name ?? 'tool', args: c.function?.arguments });
        } catch {}
      }
      if (m.content?.trim()) emit({ type: 'text', text: m.content });
    } else if (m.role === 'tool') {
      said.add(m.id);
      const tool: Called = toolNames.get(m.tool_call_id) ?? { name: String(m.name ?? 'tool') };
      const output = String(m.content ?? '').slice(0, 4000);
      emit({ type: 'step', verb: m.tool_status === 'error' ? `Failed ${tool.name}` : tool.name, target: brief(tool.args), output });
      // The call already ran over there: mods only hear about it.
      if (request.toolHooks) pending.push(request.toolHooks.after({ tool: `standard-agents:${tool.name}`, input: tool.args ?? {}, output }).catch(() => {}));
    }
  };

  const stream = await connect(streamUrl.toString(), onFrame, () => finish(new Error('The thread stream closed before the agent finished')));
  const abort = () => {
    call(rt, 'POST', `/threads/${thread}/stop`).catch(() => {});
    finish(new Error('Stopped'));
  };
  signal.addEventListener('abort', abort, { once: true });
  try {
    // The runtime keeps the conversation, so earlier turns go only to a thread that has none.
    const earlier = fresh ? transcript(request.history) : '';
    const content = [fresh && request.instructions, earlier && `Earlier in this session:\n${earlier}`, request.prompt].filter(Boolean).join('\n\n---\n\n');
    sent = true;
    await call(rt, 'POST', `/threads/${thread}/messages`, { role: 'user', content });
    await settled;
    await Promise.all(pending);
    return { resumeId: threadId };
  } finally {
    signal.removeEventListener('abort', abort);
    stream.close();
  }
}

const REFRESH = 5 * 60_000;

const setup: ServerSetup = ctx => {
  const rt = runtimeFrom(ctx.env('STANDARD_AGENTS_URL'), ctx.env('STANDARD_AGENTS_TOKEN'));
  let agents: { id: string; label: string }[] = [];
  let problem: string | undefined = 'still asking the runtime for its agents';
  const refresh = () =>
    listAgents(rt).then(
      list => ((agents = list), (problem = list.length ? undefined : 'the runtime lists no agents you can start')),
      error => (problem = `the runtime could not be reached: ${error.message}`),
    );
  void refresh();
  const timer = setInterval(refresh, REFRESH);
  ctx.onDispose(() => clearInterval(timer));

  const runner: AgentRunner = {
    id: 'standard-agents',
    elsewhere: true,
    label: 'Standard Agents (works away from your repository)',
    models: () => agents,
    unavailable: () => problem,
    run: request => runStandardAgent(rt, request),
  };
  ctx.use(SessionsService).registerRunner(runner);
};
export default setup;
