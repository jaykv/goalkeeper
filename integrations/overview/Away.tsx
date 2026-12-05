/**
 * "While you were away": what happened since the person last had the app open, one lane per Bot
 * and workflow, so a night's work reads in a glance before anything is opened.
 */
import { waitingNow, type Bot, type Check, type Decision, type Session } from '@goalkeeper/sdk';
import { Card } from '@goalkeeper/sdk/ui';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import type { Run } from '../workflows/api.ts';

const SEEN = 'goalkeeper.lastSeen';
/** When this visit began, as the last visit's end: written once per load by `SeenKeeper`. */
export const AWAY_SINCE = 'goalkeeper.awaySince';
const HOUR = 3_600_000;

/** Mounted everywhere: notes when the person was last here, so the next visit knows what is new. */
export function SeenKeeper() {
  useEffect(() => {
    if (!sessionStorage.getItem(AWAY_SINCE)) sessionStorage.setItem(AWAY_SINCE, localStorage.getItem(SEEN) ?? '');
    const mark = () => document.visibilityState === 'visible' && localStorage.setItem(SEEN, String(Date.now()));
    const leave = () => localStorage.setItem(SEEN, String(Date.now()));
    mark();
    const timer = setInterval(mark, 60_000);
    document.addEventListener('visibilitychange', leave);
    window.addEventListener('pagehide', leave);
    return () => (clearInterval(timer), document.removeEventListener('visibilitychange', leave), window.removeEventListener('pagehide', leave));
  }, []);
  return null;
}

/** The start of "while you were away": the last visit, or the last 12 hours when that was moments ago. */
export function useAwaySince(): { since: number; fallback: boolean } {
  const [since] = useState(() => {
    const last = Number(sessionStorage.getItem(AWAY_SINCE) || localStorage.getItem(SEEN) || 0);
    const now = Date.now();
    if (!last || now - last < HOUR) return { since: now - 12 * HOUR, fallback: true };
    return { since: Math.max(last, now - 7 * 24 * HOUR), fallback: false };
  });
  return since;
}

type Tone = 'done' | 'held' | 'healed' | 'failed' | 'waiting';
interface Mark {
  at: number;
  tone: Tone;
  label: string;
  to: string;
}
interface Lane {
  id: string;
  name: string;
  to: string;
  marks: Mark[];
}

const TONE: Record<Tone, { word: string; fill: string }> = {
  done: { word: 'Finished', fill: 'var(--s1)' },
  held: { word: 'Change held', fill: 'var(--good)' },
  healed: { word: 'Failed, then recovered', fill: 'var(--s1)' },
  failed: { word: 'Failed', fill: 'var(--crit)' },
  waiting: { word: 'Waiting for you', fill: '#e69a0a' },
};

/** What needs a person first, then what went wrong, then what went right. */
const RANK: Record<Tone, number> = { waiting: 0, failed: 1, healed: 2, held: 3, done: 4 };

/** Marks closer than 3% of the lane share one dot, with a count, so none hides another. */
function cluster(marks: Mark[], since: number, now: number) {
  const pos = (t: number) => Math.min(100, Math.max(0, ((t - since) / (now - since)) * 100));
  const out: { x: number; marks: Mark[] }[] = [];
  for (const m of [...marks].sort((a, b) => a.at - b.at)) {
    const last = out[out.length - 1];
    if (last && pos(m.at) - last.x < 3) last.marks.push(m);
    else out.push({ x: pos(m.at), marks: [m] });
  }
  for (const c of out) c.marks.sort((a, b) => RANK[a.tone] - RANK[b.tone]);
  return out;
}

/** Filled for an outcome; hollow for one that recovered, so it reads as fine but different. */
const Dot = ({ tone, small }: { tone: Tone; small?: boolean }) => (
  <i
    className={`block shrink-0 rounded-full ${small ? 'size-2' : 'size-2.5 ring-2 ring-[var(--surface)]'} ${tone === 'healed' ? 'border-2' : ''}`}
    style={tone === 'healed' ? { borderColor: TONE[tone].fill, background: 'var(--surface)' } : { background: TONE[tone].fill }}
  />
);

const clock = (t: number) => {
  const d = new Date(t);
  const today = new Date().toDateString() === d.toDateString();
  return d.toLocaleString([], today ? { hour: 'numeric', minute: '2-digit' } : { weekday: 'short', hour: 'numeric', minute: '2-digit' });
};

export function Away({ sessions, runs, checks, decisions, bots }: { sessions: Session[]; runs: Run[]; checks: Check[]; decisions: Decision[]; bots: Bot[] }) {
  const { since, fallback } = useAwaySince();
  const [table, setTable] = useState(false);
  const now = Date.now();
  const inWindow = (t?: number) => !!t && t >= since && t <= now;

  const inRun = new Set(runs.flatMap(r => r.sessionIds));
  const ended = sessions.filter(s => s.status !== 'working' && s.status !== 'waiting' && inWindow(s.updatedAt) && !s.hidden);
  const sessionMark = (s: Session): Mark => ({ at: s.updatedAt, tone: s.status === 'failed' ? 'failed' : 'done', label: s.title, to: `/sessions/${s.id}` });
  const checkMarks = (ids: Set<string>) =>
    checks.filter(c => ids.has(c.sessionId) && c.verdict === 'held' && inWindow(c.createdAt)).map((c): Mark => ({ at: c.createdAt, tone: 'held', label: `Held: ${c.expectation}`, to: `/sessions/${c.sessionId}` }));
  const askMarks = (keep: (d: Decision) => boolean) =>
    decisions.filter(d => keep(d) && waitingNow(d) && inWindow(d.createdAt)).map((d): Mark => ({ at: d.createdAt, tone: 'waiting', label: d.title, to: '/needs-you' }));

  const lanes: Lane[] = [
    ...bots.map(b => {
      const own = sessions.filter(s => s.botId === b.id);
      const ids = new Set(own.map(s => s.id));
      return {
        id: `bot-${b.id}`,
        name: b.name,
        to: `/bots/${b.id}`,
        marks: [...ended.filter(s => s.botId === b.id).map(sessionMark), ...checkMarks(ids), ...askMarks(d => d.botId === b.id)],
      };
    }),
    ...[...new Map(runs.map(r => [r.workflowId, r.workflow.name])).entries()].map(([id, name]) => {
      const mine = runs.filter(r => r.workflowId === id);
      const ids = new Set(mine.flatMap(r => r.sessionIds));
      return {
        id: `wf-${id}`,
        name,
        to: `/workflows/${id}`,
        marks: [
          ...mine
            .filter(r => inWindow(r.endedAt ?? r.startedAt) && r.status !== 'running')
            .map((r): Mark => ({ at: r.endedAt ?? r.startedAt, tone: r.status === 'done' ? 'done' : r.status === 'waiting' ? 'waiting' : r.status === 'failed' ? 'failed' : 'done', label: `${name}: ${r.status}`, to: `/workflows/${id}` })),
          ...checkMarks(ids),
        ],
      };
    }),
    {
      id: 'other',
      name: 'Your sessions',
      to: '/',
      marks: [
        ...ended.filter(s => !s.botId && !inRun.has(s.id)).map(sessionMark),
        ...askMarks(d => !d.botId && !(d.sessionId && inRun.has(d.sessionId))),
      ],
    },
  ]
    .filter(l => l.marks.length)
    // A failure that the same Bot or workflow later got past healed itself (your own sessions are unrelated to each other): worth knowing, not worth worry.
    .map(l => (l.id === 'other' ? l : { ...l, marks: l.marks.map(m => (m.tone === 'failed' && l.marks.some(n => (n.tone === 'done' || n.tone === 'held') && n.at > m.at) ? { ...m, tone: 'healed' as const } : m)) }));

  const all = lanes.flatMap(l => l.marks);
  const count = (t: Tone) => all.filter(m => m.tone === t).length;
  // Counted from Needs you itself, so it matches the number there; lanes show where each came from.
  const fresh = decisions.filter(d => waitingNow(d) && inWindow(d.createdAt)).length;
  const title = fallback ? 'The last 12 hours' : `While you were away, since ${clock(since)}`;

  if (!all.length)
    return (
      <div data-testid="away">
        <Card className="text-sm text-muted-foreground">
          <span className="font-medium text-foreground">{title}:</span> nothing new happened.
        </Card>
      </div>
    );

  return (
    <div data-testid="away">
      <Card className="gk-viz space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-medium">{title}</h2>
          <button className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => setTable(!table)}>
            {table ? 'Show timeline' : 'Show table'}
          </button>
        </div>
        <p className="text-sm">
          {[
            count('done') && `${count('done')} finished`,
            count('held') && `${count('held')} ${count('held') === 1 ? 'change' : 'changes'} held`,
            count('healed') && `${count('healed')} failed and recovered`,
            count('failed') && `${count('failed')} failed`,
            fresh && `${fresh} new for you`,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {table ? (
          <table className="w-full text-left text-xs">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-1 font-normal">When</th>
                <th className="py-1 font-normal">Where</th>
                <th className="py-1 font-normal">What</th>
                <th className="py-1 font-normal">Outcome</th>
              </tr>
            </thead>
            <tbody>
              {lanes
                .flatMap(l => l.marks.map(m => ({ ...m, lane: l.name })))
                .sort((a, b) => b.at - a.at)
                .map((m, i) => (
                  <tr key={i} className="border-t border-border">
                    <td className="whitespace-nowrap py-1 pr-2 tabular-nums">{clock(m.at)}</td>
                    <td className="py-1 pr-2">{m.lane}</td>
                    <td className="max-w-64 truncate py-1 pr-2"><Link to={m.to} className="hover:underline">{m.label}</Link></td>
                    <td className="py-1">{TONE[m.tone].word}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        ) : (
          <div className="space-y-1">
            {lanes.map(l => (
              <div key={l.id} className="grid grid-cols-[minmax(0,6rem)_1fr] sm:grid-cols-[minmax(0,9rem)_1fr] items-center gap-3">
                <Link to={l.to} className="truncate text-xs hover:underline">{l.name}</Link>
                <div className="relative h-6">
                  <div className="absolute inset-x-0 top-1/2 h-px bg-[var(--grid)]" />
                  {cluster(l.marks, since, now).map((c, i) => {
                    const top = c.marks[0]!;
                    return (
                      <Link
                        key={i}
                        to={c.marks.length === 1 ? top.to : top.tone === 'waiting' ? '/needs-you' : l.to}
                        className="group absolute top-1/2 grid h-5 min-w-5 -translate-x-1/2 -translate-y-1/2 place-items-center"
                        style={{ left: `${c.x}%` }}
                        aria-label={c.marks.map(m => `${TONE[m.tone].word}: ${m.label}, ${clock(m.at)}`).join('; ')}
                      >
                        {c.marks.length === 1 ? (
                          <Dot tone={top.tone} />
                        ) : (
                          <i className="grid h-4 min-w-4 place-items-center rounded-full px-1 text-[10px] font-semibold not-italic tabular-nums text-white ring-2 ring-[var(--surface)]" style={{ background: TONE[top.tone].fill }}>
                            {c.marks.length}
                          </i>
                        )}
                        <span className={`pointer-events-none absolute bottom-full z-10 mb-1 hidden w-max max-w-72 space-y-0.5 rounded-md border border-border bg-background px-2 py-1 text-left text-xs text-foreground shadow-md group-hover:block group-focus-visible:block ${c.x > 55 ? 'right-0' : 'left-0'}`}>
                          {c.marks.slice(0, 4).map((m, j) => (
                            <span key={j} className="flex items-center gap-1.5">
                              <Dot tone={m.tone} small />
                              <span className="truncate">{TONE[m.tone].word}: {m.label}</span>
                              <span className="shrink-0 text-muted-foreground">{clock(m.at)}</span>
                            </span>
                          ))}
                          {c.marks.length > 4 && <span className="block text-muted-foreground">and {c.marks.length - 4} more</span>}
                        </span>
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}
            <div className="grid grid-cols-[minmax(0,6rem)_1fr] sm:grid-cols-[minmax(0,9rem)_1fr] gap-3 text-[11px] text-muted-foreground">
              <span />
              <div className="flex justify-between tabular-nums">
                <span>{clock(since)}</span>
                <span>now</span>
              </div>
            </div>
            <ul className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-xs text-muted-foreground" aria-label="Legend">
              {(Object.keys(TONE) as Tone[]).filter(t => count(t)).map(t => (
                <li key={t} className="flex items-center gap-1.5">
                  <Dot tone={t} /> {TONE[t].word}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>
    </div>
  );
}
