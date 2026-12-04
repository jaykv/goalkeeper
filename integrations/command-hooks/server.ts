import { spawn } from 'node:child_process';
import type { ServerSetup } from '@goalkeeper/sdk/server';
import { ToolCallHook, ToolResultHook, TurnHook } from '../sessions/api.ts';

type Event = 'PreToolUse' | 'PostToolUse' | 'Stop';

interface Entry {
  matcher: RegExp;
  command: string;
}

/** Takes the short form, or Claude Code's own `{matcher, hooks: [{type, command}]}`. */
export function parseHooks(text: string): Record<Event, Entry[]> {
  const given = JSON.parse(text) as Record<string, any[]>;
  const out: Record<Event, Entry[]> = { PreToolUse: [], PostToolUse: [], Stop: [] };
  for (const [event, entries] of Object.entries(given.hooks ?? given)) {
    if (!(event in out)) throw new Error(`No hook event "${event}": use PreToolUse, PostToolUse or Stop`);
    for (const entry of entries as any[]) {
      const matcher = entry.matcher && entry.matcher !== '*' ? new RegExp(`^(?:${entry.matcher})$`) : /(?:)/;
      for (const { command } of entry.hooks ?? [entry]) {
        if (typeof command !== 'string' || !command) throw new Error(`A ${event} hook needs a command`);
        out[event as Event].push({ matcher, command });
      }
    }
  }
  return out;
}

const LIMIT_MS = 20_000;

const run = (command: string, input: object, cwd: string) =>
  new Promise<{ code: number | null; out: string; err: string }>(done => {
    // Not in the session's copy: a relative path there would run whatever the agent wrote.
    const child = spawn('sh', ['-c', command], { cwd, env: { PATH: process.env.PATH, HOME: process.env.HOME }, timeout: LIMIT_MS, killSignal: 'SIGKILL' });
    let out = '';
    let err = '';
    child.stdout.on('data', d => (out = (out + d).slice(-8000)));
    child.stderr.on('data', d => (err = (err + d).slice(-2000)));
    child.on('error', error => done({ code: null, out, err: error.message }));
    child.on('close', code => done({ code, out, err }));
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify(input));
  });

const json = (text: string) => {
  try {
    return JSON.parse(text).hookSpecificOutput ?? JSON.parse(text);
  } catch {
    return {};
  }
};

const setup: ServerSetup = ctx => {
  const hooks = parseHooks(ctx.env('GOALKEEPER_COMMAND_HOOKS')!);
  const matching = (event: Event, tool: string) => hooks[event].filter(h => h.matcher.test(tool));

  if (hooks.PreToolUse.length) {
    ctx.before(ToolCallHook, async call => {
      let input = call.input;
      for (const hook of matching('PreToolUse', call.tool)) {
        const result = await run(hook.command, { hook_event_name: 'PreToolUse', tool_name: call.tool, tool_input: input, session_id: call.session.id, cwd: call.session.workdir }, ctx.dataDir);
        // No answer is not a yes.
        if (result.code === null) throw new Error(`The hook did not finish: ${hook.command}`);
        if (result.code === 2) throw new Error(result.err.trim() || 'Blocked by a hook');
        const said = json(result.out);
        if (said.permissionDecision === 'deny' || said.decision === 'block') throw new Error(said.permissionDecisionReason ?? said.reason ?? 'Blocked by a hook');
        if (result.code !== 0) console.error(`Hook exited ${result.code}: ${hook.command}: ${result.err}`);
        input = said.updatedInput ?? input;
      }
      return { ...call, input };
    });
  }
  if (hooks.PostToolUse.length) {
    ctx.before(ToolResultHook, async result => {
      const notes: string[] = [];
      for (const hook of matching('PostToolUse', result.tool)) {
        const ran = await run(hook.command, { hook_event_name: 'PostToolUse', tool_name: result.tool, tool_input: result.input, tool_response: result.output, session_id: result.session.id, cwd: result.session.workdir }, ctx.dataDir);
        const note = ran.code === 2 ? ran.err.trim() : json(ran.out).additionalContext;
        if (note) notes.push(note);
      }
      if (notes.length) return { ...result, feedback: [result.feedback, ...notes].filter(Boolean).join('\n') };
    });
  }
  if (hooks.Stop.length) {
    ctx.after(TurnHook, async session => {
      for (const hook of hooks.Stop) {
        const ran = await run(hook.command, { hook_event_name: 'Stop', session_id: session.id, cwd: session.workdir, status: session.status }, ctx.dataDir);
        if (ran.code !== 0) throw new Error(`Stop hook ${ran.code === null ? 'did not finish' : `exited ${ran.code}`}: ${ran.err.trim() || hook.command}`);
      }
    });
  }
};
export default setup;
