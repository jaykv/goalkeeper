import { Agent } from '@mastra/core/agent';
import { MCPClient } from '@mastra/mcp';
import { LocalFilesystem, LocalSandbox, Workspace } from '@mastra/core/workspace';
import type { SessionEvent } from '@goalkeeper/sdk';
import type { ServerSetup } from '@goalkeeper/sdk/server';
import { ProvidersService } from '../providers/api.ts';
import { SessionsService, type AgentRunner, type RunRequest } from '../sessions/api.ts';

const KEYS: Record<string, string> = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai: 'OPENAI_API_KEY',
  google: 'GOOGLE_GENERATIVE_AI_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
};

export const isolation = () => (process.platform === 'darwin' ? 'seatbelt' : process.platform === 'linux' ? 'bwrap' : 'none') as
  'seatbelt' | 'bwrap' | 'none';

const transcript = (history: SessionEvent[]) =>
  history
    .flatMap(e => (e.type === 'user' ? [`Person: ${e.text}`] : e.type === 'text' ? [`You: ${e.text}`] : []))
    .join('\n\n');

export async function runMastra(request: RunRequest, model: any): Promise<{}> {
  const { session, readOnly, emit, signal } = request;
  const workspace = new Workspace({
    id: `session-${session.id}`,
    filesystem: new LocalFilesystem({ basePath: session.workdir, readOnly }),
    sandbox: new LocalSandbox({
      workingDirectory: session.workdir,
      isolation: isolation(),
      env: { PATH: process.env.PATH ?? '', ...request.env },
    }),
  });
  await workspace.init();
  const mcp = Object.keys(request.tools).length
    ? new MCPClient({
        id: `session-${session.id}`,
        servers: Object.fromEntries(Object.entries(request.tools).map(([name, { command, args }]) => [name, { command, args }])),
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
    const earlier = transcript(request.history);
    const stream = await agent.stream(earlier ? `Earlier in this session:\n${earlier}\n\nNow: ${request.prompt}` : request.prompt, {
      maxSteps: 60,
      abortSignal: signal,
    });
    let text = '';
    const flush = () => {
      if (text.trim()) emit({ type: 'text', text });
      text = '';
    };
    for await (const chunk of stream.fullStream) {
      if (chunk.type === 'text-delta') {
        text += chunk.payload.text;
        emit({ type: 'delta', text: chunk.payload.text });
      }
      if (chunk.type === 'tool-result') {
        flush();
        const args = (chunk.payload.args ?? {}) as Record<string, unknown>;
        const result = chunk.payload.result;
        emit({
          type: 'step',
          verb: chunk.payload.toolName.replace(/^mastra_workspace_/, ''),
          target: String(args.command ?? args.path ?? args.pattern ?? ''),
          output: (typeof result === 'string' ? result : JSON.stringify(result)).slice(0, 4000),
        });
      }
      if (chunk.type === 'error') throw chunk.payload.error instanceof Error ? chunk.payload.error : new Error(String(chunk.payload.error));
    }
    flush();
    return {};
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
      return runMastra(request, model);
    },
  };
  ctx.use(SessionsService).registerRunner(runner);
};
export default setup;
