/** The Mastra runner against Mastra's own test model: real agent, workspace and sandbox. */
import { MastraLanguageModelV2Mock, simulateReadableStream } from '@mastra/core/test-utils/llm-mock';
import { describe, expect, it } from 'vitest';
import { runMastra } from '../integrations/runner-mastra/server.ts';
import { tmp } from './helpers.ts';

const usage = { inputTokens: 1, outputTokens: 1, totalTokens: 2 };

describe('the Mastra runner', () => {
  it('runs a command in the session copy and reports it as a step', async () => {
    let turn = 0;
    const model = new MastraLanguageModelV2Mock({
      doStream: async () => {
        const chunks: any[] =
          turn++ === 0
            ? [
                { type: 'tool-call', toolCallId: '1', toolName: 'mastra_workspace_execute_command', input: '{"command":"echo from-sandbox"}' },
                { type: 'finish', finishReason: 'tool-calls', usage },
              ]
            : [
                { type: 'text-start', id: 't' },
                { type: 'text-delta', id: 't', delta: 'All ' },
                { type: 'text-delta', id: 't', delta: 'done.' },
                { type: 'text-end', id: 't' },
                { type: 'finish', finishReason: 'stop', usage },
              ];
        return { stream: simulateReadableStream({ chunks: [{ type: 'stream-start', warnings: [] }, ...chunks] }), warnings: [] };
      },
    });
    const events: any[] = [];
    await runMastra(
      {
        session: { id: 's1', workdir: tmp() } as any,
        prompt: 'go',
        files: [], instructions: '',
        history: [],
        readOnly: false,
        env: {},
        tools: {},
        network: { allowedHosts: [], localServer: false },
        signal: new AbortController().signal,
        emit: event => events.push(event),
      },
      model,
    );
    expect(events.filter(e => e.type === 'delta').map(e => e.text)).toEqual(['All ', 'done.']);
    events.splice(0, events.length, ...events.filter(e => e.type !== 'delta'));
    expect(events).toEqual([
      { type: 'call', id: '1', tool: 'mastra_workspace_execute_command' },
      { type: 'call-ready', id: '1', input: { command: 'echo from-sandbox' } },
      // What the command prints reaches the chat while it runs.
      { type: 'call-output', id: '1', text: 'from-sandbox\n' },
      expect.objectContaining({ type: 'step', verb: 'execute_command', target: 'echo from-sandbox' }),
      { type: 'text', text: 'All done.' },
    ]);
    expect(events[3].output).toContain('from-sandbox');
  });
});
