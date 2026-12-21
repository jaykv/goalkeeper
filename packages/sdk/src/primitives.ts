/** The product's primitives. Integrations implement them; the kernel knows none of them. */

export type SessionStatus = 'working' | 'waiting' | 'complete' | 'failed';

/**
 * The context you work in: a goal, the repositories it spans, and the Bots on it. The instance is
 * the organization, so anything without a project applies everywhere.
 */
export interface Project {
  id: string;
  name: string;
  goal: string;
  repoIds: string[];
  createdAt: number;
}

/** One conversation with an agent, working in its own clone of a repository. */
export interface Session {
  id: string;
  title: string;
  repoId: string;
  projectId?: string;
  runner: string;
  mode: string;
  status: SessionStatus;
  /** What the agent is doing right now, shown under the title. */
  activity: string;
  createdAt: number;
  updatedAt: number;
  workdir: string;
  branch: string;
  baseSha: string;
  /** The branch differs from where it started, so there is something to review or merge. */
  hasChanges?: boolean;
  /** Something the agent must be told with its next message. */
  notice?: string;
  /** For runners that offer a choice of model. */
  model?: string;
  /** The job it was started for, such as "review" or "keeper", which decides its default agent and model. */
  purpose?: string;
  /** Who chose its agent and model, in plain words: "You", "Bot", "Workflow step", "Who does what". */
  chosenBy?: string;
  botId?: string;
  parentId?: string;
  /** Part of the app itself rather than your work: left out of lists. */
  hidden?: boolean;
  /** What the last turn used, where the runner says. */
  usage?: Usage;
  /** The runner's own conversation id, so a follow-up keeps its context. */
  resumeId?: string;
}

export interface Usage {
  inputTokens?: number;
  outputTokens?: number;
  costUsd?: number;
  /** How much of the model's context the conversation fills, and how much there is. */
  contextTokens?: number;
  contextWindow?: number;
}

/** The tool call behind a step, as its runner reported it. */
export interface StepCall {
  /** The runner's own name for the tool: "Bash", "mcp__ui__ui_show". */
  tool: string;
  /** Its arguments as JSON, cut when long. */
  input?: string;
  ms?: number;
  failed?: boolean;
  /** The call handed work to another agent; that agent's own events carry this step's id as `agent`. */
  subagent?: string;
}

/** A file in a session's own copy that came with a message or a step; `path` is from the top of the copy. */
export interface MessageFile {
  name: string;
  type: string;
  size: number;
  path: string;
}

/** Where something an agent said comes from. */
export interface Source {
  title: string;
  url?: string;
  /** The passage it rests on, in the source's words. */
  quote?: string;
}

/**
 * What a session keeps. `id` is the one the event had while it was being written, so whoever watched it
 * arrive knows it again; `agent` is the id of the step that delegated to the agent it came from.
 */
export type SessionEvent =
  /** `checkpoint` is the commit the files were at before this message. */
  | { type: 'user'; text: string; at: number; checkpoint?: string; person?: boolean; id?: string; files?: MessageFile[] }
  | { type: 'text'; text: string; at: number; id?: string; agent?: string; sources?: Source[] }
  /** What the model reasoned before it answered or acted, where its runner gives it. Shown folded. */
  | { type: 'thought'; text: string; at: number; id?: string; agent?: string; ms?: number }
  | { type: 'step'; verb: string; target: string; output?: string; at: number; id?: string; agent?: string; call?: StepCall; files?: MessageFile[] }
  | { type: 'error'; text: string; at: number }
  /** A turn that finished: how long it took and what it used. */
  | { type: 'turn'; ms: number; usage?: Usage; model?: string; at: number };

/** A standing owner of an outcome. It is given a goal, not a backlog. */
export interface Bot {
  id: string;
  name: string;
  /** With a project, it may delegate into any of that project's repositories. */
  projectId?: string;
  /** Where it works from, and where its measure runs. */
  repoId: string;
  runner: string;
  /** The runner's model; unset is the runner's own default. */
  model?: string;
  /** Who reads its changes for a second opinion; unset, Settings › Who does what decides. */
  reviewer?: { runner: string; model?: string };
  goal: string;
  /** How the person does the job today, in their words. The goal wins where a shorter way exists. */
  process?: string;
  /** "exact": follow the process as written and only suggest changes. Unset: it may find a shorter way. */
  processMode?: 'exact';
  /** How you know the goal is being met, in words. */
  measure: string;
  /** A command a person wrote that prints a number. Only people set it, never an agent. */
  metric?: { command: string; direction: 'up' | 'down' };
  may: string;
  askFirst: string;
  /** Its anti-jobs: what it never does, even when asked, such as "never sends anything". */
  never?: string;
  /** Agents that look at the code separately before the lead decides; 0 for none. */
  investigators?: number;
  /** Minutes between wake-ups; 0 means only when asked. */
  intervalMinutes: number;
  /**
   * Still earning trust: its schedule runs one wake at a time and waits until you have looked at
   * each, and after a few it asks to run on its own. Unset is a Bot that already runs on its own.
   */
  supervised?: boolean;
  /** Its schedule is stopped for now; it still wakes when someone asks. Its interval is kept for when it resumes. */
  paused?: boolean;
  /** The open "run on its own?" question, and how many runs you had looked at when it was asked. */
  trial?: { decisionId?: string; askedAt: number };
  /** What it tried and what was turned down, so it does not repeat itself. */
  memory: string[];
  /** When a person last changed what it is told (goal, process, measure, may, ask first, never); unset, since it was made. */
  briefAt?: number;
  leadSessionId?: string;
  lastWakeAt?: number;
  createdAt: number;
}

export type DecisionKind = 'approve' | 'choose' | 'read';

/** Something only a person can settle: the whole of the "Needs you" inbox. */
export interface Decision {
  id: string;
  kind: DecisionKind;
  title: string;
  detail: string;
  botId?: string;
  sessionId?: string;
  options?: { id: string; label: string; recommended?: boolean }[];
  evidence: { label: string; value: string }[];
  /** What happens on approval, run by whichever integration registered the type. */
  action?: { type: string; payload: Record<string, string> };
  status: 'open' | 'resolved';
  resolution?: string;
  createdAt: number;
  resolvedAt?: number;
  /** Put off by the person: out of the queue and its counts until then. */
  snoozedUntil?: number;
}

/** Open and not snoozed: what counts as waiting for a person right now. */
export const waitingNow = (d: Pick<Decision, 'status' | 'snoozedUntil'>, now = Date.now()): boolean => d.status === 'open' && !(d.snoozedUntil && d.snoozedUntil > now);

export type Verdict = 'pending' | 'held' | 'noisy' | 'not-held';

/** What a change was expected to improve, recorded before the work, measured after. */
export interface Check {
  id: string;
  sessionId: string;
  botId?: string;
  expectation: string;
  command: string;
  direction: 'up' | 'down';
  baseline: number[];
  samples: number[];
  verdict: Verdict;
  createdAt: number;
}

/** How often, in words: "every 15 min", "every hour", "every 4 hours", "every day", "every week". */
export function every(minutes: number): string {
  const units: [number, string][] = [[10_080, 'week'], [1440, 'day'], [60, 'hour']];
  for (const [size, unit] of units) {
    if (minutes >= size && minutes % size === 0) return minutes === size ? `every ${unit}` : `every ${minutes / size} ${unit}s`;
  }
  return minutes >= 120 ? `every ${Math.round(minutes / 60)} hours` : `every ${minutes} min`;
}
