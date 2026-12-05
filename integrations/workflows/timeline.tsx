/**
 * Where a run's time went: one bar per step, placed on the run's own clock, so a slow step or a long
 * wait on you stands out. Hover a bar for its times; the table says the same in rows.
 */
import { useEffect, useState } from 'react';
import type { Run, StepStatus } from './api.ts';

const TONE: Record<StepStatus, string> = {
  running: 'bg-sky-500',
  waiting: 'bg-amber-500',
  done: 'bg-emerald-500',
  failed: 'bg-red-500',
  skipped: 'bg-muted-foreground/30',
};
const WORD: Record<StepStatus, string> = { running: 'Running', waiting: 'Waiting on you', done: 'Done', failed: 'Failed', skipped: 'Skipped' };
const into = (ms: number) => (ms < 1000 ? 'at the start' : `${took(ms)} in`);
const took = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`);

export function RunTimeline({ run }: { run: Run }) {
  const live = !run.endedAt;
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [live]);
  const [table, setTable] = useState(false);

  const rows = run.workflow.steps
    .map(s => ({ step: s, state: run.steps[s.id] }))
    .filter((r): r is typeof r & { state: NonNullable<typeof r.state> } => !!r.state && r.state.status !== 'skipped');
  if (!rows.length) return null;
  const end = run.endedAt ?? now;
  const span = Math.max(1, end - run.startedAt);
  const length = (r: (typeof rows)[number]) => (r.state.endedAt ?? (r.state.status === 'running' || r.state.status === 'waiting' ? end : r.state.startedAt)) - r.state.startedAt;
  const waited = rows.filter(r => r.state.status === 'waiting' || run.workflow.steps.find(s => s.id === r.step.id)?.kind === 'approval').reduce((n, r) => n + length(r), 0);
  const slowest = rows.reduce((a, b) => (length(b) > length(a) ? b : a));

  return (
    <section className="space-y-2" data-testid="run-timeline">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-sm font-medium">Where the time went</h2>
        <button className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground" onClick={() => setTable(!table)}>
          {table ? 'Show timeline' : 'Show table'}
        </button>
      </div>
      <p className="text-xs text-muted-foreground">
        {live ? 'Running for' : 'Took'} {took(span)}
        {waited > 0 && <> · {took(waited)} of it waiting on you</>}
        {rows.length > 1 && <> · slowest step: {slowest.step.title || slowest.step.id} ({took(length(slowest))})</>}
      </p>
      {table ? (
        <table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr>
              <th className="py-1 text-left font-normal">Step</th>
              <th className="py-1 text-left font-normal">Started</th>
              <th className="py-1 text-right font-normal">Took</th>
              <th className="py-1 text-right font-normal">How it ended</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.step.id} className="border-t border-border">
                <td className="py-1">{r.step.title || r.step.id}</td>
                <td className="py-1 text-muted-foreground">{into(r.state.startedAt - run.startedAt)}</td>
                <td className="py-1 text-right tabular-nums">{took(length(r))}</td>
                <td className="py-1 text-right">{WORD[r.state.status]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="space-y-1" role="img" aria-label={`${rows.length} steps over ${took(span)}`}>
          {rows.map(r => {
            const left = ((r.state.startedAt - run.startedAt) / span) * 100;
            const width = Math.max(0.8, (length(r) / span) * 100);
            return (
              <div key={r.step.id} className="grid grid-cols-[minmax(0,9rem)_1fr] items-center gap-3 text-xs">
                <span className="truncate text-muted-foreground" title={r.step.title}>{r.step.title || r.step.id}</span>
                <div className="relative h-5 rounded bg-muted/50">
                  <div className="group absolute inset-y-0.5" style={{ left: `${Math.min(left, 99.2)}%`, width: `${Math.min(width, 100 - left)}%` }}>
                    <i className={`block h-full rounded-[4px] ${TONE[r.state.status]} ${r.state.status === 'running' ? 'animate-pulse' : ''}`} />
                    <span className={`pointer-events-none absolute top-full z-10 mt-1 hidden w-max rounded-md border border-border bg-background px-2 py-1 text-xs shadow-md group-hover:block ${left > 55 ? 'right-0' : 'left-0'}`}>
                      {WORD[r.state.status]} · took {took(length(r))} · started {into(r.state.startedAt - run.startedAt)}
                      {r.state.note && <span className="block max-w-64 truncate text-muted-foreground">{r.state.note}</span>}
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
          <div className="grid grid-cols-[minmax(0,9rem)_1fr] gap-3 text-[10px] text-muted-foreground">
            <span />
            <span className="flex justify-between"><span>start</span><span>{live ? 'now' : took(span)}</span></span>
          </div>
        </div>
      )}
    </section>
  );
}

/**
 * Across recent runs, how long each step usually takes: the median per step, with the slowest marked
 * as where runs spend their time. Steps that wait on you are told apart from steps that work.
 */
export function StepMedians({ runs, steps }: { runs: Run[]; steps: Run['workflow']['steps'] }) {
  const ended = runs.filter(r => r.endedAt).slice(0, 20);
  const rows = steps
    .map(s => {
      const times = ended
        .map(r => r.steps[s.id])
        .filter(st => st?.endedAt && st.status !== 'skipped')
        .map(st => st!.endedAt! - st!.startedAt)
        .sort((a, b) => a - b);
      return { step: s, n: times.length, median: times.length ? times[Math.floor(times.length / 2)]! : 0, you: s.kind === 'approval' };
    })
    .filter(r => r.n > 0);
  if (ended.length < 2 || !rows.length) return null;
  const top = Math.max(...rows.map(r => r.median), 1);
  const slowest = rows.reduce((a, b) => (b.median > a.median ? b : a));
  return (
    <div className="space-y-1.5 pt-1" data-testid="step-medians" role="img" aria-label={`Typical time per step over ${ended.length} runs; slowest is ${slowest.step.title}`}>
      <p className="text-xs text-muted-foreground">Typical step, last {ended.length} runs</p>
      {rows.map(r => (
        <div key={r.step.id} className="group relative grid grid-cols-[minmax(0,6.5rem)_1fr_auto] items-center gap-2 text-xs">
          <span className="truncate text-muted-foreground" title={r.step.title}>{r.step.title || r.step.id}</span>
          <span className="h-2.5 rounded-r-[4px] bg-muted/50">
            <i className={`block h-full rounded-r-[4px] ${r.you ? 'bg-amber-500' : 'bg-sky-500'} ${r === slowest ? '' : 'opacity-60 group-hover:opacity-100'}`} style={{ width: `${Math.max(3, (r.median / top) * 100)}%` }} />
          </span>
          <span className="w-12 text-right tabular-nums">{took(r.median)}</span>
        </div>
      ))}
      <p className="text-xs text-muted-foreground">
        Most time: <span className="text-foreground">{slowest.step.title || slowest.step.id}</span>
        {slowest.you ? ', waiting on you' : ''}
      </p>
    </div>
  );
}
