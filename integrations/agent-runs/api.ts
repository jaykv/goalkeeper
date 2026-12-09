/** Runs: one record per turn an agent took, whichever agent ran it. Types and the pure parts, so a test can hold them. */
import type { SessionEvent } from '@goalkeeper/sdk';

interface FileChange {
  path: string;
  added: number;
  removed: number;
}

export interface AgentRun {
  /** `<sessionId>:<turn>` */
  id: string;
  sessionId: string;
  /** Which turn of the session, from 0: the position of its message among the person's and others' messages. */
  turn: number;
  title: string;
  repoId: string;
  runner: string;
  model?: string;
  purpose?: string;
  chosenBy?: string;
  botId?: string;
  /** The message that started it, as the chat shows it. */
  prompt: string;
  /** A person typed it, so trying it again sends the same words. */
  person: boolean;
  startedAt: number;
  endedAt: number;
  status: 'complete' | 'failed' | 'stopped';
  error?: string;
  costUsd?: number;
  tokens?: number;
  /** The commit before the turn and after it; the same when it changed nothing. */
  from?: string;
  to?: string;
  files: FileChange[];
  /** The last thing it said, cut short. */
  said?: string;
}

/** A turn still going, built fresh from the session on each read. */
export interface LiveRun {
  id: string;
  sessionId: string;
  title: string;
  runner: string;
  model?: string;
  purpose?: string;
  prompt: string;
  startedAt: number;
  activity: string;
  /** The end of the reply being written right now. */
  writing: string;
  /** Steps it has taken this turn, newest last. */
  steps: { verb: string; target: string }[];
}

/** The latest turn in a session's record: where it starts, what started it, and how it ended. */
export function lastTurn(events: SessionEvent[]) {
  const start = events.findLastIndex(e => e.type === 'user');
  if (start < 0) return undefined;
  const user = events[start] as Extract<SessionEvent, { type: 'user' }>;
  const rest = events.slice(start + 1);
  const error = rest.findLast(e => e.type === 'error') as Extract<SessionEvent, { type: 'error' }> | undefined;
  const said = rest.findLast(e => e.type === 'text') as Extract<SessionEvent, { type: 'text' }> | undefined;
  return {
    turn: events.filter(e => e.type === 'user').length - 1,
    user,
    steps: rest.flatMap(e => (e.type === 'step' ? [{ verb: e.verb, target: e.target }] : [])),
    error: error?.text,
    said: said?.text,
  };
}

/** `git diff --numstat` output as files; binary files count as one changed line. */
export function parseNumstat(text: string): FileChange[] {
  return text
    .split('\n')
    .filter(Boolean)
    .map(line => {
      const [added, removed, ...path] = line.split('\t');
      const n = (v?: string) => (v === '-' ? 1 : Number(v) || 0);
      return { path: path.join('\t'), added: n(added), removed: n(removed) };
    });
}

/** Totals for the strip above the list: today's runs, spend, failures and the middle duration. */
export function totals(runs: AgentRun[], since: number) {
  const today = runs.filter(r => r.endedAt >= since);
  const ms = today.map(r => r.endedAt - r.startedAt).sort((a, b) => a - b);
  return {
    runs: today.length,
    costUsd: today.reduce((sum, r) => sum + (r.costUsd ?? 0), 0),
    failed: today.filter(r => r.status === 'failed').length,
    medianMs: ms.length ? ms[Math.floor((ms.length - 1) / 2)]! : 0,
    lines: today.reduce((sum, r) => sum + r.files.reduce((n, f) => n + f.added + f.removed, 0), 0),
  };
}
