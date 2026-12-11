import { ago, AskFirst, Button, Card, Empty, field, Labeled, Problem } from '@goalkeeper/sdk/ui';
import { useApi, useSend } from '@goalkeeper/sdk/web';
import { Check, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { Repo } from '../repos/api.ts';
import type { Replay, ReplayRun, Setup } from './api.ts';

type Listed = Replay & { summary?: string; rollsOut: string[][] };
interface Past {
  sessionId: string;
  title: string;
  at: string;
  repoId: string;
  createdAt: number;
  hasChanges: boolean;
}
interface RunnerRow {
  id: string;
  label: string;
  unavailable: string | null;
  models?: { id: string; label: string }[];
}

const minutes = (ms: number) => `${Math.max(1, Math.round(ms / 60_000))} min`;

/** Setups across, tasks down: each cell is one replay, scored by a command. */
function Grid({ replay, run }: { replay: Listed; run: ReplayRun }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs" data-testid="replay-grid">
        <thead>
          <tr className="text-left text-muted-foreground">
            <th className="py-1 pr-3 font-normal">Task (from its starting commit)</th>
            {replay.setups.map((s, i) => (
              <th key={i} className={`py-1 pr-3 font-medium ${run.best === i ? 'text-emerald-700 dark:text-emerald-400' : ''}`}>
                {s.label}
                {run.best === i && ' · best'}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {replay.tasks.map(t => (
            <tr key={t.sessionId} className="border-t border-border">
              <td className="max-w-64 truncate py-1 pr-3">
                <Link className="underline" to={`/sessions/${t.sessionId}`}>
                  {t.title}
                </Link>{' '}
                <code className="text-muted-foreground">{t.at.slice(0, 7)}</code>
              </td>
              {replay.setups.map((_, i) => (
                <td key={i} className="py-1 pr-3">
                  <span className="flex gap-1">
                    {run.attempts
                      .filter(a => a.task === t.sessionId && a.setup === i)
                      .map((a, n) =>
                        a.sessionId ? (
                          <Link key={n} to={`/sessions/${a.sessionId}`} title={a.note ?? 'passed'}>
                            {a.passed ? <Check size={14} className="text-emerald-600" /> : <X size={14} className="text-red-600" />}
                          </Link>
                        ) : (
                          <X key={n} size={14} className="text-red-600" aria-label={a.note} />
                        ),
                      )}
                  </span>
                </td>
              ))}
            </tr>
          ))}
          <tr className="border-t border-border font-medium">
            <td className="py-1 pr-3">Passed</td>
            {run.scores.map((s, i) => (
              <td key={i} className="py-1 pr-3">
                {s.passed} of {s.total}
                <span className="block font-normal text-muted-foreground">
                  {s.tokens ? `${Math.round(s.tokens / 1000)}k tokens · ` : ''}
                  {s.costUsd ? `$${s.costUsd.toFixed(2)} · ` : ''}
                  {s.total ? minutes(s.ms) : '—'}
                </span>
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

const blank = (label: string): Setup & { runner: string; model: string; add: string; drop: string } => ({ label, runner: '', model: '', add: '', drop: '' });

export function ReplaySettings() {
  const repos = useApi<Repo[]>('/repos', { interval: false }).data?.filter(r => !r.hidden) ?? [];
  const list = useApi<Listed[]>('/replays');
  const runners = useApi<RunnerRow[]>('/runners', { interval: false }).data?.filter(r => !r.unavailable) ?? [];
  const [repoId, setRepoId] = useState('');
  const repo = repoId || repos[0]?.id || '';
  const past = useApi<Past[]>(`/replays/tasks?repoId=${repo}`, { interval: false }).data ?? [];
  const [picked, setPicked] = useState<string[]>([]);
  const [setups, setSetups] = useState([blank('As now'), blank('Setup B')]);
  const [check, setCheck] = useState('');
  const [trials, setTrials] = useState('1');
  const add = useSend<void>(() => ['/replays', 'POST', { tasks: picked, setups, check, trials }]);
  const run = useSend<string>(id => [`/replays/${id}/run`, 'POST']);
  const remove = useSend<string>(id => [`/replays/${id}`, 'DELETE']);
  const edit = (i: number, k: keyof ReturnType<typeof blank>) => (e: { target: { value: string } }) => setSetups(all => all.map((s, n) => (n === i ? { ...s, [k]: e.target.value, ...(k === 'runner' && { model: '' }) } : s)));
  const sessionsEach = picked.length * setups.length * Number(trials);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Before you switch agent or model, or change a Bot’s brief or your standards, see how the change would have done on work already finished. Each past task runs again from the
        commit it started at, once per setup, and a command scores each result: your check, or the repository’s <Link className="underline" to="/settings/gates">gates</Link>. No
        model grades the work. A setup that clearly beats what you use now comes to Needs you as one decision.
      </p>
      {list.data && list.data.length === 0 && <Empty>No replays yet. Pick a few finished sessions below.</Empty>}
      {list.data?.map(r => {
        const last = r.runs[0];
        return (
          <Card key={r.id} className="space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">{r.name}</p>
                <p className="text-xs text-muted-foreground">
                  {r.tasks.length} {r.tasks.length === 1 ? 'task' : 'tasks'} × {r.setups.length} setups{r.trials > 1 ? ` × ${r.trials}` : ''} · scored by {r.check ? <code>{r.check}</code> : 'its gates'}
                  {r.rollout && ` · ${r.rollout.answer ? `you ${r.rollout.answer === 'rolled out' ? 'rolled out' : 'kept'} ${r.rollout.answer === 'rolled out' ? r.setups[r.rollout.setup]?.label : 'what you had'}` : 'waiting for you in Needs you'}`}
                </p>
              </div>
              <div className="flex shrink-0 gap-1">
                <AskFirst size="sm" variant="ghost" ask={`Start ${r.tasks.length * r.setups.length * r.trials} agent sessions to replay it?`} yes="Run" onYes={() => run.mutate(r.id)} disabled={last?.status === 'running'}>
                  {last?.status === 'running' ? 'Running…' : last ? 'Run again' : 'Run'}
                </AskFirst>
                <AskFirst size="sm" variant="ghost" ask="Delete this replay and its results?" yes="Delete" onYes={() => remove.mutate(r.id)}>
                  Delete
                </AskFirst>
              </div>
            </div>
            <ul className="space-y-0.5 text-xs text-muted-foreground">
              {r.setups.map((s, i) => (
                <li key={i}>
                  <span className="font-medium text-foreground">{s.label}:</span> {[s.runner ? [s.runner, s.model].filter(Boolean).join(' · ') : 'agent as now', s.add && `adds “${s.add}”`, s.drop && `takes out “${s.drop}”`].filter(Boolean).join(', ')}
                  {i > 0 && r.rollsOut[i]?.length === 0 && ' (nothing here to roll out)'}
                </li>
              ))}
            </ul>
            {r.summary && (
              <p className="text-sm" data-testid="replay-summary">
                {r.summary}
              </p>
            )}
            {last?.status === 'failed' && <p className="text-xs text-red-700 dark:text-red-400">Failed: {last.error}</p>}
            {last?.status === 'running' && (
              <p className="text-xs text-muted-foreground">
                Running: {last.attempts.length} of {r.tasks.length * r.setups.length * r.trials} replays scored · {ago(last.startedAt)}
              </p>
            )}
            {last && last.attempts.length > 0 && <Grid replay={r} run={last} />}
          </Card>
        );
      })}
      <Problem error={run.error ?? remove.error} />
      <Card className="space-y-3">
        {repos.length > 1 && (
          <Labeled label="Repository">
            <select className={field} value={repo} onChange={e => (setRepoId(e.target.value), setPicked([]))}>
              {repos.map(x => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </Labeled>
        )}
        <Labeled label="Finished work to replay, each from the commit it started at">
          {past.length === 0 ? (
            <p className="text-xs text-muted-foreground">No finished sessions in this repository yet.</p>
          ) : (
            <ul className="max-h-48 space-y-0.5 overflow-y-auto text-sm" data-testid="replay-tasks">
              {past.map(p => (
                <li key={p.sessionId}>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={picked.includes(p.sessionId)} onChange={e => setPicked(all => (e.target.checked ? [...all, p.sessionId] : all.filter(x => x !== p.sessionId)))} />
                    <span className="truncate">{p.title}</span>
                    <code className="text-xs text-muted-foreground">{p.at.slice(0, 7)}</code>
                    <span className="text-xs text-muted-foreground">{ago(p.createdAt)}</span>
                  </label>
                </li>
              ))}
            </ul>
          )}
        </Labeled>
        <div className="grid gap-3 lg:grid-cols-2">
          {setups.map((s, i) => {
            const models = runners.find(x => x.id === s.runner)?.models ?? [];
            return (
              <div key={i} className="space-y-2 rounded-lg border border-border p-2" data-testid="replay-setup">
                <div className="flex items-center gap-2">
                  <input className={field} value={s.label} onChange={edit(i, 'label')} aria-label="Setup name" />
                  {i > 1 && (
                    <Button size="sm" variant="ghost" onClick={() => setSetups(all => all.filter((_, n) => n !== i))}>
                      Remove
                    </Button>
                  )}
                </div>
                {i === 0 && <p className="text-xs text-muted-foreground">What you use now: leave it as it is unless you want to pin it.</p>}
                <div className="grid gap-2 sm:grid-cols-2">
                  <select className={field} value={s.runner} onChange={edit(i, 'runner')} aria-label="Agent">
                    <option value="">Agent as now</option>
                    {runners.map(x => (
                      <option key={x.id} value={x.id}>
                        {x.label}
                      </option>
                    ))}
                  </select>
                  <select className={field} value={s.model} onChange={edit(i, 'model')} aria-label="Model" disabled={!models.length}>
                    <option value="">Its default model</option>
                    {models.map(m => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
                <textarea className={field} rows={2} value={s.add} onChange={edit(i, 'add')} placeholder="Also tell agents (a brief, a standard, a rule)" aria-label="Also tell agents" />
                <textarea className={field} rows={1} value={s.drop} onChange={edit(i, 'drop')} placeholder="Take out lines carrying… (one per line)" aria-label="Take out lines" />
              </div>
            );
          })}
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Labeled label="Check command (empty: the repository’s gates)">
            <input className={field} value={check} onChange={e => setCheck(e.target.value)} placeholder="pnpm test" />
          </Labeled>
          <Labeled label="Runs of each task, each setup">
            <select className={field} value={trials} onChange={e => setTrials(e.target.value)}>
              {['1', '2', '3'].map(n => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </Labeled>
        </div>
        <Problem error={add.error} />
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" size="sm" disabled={!picked.length || add.isPending} onClick={() => add.mutate(undefined, { onSuccess: () => setPicked([]) })} data-testid="replay-add">
            Add replay
          </Button>
          {setups.length < 4 && (
            <Button size="sm" variant="ghost" onClick={() => setSetups(all => [...all, blank(`Setup ${String.fromCharCode(65 + all.length)}`)])}>
              Add a setup
            </Button>
          )}
          {sessionsEach > 0 && <span className="text-xs text-muted-foreground">Each run starts {sessionsEach} agent sessions.</span>}
        </div>
      </Card>
    </div>
  );
}
