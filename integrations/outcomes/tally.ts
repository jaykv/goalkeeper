/**
 * What already happened to changes, read back per rule: did the changes agents made after a
 * principle, a taste line or a Bot brief was written pass gates and get approved more or less often
 * than the ones before it? Counts only, from what goalkeeper recorded. No model judges anything here.
 *
 * Before and after is not a fair test: other things change over the same weeks. It says where to
 * look; an eval, running the same tasks with and without, is how to know.
 */
import type { Bot, Check, Decision, Session } from '@goalkeeper/sdk';
import type { GateRun } from '../gates/api.ts';
import type { Principle } from '../principles/api.ts';
import type { Fork, Taste } from '../taste/api.ts';
import type { Call, Count, Metric, MetricId, Subject } from './api.ts';

/** Fewer changes than this on either side, and it says so instead of calling a difference. */
export const ENOUGH = 5;
/** A gap smaller than this many points of a hundred reads as no clear difference. */
const GAP = 0.2;

interface Recorded {
  sessions: Session[];
  gateRuns: GateRun[];
  checks: Check[];
  decisions: Decision[];
  forks: Fork[];
  principles: Principle[];
  tastes: Taste[];
  bots: Bot[];
}

/** One change and how it went, each outcome absent when nothing was recorded for it. */
interface Change {
  sessionId: string;
  at: number;
  projectId?: string;
  botId?: string;
  gates?: boolean;
  approved?: boolean;
  measure?: boolean;
  /** Forks answered in it: how many matched the agent's own lean. */
  lean: { agreed: number; answered: number };
}

const LABELS: Record<MetricId, string> = {
  gates: 'Passed gates the first time',
  approved: 'Approved by you',
  measure: 'Measure held',
  lean: 'Agent’s lean matched your pick',
};

const latest = <T extends { createdAt: number }>(xs: T[]) => xs.reduce<T | undefined>((a, x) => (!a || x.createdAt > a.createdAt ? x : a), undefined);
const earliest = <T extends { createdAt: number }>(xs: T[]) => xs.reduce<T | undefined>((a, x) => (!a || x.createdAt < a.createdAt ? x : a), undefined);

/** Every change with at least one recorded outcome, from sessions a person could see. */
function changes(r: Recorded): Change[] {
  const sessions = new Map(r.sessions.map(s => [s.id, s]));
  const ids = new Set([...r.gateRuns, ...r.checks, ...r.forks].map(x => x.sessionId));
  for (const d of r.decisions) if (d.kind === 'approve' && d.sessionId) ids.add(d.sessionId);
  const out: Change[] = [];
  for (const id of ids) {
    const session = sessions.get(id);
    // Evals and other machinery run hidden; their outcomes are theirs, not your work's.
    if (session?.hidden) continue;
    const runs = r.gateRuns.filter(g => g.sessionId === id);
    const first = earliest(runs);
    const decided = latest(r.decisions.filter(d => d.sessionId === id && d.kind === 'approve' && d.status === 'resolved'));
    const measured = latest(r.checks.filter(c => c.sessionId === id && c.verdict !== 'pending'));
    const answered = r.forks.filter(f => f.sessionId === id && f.answer && !f.answer.passed);
    const at = session?.createdAt ?? Math.min(...[...runs, ...r.checks.filter(c => c.sessionId === id), ...r.forks.filter(f => f.sessionId === id)].map(x => x.createdAt), decided?.createdAt ?? Infinity);
    out.push({
      sessionId: id,
      at,
      projectId: session?.projectId ?? r.forks.find(f => f.sessionId === id)?.projectId,
      botId: session?.botId ?? decided?.botId ?? runs[0]?.botId,
      gates: first && first.passed && first.revisions === 0,
      approved: decided && decided.resolution === 'approve',
      measure: measured && measured.verdict === 'held',
      lean: { agreed: answered.filter(f => !f.answer!.differed).length, answered: answered.length },
    });
  }
  return out.sort((a, b) => a.at - b.at);
}

function count(list: Change[], id: MetricId): Count {
  if (id === 'lean') return list.reduce((c, x) => ({ k: c.k + x.lean.agreed, n: c.n + x.lean.answered }), { k: 0, n: 0 });
  const seen = list.filter(x => x[id] !== undefined);
  return { k: seen.filter(x => x[id]).length, n: seen.length };
}

/** More, less, about the same, or too few to say. */
export function call(after: Count, before: Count): Call {
  if (after.n < ENOUGH || before.n < ENOUGH) return 'thin';
  const gap = after.k / after.n - before.k / before.n;
  return gap >= GAP ? 'more' : gap <= -GAP ? 'less' : 'same';
}

function compare(after: Change[], before: Change[]): Metric[] {
  return (Object.keys(LABELS) as MetricId[])
    .map(id => ({ id, label: LABELS[id], after: count(after, id), before: count(before, id) }))
    .filter(m => m.after.n || m.before.n)
    .map(m => ({ ...m, call: call(m.after, m.before) }));
}

const subject = (kind: Subject['kind'], id: string, text: string, since: number, to: string, all: Change[], botId?: string): Subject => {
  const after = all.filter(c => c.at >= since);
  const before = all.filter(c => c.at < since);
  return { kind, id, text, since, to, botId, changes: { after: after.length, before: before.length }, metrics: compare(after, before) };
};

/** Principles, goals, taste lines and Bot briefs, each with its changes since it was written against those before. */
export function outcomes(r: Recorded): Subject[] {
  const all = changes(r);
  const told = r.principles.filter(p => p.kind === 'principle' || p.kind === 'goal');
  return [
    ...told.map(p => subject('principle', p.id, p.text, p.createdAt, '/principles', all.filter(c => !p.projectId || c.projectId === p.projectId))),
    ...r.tastes.map(t => subject('taste', t.id, t.text, t.createdAt, '/taste', all)),
    ...r.bots.map(b => subject('brief', b.id, b.name, b.briefAt ?? b.createdAt, `/bots/${b.id}/edit`, all.filter(c => c.botId === b.id), b.id)),
  ];
}

/** Rules whose changes went differently since they were written, for Overview. */
export function called(subjects: Subject[]) {
  return subjects
    .flatMap(s => s.metrics.filter(m => m.call === 'more' || m.call === 'less').map(m => ({ s, m, gap: Math.abs(m.after.k / m.after.n - m.before.k / m.before.n) })))
    .sort((a, b) => b.gap - a.gap);
}

