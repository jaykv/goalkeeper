import { defineHook } from '@goalkeeper/sdk/hooks';
import { defineService } from '@goalkeeper/sdk/server';

/** One thing a workflow does. Ids are unique within the workflow and name outputs: `{{steps.<id>}}`. */
export type Step =
  /**
   * An agent's turn. It continues the workflow's own session, so its changes build on the last
   * step's; a read-only one looks in a session of its own and changes nothing.
   */
  | {
      id: string;
      kind: 'agent';
      title: string;
      prompt: string;
      readOnly?: boolean;
      /** The agent and model for a session this step starts; later steps in that session keep them. */
      runner?: string;
      model?: string;
      /** A fallback chain (Settings → Fallbacks) for this step's turns, instead of the one that would match. */
      fallback?: string;
    }
  /** A command of yours. Exit 0 passes. `fix` hands the failure back to the agent and checks again. */
  | { id: string; kind: 'check'; title: string; command: string; onFail?: 'stop' | 'fix' | 'continue'; attempts?: number }
  /**
   * Waits in Needs you. With `merge`, approving also merges or pushes the change built so far. Inside
   * a loop, turning it down undoes the round; inside a branch, it drops the branch.
   */
  | { id: string; kind: 'approval'; title: string; detail?: string; merge?: boolean }
  /**
   * Branches run at once, each in its own session. Without `pick` their outputs are joined. With it,
   * one branch wins (by your measure, or by you in Needs you): its change joins the workflow's own and
   * the others are dropped.
   */
  | { id: string; kind: 'parallel'; title: string; branches: Step[][]; pick?: 'measure' | 'you'; measure?: { command: string; direction: 'up' | 'down' } }
  /**
   * Hillclimbing: runs its steps, measures, keeps the round only if every run after beats every run
   * before, undoes it otherwise, and stops after `patience` rounds in a row that did not help.
   */
  | { id: string; kind: 'repeat'; title: string; steps: Step[]; measure: { command: string; direction: 'up' | 'down' }; rounds: number; patience?: number }
  /** Writes text (with `{{...}}`) somewhere people read it. */
  | { id: string; kind: 'report'; title: string; text: string; to: 'artifact' | 'needs-you' | 'board' }
  // Deterministic steps: no model, the same input gives the same result.
  /** Runs a command in the work so far; what it prints is the output. Unlike a check, nothing fixes it. */
  | { id: string; kind: 'run'; title: string; command: string; onFail?: 'stop' | 'continue' }
  /** Calls a web address; the reply's body is the output. Never an address on this machine or its network. */
  | { id: string; kind: 'http'; title: string; method: HttpMethod; url: string; headers?: Record<string, string>; body?: string; onFail?: 'stop' | 'continue' }
  /** Names values for later steps, as `{{vars.<name>}}`. Each is a template, so this is also how to pick out or reshape data. */
  | { id: string; kind: 'set'; title: string; values: Record<string, string> }
  /** Takes one path or the other on a value: no agent decides. */
  | { id: string; kind: 'branch'; title: string; when: Condition; then: Step[]; else?: Step[] }
  /** Something another integration does, such as posting to Slack: `GET /workflows/actions` lists them. */
  | { id: string; kind: 'action'; title: string; action: string; with: Record<string, string> }
  /**
   * A judgement, not a turn: named, typed questions about `context`, answered by a look-only agent with
   * full probabilities. It never says yes or no itself; a branch on a threshold you wrote does that.
   * The shape is the Standard Agents spec's decision request (standardagentspec.org).
   */
  | { id: string; kind: 'decide'; title: string; context: string; questions: Record<string, Question>; runner?: string; model?: string };

/** One question for a decide step. */
export type Question =
  /** Which of the named options; each value says what it means. */
  | { type: 'choice'; instructions: string; options: Record<string, string> }
  /** Where on an ordered rubric, from 0. */
  | { type: 'score'; instructions: string; levels: string[] }
  /** How likely the statement in `instructions` is true. */
  | { type: 'boolean'; instructions: string; criteria?: { true?: string; false?: string } };

/** What a decide step outputs for each question; probabilities are numbers from 0 to 1. */
export type DecideAnswer =
  | { type: 'choice'; choice: string; probabilities: Record<string, number> }
  | { type: 'score'; score: number; probabilities: Record<string, number> }
  | { type: 'boolean'; probability: number };

export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

export const TESTS = {
  equals: 'is',
  'not-equals': 'is not',
  contains: 'contains',
  matches: 'matches the pattern',
  above: 'is above',
  below: 'is below',
  empty: 'is empty',
  'not-empty': 'is not empty',
} as const;
export type Test = keyof typeof TESTS;

/** `value` is a template, read when the step runs; `to` is what it is compared with (a template too). */
export interface Condition {
  value: string;
  is: Test;
  to?: string;
}

/** Something a workflow's `action` step can ask another integration to do. */
export interface WorkflowAction {
  /** `<integration>.<verb>`, such as `slack.post`. */
  id: string;
  label: string;
  description: string;
  /** What `with` takes; each value is a template. */
  fields: { name: string; description: string; required?: boolean }[];
}

export type StepKind = Step['kind'];

export type Trigger =
  | { kind: 'manual' }
  | { kind: 'schedule'; everyMinutes: number }
  | { kind: 'event'; event: WorkflowEvent; match?: string };

export const EVENTS = {
  'session.failed': 'A session failed',
  'session.finished': 'A session finished',
  'change.merged': 'A change was merged or pushed',
  'decision.answered': 'You answered something in Needs you',
  'board.post': 'Someone posted on the board',
  webhook: 'Another service called its address',
} as const;
export type WorkflowEvent = keyof typeof EVENTS;

export interface Workflow {
  id: string;
  name: string;
  description: string;
  projectId?: string;
  /** Where its sessions work unless a step says otherwise. */
  repoId: string;
  runner?: string;
  trigger: Trigger;
  steps: Step[];
  enabled: boolean;
  /** `failures`: Needs you hears only when it stops. `always`: also a short report when it ends. */
  notify: 'failures' | 'always';
  /** For a webhook trigger: callers send it as a bearer token. */
  secret?: string;
  createdAt: number;
  lastRunAt?: number;
}

export type StepStatus = 'running' | 'done' | 'failed' | 'skipped' | 'waiting';

export interface StepState {
  status: StepStatus;
  startedAt: number;
  endedAt?: number;
  /** One line on what happened. */
  note?: string;
  sessionId?: string;
  decisionId?: string;
  artifactId?: string;
  /** A repeat step: the measure before it began, then each round. */
  baseline?: number[];
  rounds?: { samples: number[]; verdict: string; kept: boolean }[];
  /** A parallel step that picks: which branch won, and each branch's reading when measured. */
  picked?: number;
  readings?: (number | null)[];
  /** A repeat step: where in its session the round in progress began, so it can be undone. */
  roundFrom?: { round: number; from: number };
}

export type RunStatus = 'running' | 'waiting' | 'done' | 'failed' | 'stopped' | 'turned-down' | 'interrupted';

export interface Run {
  id: string;
  workflowId: string;
  /** The workflow as it was when the run started, so later edits do not rewrite history. */
  workflow: Workflow;
  /** What started it, in words. */
  cause: string;
  /** What an event was about, such as the failed session's title: names what the run reports on. */
  subject?: string;
  input: string;
  status: RunStatus;
  startedAt: number;
  endedAt?: number;
  /** The workflow's own session, where its agent steps build up one change. */
  sessionId?: string;
  sessionIds: string[];
  /** The next top-level step. */
  cursor: number;
  steps: Record<string, StepState>;
  outputs: Record<string, string>;
  /** The latest output, for `{{last}}`. */
  last: string;
  /** Where each session stood when an approval merged it. */
  merged?: Record<string, string>;
  /**
   * What each step execution (`id`, or `id@round` in a loop) finished with or is waiting on, so a run
   * interrupted while waiting on you can replay to where it was.
   */
  progress?: Record<string, { done?: boolean; output?: string; sessionId?: string; decisionId?: string }>;
  /** What `set` steps named, for `{{vars.<name>}}`. */
  vars?: Record<string, string>;
  /** Sessions whose change was taken into another, or dropped: nothing left to offer. */
  settled?: string[];
  error?: string;
}

export interface Workflows {
  list(): Workflow[];
  /** Stores it as given: check a draft from outside first (`checkWorkflow`). */
  save(workflow: Workflow): Workflow;
  /** Stops its runs, then forgets it. */
  remove(id: string): void;
  runs(workflowId?: string): Run[];
  /** Starts a run; it carries on in the background. */
  start(workflowId: string, cause: string, input?: string, subject?: string): Run;
  stop(runId: string): Run;
}

/** After: a run changed state (started, a step moved, it ended). */
export const WorkflowRunHook = defineHook<never, { run: Run; step?: string; status: string }>('workflow.run');

/**
 * Lists the actions on offer: add yours with a `before` handler that returns the list with it in.
 * Raised whenever the list is read, so an integration's actions come and go with it.
 */
export const WorkflowActionsHook = defineHook<WorkflowAction[]>('workflow.actions');

/**
 * Does an `action` step. The integration whose action it is sets `result` (what the step outputs)
 * or throws to fail the step; nobody setting it means no integration offers that action now.
 */
export const WorkflowActionHook = defineHook<{ action: string; with: Record<string, string>; workflow: string; result?: string }>('workflow.action');

export const WorkflowsService = defineService<Workflows>('workflows');

export { workflowGuide } from './guide.ts';
