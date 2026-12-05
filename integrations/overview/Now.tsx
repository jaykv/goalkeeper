/**
 * "Agents now": everything running this moment, one row each, so a glance says what is moving,
 * for how long, on what, at what cost, and what (if anything) is held up on a person.
 */
import type { Bot, Session } from '@goalkeeper/sdk';
import { Card } from '@goalkeeper/sdk/ui';
import { CircleDot, LoaderCircle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { Run, StepStatus } from '../workflows/api.ts';

const elapsed = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
};
const money = (usd?: number) => (usd ? (usd < 0.01 ? '<$0.01' : `$${usd.toFixed(2)}`) : undefined);

const STEP: Record<StepStatus | 'idle', string> = {
  idle: 'bg-muted-foreground/20',
  running: 'bg-sky-500 animate-pulse',
  waiting: 'bg-amber-500',
  done: 'bg-[var(--s1)]',
  failed: 'bg-[var(--crit)]',
  skipped: 'bg-muted-foreground/40',
} as Record<StepStatus | 'idle', string>;

interface Row {
  id: string;
  to: string;
  title: string;
  owner: string;
  doing: string;
  since: number;
  waiting: boolean;
  model?: string;
  cost?: number;
  steps?: { id: string; title: string; status: StepStatus | 'idle' }[];
}

export function Now({ sessions, runs, bots }: { sessions: Session[]; runs: Run[]; bots: Bot[] }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  const live = runs.filter(r => r.status === 'running' || r.status === 'waiting');
  const inRun = new Set(live.flatMap(r => r.sessionIds));
  const byId = new Map(sessions.map(s => [s.id, s]));
  const rows: Row[] = [
    ...live.map((r): Row => {
      const step = r.workflow.steps[r.cursor];
      const mine = r.sessionIds.map(id => byId.get(id)).filter((s): s is Session => !!s);
      const active = mine.find(s => s.status === 'working');
      return {
        id: `run-${r.id}`,
        to: `/workflows/${r.workflowId}`,
        title: r.workflow.name,
        owner: 'Workflow',
        doing: r.status === 'waiting' ? `Waiting for you: ${step?.title ?? 'a decision'}` : active?.activity || step?.title || 'Working',
        since: r.startedAt,
        waiting: r.status === 'waiting',
        model: active?.model,
        cost: mine.reduce((n, s) => n + (s.usage?.costUsd ?? 0), 0) || undefined,
        steps: r.workflow.steps.map(s => ({ id: s.id, title: s.title, status: r.steps[s.id]?.status ?? 'idle' })),
      };
    }),
    ...sessions
      .filter(s => (s.status === 'working' || s.status === 'waiting') && !inRun.has(s.id) && !s.hidden)
      .map((s): Row => ({
        id: s.id,
        to: `/sessions/${s.id}`,
        title: s.title,
        owner: bots.find(b => b.id === s.botId)?.name ?? 'You',
        doing: s.status === 'waiting' ? 'Waiting for you' : s.activity || 'Working',
        since: s.createdAt,
        waiting: s.status === 'waiting',
        model: s.model ?? s.runner,
        cost: s.usage?.costUsd,
      })),
  ].sort((a, b) => Number(b.waiting) - Number(a.waiting) || a.since - b.since);

  if (!rows.length) return null;
  const waiting = rows.filter(r => r.waiting).length;
  const spent = rows.reduce((n, r) => n + (r.cost ?? 0), 0);

  return (
    <div data-testid="agents-now">
      <Card className="gk-viz space-y-2">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="flex items-center gap-2 text-sm font-medium">
            <span className="relative flex size-2">
              <span className="absolute inline-flex size-full animate-ping rounded-full bg-sky-400 opacity-60 motion-reduce:hidden" />
              <span className="relative inline-flex size-2 rounded-full bg-sky-500" />
            </span>
            Agents now
          </h2>
          <p className="text-xs text-muted-foreground">
            {rows.length - waiting} working{waiting > 0 && `, ${waiting} waiting for you`}
            {spent > 0 && ` · ${money(spent)} so far`}
          </p>
        </div>
        <ul className="divide-y divide-border">
          {rows.map(r => (
            <li key={r.id}>
              <Link to={r.waiting ? '/needs-you' : r.to} className="grid grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-2 hover:bg-muted/40 sm:grid-cols-[1rem_minmax(0,14rem)_minmax(0,1fr)_auto]">
                {r.waiting ? (
                  <CircleDot size={14} className="text-amber-600 dark:text-amber-400" aria-label="Waiting for you" role="img" />
                ) : (
                  <LoaderCircle size={14} className="animate-spin text-sky-600 motion-reduce:animate-none dark:text-sky-400" aria-label="Working" role="img" />
                )}
                <span className="min-w-0">
                  <span className="block truncate text-sm">{r.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">{r.owner}{r.model && ` · ${r.model}`}</span>
                </span>
                <span className="col-start-2 min-w-0 sm:col-start-auto">
                  <span className={`block truncate text-xs ${r.waiting ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground'}`}>{r.doing}</span>
                  {r.steps && (
                    <span className="mt-1 flex gap-[2px]" aria-label={`${r.steps.filter(s => s.status === 'done').length} of ${r.steps.length} steps done`} role="img">
                      {r.steps.map(s => (
                        <i key={s.id} title={`${s.title}: ${s.status}`} className={`h-1.5 max-w-12 flex-1 rounded-full ${STEP[s.status] ?? STEP.idle}`} />
                      ))}
                    </span>
                  )}
                </span>
                <span className="row-span-2 text-right text-xs tabular-nums text-muted-foreground sm:row-span-1">
                  <span className="block text-foreground">{elapsed(now - r.since)}</span>
                  {r.cost ? <span className="block">{money(r.cost)}</span> : null}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
