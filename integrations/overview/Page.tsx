/**
 * One page that says how things stand, for the person using it. Needs you is the only thing that
 * asks for you; everything else here is to understand what the agents did without reading it all.
 */
import { every, waitingNow, type Project, type Bot, type Check, type Decision, type Session } from '@goalkeeper/sdk';
import { Avatar } from '../bots/ui.tsx';
import type { Run, Workflow } from '../workflows/api.ts';
import { ago, Card, Empty, Page, Sections } from '@goalkeeper/sdk/ui';
import { useApi, useInProject, useCommands } from '@goalkeeper/sdk/web';
import { ArrowRight, CircleCheck, CircleDot, Inbox, LayoutDashboard, LoaderCircle, Moon, TriangleAlert } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { Away } from './Away.tsx';
import { Now } from './Now.tsx';
import { Trends } from './Trends.tsx';
import { ConnectionMap } from './Map.tsx';
import { Gates } from './Gates.tsx';
import { gateRows, gatesNeedLook, mutationRows } from './gateRows.ts';
import { spendByJob } from './byJob.ts';
import type { Gate, GateHealth, GateRun, MutationGate, MutationRun } from '../gates/api.ts';
import type { Subject } from '../outcomes/api.ts';
import { called, OutcomesCard } from '../outcomes/ui.tsx';

const DAY = 86_400_000;
const DAYS = 14;

type BotRow = Bot & { status?: string; needsYou?: number };

const startOfDay = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};
const median = (xs: number[]) => {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const duration = (ms: number) => {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min`;
  const hours = minutes / 60;
  return hours < 48 ? `${hours.toFixed(hours < 10 ? 1 : 0)} h` : `${Math.round(hours / 24)} days`;
};
const compact = (n: number) => new Intl.NumberFormat(undefined, { notation: 'compact', maximumFractionDigits: 1 }).format(n);

// The chart roles, light and dark stepped separately (validated reference palette).
const VIZ = `
.gk-viz { --s1: #257de0; --s2: #f47230; --warn: #d39b00; --crit: #dc3c3d; --good: #0aac23; --grid: #e7e7e7; --axis: #c2c2c2; --surface: var(--card); }
html.dark .gk-viz { --s1: #338ced; --s2: #e76624; --warn: #e3b12c; --crit: #dc3c3d; --good: #0aac23; --grid: #303030; --axis: #474747; }
`;

function Stat({ label, value, note, to }: { label: string; value: ReactNode; note?: ReactNode; to?: string }) {
  const body = (
    <Card className={`h-full space-y-1 ${to ? 'transition-colors hover:border-foreground/30' : ''}`}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </Card>
  );
  return to ? <Link to={to}>{body}</Link> : body;
}

/** The person's one regular stop. Loud when something waits, calm when nothing does. */
function Hero({ open }: { open: Decision[] }) {
  const oldest = open.reduce<number | undefined>((min, d) => (min === undefined || d.createdAt < min ? d.createdAt : min), undefined);
  if (!open.length)
    return (
      <Card className="flex items-center gap-3">
        <CircleCheck className="shrink-0 text-emerald-600 dark:text-emerald-400" size={22} aria-hidden />
        <div>
          <p className="font-medium">Nothing needs you</p>
          <p className="text-sm text-muted-foreground">Your Bots and sessions carry on by themselves. Anything that needs a person will land in Needs you.</p>
        </div>
      </Card>
    );
  return (
    <Link to="/needs-you" className="block" data-testid="overview-needs-you">
      <Card className="flex items-center gap-4 border-foreground/20 transition-colors hover:border-foreground/40">
        <span className="grid size-11 shrink-0 place-items-center rounded-full bg-foreground text-background">
          <Inbox size={20} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-lg font-medium">
            {open.length} {open.length === 1 ? 'thing needs' : 'things need'} you
          </p>
          <p className="truncate text-sm text-muted-foreground">
            {open.slice(0, 3).map(d => d.title).join(' · ')}
            {oldest !== undefined && ` · oldest waiting ${Date.now() - oldest < 60_000 ? 'under a minute' : duration(Date.now() - oldest)}`}
          </p>
        </div>
        <span className="flex items-center gap-1 text-sm font-medium">
          <span className="hidden sm:inline">Decide</span> <ArrowRight size={16} aria-hidden />
        </span>
      </Card>
    </Link>
  );
}

/** Sessions that ended each day: finished and failed, stacked, with a tooltip and a table view. */
function Activity({ sessions }: { sessions: Session[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const today = startOfDay(Date.now());
  const days = Array.from({ length: DAYS }, (_, i) => {
    const from = today - (DAYS - 1 - i) * DAY;
    const ended = sessions.filter(s => s.status !== 'working' && s.updatedAt >= from && s.updatedAt < from + DAY);
    return { from, done: ended.filter(s => s.status !== 'failed').length, failed: ended.filter(s => s.status === 'failed').length };
  });
  const top = Math.max(4, ...days.map(d => d.done + d.failed));
  const step = top <= 4 ? 1 : top <= 10 ? 2 : Math.ceil(top / 4);
  const max = Math.ceil(top / step) * step;
  const W = 560, H = 160, L = 28, B = 22, T = 8;
  const band = (W - L) / DAYS;
  const bar = Math.min(24, band - 6);
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const label = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const total = days.reduce((n, d) => n + d.done + d.failed, 0);

  return (
    <Card className="gk-viz space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h2 className="flex-1 text-sm font-medium">Sessions that ended, last {DAYS} days</h2>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <i className="size-2.5 rounded-sm" style={{ background: 'var(--s1)' }} /> Finished
        </span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <i className="size-2.5 rounded-sm" style={{ background: 'var(--crit)' }} /> Failed
        </span>
        <button className="text-xs text-muted-foreground underline-offset-2 hover:underline" onClick={() => setTable(!table)}>
          {table ? 'Show chart' : 'Show table'}
        </button>
      </div>
      {table ? (
        <table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="py-1 text-left font-normal">Day</th>
              <th className="py-1 text-right font-normal">Finished</th>
              <th className="py-1 text-right font-normal">Failed</th>
            </tr>
          </thead>
          <tbody>
            {days.map(d => (
              <tr key={d.from} className="border-t border-border">
                <td className="py-1">{label(d.from)}</td>
                <td className="py-1 text-right tabular-nums">{d.done}</td>
                <td className="py-1 text-right tabular-nums">{d.failed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="relative">
          <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`${total} sessions ended in the last ${DAYS} days`}>
            {Array.from({ length: max / step + 1 }, (_, i) => i * step).map(v => (
              <g key={v}>
                <line x1={L} x2={W} y1={y(v)} y2={y(v)} stroke={v === 0 ? 'var(--axis)' : 'var(--grid)'} strokeWidth={1} />
                <text x={L - 6} y={y(v) + 3} textAnchor="end" className="fill-muted-foreground" fontSize={10}>
                  {v}
                </text>
              </g>
            ))}
            {days.map((d, i) => {
              const x = L + i * band + (band - bar) / 2;
              const doneTop = y(d.done);
              const failTop = y(d.done + d.failed);
              const r = 4;
              // Square at the baseline, 4px round at the data end, a 2px surface gap between segments.
              const seg = (top: number, bottom: number, roundTop: boolean) => {
                const h = bottom - top;
                if (h <= 0) return '';
                const rr = roundTop ? Math.min(r, h, bar / 2) : 0;
                return `M${x},${bottom} V${top + rr} Q${x},${top} ${x + rr},${top} H${x + bar - rr} Q${x + bar},${top} ${x + bar},${top + rr} V${bottom} Z`;
              };
              const gap = d.failed && d.done ? 2 : 0;
              return (
                <g key={d.from} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
                  <rect x={L + i * band} y={T} width={band} height={H - T - B} fill="transparent" />
                  {hover === i && <rect x={L + i * band + 1} y={T} width={band - 2} height={H - T - B} className="fill-muted" opacity={0.6} />}
                  <path d={seg(doneTop, y(0), !d.failed)} fill="var(--s1)" />
                  <path d={seg(failTop, doneTop - gap, true)} fill="var(--crit)" />
                  {(i % 2 === (DAYS - 1) % 2) && (
                    <text x={x + bar / 2} y={H - 6} textAnchor="middle" className="fill-muted-foreground" fontSize={10}>
                      {label(d.from)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
          {hover !== null && (
            <div
              className="pointer-events-none absolute top-0 z-10 rounded-lg border border-border bg-background px-2 py-1 text-xs shadow-md"
              style={{ left: `${((L + hover * band + band / 2) / W) * 100}%`, transform: 'translateX(-50%)' }}
            >
              <p className="font-medium">{label(days[hover]!.from)}</p>
              <p>Finished {days[hover]!.done}</p>
              <p>Failed {days[hover]!.failed}</p>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

/** Each measured value over time: the median of the samples after each change. */
function Trend({ checks }: { checks: Check[] }) {
  const points = checks
    .filter(c => c.samples.length)
    .sort((a, b) => a.createdAt - b.createdAt)
    .map(c => median(c.samples)!);
  const first = checks.find(c => c.baseline.length);
  if (first) points.unshift(median(first.baseline)!);
  if (points.length < 2) return null;
  const W = 120, H = 32, P = 4;
  const lo = Math.min(...points), hi = Math.max(...points);
  const x = (i: number) => P + (i * (W - 2 * P)) / (points.length - 1);
  const y = (v: number) => (hi === lo ? H / 2 : H - P - ((v - lo) * (H - 2 * P)) / (hi - lo));
  const d = points.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join(' ');
  const last = points.length - 1;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={`Measure went from ${points[0]} to ${points[last]}`}>
      <path d={d} fill="none" stroke="var(--s1)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      <circle cx={x(last)} cy={y(points[last]!)} r={4} fill="var(--s1)" stroke="var(--card)" strokeWidth={2} />
    </svg>
  );
}

const BOT_STATUS: Record<string, { Icon: typeof CircleDot; tone: string }> = {
  Working: { Icon: LoaderCircle, tone: 'text-sky-600 dark:text-sky-400 animate-spin' },
  'Needs you': { Icon: CircleDot, tone: 'text-amber-600 dark:text-amber-400' },
  Idle: { Icon: Moon, tone: 'text-muted-foreground' },
};

function BotCard({ bot, checks }: { bot: BotRow; checks: Check[] }) {
  const mine = checks.filter(c => c.botId === bot.id);
  const held = mine.filter(c => c.verdict === 'held').length;
  const missed = mine.filter(c => c.verdict === 'not-held' || c.verdict === 'noisy').length;
  const { Icon, tone } = BOT_STATUS[bot.status ?? ''] ?? { Icon: TriangleAlert, tone: 'text-red-600 dark:text-red-400' };
  return (
    <Link to={`/bots/${bot.id}`} className="block">
      <Card className="gk-viz h-full space-y-2 transition-colors hover:border-foreground/30">
        <div className="flex items-center gap-2">
          <Avatar id={bot.id} size={24} />
          <p className="min-w-0 flex-1 truncate font-medium">{bot.name}</p>
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <Icon size={12} className={tone} aria-hidden /> {bot.status ?? 'Unknown'}
          </span>
        </div>
        <p className="line-clamp-2 text-sm text-muted-foreground">{bot.goal}</p>
        <div className="flex items-end justify-between gap-2">
          <div className="space-y-0.5 text-xs text-muted-foreground">
            <p>{bot.intervalMinutes ? `Wakes ${every(bot.intervalMinutes)}` : 'Wakes when asked'}</p>
            <p>{bot.lastWakeAt ? `Last woke ${ago(bot.lastWakeAt)}` : 'Not woken yet'}</p>
            <p>{mine.length ? `${held} of ${mine.length} changes held${missed ? `, ${missed} did not` : ''}` : bot.metric ? 'Nothing measured yet' : 'No measure command'}</p>
          </div>
          <Trend checks={mine} />
        </div>
      </Card>
    </Link>
  );
}

const RUN: Record<string, { label: string; className: string }> = {
  done: { label: 'Done', className: 'bg-[var(--s1)]' },
  failed: { label: 'Failed', className: 'bg-[var(--crit)]' },
  interrupted: { label: 'Interrupted', className: 'bg-[var(--crit)]' },
  running: { label: 'Running', className: 'bg-[var(--s1)] opacity-40 animate-pulse' },
  waiting: { label: 'Waiting for you', className: 'bg-amber-500' },
  stopped: { label: 'Stopped', className: 'bg-muted-foreground/40' },
  'turned-down': { label: 'Turned down', className: 'bg-muted-foreground/40' },
};

const when = (w: Workflow) =>
  w.trigger.kind === 'manual'
    ? 'by hand'
    : w.trigger.kind === 'schedule'
      ? every(w.trigger.everyMinutes)
      : `on ${w.trigger.event.replace('.', ' ')}`;

/** Each workflow's last runs as a strip, oldest to newest, so a streak of failures stands out. */
function Workflows({ workflows, runs }: { workflows: Workflow[]; runs: Run[] }) {
  const week = Date.now() - 7 * DAY;
  const recent = runs.filter(r => r.startedAt >= week);
  const ok = recent.filter(r => r.status === 'done').length;
  const ended = recent.filter(r => r.status !== 'running' && r.status !== 'waiting').length;
  return (
    <Card className="gk-viz space-y-3">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="flex-1 text-sm font-medium">Workflows</h2>
        <span className="text-xs text-muted-foreground">
          {recent.length ? `${recent.length} runs this week${ended ? `, ${ok} of ${ended} done` : ''}` : 'no runs this week'}
        </span>
        <Link to="/workflows" className="text-xs text-muted-foreground underline-offset-2 hover:underline">
          All workflows
        </Link>
      </div>
      <ul className="space-y-1">
        {workflows.map(w => {
          const mine = runs.filter(r => r.workflowId === w.id).sort((a, b) => a.startedAt - b.startedAt);
          const last = mine.at(-1);
          const strip = mine.slice(-12);
          // A repeat step is hillclimbing: say how many of its rounds were kept.
          const rounds = last ? Object.values(last.steps).flatMap(step => step.rounds ?? []) : [];
          const kept = rounds.filter(r => r.kept).length;
          return (
            <li key={w.id}>
              <Link to={`/workflows/${w.id}`} className="-mx-2 flex items-center gap-3 rounded-lg px-2 py-1.5 hover:bg-muted">
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-sm ${w.enabled ? '' : 'text-muted-foreground'}`}>{w.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {w.enabled ? when(w) : 'off'}
                    {last && ` · ${RUN[last.status]?.label.toLowerCase() ?? last.status} ${ago(last.endedAt ?? last.startedAt)}`}
                    {rounds.length > 0 && ` · climbed ${kept} of ${rounds.length} rounds`}
                  </span>
                </span>
                <span className="flex shrink-0 gap-0.5" role="img" aria-label={strip.length ? `Last ${strip.length} runs: ${strip.map(r => RUN[r.status]?.label ?? r.status).join(', ')}` : 'Not run yet'}>
                  {strip.length ? (
                    strip.map(r => <i key={r.id} title={`${RUN[r.status]?.label ?? r.status}, ${ago(r.startedAt)}`} className={`h-4 w-1.5 rounded-sm ${RUN[r.status]?.className ?? 'bg-muted'}`} />)
                  ) : (
                    <span className="text-xs text-muted-foreground">not run yet</span>
                  )}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

/** What the agents cost, where their runners report it: this week, the week before, and each day. */
function Spend({ sessions }: { sessions: Session[] }) {
  const today = startOfDay(Date.now());
  const cost = (s: Session) => s.usage?.costUsd ?? 0;
  const tokens = (s: Session) => (s.usage?.inputTokens ?? 0) + (s.usage?.outputTokens ?? 0);
  const days = Array.from({ length: DAYS }, (_, i) => {
    const from = today - (DAYS - 1 - i) * DAY;
    const day = sessions.filter(s => s.updatedAt >= from && s.updatedAt < from + DAY);
    return { from, cost: day.reduce((n, s) => n + cost(s), 0), tokens: day.reduce((n, s) => n + tokens(s), 0) };
  });
  const byCost = days.some(d => d.cost > 0);
  const value = (d: (typeof days)[number]) => (byCost ? d.cost : d.tokens);
  const show = (v: number) => (byCost ? `$${v.toFixed(2)}` : `${compact(v)} tokens`);
  const week = days.slice(-7).reduce((n, d) => n + value(d), 0);
  const before = days.slice(0, 7).reduce((n, d) => n + value(d), 0);
  const top = Math.max(...days.map(value), 1e-9);
  const jobs = spendByJob(sessions, today - 6 * DAY);
  const jobValue = (j: (typeof jobs)[number]) => (byCost ? j.costUsd : j.tokens);
  const jobTop = Math.max(...jobs.map(jobValue), 1e-9);
  return (
    <Card className="gk-viz space-y-3">
    <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">{byCost ? 'Spent this week' : 'Tokens this week'}</p>
        <p className="text-2xl font-semibold tabular-nums">{show(week)}</p>
        <p className="text-xs text-muted-foreground">{before ? `${show(before)} the week before` : 'nothing the week before'}, where agents report it</p>
      </div>
      <div className="flex h-12 min-w-40 flex-1 items-end gap-[2px]" role="img" aria-label={`${byCost ? 'Spend' : 'Tokens'} per day, last ${DAYS} days`}>
        {days.map(d => (
          <i
            key={d.from}
            title={`${new Date(d.from).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}: ${show(value(d))}`}
            className={`flex-1 rounded-t-[4px] ${value(d) ? 'bg-[var(--s1)]' : 'bg-muted'}`}
            style={{ height: value(d) ? `${Math.max(8, (value(d) / top) * 100)}%` : '2px', maxWidth: 24 }}
          />
        ))}
      </div>
    </div>
      {jobs.some(j => jobValue(j) > 0) && (
        <div className="space-y-1" data-testid="spend-by-job">
          <p className="text-xs text-muted-foreground">
            By job this week ·{' '}
            <Link className="underline" to="/settings/who-does-what">
              choose who does each
            </Link>
          </p>
          <table className="w-full text-sm">
            <tbody>
              {jobs.map(j => (
                <tr key={j.id}>
                  <td className="w-48 whitespace-nowrap py-0.5 pr-3">{j.label}</td>
                  <td className="py-0.5">
                    <i className="block h-2 rounded-sm bg-[var(--s1)]" style={{ width: `${Math.max(1, (jobValue(j) / jobTop) * 100)}%`, maxWidth: '100%' }} aria-hidden />
                  </td>
                  <td className="w-40 py-0.5 pl-3 text-right text-xs tabular-nums text-muted-foreground">
                    {show(jobValue(j))} · {j.sessions} {j.sessions === 1 ? 'session' : 'sessions'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function Recent({ decisions, sessions }: { decisions: Decision[]; sessions: Session[] }) {
  const items = [
    ...decisions
      .filter(d => d.status === 'resolved' && d.resolvedAt)
      .map(d => ({ at: d.resolvedAt!, icon: <CircleCheck size={14} className="text-emerald-600 dark:text-emerald-400" aria-label="Decided" role="img" />, text: d.title, note: d.resolution ?? 'decided', to: d.sessionId ? `/sessions/${d.sessionId}` : '/needs-you' })),
    ...sessions
      .filter(s => s.status === 'failed')
      .map(s => ({ at: s.updatedAt, icon: <TriangleAlert size={14} className="text-red-600 dark:text-red-400" aria-label="Failed" role="img" />, text: s.title, note: 'failed', to: `/sessions/${s.id}` })),
    ...sessions
      .filter(s => s.status === 'complete' && s.hasChanges)
      .map(s => ({ at: s.updatedAt, icon: <CircleCheck size={14} className="text-sky-600 dark:text-sky-400" aria-label="Finished" role="img" />, text: s.title, note: 'finished with changes', to: `/sessions/${s.id}` })),
  ]
    .sort((a, b) => b.at - a.at)
    .slice(0, 8);
  return (
    <Card className="space-y-2">
      <h2 className="text-sm font-medium">Lately</h2>
      {items.length ? (
        <ul className="space-y-1">
          {items.map((item, i) => (
            <li key={i}>
              <Link to={item.to} className="-mx-2 flex items-center gap-2 rounded-lg px-2 py-1 text-sm hover:bg-muted">
                {item.icon}
                <span className="min-w-0 flex-1 truncate">{item.text}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {item.note} · {ago(item.at)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Nothing has finished yet.</p>
      )}
    </Card>
  );
}

/** Each repository's last two weeks: where agents work, and where it goes wrong. */
function Repos({ repos, sessions, checks }: { repos: { id: string; name: string }[]; sessions: Session[]; checks: Check[] }) {
  const today = startOfDay(Date.now());
  const week = Date.now() - 7 * DAY;
  const rows = repos
    .map(r => {
      const mine = sessions.filter(s => s.repoId === r.id && !s.hidden);
      const ids = new Set(mine.map(s => s.id));
      const days = Array.from({ length: DAYS }, (_, i) => {
        const from = today - (DAYS - 1 - i) * DAY;
        const ended = mine.filter(s => s.status !== 'working' && s.updatedAt >= from && s.updatedAt < from + DAY);
        return { from, done: ended.filter(s => s.status !== 'failed').length, failed: ended.filter(s => s.status === 'failed').length };
      });
      const recent = mine.filter(s => s.updatedAt >= week);
      return {
        ...r,
        days,
        sessions: recent.length,
        failed: recent.filter(s => s.status === 'failed').length,
        held: checks.filter(c => ids.has(c.sessionId) && c.verdict === 'held' && c.createdAt >= week).length,
        last: Math.max(0, ...mine.map(s => s.updatedAt)),
        latest: [...mine].sort((a, b) => b.updatedAt - a.updatedAt)[0],
      };
    })
    .filter(r => r.last)
    .sort((a, b) => b.last - a.last);
  if (!rows.length) return null;
  const top = Math.max(1, ...rows.flatMap(r => r.days.map(d => d.done + d.failed)));
  const day = (t: number) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return (
    <Card className="gk-viz space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <h2 className="flex-1 text-sm font-medium">Repositories</h2>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <i className="size-2.5 rounded-sm" style={{ background: 'var(--s1)' }} /> Finished
        </span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <i className="size-2.5 rounded-sm" style={{ background: 'var(--crit)' }} /> Failed
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[32rem] text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="py-1 text-left font-normal">Repository</th>
              <th className="py-1 text-left font-normal">Last {DAYS} days</th>
              <th className="py-1 text-right font-normal">This week</th>
              <th className="py-1 text-right font-normal">Failed</th>
              <th className="py-1 text-right font-normal">Held</th>
              <th className="py-1 text-right font-normal">Last active</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.id} className="border-t border-border">
                <td className="max-w-40 truncate py-1.5 pr-3">{r.name}</td>
                <td className="py-1.5 pr-3">
                  <span className="flex h-5 items-end gap-[2px]">
                    {r.days.map(d => (
                      <span
                        key={d.from}
                        className="flex h-full w-1.5 flex-col justify-end gap-px"
                        title={`${day(d.from)}: ${d.done} finished, ${d.failed} failed`}
                        aria-label={`${day(d.from)}: ${d.done} finished, ${d.failed} failed`}
                        role="img"
                      >
                        {d.failed > 0 && <i className="block w-full rounded-t-[2px]" style={{ height: `${(d.failed / top) * 100}%`, background: 'var(--crit)' }} />}
                        {d.done > 0 && <i className={`block w-full ${d.failed ? '' : 'rounded-t-[2px]'}`} style={{ height: `${(d.done / top) * 100}%`, background: 'var(--s1)' }} />}
                        {!d.done && !d.failed && <i className="block h-px w-full bg-[var(--grid)]" />}
                      </span>
                    ))}
                  </span>
                </td>
                <td className="py-1.5 text-right tabular-nums">{r.sessions}</td>
                <td className={`py-1.5 text-right tabular-nums ${r.failed ? 'text-red-700 dark:text-red-400' : 'text-muted-foreground'}`}>{r.failed}</td>
                <td className="py-1.5 text-right tabular-nums text-muted-foreground">{r.held}</td>
                <td className="whitespace-nowrap py-1.5 text-right text-xs text-muted-foreground">
                  {r.latest ? (
                    <Link to={`/sessions/${r.latest.id}`} className="hover:text-foreground hover:underline" title={`Open "${r.latest.title}"`}>
                      {ago(r.last)}
                    </Link>
                  ) : (
                    ago(r.last)
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Overview() {
  const inProject = useInProject();
  const sessionsQ = useApi<Session[]>('/sessions', { interval: 5000 });
  const decisionsQ = useApi<Decision[]>('/decisions', { interval: 5000 });
  const botsQ = useApi<BotRow[]>('/bots', { interval: 5000 });
  const checksQ = useApi<Check[]>('/checks', { interval: 10000 });
  const workflowsQ = useApi<Workflow[]>('/workflows', { interval: 10000 });
  const runsQ = useApi<Run[]>('/workflows/runs?limit=200', { interval: 5000 });
  const reposQ = useApi<{ id: string; name: string; hidden?: boolean }[]>('/repos', { interval: 30000 });
  const projectsQ = useApi<Project[]>('/projects', { interval: 30000 });
  const gatesQ = useApi<{ gates: Gate[] }>('/gates', { interval: 30000 });
  const gateRunsQ = useApi<GateRun[]>('/gates/runs', { interval: 30000 });
  const gateHealthQ = useApi<GateHealth[]>('/gates/health', { interval: 60000 });
  const mutationQ = useApi<{ gates: MutationGate[]; runs: MutationRun[] }>('/gates/mutation', { interval: 60000 });
  const outcomesQ = useApi<Subject[]>('/outcomes', { interval: 60000 });
  const hasGallery = useCommands().some(c => c.id === 'gallery.open');
  const workflows = inProject(workflowsQ.data ?? []);
  const sessions = inProject(sessionsQ.data ?? []);
  const bots = inProject(botsQ.data ?? []);
  const mineIds = new Set(sessions.map(s => s.id));
  const decisions = (decisionsQ.data ?? []).filter(d => !d.sessionId || mineIds.has(d.sessionId));
  const checks = (checksQ.data ?? []).filter(c => mineIds.has(c.sessionId));
  const now = Date.now();
  const week = now - 7 * DAY;
  const open = decisions.filter(d => waitingNow(d)).sort((a, b) => a.createdAt - b.createdAt);
  const working = sessions.filter(s => s.status === 'working').length;
  const ended = (from: number, to: number) => sessions.filter(s => s.status !== 'working' && s.updatedAt >= from && s.updatedAt < to).length;
  const thisWeek = ended(week, now + 1);
  const lastWeek = ended(week - 7 * DAY, week);
  const failedWeek = sessions.filter(s => s.status === 'failed' && s.updatedAt >= week).length;
  const measured = checks.filter(c => c.verdict !== 'pending');
  const held = measured.filter(c => c.verdict === 'held').length;
  const waits = decisions.filter(d => d.resolvedAt && d.resolvedAt >= week).map(d => d.resolvedAt! - d.createdAt);
  const wait = median(waits);
  // How long workflow runs this week sat paused on you (approvals and questions), so the cost of waiting is visible.
  const heldUp = (runsQ.data ?? [])
    .filter(r => r.startedAt >= week)
    .flatMap(r => r.workflow.steps.map(s => ({ s, st: r.steps[s.id] })).filter(({ s, st }) => st && (st.status === 'waiting' || s.kind === 'approval')))
    .reduce((n, { st }) => n + ((st!.endedAt ?? now) - st!.startedAt), 0);
  const cost = sessions.filter(s => s.updatedAt >= week).reduce((n, s) => n + (s.usage?.costUsd ?? 0), 0);
  const tokens = sessions.filter(s => s.updatedAt >= week).reduce((n, s) => n + (s.usage?.inputTokens ?? 0) + (s.usage?.outputTokens ?? 0), 0);

  return (
    <Page width="5xl" title="Overview">
      <style>{VIZ}</style>
      <div className="mx-auto max-w-5xl" data-testid="overview">
        <Sections
          page="overview"
          sections={[
            { id: 'needs-you', label: 'What needs you', node: <Hero open={open} /> },
            { id: 'now', label: 'Agents now', node: <Now sessions={sessions} runs={(runsQ.data ?? []).filter(r => workflows.some(w => w.id === r.workflowId))} bots={bots} /> },
            { id: 'away', label: 'While you were away', node: <Away sessions={sessions} runs={(runsQ.data ?? []).filter(r => workflows.some(w => w.id === r.workflowId))} checks={checks} decisions={decisions} bots={bots} /> },
            {
              id: 'numbers',
              label: 'Numbers',
              node: (
                <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                  <Stat label="Working now" value={working} note={working ? 'sessions running' : 'nothing running'} />
                  <Stat
                    label="Ended this week"
                    value={thisWeek}
                    note={
                      <>
                        {failedWeek > 0 && <span className="text-red-700 dark:text-red-400">{failedWeek} failed · </span>}
                        {!lastWeek && !thisWeek ? 'no sessions yet' : !lastWeek ? 'none the week before' : thisWeek === lastWeek ? 'as many as the week before' : `${Math.abs(thisWeek - lastWeek)} ${thisWeek > lastWeek ? 'more' : 'fewer'} than the week before`}
                      </>
                    }
                  />
                  <Stat label="Changes that held" value={measured.length ? `${held}/${measured.length}` : '—'} note={measured.length ? 'measured, and did what they set out to' : 'give a Bot a number to improve to see this'} to="/bots" />
                  <Stat
                    label="Your time to decide"
                    value={wait !== undefined ? duration(wait) : '—'}
                    note={<>{wait !== undefined ? `median of ${waits.length} this week` : 'nothing decided this week'}{heldUp >= 60_000 && <span className="block">runs paused on you {duration(heldUp)} in all</span>}</>}
                    to="/needs-you"
                  />
                </div>
              ),
            },
            ...(gatesQ.data
              ? (() => {
                  const rows = gateRows((reposQ.data ?? []).filter(r => !r.hidden), bots, gatesQ.data.gates, gateRunsQ.data ?? [], now, gateHealthQ.data ?? [], mutationRows(mutationQ.data?.gates ?? [], mutationQ.data?.runs ?? []));
                  return rows.length ? [{ id: 'gates', label: 'Gates', later: !gatesNeedLook(rows, now), node: <Gates rows={rows} /> }] : [];
                })()
              : []),
            ...(() => {
              // Only once something was recorded under a rule; up front once a rule shows a clear difference.
              const subjects = (outcomesQ.data ?? []).filter(x => x.metrics.length);
              return subjects.length ? [{ id: 'outcomes', label: 'What changed after your rules', later: !called(subjects).length, node: <OutcomesCard subjects={subjects} /> }] : [];
            })(),
            { id: 'trends', label: 'You and your agents', node: <Trends sessions={sessions} decisions={decisions} checks={checks} bots={bots} /> },
            ...(cost > 0 || tokens > 0 ? [{ id: 'spend', later: true, label: 'Spend', node: <Spend sessions={sessions} /> }] : []),
            {
              id: 'activity',
              label: 'Sessions and what happened lately',
              node: !sessionsQ.data ? null : sessions.length === 0 ? (
                <Empty
                  icon={<LayoutDashboard size={20} />}
                  action={
                    <span className="flex flex-wrap justify-center gap-3 text-sm">
                      <Link to="/" className="underline underline-offset-2">Start a session</Link>
                      <Link to="/bots/new" className="underline underline-offset-2">Give a Bot a goal</Link>
                      <Link to="/workflows" className="underline underline-offset-2">Start from a workflow</Link>
                      {hasGallery && <Link to="/gallery" className="underline underline-offset-2">Pick a starter</Link>}
                    </span>
                  }
                >
                  Nothing has run yet. Once agents work, this page fills with what they did, what held, what it cost and what waits for you.
                </Empty>
              ) : (
                <div className="grid gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                  <Activity sessions={sessions} />
                  <Recent decisions={decisions} sessions={sessions} />
                </div>
              ),
            },
            ...((reposQ.data?.length ?? 0) > 1 ? [{ id: 'repos', later: true, label: 'Repositories', node: <Repos repos={reposQ.data!} sessions={sessions} checks={checks} /> }] : []),
            ...(bots.length || workflows.length || projectsQ.data?.length ? [{ id: 'map', later: true, label: 'How it connects', node: <ConnectionMap projects={projectsQ.data ?? []} repos={reposQ.data ?? []} bots={bots} workflows={workflows} /> }] : []),
            ...(workflows.length ? [{ id: 'workflows', later: true, label: 'Workflows', node: <Workflows workflows={workflows} runs={runsQ.data ?? []} /> }] : []),
            ...(bots.length
              ? [
                  {
                    id: 'bots',
                    label: 'Bots',
                    node: (
                      <section className="space-y-2">
                        <h2 className="text-sm font-medium">Bots</h2>
                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                          {bots.map(b => (
                            <BotCard key={b.id} bot={b} checks={checks} />
                          ))}
                        </div>
                      </section>
                    ),
                  },
                ]
              : []),
          ]}
        />
      </div>
    </Page>
  );
}

export default Overview;
