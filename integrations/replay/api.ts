/**
 * Replays: work already done, run again under a different setup. Each past task starts from the
 * commit it started at, so every setup meets the same code; a command scores each result, so no
 * model grades another. The first setup is what you use now, and the rest are what you might switch to.
 */

/** One way of working: an agent and model, and what agents are told on top of (or instead of) today. */
export interface Setup {
  label: string;
  /** Unset: whatever would run now (Who does what, or the runner's default). */
  runner?: string;
  model?: string;
  /** Told to the agent in addition, as a Bot brief or a standard would be. */
  add?: string;
  /** Lines of today's instructions taken out: any line carrying one of these. */
  drop?: string;
}

/** A finished session, pinned to where it started. */
export interface ReplayTask {
  sessionId: string;
  title: string;
  prompt: string;
  /** The commit its copy started from. */
  at: string;
}

export interface Attempt {
  /** The original session's id. */
  task: string;
  /** Index into the replay's setups. */
  setup: number;
  sessionId: string;
  passed?: boolean;
  tokens?: number;
  costUsd?: number;
  ms?: number;
  /** Why it did not pass, briefly. */
  note?: string;
}

export interface Score {
  passed: number;
  total: number;
  tokens: number;
  costUsd: number;
  ms: number;
}

export interface ReplayRun {
  id: string;
  startedAt: number;
  finishedAt?: number;
  attempts: Attempt[];
  /** One per setup, in the replay's order. */
  scores: Score[];
  status: 'running' | 'done' | 'failed';
  /** The setup that passed more than every other; unset when none did. */
  best?: number;
  error?: string;
}

export interface Replay {
  id: string;
  name: string;
  repoId: string;
  projectId?: string;
  /** Replaying a Bot's work: rolling out changes that Bot, not the defaults. */
  botId?: string;
  tasks: ReplayTask[];
  setups: Setup[];
  /** Runs per task per setup. */
  trials: number;
  /** Exit 0 passes. Empty: the repository's gates score it. */
  check?: string;
  createdAt: number;
  runs: ReplayRun[];
  /** The rollout question asked in Needs you, and what the person chose. */
  rollout?: { decisionId: string; runId: string; setup: number; answer?: 'rolled out' | 'kept' };
}
