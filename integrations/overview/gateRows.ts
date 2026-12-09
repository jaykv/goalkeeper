/** Per repository, what its gates did with Bot changes lately. Kept apart from the page so a test can hold it. */
import type { Bot } from '@goalkeeper/sdk';
import { unwell, type Gate, type GateHealth, type GateRun } from '../gates/api.ts';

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
}

/** Repositories a Bot works in or that have gates, with what their gates did lately. */
export function gateRows(repos: { id: string; name: string }[], bots: Bot[], gates: Gate[], runs: GateRun[], now = Date.now(), health: GateHealth[] = []): GateRow[] {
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
      };
    })
    .filter(r => r.bots || r.gates)
    .sort((a, b) => Number(!!a.gates) - Number(!!b.gates) || b.held - a.held || a.name.localeCompare(b.name));
}

/** Worth showing above the fold: a Bot's changes reach you unchecked, something was held, or a gate is flaky or slowing. */
export const gatesNeedLook = (rows: GateRow[], now = Date.now()) => rows.some(r => (r.bots && !r.gates) || r.held || r.health.some(h => unwell(h, now)));

