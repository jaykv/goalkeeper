import { Agent } from '@mastra/core/agent';
import { MCPClient } from '@mastra/mcp';
import { LocalFilesystem, Workspace } from '@mastra/core/workspace';
import type { Source, Usage } from '@goalkeeper/sdk';
import type { ServerSetup } from '@goalkeeper/sdk/server';
import { type Hidden, hiddenFrom, privateSandbox } from '../repos/api.ts';
import { costOf, ProvidersService, type ModelFacts } from '../providers/api.ts';
import { SessionsService, transcript, type AgentRunner, type RunRequest, type ToolHooks } from '../sessions/api.ts';

const KEYS: Record<string, string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  google: 'GOOGLE_GENERATIVE_AI_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
};

const HISTORY_LIMIT = 40_000;

/** Mastra can skip a call or have its input changed in place; it has no way to add feedback. */
const mastraHooks = (mods: ToolHooks) => ({
  async beforeToolCall({ toolName, input }: { toolName: string; input: unknown }) {
    const said = await mods.before({ tool: toolName, input });
    if (said.deny) return { proceed: false as const, output: `Blocked: ${said.deny}` };
    if (said.input) Object.assign(input as object, said.input);
  },
  async afterToolCall({ toolName, input, output }: { toolName: string; input: unknown; output?: unknown }) {
    await mods.after({ tool: toolName, input, output });
  },
});

export async function runMastra(request: RunRequest, model: any, hidden?: Hidden, facts?: ModelFacts): Promise<{ usage?: Usage }> {
  const { session, readOnly, emit, signal } = request;
  const workspace = new Workspace({
    id: `session-${session.id}`,
    filesystem: new LocalFilesystem({ basePath: session.workdir, readOnly }),
    sandbox: await privateSandbox({ workingDirectory: session.workdir, env: { PATH: process.env.PATH ?? '', ...request.env } }, hidden),
  });
  await workspace.init();
  const mcp = Object.keys(request.tools).length
    ? new MCPClient({
        id: `session-${session.id}`,
        // A tool may be waiting for a person to answer.
        timeout: 30 * 60_000,
        servers: Object.fromEntries(
          Object.entries(request.tools).map(([name, { command, args, env, url, headers }]) => [
            name,
            // A redirect would take the plugin's headers somewhere else.
            url ? { url: new URL(url), requestInit: { headers, redirect: 'error' as const } } : { command, args, env },
          ]),
        ),
      })
    : undefined;
  try {
    const agent = new Agent({
      id: 'goalkeeper-session',
      name: 'goalkeeper',
      instructions: `You are a software engineer working in your own clone of a repository.\n${request.instructions}`,
      model,
      workspace,
      tools: mcp ? await mcp.listTools() : {},
    });
    // This runner resends the conversation each turn; past a size, only the recent part goes.
    let earlier = transcript(request.history);
    if (earlier.length > HISTORY_LIMIT) {
      earlier = `(Earlier turns were left out. Search memory for them.)\n${earlier.slice(-HISTORY_LIMIT)}`;
      emit({ type: 'compacted' });
    }
    // Pictures go to the model itself; other files it opens with its tools.
    const seen = request.files.filter(f => f.type.startsWith('image/')).map(f => ({ type: 'image' as const, image: f.data(), mimeType: f.type }));
    const stream = await agent.stream([{ role: 'user', content: [{ type: 'text', text: earlier ? `Earlier in this session:\n${earlier}\n\nNow: ${request.prompt}` : request.prompt }, ...seen] }], {
      maxSteps: 60,
      abortSignal: signal,
      ...(request.toolHooks && { hooks: mastraHooks(request.toolHooks) }),
    });
    let text = '';
    let thinking = '';
    let sources: Source[] = [];
    const think = () => {
      if (thinking.trim()) emit({ type: 'thought', text: thinking.trim() });
      thinking = '';
    };
    const flush = () => {
      think();
      if (text.trim()) emit({ type: 'text', text, ...(sources.length && { sources }) });
      text = '';
      sources = [];
    };
    for await (const chunk of stream.fullStream) {
      if (chunk.type === 'reasoning-delta') {
        thinking += chunk.payload.text;
        emit({ type: 'thinking', text: chunk.payload.text });
      }
      if (chunk.type === 'source') sources.push({ title: chunk.payload.title || chunk.payload.url || chunk.payload.filename || 'Source', url: chunk.payload.url });
      if (chunk.type === 'text-delta') {
        think();
        text += chunk.payload.text;
        emit({ type: 'delta', text: chunk.payload.text });
      }
      if (chunk.type === 'tool-call-input-streaming-start') emit({ type: 'call', id: chunk.payload.toolCallId, tool: chunk.payload.toolName });
      if (chunk.type === 'tool-call-delta') emit({ type: 'call-args', id: chunk.payload.toolCallId, text: chunk.payload.argsTextDelta });
      if (chunk.type === 'tool-call') {
        // A model that sends its arguments whole never said the call had begun.
        emit({ type: 'call', id: chunk.payload.toolCallId, tool: chunk.payload.toolName });
        emit({ type: 'call-ready', id: chunk.payload.toolCallId, input: chunk.payload.args });
      }
      if ((chunk.type as string) === 'data-sandbox-stdout' || (chunk.type as string) === 'data-sandbox-stderr') {
        const { output, toolCallId } = ((chunk as { data?: { output?: string; toolCallId?: string } }).data ?? {});
        if (output && toolCallId) emit({ type: 'call-output', id: toolCallId, text: output });
      }
      if (chunk.type === 'tool-result' || chunk.type === 'tool-error') {
        flush();
        const args = (chunk.payload.args ?? {}) as Record<string, unknown>;
        const failed = chunk.type === 'tool-error';
        const result = chunk.type === 'tool-error' ? String((chunk.payload.error as Error)?.message ?? chunk.payload.error) : chunk.payload.result;
        emit({
          type: 'step',
          id: chunk.payload.toolCallId,
          verb: chunk.payload.toolName.replace(/^mastra_workspace_/, ''),
          target: String(args.command ?? args.path ?? args.pattern ?? ''),
          output: (typeof result === 'string' ? result : (JSON.stringify(result) ?? '')).slice(0, 4000),
          ...(failed && { call: { tool: chunk.payload.toolName, failed } }),
        });
      }
      if (chunk.type === 'error') throw chunk.payload.error instanceof Error ? chunk.payload.error : new Error(String(chunk.payload.error));
    }
    flush();
    const used = await stream.totalUsage.catch(() => undefined);
    const costUsd = used && costOf({ inputTokens: used.inputTokens, outputTokens: used.outputTokens, cachedInputTokens: used.cachedInputTokens }, facts);
    // The last answer read the whole conversation, so its input is how full the context is.
    const last = await stream.usage.catch(() => undefined);
    return {
      usage: used && {
        inputTokens: used.inputTokens,
        outputTokens: used.outputTokens,
        ...(costUsd !== undefined && { costUsd }),
        ...(last?.inputTokens && { contextTokens: last.inputTokens + (last.outputTokens ?? 0) }),
        ...(facts?.maxContextTokens && { contextWindow: facts.maxContextTokens }),
      },
    };
  } finally {
    await mcp?.disconnect();
    await workspace.destroy();
  }
}

/** Why a `provider/model` from Mastra's own router cannot run, if it cannot. */
const missingKey = (model: string) => {
  const key = KEYS[model.split('/')[0]!];
  return key && !process.env[key] ? `set ${key}` : undefined;
};

const setup: ServerSetup = ctx => {
  const providers = ctx.use(ProvidersService);
  const fromEnv = () => {
    const model = ctx.env('GOALKEEPER_MASTRA_MODEL');
    return model && !missingKey(model) ? [{ id: model, label: model }] : [];
  };
  const models = () => [...fromEnv(), ...providers.models()];
  const runner: AgentRunner = {
    id: 'mastra',
    label: 'Mastra agent',
    models,
    unavailable() {
      if (models().length) return undefined;
      const model = ctx.env('GOALKEEPER_MASTRA_MODEL');
      return (model && missingKey(model)) || 'add a provider in Settings → Models, or set GOALKEEPER_MASTRA_MODEL';
    },
    run(request) {
      const id = request.session.model ?? models()[0]?.id;
      const model = id && (providers.resolve(id) ?? fromEnv().find(m => m.id === id)?.id);
      if (!model) throw new Error(`The model "${id}" is no longer configured`);
      return runMastra(request, model, hiddenFrom(ctx.privatePaths), providers.facts(id));
    },
  };
  ctx.use(SessionsService).registerRunner(runner);
};
export default setup;
