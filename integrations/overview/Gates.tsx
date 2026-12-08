/**
 * Whether a command checked what Bots changed: per repository, how many changes passed its gates
 * at once, passed after being sent back, or were held back, and where nothing checks at all.
 */
import { Card } from '@goalkeeper/sdk/ui';
import { Link } from 'react-router';
import type { GateRow } from './gateRows.ts';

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
                <tr key={r.id} className="border-t border-border/60" data-testid="overview-gates-row">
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
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
