/**
 * Runs: every turn any agent took, keyboard first. j/k move, Enter opens the session, x stops a running
 * turn (press twice), r sends a failed turn's message again, d shows exactly what the turn changed,
 * / filters. Live turns stay on top with what they are doing and writing right now.
 */
import { ago, Page, Problem } from '@goalkeeper/sdk/ui';
import { useApi, useSend } from '@goalkeeper/sdk/web';
import { CircleCheck, CircleSlash, CircleX, LoaderCircle } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Asks } from '../ask-first/ui.tsx';
import { Testing } from '../watch-tests/ui.tsx';
import type { AgentRun, LiveRun } from './api.ts';

interface Data {
  live: LiveRun[];
  done: AgentRun[];
  labels: Record<string, string>;
  jobs: Record<string, string>;
  today: { runs: number; costUsd: number; failed: number; medianMs: number; lines: number };
}

type Row = ({ live: true } & LiveRun) | ({ live: false } & AgentRun);
type Show = 'all' | 'live' | 'failed' | 'changed';
const SHOWS: { id: Show; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'live', label: 'Running' },
  { id: 'failed', label: 'Failed or stopped' },
  { id: 'changed', label: 'Changed code' },
];

const took = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${String(s % 60).padStart(2, '0')}s` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
};
const money = (usd?: number) => (usd === undefined ? '' : usd < 0.01 ? '<$0.01' : `$${usd.toFixed(2)}`);
const lines = (r: AgentRun) => r.files.reduce((n, f) => ({ added: n.added + f.added, removed: n.removed + f.removed }), { added: 0, removed: 0 });
const ADD = 'text-emerald-700 dark:text-emerald-400';
const DEL = 'text-red-700 dark:text-red-400';
const typing = (e: KeyboardEvent) =>
  e.metaKey || e.ctrlKey || e.altKey || !!(e.target as HTMLElement).closest?.('input, textarea, select, [contenteditable]');

function Status({ row }: { row: Row }) {
  if (row.live) return <LoaderCircle size={14} className="shrink-0 animate-spin text-sky-500" aria-label="Running" />;
  if (row.status === 'complete') return <CircleCheck size={14} className="shrink-0 text-emerald-600 dark:text-emerald-400" aria-label="Finished" />;
  if (row.status === 'stopped') return <CircleSlash size={14} className="shrink-0 text-muted-foreground" aria-label="Stopped" />;
  return <CircleX size={14} className="shrink-0 text-red-600 dark:text-red-400" aria-label="Failed" />;
}

export default function Runs() {
  const [fast, setFast] = useState(false);
  const data = useApi<Data>('/agent-runs', { interval: fast ? 1000 : 4000 });
  const [show, setShow] = useState<Show>('all');
  const [query, setQuery] = useState('');
  const [chosen, setChosen] = useState('');
  const [diffOpen, setDiffOpen] = useState(false);
  const [stopping, setStopping] = useState('');
  const [now, setNow] = useState(Date.now());
  const filter = useRef<HTMLInputElement>(null);
  const navigate = useNavigate();
  const stop = useSend<string>(sessionId => [`/sessions/${sessionId}/stop`]);
  const retry = useSend<string>(id => [`/agent-runs/${encodeURIComponent(id)}/retry`]);

  // Turns waiting on a person (Ask me first), when it is on.
  const asking = useApi<{ waiting: { sessionId: string }[] }>('/ask-first', { enabled: (data.data?.live.length ?? 0) > 0, interval: 2000 });
  const waitingOn = new Set(asking.data?.waiting.map(w => w.sessionId));
  const label = (runner: string) => data.data?.labels[runner] ?? runner;
  const rows = useMemo<Row[]>(() => {
    const all: Row[] = [...(data.data?.live ?? []).map(r => ({ ...r, live: true as const })), ...(data.data?.done ?? []).map(r => ({ ...r, live: false as const }))];
    const q = query.trim().toLowerCase();
    return all.filter(r => {
      if (show === 'live' && !r.live) return false;
      if (show === 'failed' && (r.live || r.status === 'complete')) return false;
      if (show === 'changed' && (r.live || !r.files.length)) return false;
      if (!q) return true;
      const files = r.live ? '' : r.files.map(f => f.path).join(' ');
      return `${r.title} ${r.prompt} ${label(r.runner)} ${r.model ?? ''} ${files}`.toLowerCase().includes(q);
    });
  }, [data.data, show, query]);

  const live = data.data?.live.length ?? 0;
  useEffect(() => setFast(live > 0), [live]);
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [live]);

  const at = Math.max(0, rows.findIndex(r => r.id === chosen));
  const current = rows[at];
  useEffect(() => setStopping(''), [current?.id]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && document.activeElement === filter.current) {
        setQuery('');
        filter.current?.blur();
        return;
      }
      if (typing(e)) return;
      const move = e.key === 'j' || e.key === 'ArrowDown' ? 1 : e.key === 'k' || e.key === 'ArrowUp' ? -1 : 0;
      if (move && rows.length) {
        e.preventDefault();
        setChosen(rows[Math.min(rows.length - 1, Math.max(0, at + move))]!.id);
        return;
      }
      const tab = ['1', '2', '3', '4'].indexOf(e.key);
      if (tab >= 0) return setShow(SHOWS[tab]!.id);
      if (e.key === '/') {
        e.preventDefault();
        filter.current?.focus();
        return;
      }
      if (!current) return;
      if (e.key === 'Enter' || e.key === 'o') navigate(`/sessions/${current.sessionId}`);
      else if (e.key === 'd' && !current.live) setDiffOpen(v => !v);
      else if (e.key === 'x' && current.live) {
        if (stopping === current.id) {
          stop.mutate(current.sessionId);
          setStopping('');
        } else setStopping(current.id);
      } else if (e.key === 'r' && !current.live && current.person && current.status !== 'complete') retry.mutate(current.id);
      else if (e.key === 'Escape') setStopping('');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rows, at, current, stopping]);

  const t = data.data?.today;
  return (
    <Page
      title="Runs"
      actions={
        t && (
          <span className="text-xs text-muted-foreground tabular-nums" data-testid="runs-today">
            Today: {t.runs} {t.runs === 1 ? 'run' : 'runs'}
            {t.costUsd > 0 && ` · ${money(t.costUsd)}`}
            {t.failed > 0 && ` · ${t.failed} failed`}
            {t.runs > 0 && ` · typical ${took(t.medianMs)}`}
            {t.lines > 0 && ` · ${t.lines} lines changed`}
          </span>
        )
      }
    >
      <div className="flex h-full min-h-0 flex-col gap-3">
        <Problem error={data.error ?? stop.error ?? retry.error} />
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={filter}
            className="w-72 rounded-lg border border-border bg-background px-3 py-1.5 text-sm outline-none focus:border-foreground/40"
            placeholder="Filter by title, agent, model or file"
            value={query}
            onChange={e => setQuery(e.target.value)}
            aria-label="Filter runs"
          />
          <div className="flex gap-1" role="tablist">
            {SHOWS.map(s => (
              <button
                key={s.id}
                role="tab"
                aria-selected={show === s.id}
                onClick={() => setShow(s.id)}
                className={`rounded-md px-2 py-1 text-xs ${show === s.id ? 'bg-muted font-medium' : 'text-muted-foreground hover:bg-muted/60'}`}
              >
                {s.label}
                {s.id === 'live' && live > 0 && <span className="ml-1 tabular-nums">{live}</span>}
              </button>
            ))}
          </div>
        </div>
        {data.data && rows.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            {data.data.done.length + data.data.live.length === 0
              ? 'No runs yet. Each time an agent takes a turn in a session, it shows here: who ran it, how long it took, what it cost and what it changed.'
              : 'Nothing matches. Press Esc in the filter to clear it.'}
          </p>
        ) : (
          <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,5fr)_minmax(0,6fr)] gap-3">
            <ul className="min-h-0 overflow-auto rounded-xl border border-border" aria-label="Runs" role="listbox">
              {rows.map(r => {
                const sel = r.id === current?.id;
                const changed = r.live ? undefined : lines(r);
                return (
                  <li
                    key={r.id}
                    role="option"
                    aria-selected={sel}
                    ref={el => void (sel && el?.scrollIntoView({ block: 'nearest' }))}
                    onClick={() => setChosen(r.id)}
                    onDoubleClick={() => navigate(`/sessions/${r.sessionId}`)}
                    className={`flex cursor-default items-center gap-2 border-b border-border/60 px-3 py-2 text-sm last:border-0 ${sel ? 'bg-muted' : 'hover:bg-muted/40'}`}
                  >
                    <Status row={r} />
                    <div className="min-w-0 flex-1">
                      <div className="line-clamp-1 break-all">{r.title}</div>
                      <div className="line-clamp-1 break-all text-xs text-muted-foreground">
                        {r.live && waitingOn.has(r.sessionId) ? <span className="font-medium text-amber-700 dark:text-amber-400">Waiting for you · </span> : null}
                        {r.live ? r.activity : r.prompt.split('\n')[0]}
                      </div>
                    </div>
                    <div className="shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                      <div className="line-clamp-1 max-w-44 break-all">
                        {label(r.runner)}
                        {r.model ? ` · ${r.model}` : ''}
                      </div>
                      <div>
                        {r.live ? took(now - r.startedAt) : took(r.endedAt - r.startedAt)}
                        {!r.live && r.costUsd !== undefined && ` · ${money(r.costUsd)}`}
                        {changed && (changed.added > 0 || changed.removed > 0) && (
                          <>
                            {' · '}
                            <span className={ADD}>+{changed.added}</span> <span className={DEL}>−{changed.removed}</span>
                          </>
                        )}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="min-h-0 overflow-auto rounded-xl border border-border p-4">{current && <Detail row={current} label={label} job={id => data.data?.jobs[id] ?? id} now={now} diffOpen={diffOpen} setDiffOpen={setDiffOpen} stopping={stopping === current.id} />}</div>
          </div>
        )}
        <Keys row={current} />
      </div>
    </Page>
  );
}

function Detail({ row, label, job, now, diffOpen, setDiffOpen, stopping }: { row: Row; label: (id: string) => string; job: (id: string) => string; now: number; diffOpen: boolean; setDiffOpen: (v: boolean) => void; stopping: boolean }) {
  const writing = useRef<HTMLPreElement>(null);
  useEffect(() => {
    if (writing.current) writing.current.scrollTop = writing.current.scrollHeight;
  }, [row.live && row.writing]);
  return (
    <div className="space-y-4 text-sm">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <Status row={row} />
          <Link to={`/sessions/${row.sessionId}`} className="truncate font-medium hover:underline">
            {row.title}
          </Link>
        </div>
        <p className="text-xs text-muted-foreground tabular-nums">
          {label(row.runner)}
          {row.model ? ` · ${row.model}` : ''}
          {row.purpose ? ` · ${job(row.purpose)}` : ''}
          {!row.live && row.chosenBy ? ` · chosen by ${row.chosenBy === 'Default' ? 'default' : row.chosenBy}` : ''}
          {' · '}
          {row.live ? `running ${took(now - row.startedAt)}` : `${row.status === 'complete' ? 'took' : `${row.status} after`} ${took(row.endedAt - row.startedAt)}, ${ago(row.endedAt)}`}
          {!row.live && row.costUsd !== undefined && ` · ${money(row.costUsd)}`}
          {!row.live && row.tokens ? ` · ${row.tokens.toLocaleString()} tokens` : ''}
        </p>
      </div>
      {stopping && <p className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs">Press x again to stop this turn. Esc keeps it running.</p>}
      <blockquote className="whitespace-pre-wrap rounded-lg bg-muted/50 px-3 py-2 text-xs">{row.prompt}</blockquote>
      {row.live ? (
        <>
          <Asks sessionId={row.sessionId} />
          <Testing sessionId={row.sessionId} />
          {row.steps.length > 0 && (
            <ol className="space-y-0.5 font-mono text-xs text-muted-foreground">
              {row.steps.map((s, i) => (
                <li key={i} className="truncate">
                  {s.verb} <span className="text-foreground">{s.target}</span>
                </li>
              ))}
            </ol>
          )}
          <p className="flex items-center gap-2 text-xs">
            <LoaderCircle size={12} className="animate-spin text-sky-500" aria-hidden /> {row.activity}
          </p>
          {row.writing && (
            <pre ref={writing} className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-card p-3 text-xs" aria-label="Writing now">
              {row.writing}
            </pre>
          )}
        </>
      ) : (
        <>
          {row.error && <p className={`rounded-lg bg-red-500/10 px-3 py-2 text-xs ${DEL}`}>{row.error}</p>}
          {row.said && <p className="whitespace-pre-wrap text-xs text-muted-foreground">{row.said}</p>}
          <Files run={row} open={diffOpen} setOpen={setDiffOpen} />
        </>
      )}
    </div>
  );
}

function Files({ run, open, setOpen }: { run: AgentRun; open: boolean; setOpen: (v: boolean) => void }) {
  const diff = useApi<{ diff: string }>(`/agent-runs/${encodeURIComponent(run.id)}/diff`, { enabled: open && run.files.length > 0, interval: false });
  if (!run.files.length) return <p className="text-xs text-muted-foreground">Changed no files.</p>;
  const most = Math.max(...run.files.map(f => f.added + f.removed), 1);
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-medium">
          {run.files.length} {run.files.length === 1 ? 'file' : 'files'} changed in this turn
        </h3>
        <button className="text-xs text-muted-foreground hover:text-foreground" onClick={() => setOpen(!open)}>
          {open ? 'Hide diff' : 'Show diff'} <kbd className="text-[10px]">d</kbd>
        </button>
      </div>
      <ul className="space-y-0.5 font-mono text-xs">
        {run.files.map(f => (
          <li key={f.path} className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate">{f.path}</span>
            <span className={`w-10 text-right tabular-nums ${ADD}`}>+{f.added}</span>
            <span className={`w-10 text-right tabular-nums ${DEL}`}>−{f.removed}</span>
            <span className="flex h-1.5 w-16 overflow-hidden rounded-full bg-muted" aria-hidden>
              <span className="bg-emerald-500" style={{ width: `${(f.added / most) * 100}%` }} />
              <span className="bg-red-500" style={{ width: `${(f.removed / most) * 100}%` }} />
            </span>
          </li>
        ))}
      </ul>
      {open && (
        <>
          <Problem error={diff.error} />
          {diff.data && (
            <pre className="overflow-auto rounded-lg bg-card p-3 text-xs" aria-label="Diff">
              {diff.data.diff.split('\n').map((line, i) => (
                <div
                  key={i}
                  className={
                    line.startsWith('+++') || line.startsWith('---') || line.startsWith('diff ')
                      ? 'font-medium text-foreground'
                      : line.startsWith('+')
                        ? `bg-emerald-500/10 ${ADD}`
                        : line.startsWith('-')
                          ? `bg-red-500/10 ${DEL}`
                          : line.startsWith('@@')
                            ? 'text-sky-700 dark:text-sky-400'
                            : 'text-muted-foreground'
                  }
                >
                  {line || ' '}
                </div>
              ))}
            </pre>
          )}
        </>
      )}
    </div>
  );
}

function Keys({ row }: { row?: Row }) {
  const keys: [string, string][] = [
    ['j k', 'move'],
    ['Enter', 'open session'],
    ['/', 'filter'],
    ['1–4', 'show'],
  ];
  if (row?.live) keys.push(['x x', 'stop']);
  if (row && !row.live) keys.push(['d', 'diff']);
  if (row && !row.live && row.person && row.status !== 'complete') keys.push(['r', 'send again']);
  return (
    <footer className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Keys">
      {keys.map(([k, what]) => (
        <span key={k}>
          <kbd className="rounded border border-border px-1 font-mono text-[10px]">{k}</kbd> {what}
        </span>
      ))}
    </footer>
  );
}
