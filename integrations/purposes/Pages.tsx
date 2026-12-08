import { field, Problem } from '@goalkeeper/sdk/ui';
import { useApi, useSend } from '@goalkeeper/sdk/web';
import type { Choice, Job, Lately, Pick } from './api.ts';

interface Runner {
  id: string;
  label: string;
  unavailable: string | null;
  models: { id: string; label: string }[];
}

interface Row extends Job {
  chosen: Choice | null;
  now: Pick;
  byDefaultNow: Pick;
  lately: Lately | null;
}

interface Answer {
  jobs: Row[];
  noModel: { label: string; usedBy: string };
  runners: Runner[];
}

/** "Claude Code · Haiku (fastest)", or the plain default when nothing is picked. */
export function said(p: Pick, runners: Runner[], short = false): string {
  const runner = runners.find(r => r.id === p.runner);
  if (!runner) {
    const first = runners.find(r => !r.unavailable);
    return first ? (short ? first.label : `${first.label}, the first that can run`) : 'No agent can run yet';
  }
  const model = runner.models.find(m => m.id === p.model);
  return model ? `${runner.label} · ${model.label}` : runner.label;
}

const encode = (runner?: string, model?: string) => (runner ? `${runner}|${model ?? ''}` : '');

function JobRow({ job, runners }: { job: Row; runners: Runner[] }) {
  const save = useSend<string>(value => {
    const [runner = '', model = ''] = value.split('|');
    return [`/purposes/${job.id}`, 'POST', { runner, model }];
  });
  const value = encode(job.chosen?.runner, job.chosen?.model);
  return (
    <li className="grid gap-x-4 gap-y-1 px-3 py-2.5 sm:grid-cols-[1fr_18rem]">
      <div className="min-w-0">
        <p className="text-sm font-medium">{job.label}</p>
        <p className="text-xs text-muted-foreground">{job.usedBy}</p>
      </div>
      <div className="space-y-1">
        <select
          aria-label={`Agent for ${job.label}`}
          className={field}
          value={value}
          disabled={save.isPending}
          onChange={e => save.mutate(e.target.value)}
        >
          <option value="">Default ({said(job.byDefaultNow, runners, true)})</option>
          {runners.map(r =>
            r.models.length ? (
              <optgroup key={r.id} label={r.unavailable ? `${r.label} (not ready)` : r.label}>
                <option value={encode(r.id)} disabled={!!r.unavailable}>{r.label}, its default</option>
                {r.models.map(m => (
                  <option key={m.id} value={encode(r.id, m.id)} disabled={!!r.unavailable}>{`${r.label} · ${m.label}`}</option>
                ))}
              </optgroup>
            ) : (
              <option key={r.id} value={encode(r.id)} disabled={!!r.unavailable}>{r.unavailable ? `${r.label} (not ready)` : r.label}</option>
            ),
          )}
        </select>
        <p className="text-xs text-muted-foreground">{job.chosen
            ? job.now.why === 'Chosen in Who does what'
              ? `Your choice. Without it: ${said(job.byDefaultNow, runners)}`
              : job.now.why
            : `Default: ${job.byDefault.toLowerCase()}`}</p>
        <Problem error={save.error} />
      </div>
      <p className="text-xs text-muted-foreground sm:col-span-2" data-testid="job-lately">
        {job.lately
          ? `This week: ${job.lately.sessions} ${job.lately.sessions === 1 ? 'session' : 'sessions'}${job.lately.costUsd ? `, $${job.lately.costUsd.toFixed(2)}` : ''}, on ${job.lately.on
              .slice(0, 3)
              .map(o => (job.lately!.on.length > 1 ? `${o.label} (${o.sessions})` : o.label))
              .join(', ')}`
          : 'Not used this week.'}
      </p>
    </li>
  );
}

export function WhoDoesWhat() {
  const answer = useApi<Answer>('/purposes', { interval: false });
  if (!answer.data) return <Problem error={answer.error} />;
  const { jobs, noModel, runners } = answer.data;
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Pick the agent and model for each job once. A Bot, a workflow step or a person starting a session can still name their own, and every
        session says which one chose it.
      </p>
      <ul className="divide-y divide-border rounded-lg border border-border bg-card" aria-label="Jobs">
        {jobs.map(job => (
          <JobRow key={job.id} job={job} runners={runners} />
        ))}
        <li className="grid gap-x-4 gap-y-1 px-3 py-2.5 sm:grid-cols-[1fr_18rem]">
          <div className="min-w-0">
            <p className="text-sm font-medium">{noModel.label}</p>
            <p className="text-xs text-muted-foreground">{noModel.usedBy}</p>
          </div>
          <p className="self-center text-sm text-muted-foreground">No model: a command decides</p>
        </li>
      </ul>
    </div>
  );
}
