import { defineService } from '@goalkeeper/sdk/server';

/** One piece of agent judgment, and the tasks that show whether it helps. */
export interface Eval {
  id: string;
  name: string;
  repoId: string;
  /** The rule, skill or prompt under test, exactly as an agent would be told it. */
  subject: string;
  /** Real tasks from this repository, one per line as a person wrote them. */
  cases: string[];
  /** Exit 0 passes. Empty: the repository's gates score it. */
  check?: string;
  /** Runs per case per arm. */
  trials: number;
  runner?: string;
  model?: string;
  createdAt: number;
  runs: EvalRun[];
}

export type Arm = 'with' | 'without';

export interface Trial {
  case: string;
  arm: Arm;
  sessionId: string;
  passed?: boolean;
  tokens?: number;
  /** Why it did not pass, briefly. */
  note?: string;
}

export interface Tally {
  passed: number;
  total: number;
  tokens: number;
}

export type Verdict = 'helps' | 'hurts' | 'no difference' | 'running' | 'failed';

export interface EvalRun {
  id: string;
  startedAt: number;
  finishedAt?: number;
  trials: Trial[];
  with: Tally;
  without: Tally;
  verdict: Verdict;
  error?: string;
}

interface Evals {
  list(): Eval[];
  /** Starts a run; resolves when it is scored. */
  run(id: string): Promise<EvalRun>;
}

export const EvalsService = defineService<Evals>('evals');

/** Takes every line carrying the subject out of an agent's instructions. */
export { strip } from './score.ts';
