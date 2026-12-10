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
  /** Time it took, both tries counted when it was tried again. */
  ms: number;
  /** It failed, then passed when run again on the same code: the gate, not the change, is unsure. */
  flaky?: boolean;
}

/** A round of gates still going on one session's change. */
export interface LiveGates {
  /** The gate running now; empty between gates. */
  running: string;
  startedAt: number;
  done: GateResult[];
  /** Of all the repository's gates this round. */
  total: number;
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
  /** What the gates found in the rounds before `results`, each one sent back to the agent. */
  earlier?: GateResult[][];
  passed: boolean;
  createdAt: number;
}

/** How one gate behaved lately, from GET /gates/health. */
export interface GateDay {
  /** Start of the day, local to the server. */
  day: number;
  runs: number;
  passed: number;
  flaky: number;
  /** Median time of that day's runs. */
  ms?: number;
}

export interface GateHealth {
  gateId: string;
  repoId: string;
  name: string;
  layer: Layer;
  runs: number;
  passed: number;
  flaky: number;
  ms?: number;
  /** Median time this past week against the week before, when both have runs. */
  thisWeekMs?: number;
  lastWeekMs?: number;
  /** Takes at least half again as long as the week before, and at least 10 seconds more. */
  slowing: boolean;
  /** Oldest first, one per day. */
  days: GateDay[];
}

/** A gate the repository already has the makings of, found in its own files. */
export interface Suggestion {
  name: string;
  layer: Layer;
  command: string;
  /** Where it was found, such as "package.json scripts.lint". */
  from: string;
}

export type MutationTool = 'stryker' | 'mutmut' | 'cargo-mutants' | 'go-mutesting';

/** A mutation tool that fits one stack of a repository, found in its own files. */
export interface MutationSetup {
  tool: MutationTool;
  /** Such as "TypeScript" or "Rust". */
  stack: string;
  command: string;
  /** Where it was found, such as "Cargo.toml". */
  from: string;
  /** The tool is already part of the repository; otherwise `install` is what to add first. */
  ready: boolean;
  install?: string;
}

/**
 * Whether the tests would catch a bug: small bugs planted one at a time, and the tests run on
 * each. Slow, so it runs on a schedule in its own copy, never on a change, and never holds one back.
 */
export interface MutationGate {
  id: string;
  repoId: string;
  tool: MutationTool;
  command: string;
  /** Runs once every this many days. */
  everyDays: number;
  createdAt: number;
  /** When the latest run started. */
  lastRunAt?: number;
}

/** A planted bug the tests still passed on. */
export interface Survivor {
  file: string;
  /** 1-based; 0 when the tool did not say. */
  line: number;
  /** What was changed, in the tool's words. */
  what: string;
}

export interface MutationRun {
  id: string;
  gateId: string;
  repoId: string;
  tool: MutationTool;
  createdAt: number;
  ms: number;
  killed: number;
  survived: number;
  total: number;
  survivors: Survivor[];
  /** The tool did not run or left nothing to read; the end of what it printed. */
  error?: string;
}

export interface Gates {
  list(repoId?: string): Gate[];
  /** Runs a repository's gates in a copy of its code; with a session, `live` shows it as it goes. */
  run(repoId: string, workdir: string, sessionId?: string): Promise<GateResult[]>;
  /** The gate running on a session's change right now, and those already done this round. */
  live(sessionId: string): LiveGates | undefined;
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

/** Worth a look: flaky this past week, or getting slower. */
export const unwell = (h: GateHealth, now = Date.now()) => h.slowing || h.days.some(d => d.flaky && d.day >= now - 7 * 86_400_000);

export const GatesService = defineService<Gates>('gates');
