import { ago, AskFirst, Button, Card, Empty, field, Labeled, Problem } from '@goalkeeper/sdk/ui';
import { useApi, useSend } from '@goalkeeper/sdk/web';
import { Check, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import type { Repo } from '../repos/api.ts';
import type { Eval, EvalRun, Verdict } from './api.ts';

type Listed = Eval & { summary?: string };

const TONE: Record<Verdict, string> = {
  helps: 'text-emerald-700 dark:text-emerald-400',
  hurts: 'text-red-700 dark:text-red-400',
  'no difference': 'text-muted-foreground',
  running: 'text-muted-foreground',
  failed: 'text-red-700 dark:text-red-400',
};

function Run({ run, each }: { run: EvalRun; each: number }) {
  if (run.verdict === 'running') {
    return (
      <p className="text-xs text-muted-foreground">
        Running: {run.trials.length} of {each} sessions scored
      </p>
    );
  }
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-muted-foreground">
        {run.verdict === 'failed' ? `Failed: ${run.error}` : `Every session (${run.trials.length})`} · {ago(run.startedAt)}
      </summary>
      <ul className="mt-1 space-y-0.5">
        {run.trials.map(t => (
          <li key={t.sessionId} className="flex items-center gap-1">
            {t.passed ? <Check size={12} className="text-emerald-600" /> : <X size={12} className="text-red-600" />}
            <span className="w-14 shrink-0 text-muted-foreground">{t.arm}</span>
            <Link className="truncate underline" to={`/sessions/${t.sessionId}`}>
              {t.case}
            </Link>
            {t.note && <span className="text-muted-foreground">· {t.note}</span>}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function EvalsSettings() {
  const [params] = useSearchParams();
  const repos = useApi<Repo[]>('/repos', { interval: false }).data?.filter(r => !r.hidden) ?? [];
  const list = useApi<Listed[]>('/evals');
  const runners = useApi<{ id: string; label: string; unavailable: string | null }[]>('/runners', { interval: false }).data?.filter(r => !r.unavailable) ?? [];
  const [form, setForm] = useState({ name: '', repoId: '', subject: params.get('subject') ?? '', cases: '', check: '', trials: '2', runner: '' });
  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [k]: e.target.value }));
  const repoId = form.repoId || repos[0]?.id || '';
  const runner = form.runner || runners[0]?.id || '';
  const add = useSend<void>(() => ['/evals', 'POST', { ...form, repoId, runner }]);
  const run = useSend<string>(id => [`/evals/${id}/run`, 'POST']);
  const remove = useSend<string>(id => [`/evals/${id}`, 'DELETE']);
  const cases = form.cases.split('\n').filter(c => c.trim()).length;
  const sessions = cases * Number(form.trials) * 2;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        A rule, skill or prompt is agent judgment, and judgment should earn its place. An eval runs the same real tasks with it and without it, and a command scores each one: your
        check, or the repository’s <Link className="underline" to="/settings/gates">gates</Link>. No model grades the work.
      </p>
      {list.data && list.data.length === 0 && <Empty>No evals yet. Start with a principle you are not sure about.</Empty>}
      {list.data?.map(e => {
        const last = e.runs[0];
        const repo = repos.find(r => r.id === e.repoId);
        return (
          <Card key={e.id} className="space-y-1.5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">{e.name}</p>
                {e.name !== e.subject.slice(0, 60) && <p className="line-clamp-2 text-xs text-muted-foreground">“{e.subject}”</p>}
                <p className="text-xs text-muted-foreground">
                  {e.cases.length} {e.cases.length === 1 ? 'task' : 'tasks'} × {e.trials} in {repo?.name ?? 'a removed repository'} · scored by {e.check ? <code>{e.check}</code> : 'its gates'}
                </p>
              </div>
              <div className="flex shrink-0 gap-1">
                <AskFirst size="sm" variant="ghost" ask={`Start ${e.cases.length * e.trials * 2} agent sessions to score it?`} yes="Run" onYes={() => run.mutate(e.id)} disabled={last?.verdict === 'running'}>
                  {last?.verdict === 'running' ? 'Running…' : last ? 'Run again' : 'Run'}
                </AskFirst>
                <AskFirst size="sm" variant="ghost" ask="Delete this eval and its results?" yes="Delete" onYes={() => remove.mutate(e.id)}>
                  Delete
                </AskFirst>
              </div>
            </div>
            {last && last.verdict !== 'running' && last.verdict !== 'failed' && (
              <p className="text-sm" data-testid="eval-verdict">
                <span className={`font-medium ${TONE[last.verdict]}`}>{last.verdict === 'helps' ? 'Helps.' : last.verdict === 'hurts' ? 'Hurts.' : 'No difference.'}</span> {e.summary}
              </p>
            )}
            {last && <Run run={last} each={e.cases.length * e.trials * 2} />}
          </Card>
        );
      })}
      <Problem error={run.error ?? remove.error} />
      <Card className="space-y-2">
        <Labeled label="What you are testing: a rule, skill or prompt, as an agent would be told it">
          <textarea className={field} rows={2} value={form.subject} onChange={set('subject')} placeholder="Write a failing test before you fix a bug" data-testid="eval-subject" />
        </Labeled>
        <Labeled label="Real tasks from this repository, one per line">
          <textarea className={field} rows={3} value={form.cases} onChange={set('cases')} placeholder={'Fix the date parsing bug in the export\nAdd retries to the payment webhook'} data-testid="eval-cases" />
        </Labeled>
        <div className="grid gap-3 sm:grid-cols-2">
          <Labeled label="Name (optional)">
            <input className={field} value={form.name} onChange={set('name')} placeholder="Tests first" />
          </Labeled>
          {repos.length > 1 && (
            <Labeled label="Repository">
              <select className={field} value={repoId} onChange={set('repoId')}>
                {repos.map(r => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </Labeled>
          )}
          <Labeled label="Check command (empty: the repository’s gates)">
            <input className={field} value={form.check} onChange={set('check')} placeholder="pnpm test" />
          </Labeled>
          <Labeled label="Runs of each task, each way">
            <select className={field} value={form.trials} onChange={set('trials')}>
              {['1', '2', '3', '5'].map(n => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </Labeled>
          {runners.length > 1 && (
            <Labeled label="Agent">
              <select className={field} value={runner} onChange={set('runner')}>
                {runners.map(r => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            </Labeled>
          )}
        </div>
        <Problem error={add.error} />
        <div className="flex items-center gap-3">
          <Button variant="primary" size="sm" disabled={!form.subject.trim() || !cases || !repoId || add.isPending} onClick={() => add.mutate(undefined, { onSuccess: () => setForm(f => ({ ...f, name: '', subject: '', cases: '' })) })} data-testid="eval-add">
            Add eval
          </Button>
          {cases > 0 && <span className="text-xs text-muted-foreground">Each run starts {sessions} agent sessions, half of them without it.</span>}
        </div>
      </Card>
    </div>
  );
}
