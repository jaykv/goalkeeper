/**
 * Claude Code runs this before and after each tool call, outside the agent's sandbox. It asks the
 * server, over files, what the mods say. If it cannot get an answer before a call, the call is
 * blocked: Claude Code's own default would be to carry on.
 *
 * node tool-hook.mjs <exchange dir>
 */
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Long, because the answer may be a person's (Ask me first), who gets 15 minutes.
const WAIT_MS = Number(process.env.GOALKEEPER_HOOK_WAIT_MS) || 16 * 60_000;

const input = await new Promise(resolve => {
  let text = '';
  process.stdin.on('data', chunk => (text += chunk)).on('end', () => resolve(text));
});

let before = true;
try {
  const event = JSON.parse(input);
  before = event.hook_event_name === 'PreToolUse';
  const base = join(process.argv[2], randomUUID());
  writeFileSync(`${base}.tmp`, input);
  renameSync(`${base}.tmp`, `${base}.req`);
  const until = Date.now() + WAIT_MS;
  while (!existsSync(`${base}.res`)) {
    if (Date.now() > until) throw new Error('goalkeeper did not answer');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  const answer = JSON.parse(readFileSync(`${base}.res`, 'utf8'));
  rmSync(`${base}.res`);
  const output = before
    ? answer.deny
      ? { permissionDecision: 'deny', permissionDecisionReason: answer.deny }
      : answer.input && { permissionDecision: 'allow', updatedInput: answer.input }
    : answer.feedback && { additionalContext: answer.feedback };
  if (output) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event.hook_event_name, ...output } }));
} catch (error) {
  process.stderr.write(`goalkeeper hook: ${error.message}`);
  // 2 blocks the call and tells the agent why.
  process.exit(before ? 2 : 1);
}
