// An ACP agent that keeps its sessions on disk (in ACP_STATE), can load them, and offers two models.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { agent, ndJsonStream, PROTOCOL_VERSION } from '@agentclientprotocol/sdk';

const dir = process.env.ACP_STATE;
const file = id => join(dir, `${id}.json`);
const read = id => JSON.parse(readFileSync(file(id), 'utf8'));
const save = (id, state) => writeFileSync(file(id), JSON.stringify(state));
const config = model => [
  { id: 'model', name: 'Model', category: 'model', type: 'select', currentValue: model, options: [{ value: 'small-1', name: 'Small' }, { value: 'big-1', name: 'Big' }] },
];

agent({ name: 'fixture-models' })
  .onRequest('initialize', () => ({ protocolVersion: PROTOCOL_VERSION, agentCapabilities: { loadSession: true } }))
  .onRequest('session/new', () => {
    const id = `s-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    save(id, { model: 'small-1', turns: [] });
    return { sessionId: id, configOptions: config('small-1') };
  })
  .onRequest('session/load', async ({ params, client }) => {
    if (!existsSync(file(params.sessionId))) throw new Error('Session not found');
    const state = read(params.sessionId);
    // Replays the history, as the protocol says a load does.
    for (const t of state.turns) await client.notify('session/update', { sessionId: params.sessionId, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `OLD: ${t}` } } });
    return { configOptions: config(state.model) };
  })
  .onRequest('session/set_config_option', ({ params }) => {
    const state = read(params.sessionId);
    state.model = params.value;
    save(params.sessionId, state);
    return { configOptions: config(state.model) };
  })
  .onRequest('session/prompt', async ({ params, client }) => {
    const state = read(params.sessionId);
    const text = params.prompt[0].text;
    state.turns.push(text);
    save(params.sessionId, state);
    await client.notify('session/update', {
      sessionId: params.sessionId,
      update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `turn ${state.turns.length} on ${state.model}, prompt ${text.length} long` } },
    });
    return { stopReason: 'end_turn' };
  })
  .connect(ndJsonStream(Writable.toWeb(process.stdout), Readable.toWeb(process.stdin)));
