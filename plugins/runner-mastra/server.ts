import { Agent } from '@mastra/core/agent';
import { LocalFilesystem, LocalSandbox, Workspace } from '@mastra/core/workspace';
import type { SessionEvent } from '@goalkeeper/sdk';
import type { ServerSetup } from '@goalkeeper/sdk/server';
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
  try {
    const agent = new Agent({
      id: 'goalkeeper-session',
      name: 'goalkeeper',
      instructions: `You are a software engineer working in your own clone of a repository.\n${request.instructions}`,
      model,
      workspace,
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
      if (chunk.type === 'text-delta') text += chunk.payload.text;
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
    await workspace.destroy();
  }
}

const runner: AgentRunner = {
  id: 'mastra',
  label: 'Mastra agent',
  unavailable() {
    const model = process.env.GOALKEEPER_MASTRA_MODEL;
    if (!model) return 'set GOALKEEPER_MASTRA_MODEL, for example anthropic/claude-sonnet-5-5';
    const key = KEYS[model.split('/')[0]!];
    return key && !process.env[key] ? `set ${key}` : undefined;
  },
  run: request => runMastra(request, process.env.GOALKEEPER_MASTRA_MODEL!),
};

const setup: ServerSetup = ctx => ctx.use(SessionsService).registerRunner(runner);
export default setup;
