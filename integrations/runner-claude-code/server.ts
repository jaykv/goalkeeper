import { mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { ServerSetup } from '@goalkeeper/sdk/server';
import { SessionsService, type AgentRunner, type RunRequest, type ToolServer } from '../sessions/api.ts';
import { readInside } from '../repos/files.ts';
import { createParser } from './parse.ts';
import { serveToolHooks } from './tool-hooks.ts';

/** Agent shell commands run in Claude Code's OS sandbox, with no way to opt out of it. */
export const sandboxSettings = (network: RunRequest['network'], private_: string[] = [], hooks?: object) =>
  JSON.stringify({
    ...(hooks ? { hooks } : {}),
    // The server's own records, provider keys and secrets among them.
    permissions: { deny: private_.map(path => `Read(/${path}/**)`) },
    sandbox: {
      filesystem: { denyRead: private_ },
      enabled: true,
      // If the sandbox cannot start, the agent does not run at all.
      failIfUnavailable: true,
      autoAllowBashIfSandboxed: true,
      allowUnsandboxedCommands: false,
      network: { allowedDomains: network.allowedHosts, allowLocalBinding: network.localServer },
    },
  });

export function claudeArgs(
  readOnly: boolean,
  instructions: string,
  resumeId?: string,
  servers: Record<string, ToolServer> = {},
  network: RunRequest['network'] = { allowedHosts: [], localServer: false },
  private_: string[] = [],
  hooks?: object,
): string[] {
  const tools = readOnly ? 'Bash,Read,Glob,Grep' : 'Bash,Read,Edit,Write,Glob,Grep';
  const allowed = [tools, ...Object.keys(servers).map(name => `mcp__${name}`)].join(',');
  return [
    '--print',
    '--output-format', 'stream-json',
    '--verbose',
    '--tools', tools,
    '--allowedTools', allowed,
    '--include-partial-messages',
    ...(Object.keys(servers).length ? ['--mcp-config', JSON.stringify({ mcpServers: servers })] : []),
    '--permission-mode', readOnly ? 'default' : 'acceptEdits',
    '--settings', sandboxSettings(network, private_, hooks),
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

/** Only what Claude Code's own MCP configuration understands. */
const mcpServers = (tools: Record<string, ToolServer>) =>
  Object.fromEntries(Object.entries(tools).map(([name, { command, args, env }]) => [name, { command, args, env }]));

const LINGER_MS = 5000;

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

const runner = (private_: string[], exchange: string): AgentRunner => ({
  id: 'claude-code',
  label: 'Claude Code',
  unavailable: () => (hasCli() ? undefined : 'the `claude` CLI is not installed'),
  run: ({ session, prompt, instructions, readOnly, env, tools, network, signal, emit, toolHooks }) =>
    new Promise((resolve, reject) => {
      // Each session stands alone: no memory carried in from, or written to, your own Claude Code.
      const childEnv: NodeJS.ProcessEnv = { ...process.env, ...env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' };
      // Set when the server itself was started from inside a Claude Code session.
      delete childEnv.CLAUDECODE;
      delete childEnv.CLAUDE_CODE_ENTRYPOINT;
      const mods = toolHooks && serveToolHooks(join(exchange, session.id), toolHooks);
      const child = spawn('claude', claudeArgs(readOnly, [instructions, repoGuide(session.workdir)].filter(Boolean).join('\n\n'), session.resumeId, mcpServers(tools), network, private_, mods?.settings), {
        cwd: session.workdir,
        env: childEnv,
        signal,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const parser = createParser(session.workdir, emit);
      let stderr = '';
      // A server the agent left running in the background keeps the CLI alive after its answer.
      // Give it a moment to leave by itself, then stop it, which takes its background tasks too.
      let linger: NodeJS.Timeout | undefined;
      createInterface({ input: child.stdout }).on('line', line => {
        parser.line(line);
        if (parser.state.done) linger ??= setTimeout(() => child.kill('SIGTERM'), LINGER_MS);
      });
      child.stderr.on('data', chunk => (stderr = (stderr + chunk).slice(-2000)));
      child.on('error', error => {
        mods?.close();
        reject(error);
      });
      child.on('close', code => {
        clearTimeout(linger);
        mods?.close();
        if ((code === 0 || parser.state.done) && !parser.state.error) resolve({ resumeId: parser.state.resumeId, usage: parser.state.usage });
        else reject(new Error(parser.state.error || stderr.trim() || `claude exited with ${code}`));
      });
      child.stdin.end(prompt);
    }),
});

const records = (dataDir: string) => {
  mkdirSync(join(dataDir, 'data'), { recursive: true, mode: 0o700 });
  return realpathSync(join(dataDir, 'data'));
};

const setup: ServerSetup = ctx => ctx.use(SessionsService).registerRunner(runner([records(ctx.dataDir)], join(ctx.dataDir, 'tool-hooks')));
export default setup;
