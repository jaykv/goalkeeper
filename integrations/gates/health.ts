/**
 * How each gate has behaved lately, from every round it ran: how often it passes, how long it
 * takes, and how often it failed and then passed on the same code. A slow or flaky gate is shown
 * before people learn to ignore it, because a gate nobody trusts decides nothing.
 */
import type { Gate, GateDay, GateHealth, GateRun } from './api.ts';

export type { GateDay, GateHealth };

const DAY = 86_400_000;
export const HEALTH_DAYS = 14;

export const median = (xs: number[]) => {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
};

const startOfDay = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

/** One row per gate, in the order the gates were made. Gates that have not run have empty days. */
export function health(gates: Gate[], runs: GateRun[], now = Date.now(), days = HEALTH_DAYS): GateHealth[] {
  const first = startOfDay(now) - (days - 1) * DAY;
  const results = runs
    .filter(r => r.createdAt >= first && r.createdAt <= now)
    .flatMap(r => [...(r.earlier ?? []), r.results].flatMap(round => round.map(result => ({ at: r.createdAt, result }))));
  return [...gates]
    .sort((a, b) => a.createdAt - b.createdAt)
    .map(gate => {
      const own = results.filter(x => x.result.gateId === gate.id);
      const times = (from: number, to: number) => own.filter(x => x.at >= from && x.at < to).map(x => x.result.ms);
      const thisWeekMs = median(times(now - 7 * DAY, now + 1));
      const lastWeekMs = median(times(now - 14 * DAY, now - 7 * DAY));
      return {
        gateId: gate.id,
        repoId: gate.repoId,
        name: gate.name,
        layer: gate.layer,
        runs: own.length,
        passed: own.filter(x => x.result.passed).length,
        flaky: own.filter(x => x.result.flaky).length,
        ms: median(own.map(x => x.result.ms)),
        thisWeekMs,
        lastWeekMs,
        slowing: thisWeekMs !== undefined && lastWeekMs !== undefined && thisWeekMs >= lastWeekMs * 1.5 && thisWeekMs - lastWeekMs >= 10_000,
        days: Array.from({ length: days }, (_, i) => {
          const day = startOfDay(first + i * DAY + DAY / 2);
          const that = own.filter(x => startOfDay(x.at) === day);
          return {
            day,
            runs: that.length,
            passed: that.filter(x => x.result.passed).length,
            flaky: that.filter(x => x.result.flaky).length,
            ms: median(that.map(x => x.result.ms)),
          };
        }),
      };
    });
}

