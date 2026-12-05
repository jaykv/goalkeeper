/**
 * "You and your agents", four weeks at a glance: how much you were asked to decide and how fast,
 * how much shipped without you, and which Bots moved their measure most. For the person, not a team.
 */
import type { Bot, Check, Decision, Session } from '@goalkeeper/sdk';
import { Card } from '@goalkeeper/sdk/ui';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';

const DAY = 86_400_000;
const WEEKS = ['3 weeks ago', '2 weeks ago', 'Last week', 'This week'];

const median = (xs: number[]) => {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const took = (ms?: number) => {
  if (ms === undefined) return '—';
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${Math.max(1, minutes)} min`;
  const hours = minutes / 60;
  return hours < 48 ? `${hours.toFixed(hours < 10 ? 1 : 0)} h` : `${Math.round(hours / 24)} days`;
};

/** One column per week; `parts` stack bottom-up, each its own colour, 2px apart. */
function Columns({ weeks, top, label }: { weeks: { parts: { value: number; fill: string; name: string }[]; note?: string }[]; top: number; label: string }) {
  return (
    <div className="grid grid-cols-4 items-start gap-2" role="img" aria-label={label}>
      {weeks.map((w, i) => {
        const total = w.parts.reduce((n, p) => n + p.value, 0);
        return (
          <div key={i} className="group relative flex flex-col items-center gap-1">
            <span className="text-xs tabular-nums">{total}</span>
            <div className="flex h-20 w-full max-w-6 flex-col-reverse gap-[2px]">
              {total === 0 && <i className="block h-px w-full bg-[var(--axis)]" />}
              {w.parts.filter(p => p.value).map((p, j, shown) => (
                <i key={j} className={`block w-full ${j === shown.length - 1 ? 'rounded-t-[4px]' : ''}`} style={{ height: `${(p.value / top) * 100}%`, background: p.fill }} />
              ))}
            </div>
            <span className="h-7 text-center text-[11px] leading-tight text-muted-foreground">{WEEKS[i]}</span>
            {w.note && <span className="text-[11px] tabular-nums text-muted-foreground">{w.note}</span>}
            <span className="pointer-events-none absolute bottom-full z-10 mb-1 hidden w-max rounded-md border border-border bg-background px-2 py-1 text-xs shadow-md group-hover:block">
              <span className="block font-medium">{WEEKS[i]}</span>
              {w.parts.map(p => (
                <span key={p.name} className="flex items-center gap-1.5">
                  <i className="block size-2 rounded-sm" style={{ background: p.fill }} /> {p.name}: {p.value}
                </span>
              ))}
              {w.note && <span className="block text-muted-foreground">{w.note}</span>}
            </span>
          </div>
        );
      })}
    </div>
  );
}

const Panel = ({ title, note, children }: { title: string; note: ReactNode; children: ReactNode }) => (
  <section className="space-y-2">
    <div>
      <h3 className="text-xs font-medium">{title}</h3>
      <p className="text-xs text-muted-foreground">{note}</p>
    </div>
    {children}
  </section>
);

export function Trends({ sessions, decisions, checks, bots }: { sessions: Session[]; decisions: Decision[]; checks: Check[]; bots: Bot[] }) {
  const [table, setTable] = useState(false);
  const now = Date.now();
  const span = (i: number) => [now - (4 - i) * 7 * DAY, now - (3 - i) * 7 * DAY] as const;
  const within = (t: number | undefined, i: number) => !!t && t >= span(i)[0] && t < span(i)[1];

  const asked = new Set(decisions.map(d => d.sessionId).filter(Boolean));
  const weeks = [0, 1, 2, 3].map(i => {
    const decided = decisions.filter(d => within(d.resolvedAt, i));
    const shipped = sessions.filter(s => s.status === 'complete' && s.hasChanges && !s.hidden && within(s.updatedAt, i));
    return {
      decided: decided.length,
      wait: median(decided.map(d => d.resolvedAt! - d.createdAt)),
      alone: shipped.filter(s => !asked.has(s.id)).length,
      helped: shipped.filter(s => asked.has(s.id)).length,
    };
  });

  // Each measured Bot: from its first baseline to its latest reading, in the direction it wants.
  const climbers = bots
    .map(b => {
      const mine = checks.filter(c => c.botId === b.id && c.samples.length).sort((a, c) => a.createdAt - c.createdAt);
      const first = median(mine[0]?.baseline ?? []);
      const last = median(mine[mine.length - 1]?.samples ?? []);
      if (first === undefined || last === undefined || first === 0) return undefined;
      const up = mine[0]!.direction === 'up';
      return { bot: b, first, last, change: ((up ? last - first : first - last) / Math.abs(first)) * 100 };
    })
    .filter((x): x is NonNullable<typeof x> => !!x)
    .sort((a, b) => b.change - a.change)
    .slice(0, 3);

  const decidedTop = Math.max(1, ...weeks.map(w => w.decided));
  const shippedTop = Math.max(1, ...weeks.map(w => w.alone + w.helped));
  const shippedAll = weeks.reduce((n, w) => n + w.alone + w.helped, 0);
  const aloneAll = weeks.reduce((n, w) => n + w.alone, 0);
  const own = 'var(--s1)';
  const helped = 'var(--s2)';
  if (!weeks.some(w => w.decided || w.alone || w.helped) && !climbers.length) return null;

  return (
    <div data-testid="trends">
      <Card className="gk-viz space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-medium">You and your agents, last 4 weeks</h2>
          <button className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => setTable(!table)}>
            {table ? 'Show charts' : 'Show table'}
          </button>
        </div>
        {table ? (
          <table className="w-full text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr>
                <th className="py-1 text-left font-normal">Week</th>
                <th className="py-1 text-right font-normal">You decided</th>
                <th className="py-1 text-right font-normal">Median wait</th>
                <th className="py-1 text-right font-normal">Shipped on their own</th>
                <th className="py-1 text-right font-normal">With your help</th>
              </tr>
            </thead>
            <tbody>
              {weeks.map((w, i) => (
                <tr key={i} className="border-t border-border tabular-nums">
                  <td className="py-1">{WEEKS[i]}</td>
                  <td className="py-1 text-right">{w.decided}</td>
                  <td className="py-1 text-right">{took(w.wait)}</td>
                  <td className="py-1 text-right">{w.alone}</td>
                  <td className="py-1 text-right">{w.helped}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            <Panel title="What you decided" note="Each week, and under it how long things waited for you">
              <Columns
                label={weeks.map((w, i) => `${WEEKS[i]}: ${w.decided} decided, median ${took(w.wait)}`).join('; ')}
                top={decidedTop}
                weeks={weeks.map(w => ({ parts: [{ value: w.decided, fill: own, name: 'Decided' }], note: took(w.wait) }))}
              />
            </Panel>
            <Panel
              title="What shipped"
              note={shippedAll ? `${Math.round((aloneAll / shippedAll) * 100)}% on their own` : 'Changes that finished'}
            >
              <Columns
                label={weeks.map((w, i) => `${WEEKS[i]}: ${w.alone} on their own, ${w.helped} with your help`).join('; ')}
                top={shippedTop}
                weeks={weeks.map(w => ({ parts: [{ value: w.alone, fill: own, name: 'On their own' }, { value: w.helped, fill: helped, name: 'With your help' }] }))}
              />
              <ul className="flex flex-wrap gap-x-3 text-xs text-muted-foreground" aria-label="Legend">
                <li className="flex items-center gap-1.5"><i className="block size-2.5 rounded-sm" style={{ background: own }} /> On their own</li>
                <li className="flex items-center gap-1.5"><i className="block size-2.5 rounded-sm" style={{ background: helped }} /> With your help</li>
              </ul>
            </Panel>
            <Panel title="Bots that improved most" note="Their measure, from where it started to now">
              {climbers.length ? (
                <ul className="space-y-2">
                  {climbers.map(c => (
                    <li key={c.bot.id} className="space-y-0.5">
                      <div className="flex items-baseline justify-between gap-2 text-sm">
                        <Link to={`/bots/${c.bot.id}`} className="truncate hover:underline">{c.bot.name}</Link>
                        <span className={`shrink-0 text-xs tabular-nums ${c.change < 0 ? 'text-red-700 dark:text-red-400' : ''}`}>
                          {c.change >= 0 ? '+' : ''}{Math.round(c.change)}%
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full bg-muted" title={`${c.first} → ${c.last}`}>
                        <i className="block h-full rounded-full" style={{ width: `${Math.min(100, Math.abs(c.change))}%`, background: c.change < 0 ? 'var(--crit)' : own }} />
                      </div>
                      <p className="text-[11px] tabular-nums text-muted-foreground">{c.first} → {c.last}</p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-muted-foreground">
                  No Bot has a measure yet. <Link to="/bots" className="underline underline-offset-2">Give one a measure command</Link> to see it climb.
                </p>
              )}
            </Panel>
          </div>
        )}
      </Card>
    </div>
  );
}
