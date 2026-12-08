/**
 * The coding agents goalkeeper knows how to find and run. Each keeps its own sign-in, in its own
 * folder: goalkeeper runs the CLI the person already uses and never reads, copies or stores it.
 * The ACP launch commands follow the ACP registry (cdn.agentclientprotocol.com); the sign-in checks
 * follow T3 Code's (MIT), which reads `claude auth status --json` the same way.
 */
export interface Harness {
  id: string;
  label: string;
  maker: string;
  /** The program that says it is installed (`--version`) and holds the sign-in. */
  cli: string;
  /** How goalkeeper talks to it. Native ones have their own runner integration. */
  runs: { native: string } | { acp: { command: string; args: string[]; env?: Record<string, string> } };
  /** How to ask the CLI whether it is signed in. Left out: it says so the first time it runs. */
  status?: { args: string[]; read: 'claude-json' | 'exit-code' };
  /** What a person types in a terminal on this machine to sign in. */
  signIn: string;
  /** The same sign-in, as arguments goalkeeper can start for them from the page. Left out: terminal only. */
  login?: string[];
  install: string;
  /** Anything a person should know before turning it on. */
  note?: string;
}

export const HARNESSES: Harness[] = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    maker: 'Anthropic',
    cli: 'claude',
    runs: { native: 'claude-code' },
    status: { args: ['auth', 'status', '--json'], read: 'claude-json' },
    signIn: 'claude auth login',
    login: ['auth', 'login'],
    install: 'https://code.claude.com/docs/en/setup',
  },
  {
    id: 'codex',
    label: 'Codex',
    maker: 'OpenAI',
    cli: 'codex',
    runs: { acp: { command: 'npx', args: ['-y', '@agentclientprotocol/codex-acp@1.1.9'] } },
    status: { args: ['login', 'status'], read: 'exit-code' },
    signIn: 'codex login',
    login: ['login'],
    install: 'https://developers.openai.com/codex/cli',
    note: 'Runs through codex-acp, which npx fetches the first time.',
  },
  {
    id: 'gemini',
    label: 'Gemini CLI',
    maker: 'Google',
    cli: 'gemini',
    runs: { acp: { command: 'gemini', args: ['--acp'] } },
    signIn: 'gemini   (then choose "Sign in with Google")',
    install: 'https://github.com/google-gemini/gemini-cli',
  },
  {
    id: 'opencode',
    label: 'OpenCode',
    maker: 'OpenCode',
    cli: 'opencode',
    runs: { acp: { command: 'opencode', args: ['acp'] } },
    signIn: 'opencode auth login',
    install: 'https://opencode.ai',
  },
  {
    id: 'cursor',
    label: 'Cursor',
    maker: 'Cursor',
    cli: 'cursor-agent',
    runs: { acp: { command: 'cursor-agent', args: ['acp'] } },
    signIn: 'cursor-agent login',
    install: 'https://cursor.com/cli',
  },
  {
    id: 'copilot',
    label: 'GitHub Copilot',
    maker: 'GitHub',
    cli: 'copilot',
    runs: { acp: { command: 'copilot', args: ['--acp'] } },
    signIn: 'copilot   (then type /login)',
    install: 'https://github.com/github/copilot-cli',
  },
  {
    id: 'antigravity',
    label: 'Antigravity',
    maker: 'Google',
    cli: 'agy',
    runs: { acp: { command: 'agy', args: ['acp'] } },
    signIn: 'agy acp --login   (opens a Google sign-in link)',
    install: 'https://antigravity.google',
  },
  {
    id: 'pi',
    label: 'Pi',
    maker: 'Pi',
    cli: 'pi',
    runs: { acp: { command: 'npx', args: ['-y', 'pi-acp@0.0.33'] } },
    signIn: 'pi   (then type /login)',
    install: 'https://github.com/badlogic/pi-mono',
    note: 'Runs through pi-acp, which npx fetches the first time.',
  },
  {
    id: 'omp',
    label: 'Oh My Pi',
    maker: 'Oh My Pi',
    cli: 'omp',
    runs: { acp: { command: 'omp', args: ['acp'] } },
    signIn: 'omp   (then type /login)',
    install: 'https://github.com/can1357/oh-my-pi',
  },
  {
    id: 'hermes',
    label: 'Hermes Agent',
    maker: 'Nous Research',
    cli: 'hermes',
    runs: { acp: { command: 'hermes', args: ['acp'] } },
    signIn: 'hermes setup   (picks a model provider and signs in)',
    install: 'https://hermes-agent.nousresearch.com/docs',
  },
  {
    id: 'goose',
    label: 'goose',
    maker: 'Block',
    cli: 'goose',
    runs: { acp: { command: 'goose', args: ['acp'] } },
    signIn: 'goose configure',
    install: 'https://block.github.io/goose/',
  },
];

/** The runner a turned-on ACP agent registers as. */
export const runnerId = (h: Harness) => ('native' in h.runs ? h.runs.native : `harness-${h.id}`);

export interface SignIn {
  /** undefined: this agent cannot be asked, so it will say when it first runs. */
  signedIn?: boolean;
  /** Who, or how, in the CLI's own words, where it says. */
  as?: string;
}

/** What the CLI said about its sign-in. */
export function readSignIn(read: NonNullable<Harness['status']>['read'], exitCode: number, stdout: string): SignIn {
  if (read === 'exit-code') {
    const line = stdout.split('\n').map(l => l.trim()).find(Boolean);
    return { signedIn: exitCode === 0, as: exitCode === 0 ? line?.slice(0, 120) : undefined };
  }
  try {
    const said = JSON.parse(stdout) as Record<string, unknown>;
    if (typeof said.loggedIn !== 'boolean') return {};
    const words = ['email', 'subscriptionType', 'authMethod'].map(k => said[k]).filter((v): v is string => typeof v === 'string' && !!v);
    return { signedIn: exitCode === 0 && said.loggedIn, as: said.loggedIn && words.length ? words.join(' · ').slice(0, 120) : undefined };
  } catch {
    return {};
  }
}

/** How one agent is on this machine right now. */
export interface HarnessState {
  id: string;
  label: string;
  maker: string;
  runner: string;
  native: boolean;
  installed: boolean;
  version?: string;
  signIn: SignIn;
  signInCommand: string;
  /** goalkeeper can start its sign-in from the page. */
  canSignIn: boolean;
  install: string;
  note?: string;
  /** ACP agents only: a person turned it on. Native ones are on while their integration is. */
  on: boolean;
  /** Our records are hidden from it (Claude Code's own sandbox, sandbox-exec, or bubblewrap). */
  sandboxed: boolean;
  models: { id: string; label: string }[];
  checkedAt: number;
}
