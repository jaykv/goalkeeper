import type { NewDecision } from '../needs-you/api.ts';
import type { Attempt, Replay, ReplayRun, Score, Setup } from './api.ts';

const score = (attempts: Attempt[]): Score => ({
  passed: attempts.filter(a => a.passed).length,
  total: attempts.length,
  tokens: attempts.reduce((sum, a) => sum + (a.tokens ?? 0), 0),
  costUsd: attempts.reduce((sum, a) => sum + (a.costUsd ?? 0), 0),
  ms: attempts.reduce((sum, a) => sum + (a.ms ?? 0), 0),
});

export const scores = (attempts: Attempt[], setups: number): Score[] => Array.from({ length: setups }, (_, i) => score(attempts.filter(a => a.setup === i)));

/**
 * The setup that passed more tasks than every other. Plain counts: a tie is no winner, whatever it
 * cost, because cheaper and equally good is a choice a person makes from the numbers.
 */
export function best(all: Score[]): number | undefined {
  const top = Math.max(...all.map(s => s.passed));
  const at = all.flatMap((s, i) => (s.passed === top ? [i] : []));
  return at.length === 1 && top > 0 ? at[0] : undefined;
}

const money = (usd: number) => (usd ? ` $${usd.toFixed(2)}` : '');

/** One line per setup, then what it adds up to. */
export function sentence(replay: Pick<Replay, 'setups'>, run: ReplayRun): string {
  const each = run.scores.map((s, i) => `${replay.setups[i]!.label} passed ${s.passed} of ${s.total}${money(s.costUsd)}`).join('; ');
  const few = (run.scores[0]?.total ?? 0) < 5 ? ' Few runs: read it as a hint, and replay more tasks before you rely on it.' : '';
  if (run.best === undefined) return `${each}. No setup did better than the others.${few}`;
  if (run.best === 0) return `${each}. What you use now did best: keep it.${few}`;
  return `${each}. ${replay.setups[run.best]!.label} did best.${few}`;
}

/** What rolling a setup out changes, in plain words, given what is turned on. Empty: nothing to roll out. */
export function changes(setup: Setup, where: { bot?: string; purposes: boolean; principles: boolean }): string[] {
  const out: string[] = [];
  if (setup.runner) {
    const on = [setup.runner, setup.model].filter(Boolean).join(' · ');
    if (where.bot) out.push(`${where.bot} works on ${on}`);
    else if (where.purposes) out.push(`Writing code (Who does what) runs on ${on}`);
  }
  if (where.principles && setup.add?.trim()) out.push(`Every agent is told: “${setup.add.trim()}”`);
  if (where.principles && setup.drop?.trim()) out.push(`Principles carrying “${setup.drop.trim().split('\n').join('”, “')}” are removed`);
  return out;
}

export function card(replay: Replay, run: ReplayRun, change: string[]): NewDecision {
  const i = run.best!;
  const won = run.scores[i]!;
  const now = run.scores[0]!;
  return {
    kind: 'approve',
    title: `Roll out “${replay.setups[i]!.label}”?`,
    detail: [
      `Replaying ${replay.tasks.length} past ${replay.tasks.length === 1 ? 'task' : 'tasks'} from the commits they started at, “${replay.setups[i]!.label}” passed ${won.passed} of ${won.total} and what you use now passed ${now.passed} of ${now.total}. ${replay.check ? `Scored by \`${replay.check}\`` : 'Scored by the repository’s gates'}; no model judged.`,
      'Approve and this changes:',
      change.map(c => `- ${c}`).join('\n'),
      'Dismiss and nothing changes.',
    ].join('\n\n'),
    evidence: [
      ...run.scores.map((s, n) => ({ label: replay.setups[n]!.label, value: `passed ${s.passed} of ${s.total}${s.tokens ? `, ${s.tokens.toLocaleString('en-US')} tokens` : ''}${money(s.costUsd)}, ${Math.round(s.ms / 60_000)} min` })),
      { label: 'Tasks', value: replay.tasks.map(t => t.title).join('; ') },
    ],
    action: { type: 'replay-rollout', payload: { replayId: replay.id, runId: run.id, setup: String(i) } },
  };
}

/** Lines to take out of today's instructions, one per line of `drop`. */
export const dropped = (drop: string | undefined) => (drop ?? '').split('\n').map(l => l.trim()).filter(l => l.length >= 8);
