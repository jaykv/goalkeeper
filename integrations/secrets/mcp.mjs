/**
 * The broker as an agent sees it: one tool over files. The agent needs no network and holds no
 * value; goalkeeper picks the request up, makes it, and leaves the answer.
 *
 * node mcp.mjs <session folder>
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const dir = process.argv[2];
const TOOLS = [
  {
    name: 'secret_request',
    description: 'Make an HTTP request that needs a credential you are not given. Write {{secret:NAME}} in a header value, for example "Authorization": "Bearer {{secret:API_TOKEN}}". Only the hosts and methods a person allowed will work.',
    inputSchema: {
      type: 'object',
      properties: { url: { type: 'string' }, method: { type: 'string' }, headers: { type: 'object', additionalProperties: { type: 'string' } }, body: { type: 'string' } },
      required: ['url', 'headers'],
    },
  },
];

async function ask(args) {
  const base = join(dir, randomUUID());
  writeFileSync(`${base}.tmp`, JSON.stringify(args));
  renameSync(`${base}.tmp`, `${base}.req`);
  for (let waited = 0; waited < 45_000; waited += 50) {
    if (existsSync(`${base}.res`)) {
      const reply = JSON.parse(readFileSync(`${base}.res`, 'utf8'));
      rmSync(`${base}.res`);
      return reply;
    }
    await new Promise(done => setTimeout(done, 50));
  }
  return { error: 'goalkeeper did not answer' };
}

const send = message => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
createInterface({ input: process.stdin }).on('line', async line => {
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    return;
  }
  const { id, method, params } = request;
  if (id === undefined) return;
  if (method === 'initialize') return send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'goalkeeper-secrets', version: '1' } } });
  if (method === 'ping') return send({ id, result: {} });
  if (method === 'tools/list') return send({ id, result: { tools: TOOLS } });
  if (method === 'tools/call' && params.name === 'secret_request') {
    const reply = await ask(params.arguments);
    return send({ id, result: { content: [{ type: 'text', text: reply.error ?? reply.text }], isError: !!reply.error } });
  }
  send({ id, error: { code: -32601, message: `No method "${method}"` } });
});
