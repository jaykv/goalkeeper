/**
 * Memory as an agent sees it, over files: no network and no token.
 *
 * node mcp.mjs <session memory dir>
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

export const TOOLS = [
  {
    name: 'memory_search',
    description: 'Search notes and the records of earlier sessions on this repository, including detail lost to compaction.',
    inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] },
  },
  {
    name: 'memory_read',
    description: 'Read a skill by its name, with or without the leading "!".',
    inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
  },
  {
    name: 'memory_note',
    description: 'Write down something a future session would want, at the moment you learn it. It counts once the record bears it out.',
    inputSchema: { type: 'object', properties: { text: { type: 'string' }, topic: { type: 'string' } }, required: ['text'] },
  },
];

export function callTool(dir, name, args = {}) {
  const read = () => JSON.parse(readFileSync(join(dir, 'memory.json'), 'utf8'));
  if (name === 'memory_search') {
    const words = String(args.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) throw new Error('query is required');
    const found = read()
      .entries.map(entry => ({ entry, score: words.filter(w => entry.toLowerCase().includes(w)).length }))
      .filter(hit => hit.score)
      .sort((a, b) => b.score - a.score)
      .slice(0, 12);
    return found.map(hit => hit.entry).join('\n') || 'Nothing found.';
  }
  if (name === 'memory_read') {
    const skill = read().skills.find(s => s.name === String(args.name ?? '').replace(/^!/, ''));
    if (!skill) throw new Error('No such skill');
    return skill.body;
  }
  if (name === 'memory_note') {
    if (typeof args.text !== 'string' || !args.text.trim()) throw new Error('text is required');
    appendFileSync(join(dir, 'notes.jsonl'), `${JSON.stringify({ text: args.text, topic: args.topic })}\n`);
    return 'Noted.';
  }
  throw new Error(`No tool "${name}"`);
}

function serve([dir]) {
  const send = message => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...message })}\n`);
  createInterface({ input: process.stdin }).on('line', line => {
    let request;
    try {
      request = JSON.parse(line);
    } catch {
      return;
    }
    const { id, method, params } = request;
    if (id === undefined) return;
    if (method === 'initialize') {
      return send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'goalkeeper-memory', version: '1' } } });
    }
    if (method === 'ping') return send({ id, result: {} });
    if (method === 'tools/list') return send({ id, result: { tools: TOOLS } });
    if (method === 'tools/call') {
      try {
        return send({ id, result: { content: [{ type: 'text', text: callTool(dir, params.name, params.arguments) }] } });
      } catch (error) {
        return send({ id, result: { content: [{ type: 'text', text: error.message }], isError: true } });
      }
    }
    send({ id, error: { code: -32601, message: `No method "${method}"` } });
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) serve(process.argv.slice(2));
