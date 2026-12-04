import { execFileSync, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { ServerSetup } from '@goalkeeper/sdk/server';
import { SessionsService, type AgentRunner } from '../sessions/api.ts';
import { readInside } from '../repos/files.ts';
import { createParser } from './parse.ts';

/** Agent shell commands run in Claude Code's OS sandbox, with no way to opt out of it. */
const SETTINGS = JSON.stringify({
  sandbox: { enabled: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false },
});

export function claudeArgs(readOnly: boolean, instructions: string, resumeId?: string): string[] {
  const tools = readOnly ? 'Bash,Read,Glob,Grep' : 'Bash,Read,Edit,Write,Glob,Grep';
  return [
    '--print',
    '--output-format', 'stream-json',
    '--verbose',
    '--tools', tools,
    '--allowedTools', tools,
    '--permission-mode', readOnly ? 'default' : 'acceptEdits',
    '--settings', SETTINGS,
    // No settings from the repository or the user: a settings file an agent wrote must not
    // be able to add hooks or loosen the sandbox on its next turn.
    '--setting-sources', '',
    '--strict-mcp-config',
    ...(process.env.GOALKEEPER_CLAUDE_MODEL ? ['--model', process.env.GOALKEEPER_CLAUDE_MODEL] : []),
    ...(instructions ? ['--append-system-prompt', instructions] : []),
    ...(resumeId ? ['--resume', resumeId] : []),
  ];
}

/** The repository's own guidance, which Claude Code skips when it loads no project settings. */
function repoGuide(workdir: string): string {
  return ['AGENTS.md', 'CLAUDE.md']
    .flatMap(name => {
      try {
        return [`# ${name}\n${readInside(workdir, name).slice(0, 20_000)}`];
      } catch {
        return [];
      }
    })
    .join('\n\n');
}

let installed: boolean | undefined;
const hasCli = () => {
  if (installed === undefined) {
    try {
      execFileSync('claude', ['--version'], { stdio: 'ignore' });
      installed = true;
    } catch {
      installed = false;
    }
  }
  return installed;
};

const runner: AgentRunner = {
  id: 'claude-code',
  label: 'Claude Code',
  unavailable: () => (hasCli() ? undefined : 'the `claude` CLI is not installed'),
  run: ({ session, prompt, instructions, readOnly, env, signal, emit }) =>
    new Promise((resolve, reject) => {
      // Each session stands alone: no memory carried in from, or written to, your own Claude Code.
      const childEnv: NodeJS.ProcessEnv = { ...process.env, ...env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' };
      // Set when the server itself was started from inside a Claude Code session.
      delete childEnv.CLAUDECODE;
      delete childEnv.CLAUDE_CODE_ENTRYPOINT;
      const child = spawn('claude', claudeArgs(readOnly, [instructions, repoGuide(session.workdir)].filter(Boolean).join('\n\n'), session.resumeId), {
        cwd: session.workdir,
        env: childEnv,
        signal,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const parser = createParser(session.workdir, emit);
      let stderr = '';
      createInterface({ input: child.stdout }).on('line', parser.line);
      child.stderr.on('data', chunk => (stderr = (stderr + chunk).slice(-2000)));
      child.on('error', reject);
      child.on('close', code => {
        if (code === 0 && !parser.state.error) resolve({ resumeId: parser.state.resumeId });
        else reject(new Error(parser.state.error || stderr.trim() || `claude exited with ${code}`));
      });
      child.stdin.end(prompt);
    }),
};

const setup: ServerSetup = ctx => ctx.use(SessionsService).registerRunner(runner);
export default setup;
