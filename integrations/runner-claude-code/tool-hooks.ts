/** The server's side of tool-hook.mjs: answers the questions it leaves in a folder. */
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ToolHooks } from '../sessions/api.ts';

const script = fileURLToPath(new URL('./tool-hook.mjs', import.meta.url));
const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

export async function answer(raw: string, hooks: ToolHooks): Promise<object> {
  const event = JSON.parse(raw);
  const call = { tool: String(event.tool_name), input: event.tool_input };
  if (event.hook_event_name === 'PreToolUse') return hooks.before(call);
  return hooks.after({ ...call, output: event.tool_response });
}

export function serveToolHooks(dir: string, hooks: ToolHooks) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const timer = setInterval(() => {
    for (const name of readdirSync(dir).filter(n => n.endsWith('.req'))) {
      const base = join(dir, name.slice(0, -4));
      const raw = readFileSync(`${base}.req`, 'utf8');
      rmSync(`${base}.req`);
      void answer(raw, hooks)
        .catch(error => ({ deny: `A hook failed: ${error.message}` }))
        .then(reply => {
          writeFileSync(`${base}.tmp`, JSON.stringify(reply));
          renameSync(`${base}.tmp`, `${base}.res`);
        })
        // The turn may have ended and taken the folder with it.
        .catch(() => {});
    }
  }, 20);
  const entry = [{ matcher: '*', hooks: [{ type: 'command', command: `${quote(process.execPath)} ${quote(script)} ${quote(dir)}`, timeout: 60 }] }];
  return {
    settings: { PreToolUse: entry, PostToolUse: entry },
    close() {
      clearInterval(timer);
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
