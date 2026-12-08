/**
 * The Agent Client Protocol: we are the client, the agent is a program speaking JSON-RPC on stdio.
 * The agent brings its own tools. We see what it reports and decide what it asks permission for,
 * which is less than we control with the other runners.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { Readable, Writable } from 'node:stream';
import { client, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk';
import { transcript, type RunRequest, type ToolServer } from '../sessions/api.ts';

export interface AcpAgent {
  command: string;
  args: string[];
  env?: Record<string, string>;
}

export function parseAgents(text: string): Record<string, AcpAgent> {
  return Object.fromEntries(
    Object.entries(JSON.parse(text) as Record<string, AcpAgent>).map(([name, agent]) => {
      if (!/^[a-z0-9-]{1,30}$/.test(name)) throw new Error(`Name ACP agents with lower-case letters, numbers and dashes, not "${name}"`);
      if (typeof agent?.command !== 'string' || !agent.command) throw new Error(`"${name}" needs a command`);
      return [name, { command: agent.command, args: (agent.args ?? []).map(String), env: agent.env }];
    }),
  );
}

let found: string | null | undefined;
/** bubblewrap, where this machine has it. */
export function bwrapPath(): string | undefined {
  if (found === undefined) {
    try {
      found = execFileSync('sh', ['-c', 'command -v bwrap'], { encoding: 'utf8' }).trim() || null;
    } catch {
      found = null;
    }
  }
  return found ?? undefined;
}

/**
 * The agent is at least kept out of our records and key: by sandbox-exec on macOS, by bubblewrap on
 * Linux where it is installed. It is not otherwise confined. `confined` says whether this happens.
 */
export const confined = (platform = process.platform, bwrap = bwrapPath()) => platform === 'darwin' || (platform === 'linux' && !!bwrap);

export function wrapped(agent: AcpAgent, privatePaths: string[], platform = process.platform, bwrap: string | null = platform === 'linux' ? (bwrapPath() ?? null) : null): [string, string[]] {
  if (!privatePaths.length) return [agent.command, agent.args];
  if (platform === 'linux' && bwrap) {
    // Everything as it is, but each private folder replaced by an empty one.
    return [bwrap, ['--dev-bind', '/', '/', ...privatePaths.filter(p => existsSync(p)).flatMap(p => ['--tmpfs', p]), '--die-with-parent', '--', agent.command, ...agent.args]];
  }
  if (platform !== 'darwin') return [agent.command, agent.args];
  const profile = `(version 1)(allow default)(deny file-read* file-write* ${privatePaths.map(p => `(subpath ${JSON.stringify(p)})`).join(' ')})`;
  return ['/usr/bin/sandbox-exec', ['-p', profile, agent.command, ...agent.args]];
}

const pairs = (record: Record<string, string> = {}) => Object.entries(record).map(([name, value]) => ({ name, value }));

/** Remote servers only go to an agent that says it can reach them. */
const mcpServers = (tools: Record<string, ToolServer>, http: boolean) =>
  Object.entries(tools).flatMap(([name, { command, args, env, url, headers }]): object[] =>
    url ? (http ? [{ type: 'http', name, url, headers: pairs(headers) }] : []) : [{ name, command, args, env: pairs(env) }],
  );

const CHANGES = ['edit', 'delete', 'move'];

export async function runAcp(agent: AcpAgent, request: RunRequest, privatePaths: string[] = []): Promise<{}> {
  const { session, readOnly, emit, signal, toolHooks } = request;
  const [command, args] = wrapped(agent, privatePaths);
  const child = spawn(command, args, { cwd: session.workdir, env: { ...process.env, ...agent.env, ...request.env }, stdio: ['pipe', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', chunk => (stderr = (stderr + chunk).slice(-2000)));
  const gone = new Promise<never>((_, reject) => {
    child.on('error', error => reject(error));
    child.on('exit', code => reject(new Error(stderr.trim() || `The agent exited with ${code}`)));
  });
  gone.catch(() => {});

  const calls = new Map<string, { kind: string; title: string; input: unknown }>();
  let text = '';
  const flush = () => {
    if (text.trim()) emit({ type: 'text', text });
    text = '';
  };

  const app = client({ name: 'goalkeeper' })
    .onRequest('session/request_permission', async ({ params }) => {
      const { toolCall, options } = params;
      const seen = calls.get(toolCall.toolCallId);
      const kind = toolCall.kind ?? seen?.kind ?? 'other';
      const input = toolCall.rawInput ?? seen?.input ?? { title: toolCall.title ?? seen?.title };
      let refused = readOnly && CHANGES.includes(kind);
      if (!refused && toolHooks) {
        const said = await toolHooks.before({ tool: `acp:${kind}`, input });
        // The protocol has no way to change a call, so a rewrite is a refusal.
        refused = !!said.deny || said.input !== undefined;
      }
      // Never "always": each call must be asked about.
      const chosen = options.find(o => o.kind === (refused ? 'reject_once' : 'allow_once')) ?? (refused ? options.find(o => o.kind === 'reject_always') : undefined);
      return { outcome: chosen ? { outcome: 'selected' as const, optionId: chosen.optionId } : { outcome: 'cancelled' as const } };
    })
    .onNotification('session/update', async ({ params }) => {
      const update = params.update;
      if (update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text') {
        text += update.content.text;
        emit({ type: 'delta', text: update.content.text });
      }
      if (update.sessionUpdate !== 'tool_call' && update.sessionUpdate !== 'tool_call_update') return;
      const before = calls.get(update.toolCallId);
      const call = { kind: update.kind ?? before?.kind ?? 'other', title: update.title ?? before?.title ?? '', input: update.rawInput ?? before?.input };
      calls.set(update.toolCallId, call);
      if (!before && call.title) emit({ type: 'progress', label: call.title.slice(0, 120) });
      if (update.status !== 'completed' && update.status !== 'failed') return;
      const output = JSON.stringify(update.rawOutput ?? update.content ?? '').slice(0, 4000);
      flush();
      emit({ type: 'step', verb: update.status === 'failed' ? `Failed ${call.kind}` : call.kind, target: call.title, output });
      await toolHooks?.after({ tool: `acp:${call.kind}`, input: call.input ?? { title: call.title }, output });
    });

  const abort = () => child.kill('SIGTERM');
  signal.addEventListener('abort', abort, { once: true });
  try {
    const stream = ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>);
    await Promise.race([
      gone,
      app.connectWith(stream, async cx => {
        const { agentCapabilities } = await cx.request<{ agentCapabilities?: { mcpCapabilities?: { http?: boolean } } }>('initialize', { protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} });
        const { sessionId } = await cx.request<{ sessionId: string }>('session/new', { cwd: session.workdir, mcpServers: mcpServers(request.tools, !!agentCapabilities?.mcpCapabilities?.http) });
        const earlier = transcript(request.history);
        // The protocol has no separate place for instructions, so they lead the prompt.
        const prompt = [request.instructions, earlier && `Earlier in this session:\n${earlier}`, request.prompt].filter(Boolean).join('\n\n---\n\n');
        const { stopReason } = await cx.request<{ stopReason: string }>('session/prompt', { sessionId, prompt: [{ type: 'text', text: prompt }] });
        flush();
        if (stopReason !== 'end_turn') throw new Error(`The agent stopped: ${stopReason}`);
      }),
    ]);
    return {};
  } finally {
    flush();
    signal.removeEventListener('abort', abort);
    child.kill('SIGTERM');
  }
}
