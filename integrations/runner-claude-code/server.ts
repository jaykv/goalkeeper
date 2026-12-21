import { statSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { ServerSetup } from '@goalkeeper/sdk/server';
import { SessionsService, transcript, type AgentRunner, type RunRequest, type RunnerModel, type ToolServer } from '../sessions/api.ts';
import { readInside } from '../repos/api.ts';
import { othersSignIns } from '../runner-acp/api.ts';
import { createParser, planFrom } from './parse.ts';
import { serveToolHooks } from './tool-hooks.ts';

const isFile = (path: string) => {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
};

/** Agent shell commands run in Claude Code's OS sandbox, with no way to opt out of it. */
const sandboxSettings = (network: RunRequest['network'], private_: string[] = [], hooks?: object) =>
  JSON.stringify({
    ...(hooks ? { hooks } : {}),
    // The server's own records, provider keys and secrets among them.
    permissions: { deny: private_.map(path => (isFile(path) ? `Read(/${path})` : `Read(/${path}/**)`)) },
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
  /** Already in Claude Code's own shape. */
  servers: Record<string, object> = {},
  network: RunRequest['network'] = { allowedHosts: [], localServer: false },
  private_: string[] = [],
  hooks?: object,
  /** One of MODELS; 'default' or nothing leaves it to GOALKEEPER_CLAUDE_MODEL or the CLI. */
  model?: string,
): string[] {
  const chosen = model && model !== 'default' ? model : process.env.GOALKEEPER_CLAUDE_MODEL;
  // Its plan (TodoWrite in older versions, tasks in newer ones) and helpers of its own, which get these same
  // tools and the same sandbox. Not the web tools: they would reach past the hosts its sandbox is allowed.
  const plan = 'TodoWrite,TaskCreate,TaskUpdate';
  const tools = readOnly ? `Bash,Read,Glob,Grep,${plan}` : `Bash,Read,Edit,Write,Glob,Grep,Task,${plan}`;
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
    ...(chosen ? ['--model', chosen] : []),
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
  Object.fromEntries(
    Object.entries(tools).map(([name, { command, args, env, url, headers }]) => [name, url ? { type: 'http', url, headers } : { command, args, env }]),
  );

const LINGER_MS = 5000;

/** The CLI's own aliases, which follow its newest model of each kind. */
export const MODELS: RunnerModel[] = [
  { id: 'default', label: 'Claude Code default' },
  { id: 'opus', label: 'Opus (strongest)', tier: 'strongest' },
  { id: 'sonnet', label: 'Sonnet (balanced)', tier: 'balanced' },
  { id: 'haiku', label: 'Haiku (fastest)', tier: 'fast' },
];

/** What the CLI says it can do; empty when it is not there. */
let help: string | undefined;
const cliHelp = () => {
  if (help === undefined) {
    try {
      help = execFileSync('claude', ['--help'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) || ' ';
    } catch {
      help = '';
    }
  }
  return help;
};
const hasCli = () => !!cliHelp();
/** Newer versions also send what its helpers say; an older one would refuse to start with the option. */
const extraArgs = () => (cliHelp().includes('--forward-subagent-text') ? ['--forward-subagent-text'] : []);

const runner = (private_: string[], exchange: string): AgentRunner => ({
  id: 'claude-code',
  label: 'Claude Code',
  unavailable: () => (hasCli() ? undefined : 'the `claude` CLI is not installed'),
  models: () => MODELS,
  run: ({ session, prompt, instructions, history, readOnly, env, tools, network, signal, emit, toolHooks }) =>
    new Promise((resolve, reject) => {
      // Each session stands alone: no memory carried in from, or written to, your own Claude Code.
      const childEnv: NodeJS.ProcessEnv = { ...process.env, ...env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' };
      // Set when the server itself was started from inside a Claude Code session.
      delete childEnv.CLAUDECODE;
      delete childEnv.CLAUDE_CODE_ENTRYPOINT;
      const mods = toolHooks && serveToolHooks(join(exchange, session.id), toolHooks);
      const child = spawn('claude', [...claudeArgs(readOnly, [instructions, repoGuide(session.workdir)].filter(Boolean).join('\n\n'), session.resumeId, mcpServers(tools), network, private_, mods?.settings, session.model), ...extraArgs()], {
        cwd: session.workdir,
        env: childEnv,
        signal,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      const parser = createParser(session.workdir, emit, session.resumeId ? planFrom(history) : undefined);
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
      // A session branched from another has a past Claude Code does not know.
      const earlier = session.resumeId ? '' : transcript(history);
      child.stdin.end(earlier ? `Earlier in this session:\n${earlier}\n\nNow: ${prompt}` : prompt);
    }),
});

// Other agents' sign-ins too: a command Claude Code runs cannot copy Codex's token.
const setup: ServerSetup = ctx => ctx.use(SessionsService).registerRunner(runner([...ctx.privatePaths, ...othersSignIns('claude')], join(ctx.dataDir, 'tool-hooks')));
export default setup;
