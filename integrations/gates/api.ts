import { defineService } from '@goalkeeper/sdk/server';

/**
 * Where a gate sits among the ways a codebase checks itself, cheapest and surest first. Agent
 * judgment is not a layer here: what a command can decide, a command decides.
 */
export const LAYERS = {
  static: 'Static analysis: types, lint, formatting, import boundaries, dead code',
  tests: 'Tests: integration, snapshot, golden, contract, mutation',
  formal: 'Formal: model checking, proofs, solvers, contracts',
  runtime: 'Runtime: smoke and end-to-end runs, fuzzing, invariants, simulation',
  evals: 'Evals: does a rule, skill or prompt actually improve results',
} as const;
export type Layer = keyof typeof LAYERS;

export interface Gate {
  id: string;
  repoId: string;
  /** What a person calls it, such as "Types". */
  name: string;
  layer: Layer;
  /** Run in the change's copy, inside the sandbox. Exit 0 passes. */
  command: string;
  createdAt: number;
}

export interface GateResult {
  gateId: string;
  name: string;
  passed: boolean;
  exitCode: number;
  /** The end of what it printed, enough to fix it from. */
  output: string;
  ms: number;
}

/** What a gate run on one change found. */
export interface GateRun {
  id: string;
  sessionId: string;
  repoId: string;
  botId?: string;
  /** Rounds sent back to the agent with the failures before this result. */
  revisions: number;
  results: GateResult[];
  passed: boolean;
  createdAt: number;
}

/** A gate the repository already has the makings of, found in its own files. */
export interface Suggestion {
  name: string;
  layer: Layer;
  command: string;
  /** Where it was found, such as "package.json scripts.lint". */
  from: string;
}

export interface Gates {
  list(repoId?: string): Gate[];
  /** Runs a repository's gates in a copy of its code. */
  run(repoId: string, workdir: string): Promise<GateResult[]>;
  runs(): GateRun[];
  /** Runs any command the same way a gate runs: in the sandbox, in that copy. */
  command(name: string, command: string, workdir: string): Promise<GateResult>;
}

/** One line for the person: which passed, which did not. */
export const summary = (results: GateResult[], revisions: number) => {
  const failed = results.filter(r => !r.passed);
  const after = revisions ? `, after ${revisions} ${revisions === 1 ? 'revision' : 'revisions'}` : '';
  return failed.length
    ? `failed ${failed.map(r => r.name).join(', ')}; passed ${results.length - failed.length} of ${results.length}${after}`
    : `passed all ${results.length} (${results.map(r => r.name).join(', ')})${after}`;
};

export const GatesService = defineService<Gates>('gates');
