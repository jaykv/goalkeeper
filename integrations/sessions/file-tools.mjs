// An MCP server over files, for file-tools.ts. node file-tools.mjs <folder> [how long to wait for an answer, ms]
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const dir = process.argv[2];
const patience = Number(process.argv[3]) || 45_000;

async function ask(tool, args) {
  const base = join(dir, randomUUID());
  writeFileSync(`${base}.tmp`, JSON.stringify({ tool, args }));
  renameSync(`${base}.tmp`, `${base}.req`);
  for (let waited = 0; waited < patience; waited += 50) {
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
  if (method === 'initialize') return send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'goalkeeper', version: '1' } } });
  if (method === 'ping') return send({ id, result: {} });
  if (method === 'tools/list') return send({ id, result: { tools: JSON.parse(readFileSync(join(dir, 'tools.json'), 'utf8')) } });
  if (method === 'tools/call') {
    const reply = await ask(params.name, params.arguments);
    return send({ id, result: reply.result ?? { content: [{ type: 'text', text: reply.error ?? reply.text }], isError: !!reply.error } });
  }
  send({ id, error: { code: -32601, message: `No method "${method}"` } });
});
