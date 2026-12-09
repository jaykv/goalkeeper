/** Per repository, what its gates did with Bot changes lately. Kept apart from the page so a test can hold it. */
import type { Bot } from '@goalkeeper/sdk';
import { unwell, type Gate, type GateHealth, type GateRun, type MutationGate, type MutationRun, type MutationTool } from '../gates/api.ts';

const DAY = 86_400_000;
const DAYS = 14;

export interface GateRow {
  id: string;
  name: string;
  gates: number;
  bots: number;
  first: number;
  fixed: number;
  held: number;
  /** Each of its gates: pass rate, time and flakiness, day by day. */
  health: GateHealth[];
  /** Whether its tests catch planted bugs, run by run. */
  mutation: MutationRow[];
}

export interface MutationRow {
  gateId: string;
  repoId: string;
  tool: MutationTool;
  everyDays: number;
  /** Oldest first; runs that did not plant anything are left out. */
  scores: { at: number; score: number; total: number }[];
  /** The latest run failed to run: what it printed. */
  error: string | undefined;
}

/** Per mutation gate, its score run by run. */
export function mutationRows(gates: MutationGate[], runs: MutationRun[]): MutationRow[] {
  return gates.map(g => {
    const own = runs.filter(r => r.gateId === g.id).sort((a, b) => a.createdAt - b.createdAt);
    return {
      gateId: g.id,
      repoId: g.repoId,
      tool: g.tool,
      everyDays: g.everyDays,
      scores: own.filter(r => !r.error && r.total).map(r => ({ at: r.createdAt, score: Math.round((r.killed / r.total) * 100), total: r.total })),
      error: own.at(-1)?.error,
    };
  });
}

/** Repositories a Bot works in or that have gates, with what their gates did lately. */
export function gateRows(repos: { id: string; name: string }[], bots: Bot[], gates: Gate[], runs: GateRun[], now = Date.now(), health: GateHealth[] = [], mutation: MutationRow[] = []): GateRow[] {
  const since = now - DAYS * DAY;
  return repos
    .map(r => {
      const recent = runs.filter(x => x.repoId === r.id && x.createdAt >= since);
      return {
        id: r.id,
        name: r.name,
        gates: gates.filter(g => g.repoId === r.id).length,
        bots: bots.filter(b => b.repoId === r.id).length,
        first: recent.filter(x => x.passed && !x.revisions).length,
        fixed: recent.filter(x => x.passed && x.revisions > 0).length,
        held: recent.filter(x => !x.passed).length,
        health: health.filter(h => h.repoId === r.id),
        mutation: mutation.filter(m => m.repoId === r.id),
      };
    })
    .filter(r => r.bots || r.gates || r.mutation.length)
    .sort((a, b) => Number(!!a.gates) - Number(!!b.gates) || b.held - a.held || a.name.localeCompare(b.name));
}

/** The latest score is at least 5 points under the one before: tests or code changed and catch less. */
export const mutationDropped = (m: MutationRow) => {
  const [before, latest] = m.scores.slice(-2);
  return !!before && !!latest && latest.score <= before.score - 5;
};

/** Worth showing above the fold: a Bot's changes reach you unchecked, something was held, a gate is flaky or slowing, or tests catch less than they did. */
export const gatesNeedLook = (rows: GateRow[], now = Date.now()) =>
  rows.some(r => (r.bots && !r.gates) || r.held || r.health.some(h => unwell(h, now)) || r.mutation.some(m => mutationDropped(m) || m.error));

