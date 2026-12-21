/**
 * Tools for an agent that need an answer from the server, over files: the agent needs no network
 * and no token. file-tools.mjs is the other end.
 */
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ToolServer } from './api.ts';

const script = fileURLToPath(new URL('./file-tools.mjs', import.meta.url));

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: object;
}

interface FileTools {
  tools: ToolSpec[];
  /** What the agent reads back: words, or an MCP result. Throwing tells it what was wrong. */
  call(name: string, args: any): string | object | Promise<string | object>;
  maxCalls?: number;
  /** How long the agent waits for an answer, where one may take a person; 45 seconds unless said. */
  waitMs?: number;
  /** Cleans an error before the agent sees it. */
  scrub?(message: string): string;
}

export function fileToolServer(dir: string, { tools, call, maxCalls = 100, waitMs, scrub = m => m }: FileTools): ToolServer {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, 'tools.json'), JSON.stringify(tools));
  let served = 0;
  const timer = setInterval(() => {
    let names: string[];
    try {
      names = readdirSync(dir).filter(n => n.endsWith('.req'));
    } catch {
      return;
    }
    for (const name of names) {
      const base = join(dir, name.slice(0, -4));
      const raw = readFileSync(`${base}.req`, 'utf8');
      rmSync(`${base}.req`);
      void Promise.resolve()
        .then(() => {
          if (++served > maxCalls) throw new Error('Too many calls in one turn');
          const { tool, args } = JSON.parse(raw);
          if (!tools.some(t => t.name === tool)) throw new Error(`No tool "${tool}"`);
          return call(tool, args ?? {});
        })
        .then(said => (typeof said === 'string' ? { text: said } : { result: said }))
        .catch(error => ({ error: scrub(String(error.cause?.message ?? error.message)) }))
        .then(reply => {
          writeFileSync(`${base}.tmp`, JSON.stringify(reply));
          renameSync(`${base}.tmp`, `${base}.res`);
        })
        // The turn may have ended and taken the folder with it.
        .catch(() => {});
    }
  }, 50);
  timer.unref();
  return {
    command: process.execPath,
    args: [script, dir, ...(waitMs ? [String(waitMs)] : [])],
    async close() {
      clearInterval(timer);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
