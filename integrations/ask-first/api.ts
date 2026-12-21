/** Ask me first: which tool calls stop to ask a person, and what is waiting on an answer. */
import { defineService } from '@goalkeeper/sdk/server';


/** How much a session asks before doing. */
export type Level = 'never' | 'commands' | 'changes';
export const LEVELS: { id: Level; label: string; hint: string }[] = [
  { id: 'never', label: 'Never asks', hint: 'The agent works inside its sandbox without stopping.' },
  { id: 'commands', label: 'Asks before commands', hint: 'It stops before running any command and waits for you.' },
  { id: 'changes', label: 'Asks before any change', hint: 'It stops before running a command or writing a file.' },
];

type Kind = 'command' | 'edit' | 'network' | 'other';

/** What a tool call is, whichever agent made it: Claude Code's Bash, Mastra's execute_command, ACP's execute. */
export function kindOf(tool: string): Kind {
  const name = tool.replace(/^acp:/, '').replace(/^mastra_workspace_/, '').replace(/^mcp__[^_]+__/, '').toLowerCase();
  if (/^(bash|shell|execute|execute_command|run_command|terminal)$/.test(name)) return 'command';
  if (/^(edit|multiedit|write|write_file|edit_file|str_replace|notebookedit|delete|move|create)$/.test(name)) return 'edit';
  if (/^(fetch|webfetch|web_fetch)$/.test(name)) return 'network';
  return 'other';
}

export const asks = (level: Level, kind: Kind) =>
  level === 'changes' ? kind === 'command' || kind === 'edit' : level === 'commands' ? kind === 'command' : false;

/** The words a person reads on the card: the command itself, or the file. */
export function described(kind: Kind, input: unknown, workdir: string): string {
  const args = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const strip = (v: string) => v.replace(`${workdir}/`, '');
  const pick = (...keys: string[]) => keys.map(k => args[k]).find(v => typeof v === 'string' && v.trim()) as string | undefined;
  if (kind === 'command') return strip(pick('command', 'cmd', 'title') ?? JSON.stringify(input)).slice(0, 2000);
  if (kind === 'edit') return strip(pick('file_path', 'path', 'title') ?? JSON.stringify(input)).slice(0, 500);
  return strip(pick('url', 'title') ?? JSON.stringify(input)).slice(0, 500);
}

export interface Ask {
  id: string;
  sessionId: string;
  kind: Kind;
  /** The command, or the file it would write. */
  what: string;
  /** Why the agent wants it, where it said. */
  why?: string;
  /** What it would run or write to, where a person may change it before allowing it. */
  editable?: string;
  at: number;
}

export type Answer = 'allow' | 'always' | 'deny';

/** For an integration that starts sessions for people elsewhere. */
export const AskFirstService = defineService<{ choose(sessionId: string, level: Level): void }>('ask-first');
