/**
 * The Agent Client Protocol: we are the client, the agent is a program speaking JSON-RPC on stdio.
 * The agent brings its own tools. We see what it reports and decide what it asks permission for,
 * which is less than we control with the other runners.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { client, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk';
import { transcript, type RunRequest, type ToolServer } from '../sessions/api.ts';

interface AcpAgent {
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

/**
 * Where coding agents keep their sign-in, by the program that owns it. Each agent is kept out of every
 * other agent's: a command Gemini runs cannot copy Claude Code's token. Only files that exist count.
 */
const SIGN_IN_FILES: Record<string, string[]> = {
  claude: ['.claude/.credentials.json'],
  codex: ['.codex/auth.json'],
  gemini: ['.gemini/oauth_creds.json'],
  opencode: ['.local/share/opencode/auth.json'],
  pi: ['.pi/agent/auth.json'],
  hermes: ['.hermes/.env'],
};

/** Every agent's sign-in file on this machine but `own`'s. */
export function othersSignIns(own: string | undefined, home = homedir()): string[] {
  return Object.entries(SIGN_IN_FILES)
    .filter(([cli]) => cli !== own)
    .flatMap(([, files]) => files.map(f => join(home, f)))
    .filter(f => existsSync(f));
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
    // Each private folder replaced by an empty one, each private file by an empty file.
    const hide = privatePaths.filter(p => existsSync(p)).flatMap(p => (statSync(p).isDirectory() ? ['--tmpfs', p] : ['--ro-bind', '/dev/null', p]));
    return [bwrap, ['--dev-bind', '/', '/', ...hide, '--die-with-parent', '--', agent.command, ...agent.args]];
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

export interface AcpModel {
  id: string;
  label: string;
}

interface ConfigOption {
  id: string;
  name?: string;
  type?: string;
  category?: string | null;
  currentValue?: string;
  options?: ({ value: string; name: string } | { group: string; name: string; options: { value: string; name: string }[] })[];
}

/** The models an agent offers, from the session settings it reports (the select whose category is "model"). */
function modelsOf(config: ConfigOption[] | null | undefined): { configId?: string; current?: string; models: AcpModel[] } {
  const option = (config ?? []).find(o => o.category === 'model' && (o.type ?? 'select') === 'select');
  if (!option) return { models: [] };
  const flat = (option.options ?? []).flatMap(o => ('group' in o ? o.options : [o]));
  return { configId: option.id, current: option.currentValue, models: flat.map(o => ({ id: o.value, label: o.name || o.value })) };
}

interface Capabilities {
  loadSession?: boolean;
  mcpCapabilities?: { http?: boolean };
  promptCapabilities?: { image?: boolean };
  sessionCapabilities?: { resume?: object | null } | null;
}

/**
 * One turn. Where the agent can resume or load a session it keeps its own conversation (the session's
 * `resumeId` is the agent's session id); otherwise the conversation so far is replayed in the prompt.
 * Where it offers models, the session's model is chosen before the prompt; the models it offered come back.
 */
export async function runAcp(agent: AcpAgent, request: RunRequest, privatePaths: string[] = []): Promise<{ resumeId?: string; models?: AcpModel[] }> {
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
  let loading = false;
  let result: { resumeId?: string; models?: AcpModel[] } = {};
  let text = '';
  let thinking = '';
  const think = () => {
    if (thinking.trim()) emit({ type: 'thought', text: thinking.trim() });
    thinking = '';
  };
  const flush = () => {
    think();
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
      if (update.sessionUpdate === 'available_commands_update') {
        const listed = (update as { availableCommands?: { name: string; description?: string; input?: { hint?: string } | null }[] }).availableCommands ?? [];
        emit({ type: 'commands', commands: listed.filter(c => c?.name).map(c => ({ name: c.name, description: c.description ?? '', hint: c.input?.hint ?? undefined })) });
        return;
      }
      // A loaded session replays what was said before; it is already in our record.
      if (loading) return;
      if (update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text') {
        think();
        text += update.content.text;
        emit({ type: 'delta', text: update.content.text });
      }
      if (update.sessionUpdate === 'agent_thought_chunk' && update.content.type === 'text') {
        thinking += update.content.text;
        emit({ type: 'thinking', text: update.content.text });
      }
      // Its plan arrives whole each time it changes.
      if (update.sessionUpdate === 'plan' && update.entries.length) {
        flush();
        emit({
          type: 'step',
          verb: 'Planned',
          target: `${update.entries.filter(e => e.status === 'completed').length} of ${update.entries.length} done`,
          output: update.entries.map(e => `${e.status === 'completed' ? '✓' : e.status === 'in_progress' ? '→' : '○'} ${e.content.split('\n')[0]}`).join('\n'),
        });
      }
      if (update.sessionUpdate !== 'tool_call' && update.sessionUpdate !== 'tool_call_update') return;
      const before = calls.get(update.toolCallId);
      const call = { kind: update.kind ?? before?.kind ?? 'other', title: update.title ?? before?.title ?? '', input: update.rawInput ?? before?.input };
      calls.set(update.toolCallId, call);
      if (!before) {
        emit({ type: 'call', id: update.toolCallId, tool: call.kind });
        // The protocol gives a call a title, which says what it is doing better than its kind would.
        emit({ type: 'call-ready', id: update.toolCallId, input: { ...(call.input && typeof call.input === 'object' ? call.input : {}), ...(call.title && { description: call.title }) } });
      }
      if (update.status !== 'completed' && update.status !== 'failed') return;
      const output = JSON.stringify(update.rawOutput ?? update.content ?? '').slice(0, 4000);
      flush();
      emit({ type: 'step', id: update.toolCallId, verb: update.status === 'failed' ? `Failed ${call.kind}` : call.kind, target: call.title, output, ...(update.status === 'failed' && { call: { tool: call.kind, failed: true } }) });
      await toolHooks?.after({ tool: `acp:${call.kind}`, input: call.input ?? { title: call.title }, output });
    });

  const abort = () => child.kill('SIGTERM');
  signal.addEventListener('abort', abort, { once: true });
  try {
    const stream = ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>);
    await Promise.race([
      gone,
      app.connectWith(stream, async cx => {
        const { agentCapabilities: can = {} } = await cx.request<{ agentCapabilities?: Capabilities }>('initialize', { protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} });
        const servers = mcpServers(request.tools, !!can.mcpCapabilities?.http);
        let sessionId: string | undefined;
        let config: ConfigOption[] | null | undefined;
        if (session.resumeId && (can.sessionCapabilities?.resume || can.loadSession)) {
          loading = true;
          try {
            const params = { sessionId: session.resumeId, cwd: session.workdir, mcpServers: servers };
            ({ configOptions: config } = await cx.request<{ configOptions?: ConfigOption[] | null }>(can.sessionCapabilities?.resume ? 'session/resume' : 'session/load', params));
            sessionId = session.resumeId;
          } catch {
            // Gone on the agent's side: start again, with the conversation in the prompt.
          } finally {
            loading = false;
          }
        }
        const resumed = !!sessionId;
        if (!sessionId) ({ sessionId, configOptions: config } = await cx.request<{ sessionId: string; configOptions?: ConfigOption[] | null }>('session/new', { cwd: session.workdir, mcpServers: servers }));
        const offered = modelsOf(config);
        if (session.model && offered.configId && session.model !== offered.current && offered.models.some(m => m.id === session.model)) {
          await cx.request('session/set_config_option', { sessionId, configId: offered.configId, value: session.model });
        }
        result = { resumeId: sessionId, models: offered.models.length ? offered.models : undefined };
        const earlier = resumed ? '' : transcript(request.history);
        // The protocol has no separate place for instructions, so they lead the first prompt.
        const prompt = resumed ? request.prompt : [request.instructions, earlier && `Earlier in this session:\n${earlier}`, request.prompt].filter(Boolean).join('\n\n---\n\n');
        const pictures = can.promptCapabilities?.image ? request.files.filter(f => f.type.startsWith('image/')).map(f => ({ type: 'image', mimeType: f.type, data: f.data().toString('base64') })) : [];
        const { stopReason } = await cx.request<{ stopReason: string }>('session/prompt', { sessionId, prompt: [{ type: 'text', text: prompt }, ...pictures] });
        flush();
        if (stopReason !== 'end_turn') throw new Error(`The agent stopped: ${stopReason}`);
      }),
    ]);
    return result;
  } finally {
    flush();
    signal.removeEventListener('abort', abort);
    child.kill('SIGTERM');
  }
}

/**
 * Starts the agent only to ask which models it offers: a new session in an empty folder, no prompt,
 * so no model is called. Undefined when it offers none or does not answer in time.
 */
export async function discoverModels(agent: AcpAgent, privatePaths: string[] = [], timeoutMs = 20_000): Promise<AcpModel[] | undefined> {
  const dir = mkdtempSync(join(tmpdir(), 'gk-acp-models-'));
  const [command, args] = wrapped(agent, privatePaths);
  const child = spawn(command, args, { cwd: dir, env: { ...process.env, ...agent.env }, stdio: ['pipe', 'pipe', 'ignore'] });
  const gone = new Promise<undefined>(resolve => {
    child.on('error', () => resolve(undefined));
    child.on('exit', () => resolve(undefined));
  });
  const timer = new Promise<undefined>(resolve => setTimeout(() => resolve(undefined), timeoutMs).unref());
  try {
    const stream = ndJsonStream(Writable.toWeb(child.stdin), Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>);
    const app = client({ name: 'goalkeeper' })
      .onRequest('session/request_permission', async () => ({ outcome: { outcome: 'cancelled' as const } }))
      .onNotification('session/update', async () => {});
    let found: AcpModel[] | undefined;
    await Promise.race([
      gone,
      timer,
      app.connectWith(stream, async cx => {
        await cx.request('initialize', { protocolVersion: PROTOCOL_VERSION, clientCapabilities: {} });
        const { configOptions } = await cx.request<{ configOptions?: ConfigOption[] | null }>('session/new', { cwd: dir, mcpServers: [] });
        const { models } = modelsOf(configOptions);
        found = models.length ? models : undefined;
      }),
    ]).catch(() => undefined);
    return found;
  } finally {
    child.kill('SIGTERM');
    rmSync(dir, { recursive: true, force: true });
  }
}
