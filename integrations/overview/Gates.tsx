/**
 * Whether a command checked what Bots changed: per repository, how many changes passed its gates
 * at once, passed after being sent back, or were held back, and where nothing checks at all.
 */
import { Card } from '@goalkeeper/sdk/ui';
import { Fragment } from 'react';
import { Link } from 'react-router';
import type { GateHealth } from '../gates/api.ts';
import { mutationDropped, type GateRow, type MutationRow } from './gateRows.ts';

const DAYS = 14;

export function Gates({ rows }: { rows: GateRow[] }) {
  if (!rows.length) return null;
  return (
    <Card className="gk-viz space-y-2" data-testid="overview-gates">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h2 className="flex-1 text-sm font-medium">Gates</h2>
        {rows.some(r => r.first + r.fixed + r.held) &&
          (
          [
            ['--s1', 'Passed at once'],
            ['--s2', 'Passed after fixes'],
            ['--crit', 'Held back'],
          ] as const
        ).map(([color, label]) => (
          <span key={label} className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <i className="size-2.5 rounded-sm" style={{ background: `var(${color})` }} /> {label}
          </span>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">Every change a Bot makes runs through its repository’s own checks before it reaches you. A command decides, not a model.</p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[32rem] text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="py-1 text-left font-normal">Repository</th>
              <th className="py-1 text-left font-normal">Bot changes, last {DAYS} days</th>
              <th className="py-1 text-right font-normal">Gates</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => {
              const total = r.first + r.fixed + r.held;
              return (
                <Fragment key={r.id}>
                <tr className="border-t border-border/60" data-testid="overview-gates-row">
                  <td className="py-1.5 pr-3 align-top font-medium">{r.name}</td>
                  <td className="py-1.5 pr-3 align-top">
                    {!r.gates ? (
                      <span className="text-xs text-muted-foreground">
                        {r.bots === 1 ? 'Its Bot’s' : `Its ${r.bots} Bots’`} changes reach you unchecked.{' '}
                        <Link className="underline" to={`/settings/gates?repo=${encodeURIComponent(r.id)}`}>
                          Add the checks it already has
                        </Link>
                      </span>
                    ) : total ? (
                      <div className="space-y-1">
                        <div className="flex h-2 w-full max-w-64 overflow-hidden rounded-sm bg-muted" aria-hidden>
                          {r.first > 0 && <i style={{ width: `${(r.first / total) * 100}%`, background: 'var(--s1)' }} />}
                          {r.fixed > 0 && <i style={{ width: `${(r.fixed / total) * 100}%`, background: 'var(--s2)' }} />}
                          {r.held > 0 && <i style={{ width: `${(r.held / total) * 100}%`, background: 'var(--crit)' }} />}
                        </div>
                        <div className="text-xs text-muted-foreground">
                          {[`${r.first} passed at once`, r.fixed && `${r.fixed} after fixes`, r.held && `${r.held} held back`].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                    ) : (
                      <span className="text-xs text-muted-foreground">No Bot change checked yet.</span>
                    )}
                  </td>
                  <td className="py-1.5 text-right align-top tabular-nums">
                    <Link className="hover:underline" to={`/settings/gates?repo=${encodeURIComponent(r.id)}`}>
                      {r.gates}
                    </Link>
                  </td>
                </tr>
                {(r.health.some(h => h.runs) || r.mutation.length > 0) && (
                  <tr>
                    <td colSpan={3} className="space-y-1 pb-2 pl-3">
                      {r.health.some(h => h.runs) && <GateHealthList health={r.health} legend={r.id === rows.find(x => x.health.some(h => h.runs))?.id} />}
                      {r.mutation.map(m => (
                        <MutationLine key={m.gateId} row={m} />
                      ))}
                    </td>
                  </tr>
                )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

const took = (ms?: number) => {
  if (ms === undefined) return '—';
  if (ms < 1000) return `${ms} ms`;
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`;
};
const day = (t: number) => new Date(t).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

/**
 * Each gate on one line: a column per day (passed, passed only when tried again, failed), how
 * often it passes, how long it takes, and a word when it is flaky or getting slower.
 */
function GateHealthList({ health, legend }: { health: GateHealth[]; legend?: boolean }) {
  return (
    <div className="space-y-1">
    <ul className="space-y-1" data-testid="overview-gate-health">
      {health.map(h => {
        const rate = h.runs ? Math.round((h.passed / h.runs) * 100) : undefined;
        return (
          <li key={h.gateId} className="grid grid-cols-[minmax(6rem,10rem)_auto_1fr] items-center gap-3 text-xs" data-testid="overview-gate-health-row">
            <Link className="truncate text-muted-foreground hover:underline" title={h.name} to={`/settings/gates?repo=${encodeURIComponent(h.repoId)}`}>
              {h.name}
            </Link>
            <span className="flex h-4 items-end gap-[2px]" role="img" aria-label={`${h.name}, last ${h.days.length} days`}>
              {h.days.map(d => {
                const clean = d.passed - d.flaky;
                const failed = d.runs - d.passed;
                return (
                  <i
                    key={d.day}
                    className="flex h-full w-1.5 flex-col-reverse overflow-hidden rounded-[2px] bg-muted"
                    title={d.runs ? `${day(d.day)}: ${d.passed} of ${d.runs} passed${d.flaky ? `, ${d.flaky} only when tried again` : ''}, median ${took(d.ms)}` : `${day(d.day)}: not run`}
                  >
                    {clean > 0 && <b style={{ height: `${(clean / d.runs) * 100}%`, background: 'var(--s1)' }} />}
                    {d.flaky > 0 && <b style={{ height: `${(d.flaky / d.runs) * 100}%`, background: 'var(--warn)' }} />}
                    {failed > 0 && <b style={{ height: `${(failed / d.runs) * 100}%`, background: 'var(--crit)' }} />}
                  </i>
                );
              })}
            </span>
            <span className="flex flex-wrap gap-x-3 tabular-nums text-muted-foreground">
              <span>{rate === undefined ? 'not run lately' : `passes ${rate}% of ${h.runs}`}</span>
              {h.ms !== undefined && <span title="median time">{took(h.ms)}</span>}
              {h.slowing && (
                <span className="flex items-center gap-1 font-medium text-foreground" data-testid="overview-gate-slowing">
                  <i className="size-2 rounded-full" style={{ background: 'var(--warn)' }} />
                  slower: {took(h.thisWeekMs)} this week, {took(h.lastWeekMs)} the week before
                </span>
              )}
              {h.flaky > 0 && (
                <span className="flex items-center gap-1 font-medium text-foreground" data-testid="overview-gate-flaky">
                  <i className="size-2 rounded-full" style={{ background: 'var(--warn)' }} />
                  flaky: failed then passed on the same code {h.flaky === 1 ? 'once' : `${h.flaky} times`}
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ul>
    {legend && <p className="flex flex-wrap gap-x-3 text-[11px] text-muted-foreground">
      <span>Each gate, every run, last {health[0]?.days.length ?? DAYS} days:</span>
      {(
        [
          ['--s1', 'passed'],
          ['--warn', 'passed only when tried again (flaky)'],
          ['--crit', 'failed'],
        ] as const
      ).map(([color, label]) => (
        <span key={label} className="flex items-center gap-1">
          <i className="size-2 rounded-sm" style={{ background: `var(${color})` }} /> {label}
        </span>
      ))}
    </p>}
    </div>
  );
}

const RUNS = 14;

/**
 * Whether the tests catch bugs: one bar per scheduled run, as tall as the share of planted bugs
 * they caught, and a word when the latest run caught less than the one before.
 */
function MutationLine({ row }: { row: MutationRow }) {
  const shown = row.scores.slice(-RUNS);
  const latest = shown.at(-1);
  const before = shown.at(-2);
  return (
    <div className="grid grid-cols-[minmax(6rem,10rem)_auto_1fr] items-center gap-3 text-xs" data-testid="overview-mutation">
      <Link className="truncate text-muted-foreground hover:underline" title={`Mutation testing with ${row.tool}`} to={`/settings/gates?repo=${encodeURIComponent(row.repoId)}`}>
        Tests catch bugs
      </Link>
      <span className="flex h-4 items-end gap-[2px]" role="img" aria-label={`Share of planted bugs caught, last ${shown.length} runs`}>
        {Array.from({ length: RUNS - shown.length }, (_, i) => (
          <i key={`e${i}`} className="h-full w-1.5 rounded-[2px] bg-muted" />
        ))}
        {shown.map(s => (
          <i key={s.at} className="flex h-full w-1.5 flex-col-reverse overflow-hidden rounded-[2px] bg-muted" title={`${day(s.at)}: caught ${s.score}% of ${s.total}`}>
            <b style={{ height: `${s.score}%`, background: 'var(--s1)' }} />
          </i>
        ))}
      </span>
      <span className="flex flex-wrap gap-x-3 tabular-nums text-muted-foreground">
        <span>{latest ? `caught ${latest.score}% of ${latest.total} planted bugs` : 'not run yet'}</span>
        <span>{row.everyDays === 1 ? 'daily' : row.everyDays === 7 ? 'weekly' : `every ${row.everyDays} days`}</span>
        {mutationDropped(row) && (
          <span className="flex items-center gap-1 font-medium text-foreground" data-testid="overview-mutation-dropped">
            <i className="size-2 rounded-full" style={{ background: 'var(--warn)' }} />
            down from {before!.score}%
          </span>
        )}
        {row.error && (
          <span className="flex items-center gap-1 font-medium text-foreground" title={row.error.slice(-400)}>
            <i className="size-2 rounded-full" style={{ background: 'var(--crit)' }} />
            last run did not finish
          </span>
        )}
      </span>
    </div>
  );
}
