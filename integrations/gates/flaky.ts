/**
 * A flaky gate goes to Needs you once: the person picks whether an agent fixes the gate or the
 * code it checks, or leaves it. Skipping or quarantining the gate is not offered, because a gate
 * that stops deciding is worse than one that is slow to.
 */
import type { NewDecision } from '../needs-you/api.ts';
import type { Gate, GateResult, GateRun } from './api.ts';

const DAY = 86_400_000;
/** After "Leave it", the same gate is not raised again for this long. */
export const LEAVE_FOR = 7 * DAY;

/** What was asked about a gate, so it is asked once and not again until it flakes after "Leave it". */
export interface FlakyAsk {
  /** The gate's id. */
  id: string;
  decisionId: string;
  /** An option id, or "other" when the person wrote what to do. */
  answer?: 'fix-gate' | 'fix-code' | 'leave' | 'other';
  answeredAt?: number;
  sessionId?: string;
}

export const OPTIONS = [
  { id: 'fix-gate', label: 'Fix the gate' },
  { id: 'fix-code', label: 'Fix the code it checks' },
  { id: 'leave', label: 'Leave it for now' },
] as const;

/** Whether a flaky result should raise a card now. */
export function shouldAsk(ask: FlakyAsk | undefined, open: (decisionId: string) => boolean, now = Date.now()): boolean {
  if (!ask) return true;
  if (!ask.answer) return !open(ask.decisionId);
  // Someone is fixing it, or it was left lately: wait a week before asking again.
  return now - (ask.answeredAt ?? 0) >= LEAVE_FOR;
}

/** How often it flaked lately, from recorded runs (every round). */
export function flakes(gateId: string, runs: GateRun[], now = Date.now()) {
  const results = runs.filter(r => r.createdAt >= now - 14 * DAY).flatMap(r => [...(r.earlier ?? []), r.results].flat()).filter(x => x.gateId === gateId);
  return { flaky: results.filter(x => x.flaky).length, of: results.length };
}

export function card(gate: Gate, result: GateResult, repoName: string, seen: { flaky: number; of: number }): NewDecision {
  return {
    kind: 'choose',
    title: `Flaky gate: ${gate.name}`,
    detail: [
      `“${gate.name}” failed and then passed on the same code in ${repoName}. The change it checked went on, but a gate that is sometimes red teaches everyone to shrug at red.`,
      'Pick who is wrong: the gate (timing, shared state, the network, a real clock) or the code it checks (a race the gate caught). An agent works on it in its own session, and its change comes back to you like any other.',
    ].join('\n\n'),
    options: OPTIONS.map(o => ({ ...o })),
    evidence: [
      { label: 'Gate', value: `${gate.name}: ${gate.command}` },
      // This run is not recorded yet when the card is made, so it is counted here.
      { label: 'Flaky', value: seen.flaky ? `${seen.flaky + 1} times in the last 14 days, counting this one` : 'first time seen' },
      { label: 'First try', value: result.output.slice(-1200) || '(printed nothing)' },
    ],
  };
}

/** What the agent is asked to do; it may never weaken, skip or retry its way past the gate. */
export function prompt(gate: Gate, which: 'fix-gate' | 'fix-code' | { words: string }, output: string): string {
  const common = [
    `The gate "${gate.name}" (\`${gate.command}\`) is flaky: it failed, then passed when run again on the same code.`,
    'What the failing try printed:',
    '```',
    output.slice(-3000),
    '```',
    'Run it many times in a loop until you can make it fail, and find the cause before you change anything.',
  ];
  return [
    ...common,
    typeof which === 'object'
      ? `The person said what to do, in their own words: ${which.words}\nDo not skip the gate, weaken it or add retries to get it green.`
      : which === 'fix-gate'
      ? 'The person thinks the gate is at fault. Make it deterministic: fixed seeds, no real clock or network, wait for readiness instead of sleeping, no state shared between tests. Do not weaken what it checks, skip it, or add retries.'
      : 'The person thinks the code it checks is at fault: a race, an ordering assumption or leaked state that the gate caught. Fix the code. Do not change the gate or its tests.',
    'Finish by running the gate at least 20 times in a row and say how many passed.',
  ].join('\n');
}
