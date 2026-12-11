import { defineService } from '@goalkeeper/sdk/server';
import type { RunnerModel } from '../sessions/api.ts';

export type JobId = 'code' | 'plan' | 'review' | 'keeper' | 'summaries' | 'quick';

export interface Job {
  id: JobId;
  label: string;
  /** Where people meet it, in their words. */
  usedBy: string;
  /** What it runs on when nobody has chosen, in plain words. */
  byDefault: string;
}

export const JOBS: Job[] = [
  { id: 'code', label: 'Writing code', usedBy: 'Sessions, Bots and workflow steps that change files', byDefault: 'Your first agent that can run, on its default model' },
  { id: 'plan', label: 'Planning', usedBy: 'Plan first, a Bot thinking through its next round, the Bot designer, the workflow builder', byDefault: 'Same as Writing code' },
  { id: 'review', label: 'Second opinion', usedBy: 'Review and Second opinion on a change', byDefault: 'A different agent from the one that wrote it, if you have one; otherwise the same agent on its strongest model' },
  { id: 'keeper', label: 'Keeper', usedBy: 'Keeper, in the corner of every page', byDefault: 'The fastest model of your Writing code agent' },
  { id: 'summaries', label: 'Reading and summing up', usedBy: 'Wiki pages and Dreams', byDefault: 'The fastest model of your Writing code agent' },
  { id: 'quick', label: 'Quick decisions', usedBy: 'Workflow look and decide steps', byDefault: 'The fastest model of your Writing code agent' },
];

/** Jobs where a command decides and no model runs. Shown so nobody goes looking for a model to pick. */
export const NO_MODEL = { label: 'Checks and scores', usedBy: 'Gates, Evals scores, workflow steps marked "no model"' };

/** The job a session is for when whoever started it did not say. */
const MODE_JOBS: Record<string, JobId> = {
  plan: 'plan',
  lead: 'plan',
  restate: 'plan',
  'bot-design': 'plan',
  'workflow-compose': 'plan',
  review: 'review',
  helper: 'keeper',
  wiki: 'summaries',
  dream: 'summaries',
  'workflow-look': 'quick',
};

export const jobOf = (purpose: string | undefined, mode: string | undefined): JobId =>
  JOBS.some(j => j.id === purpose) ? (purpose as JobId) : (MODE_JOBS[mode ?? ''] ?? 'code');

/** What a job ran on this past week. */
export interface Lately {
  sessions: number;
  costUsd: number;
  /** Agent and model, most used first. */
  on: { label: string; sessions: number }[];
}

/** A row someone set. No runner: the default. */
export interface Choice {
  id: JobId;
  runner?: string;
  model?: string;
}

/** What a job runs on now, and why. No runner: the first agent that can run, as before. */
export interface Pick {
  runner?: string;
  model?: string;
  why: string;
}

export interface RunnerInfo {
  id: string;
  label: string;
  models: RunnerModel[];
}

/** Runners that work away from your repositories cannot read a change, so they never review one by default. */
const reviews = (r: RunnerInfo) => r.id !== 'standard-agents';

/**
 * The agent and model for a job. `ready` are the runners that can run now, in the order they were
 * registered; `writer` is the runner that wrote what a second opinion reads.
 */
export function pick(job: JobId, choices: Partial<Record<JobId, Choice>>, ready: RunnerInfo[], writer?: string): Pick {
  const set = choices[job];
  const runner = set?.runner ? ready.find(r => r.id === set.runner) : undefined;
  if (runner && (!set!.model || runner.models.some(m => m.id === set!.model))) return { runner: runner.id, model: set!.model, why: 'Chosen in Who does what' };
  const gone = set?.runner ? `${set.runner} cannot run now, so: ` : '';
  const say = (p: Pick): Pick => ({ ...p, why: gone + p.why });

  const code = job === 'code' ? undefined : pick('code', choices, ready);
  if (job === 'code') return say({ why: JOBS[0]!.byDefault });
  if (job === 'plan') return say({ ...code!, why: code!.runner && code!.why === 'Chosen in Who does what' ? 'Same as Writing code' : code!.why });

  const baseId = (job === 'review' && writer) || code!.runner || ready[0]?.id;
  const base = ready.find(r => r.id === baseId);
  const tier = (r: RunnerInfo | undefined, t: RunnerModel['tier']) => r?.models.find(m => m.tier === t)?.id;
  if (job === 'review') {
    const other = ready.find(r => r.id !== baseId && reviews(r));
    if (other) return say({ runner: other.id, why: `A different agent from the one that wrote it` });
    return say({ runner: base?.id, model: tier(base, 'strongest'), why: tier(base, 'strongest') ? 'The same agent as the writer, on its strongest model' : 'The same agent as the writer' });
  }
  const fast = tier(base, 'fast');
  return say({ runner: base?.id, model: fast ?? (code!.runner === base?.id ? code!.model : undefined), why: fast ? `The fastest model of ${base!.label}` : `${base?.label ?? 'Your first agent'}, which names no fastest model` });
}

interface Purposes {
  /** A person's pick for a job, as Settings › Who does what saves it. Throws if the agent or model is unknown. */
  choose(job: JobId, runner: string, model?: string): Choice;
}

export const PurposesService = defineService<Purposes>('purposes');
