/** Stands in for an AG-UI agent somewhere else: answers each run with what `script` makes of it, in order. */
import { createServer } from 'node:http';
import type { RunAgentInput } from '@ag-ui/core';
import { RunAgentInputSchema } from '@ag-ui/core/schemas';

type Say = (event: { type: string; [key: string]: unknown }) => void;

export async function aguiAgent(script: (input: RunAgentInput, say: Say, run: number) => Promise<void> | void, port = 0) {
  const inputs: RunAgentInput[] = [];
  const keys: (string | undefined)[] = [];
  const server = createServer(async (request, response) => {
    let body = '';
    for await (const piece of request) body += piece;
    const input = RunAgentInputSchema.parse(JSON.parse(body)) as RunAgentInput;
    inputs.push(input);
    keys.push(request.headers.authorization);
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    let over = false;
    const say: Say = event => {
      over ||= event.type === 'RUN_FINISHED' || event.type === 'RUN_ERROR';
      response.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    const ids = { threadId: input.threadId, runId: input.runId };
    say({ type: 'RUN_STARTED', ...ids });
    await script(input, event => say(event.type === 'RUN_FINISHED' ? { ...ids, ...event } : event), inputs.length);
    if (!over) say({ type: 'RUN_FINISHED', ...ids });
    response.end();
  });
  await new Promise<void>(resolve => server.listen(port, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}/run`, inputs, keys, close: () => (server.closeAllConnections(), server.close()) };
}

/** A whole message at once. */
export const words = (id: string, text: string, more: object = {}) => [
  { type: 'TEXT_MESSAGE_START', messageId: id, role: 'assistant', ...more },
  { type: 'TEXT_MESSAGE_CONTENT', messageId: id, delta: text, ...more },
  { type: 'TEXT_MESSAGE_END', messageId: id, ...more },
];
export const toolCall = (id: string, name: string, args: object, more: object = {}) => [
  { type: 'TOOL_CALL_START', toolCallId: id, toolCallName: name, ...more },
  { type: 'TOOL_CALL_ARGS', toolCallId: id, delta: JSON.stringify(args), ...more },
  { type: 'TOOL_CALL_END', toolCallId: id, ...more },
];
