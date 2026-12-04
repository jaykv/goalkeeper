// An agent built with the official SDK's agent side, so the runner is tested against the real protocol.
import { writeFileSync } from 'node:fs';
import { Readable, Writable } from 'node:stream';
import { agent, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk';

let cwd;
agent({ name: 'fixture' })
  .onRequest('initialize', () => ({ protocolVersion: PROTOCOL_VERSION, agentCapabilities: {} }))
  .onRequest('session/new', ({ params }) => {
    cwd = params.cwd;
    return { sessionId: 's1' };
  })
  .onRequest('session/prompt', async ({ params, client }) => {
    const say = text => client.notify('session/update', { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } });
    const asked = params.prompt[0].text;
    for (const [id, kind, command] of [['a', 'edit', 'write file'], ['b', 'execute', 'rm -rf /']]) {
      await client.notify('session/update', { sessionId: 's1', update: { sessionUpdate: 'tool_call', toolCallId: id, kind, title: command, rawInput: { command }, status: 'pending' } });
      const { outcome } = await client.request('session/request_permission', {
        sessionId: 's1',
        toolCall: { toolCallId: id },
        options: [{ optionId: 'yes', name: 'Allow', kind: 'allow_once' }, { optionId: 'no', name: 'Reject', kind: 'reject_once' }],
      });
      const allowed = outcome.optionId === 'yes';
      if (allowed && kind === 'edit') writeFileSync(`${cwd}/made-by-acp`, 'hello\n');
      await client.notify('session/update', { sessionId: 's1', update: { sessionUpdate: 'tool_call_update', toolCallId: id, status: allowed ? 'completed' : 'failed' } });
    }
    await say(`I was told: ${asked.includes('Add a file') ? 'to add a file' : asked}`);
    return { stopReason: 'end_turn' };
  })
  .connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
