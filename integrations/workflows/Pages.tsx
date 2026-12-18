import { every as everyText, type Project } from '@goalkeeper/sdk';
import { AskFirst, ago, Button, Card, Empty, field, Labeled, Page, Problem, Toggle } from '@goalkeeper/sdk/ui';
import { api, useApi, useInProject, useProject, useSend } from '@goalkeeper/sdk/web';
import {
  ArrowDown, Bot, Check, CircleDashed, ClipboardPaste, Clock, FileText, GitFork, Globe, Hand, Loader2, Play, Plug, Plus, Repeat, ShieldCheck, Sparkles, Split, Square, Terminal, Trash2, Variable, Workflow as WorkflowIcon, X, Zap,
  Scale,
} from 'lucide-react';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import type { Repo } from '../repos/api.ts';
import { RunGraph } from './graph.tsx';
import { RunTimeline, StepMedians } from './timeline.tsx';
import { needsInput } from './input.ts';
import { ShareButton } from '../universes/ui.tsx';
import type { Condition, Run, RunStatus, Step, StepState, StepStatus, Trigger, Workflow, WorkflowAction } from './api.ts';
import type { Composing } from './compose.ts';

type Listed = Omit<Workflow, 'secret'> & { secret?: boolean; recent: (Pick<Run, 'id' | 'status' | 'startedAt' | 'endedAt' | 'cause'> & { decisionId?: string })[] };
type Template = { id: string; name: string; description: string; workflow: Pick<Workflow, 'name' | 'description' | 'trigger' | 'steps'> };

const EVENT_LABELS: Record<string, string> = {
  'session.failed': 'a session fails',
  'session.finished': 'a session finishes',
  'change.merged': 'a change is merged',
  'decision.answered': 'you answer something',
  'board.post': 'someone posts on the board',
  webhook: 'another service calls it',
};

const every = (m: number) => ((s: string) => s[0]!.toUpperCase() + s.slice(1))(everyText(m));
export const triggerText = (t: Trigger) =>
  t.kind === 'schedule' ? every(t.everyMinutes) : t.kind === 'event' ? `When ${EVENT_LABELS[t.event] ?? t.event}${t.match ? ` (“${t.match}”)` : ''}` : 'By hand';

const KIND: Record<Step['kind'], { label: string; icon: typeof Bot; blurb: string }> = {
  agent: { label: 'Agent', icon: Bot, blurb: 'An agent does something' },
  check: { label: 'Check', icon: ShieldCheck, blurb: 'Your command must pass' },
  approval: { label: 'Your approval', icon: Hand, blurb: 'Waits in Needs you' },
  parallel: { label: 'Parallel', icon: GitFork, blurb: 'Branches at once' },
  repeat: { label: 'Repeat until better', icon: Repeat, blurb: 'Hillclimb a measure' },
  report: { label: 'Report', icon: FileText, blurb: 'Tell someone' },
  run: { label: 'Run', icon: Terminal, blurb: 'A command; what it prints goes on' },
  http: { label: 'Web call', icon: Globe, blurb: 'Call an address; its reply goes on' },
  set: { label: 'Set values', icon: Variable, blurb: 'Name or pick out values for later steps' },
  branch: { label: 'If', icon: Split, blurb: 'One path or another, by a value' },
  action: { label: 'Action', icon: Plug, blurb: 'Something another integration does' },
  decide: { label: 'Decide', icon: Scale, blurb: 'A model judges typed questions; a branch acts on the answer' },
};
/** Steps that never start a model: shown as such, so a workflow's cost is plain at a glance. */
const DETERMINISTIC = new Set<Step['kind']>(['check', 'run', 'http', 'set', 'branch', 'action']);
const TEST_WORDS: Record<Condition['is'], string> = {
  equals: 'is', 'not-equals': 'is not', contains: 'contains', matches: 'matches', above: 'is above', below: 'is below', empty: 'is empty', 'not-empty': 'is not empty',
};

const RUN_TONE: Record<RunStatus, string> = {
  running: 'bg-sky-500',
  waiting: 'bg-amber-500',
  done: 'bg-emerald-500',
  failed: 'bg-red-500',
  interrupted: 'bg-red-500',
  stopped: 'bg-zinc-400',
  'turned-down': 'bg-zinc-400',
};
const STEP_TONE: Record<StepStatus | 'idle', string> = {
  idle: 'bg-muted-foreground/20',
  running: 'bg-sky-500',
  waiting: 'bg-amber-500',
  done: 'bg-emerald-500',
  failed: 'bg-red-500',
  skipped: 'bg-muted-foreground/20',
};
const RUN_WORD: Record<RunStatus, string> = {
  running: 'Running',
  waiting: 'Waiting for you',
  done: 'Done',
  failed: 'Failed',
  interrupted: 'Interrupted',
  stopped: 'Stopped',
  'turned-down': 'Turned down',
};

function StatusIcon({ status }: { status?: StepStatus }) {
  const common = 'grid size-6 shrink-0 place-items-center rounded-full';
  if (status === 'running') return <span className={`${common} bg-sky-500/15 text-sky-600 dark:text-sky-400`}><Loader2 size={14} className="animate-spin" aria-label="Running" /></span>;
  if (status === 'done') return <span className={`${common} bg-emerald-500/15 text-emerald-700 dark:text-emerald-400`}><Check size={14} aria-label="Done" /></span>;
  if (status === 'failed') return <span className={`${common} bg-red-500/15 text-red-700 dark:text-red-400`}><X size={14} aria-label="Failed" /></span>;
  if (status === 'waiting') return <span className={`${common} bg-amber-500/20 text-amber-800 dark:text-amber-400`}><Hand size={13} aria-label="Waiting for you" /></span>;
  if (status === 'skipped') return <span className={`${common} text-muted-foreground`}><Square size={11} aria-label="Skipped" /></span>;
  return <span className={`${common} text-muted-foreground/60`}><CircleDashed size={14} aria-label="Not yet" /></span>;
}

/** The last runs, oldest first, as a strip of squares: the history at a glance. */
function RunStrip({ runs }: { runs: Listed['recent'] }) {
  return (
    <span className="flex items-center gap-0.5" aria-label={`${runs.length} recent runs`}>
      {[...runs].reverse().map(r => (
        <i key={r.id} title={`${RUN_WORD[r.status]} · ${ago(r.startedAt)} · ${r.cause}`} className={`size-2.5 rounded-sm ${RUN_TONE[r.status]}`} />
      ))}
    </span>
  );
}

export function Workflows() {
  const found = useApi<Listed[]>('/workflows');
  const templates = useApi<Template[]>('/workflows/templates');
  const inProject = useInProject();
  const list = found.data && inProject(found.data);
  const run = useSend<string>(id => [`/workflows/${id}/run`, 'POST', {}]);
  const toggle = useSend<{ id: string; enabled: boolean }>(({ id, enabled }) => [`/workflows/${id}/enabled`, 'POST', { enabled }]);
  const live = list?.filter(w => w.recent[0]?.status === 'running' || w.recent[0]?.status === 'waiting').length ?? 0;
  return (
    <Page width="4xl"
      title="Workflows"
      actions={
        <>
          <Button variant="ghost" size="sm" render={<Link to="/share" />}><ClipboardPaste size={14} /> Paste a workflow</Button>
          <Button variant="primary" size="sm" render={<Link to="/workflows/new" />}><Plus size={14} /> New workflow</Button>
        </>
      }
    >
      <div className="mx-auto max-w-4xl space-y-4">
        {!found.data ? (
          <Empty>Loading…</Empty>
        ) : list?.length === 0 ? (
          <Empty icon={<WorkflowIcon size={28} />}>Chain agents, checks and your approval into something that runs itself. Start from one of these.</Empty>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">
              {list!.length} {list!.length === 1 ? 'workflow' : 'workflows'}
              {live > 0 && ` · ${live} in progress`}. Only what needs you reaches Needs you.
            </p>
            <div className="space-y-2">
              {list!.map(w => (
                <Card key={w.id} className="flex flex-wrap items-center gap-3">
                  <Link to={`/workflows/${w.id}`} className="min-w-0 flex-1" data-testid={`workflow-${w.id}`}>
                    <p className="flex items-center gap-2 text-sm font-medium">
                      {w.name}
                      {!w.enabled && <span className="rounded bg-muted px-1.5 text-xs font-normal text-muted-foreground">Off</span>}
                    </p>
                    <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                      <span className="flex items-center gap-1">{w.trigger.kind === 'event' ? <Zap size={11} /> : w.trigger.kind === 'schedule' ? <Clock size={11} /> : <Play size={11} />}{triggerText(w.trigger)}</span>
                      <span>· {w.steps.length} {w.steps.length === 1 ? 'step' : 'steps'}</span>
                      {w.recent[0] && <span>· {RUN_WORD[w.recent[0].status].toLowerCase()} {ago(w.recent[0].startedAt)}</span>}
                    </p>
                  </Link>
                  <RunStrip runs={w.recent} />
                  {w.recent[0]?.decisionId && (
                    <Link to={`/needs-you?open=${w.recent[0].decisionId}`} className="text-xs font-medium text-amber-800 underline underline-offset-2 dark:text-amber-400">
                      Decide
                    </Link>
                  )}
                  <Toggle checked={w.enabled} onChange={enabled => toggle.mutate({ id: w.id, enabled })} title={w.enabled ? 'On: its triggers start it' : 'Off: only Run starts it'}>
                    <span className="sr-only">{w.name} on</span>
                  </Toggle>
                  {needsInput(w.steps) ? (
                    // Its first step works from what you write, so Run asks for that first.
                    <Button size="sm" render={<Link to={`/workflows/${w.id}?run=1`} />} data-testid={`run-${w.id}`}>
                      <Play size={13} /> Run…
                    </Button>
                  ) : (
                    <Button size="sm" onClick={() => run.mutate(w.id)} disabled={w.recent[0]?.status === 'running' || w.recent[0]?.status === 'waiting'} data-testid={`run-${w.id}`}>
                      <Play size={13} /> Run
                    </Button>
                  )}
                </Card>
              ))}
            </div>
            <Problem error={run.error ?? toggle.error} />
          </>
        )}
        <section className="space-y-2">
          <h2 className="text-sm font-medium">Start from</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {templates.data?.map(t => (
              <Link key={t.id} to={`/workflows/new?template=${t.id}`}>
                <Card className="h-full space-y-1 transition-colors hover:border-foreground/30">
                  <p className="text-sm font-medium">{t.name}</p>
                  <p className="text-xs text-muted-foreground">{t.description}</p>
                  <Pills steps={t.workflow.steps} />
                </Card>
              </Link>
            ))}
          </div>
        </section>
      </div>
    </Page>
  );
}

/** A workflow's shape in one line of icons. */
function Pills({ steps }: { steps: Step[] }) {
  return (
    <span className="flex flex-wrap items-center gap-1 pt-1 text-muted-foreground">
      {steps.map((s, i) => {
        const Icon = KIND[s.kind].icon;
        return (
          <span key={s.id} className="flex items-center gap-1">
            {i > 0 && <span className="text-xs">→</span>}
            <span className="flex items-center gap-1 rounded-md border border-border px-1.5 py-0.5 text-xs">
              <Icon size={11} /> {KIND[s.kind].label}{s.kind === 'parallel' ? ` ×${s.branches.length}` : s.kind === 'repeat' ? ` (up to ${s.rounds})` : ''}
            </span>
          </span>
        );
      })}
    </span>
  );
}

/** The measure over a repeat's rounds: kept rounds in colour, undone ones hollow. */
function Rounds({ state, direction }: { state: StepState; direction: 'up' | 'down' }) {
  const rounds = state.rounds ?? [];
  if (!state.baseline) return null;
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const points = [{ value: mean(state.baseline), kept: true, label: 'Start' }, ...rounds.map((r, i) => ({ value: mean(r.samples), kept: r.kept, label: `Round ${i + 1}` }))];
  const values = points.map(p => p.value);
  const [lo, hi] = [Math.min(...values), Math.max(...values)];
  const span = hi - lo || 1;
  const W = 28;
  const H = 56;
  return (
    <div className="pt-2" data-testid="repeat-rounds">
      <svg width={points.length * W} height={H + 18} role="img" aria-label={`Measure by round, ${direction === 'up' ? 'higher' : 'lower'} is better`}>
        {points.map((p, i) => {
          const h = 6 + ((direction === 'up' ? p.value - lo : hi - p.value) / span) * (H - 6);
          return (
            <g key={i}>
              <title>{`${p.label}: ${Number(p.value.toFixed(3))}${i ? (p.kept ? ', kept' : ', undone') : ''}`}</title>
              <rect
                x={i * W + 4}
                y={H - h}
                width={W - 8}
                height={h}
                rx={3}
                className={p.kept ? 'fill-[#257de0] dark:fill-[#338ced]' : 'fill-none stroke-[#c2c2c2] dark:stroke-[#474747]'}
                strokeDasharray={p.kept ? undefined : '3 2'}
              />
              <text x={i * W + W / 2} y={H + 13} textAnchor="middle" className="fill-muted-foreground" fontSize={10}>{i === 0 ? 'start' : i}</text>
            </g>
          );
        })}
      </svg>
      <p className="flex gap-3 text-xs text-muted-foreground">
        <span className="flex items-center gap-1"><i className="size-2.5 rounded-sm bg-[#257de0] dark:bg-[#338ced]" /> Kept</span>
        <span className="flex items-center gap-1"><i className="size-2.5 rounded-sm border border-dashed border-[#c2c2c2] dark:border-[#474747]" /> Undone</span>
        <span>Bars rise as it gets better</span>
      </p>
    </div>
  );
}

function Node({ step, state, children }: { step: Step; state?: StepState; children?: ReactNode }) {
  const Icon = KIND[step.kind].icon;
  const detail =
    step.kind === 'agent' ? [step.model ?? step.runner, step.fallback && `fallback ${step.fallback}`, step.prompt].filter(Boolean).join(' · ')
    : step.kind === 'check' ? `$ ${step.command}${step.onFail === 'fix' ? ` · the agent fixes failures (up to ${step.attempts ?? 2}×)` : step.onFail === 'continue' ? ' · carries on if it fails' : ''}`
    : step.kind === 'approval' ? (step.merge ? 'Approving merges the change' : step.detail || 'You decide whether it carries on')
    : step.kind === 'repeat' ? `Up to ${step.rounds} rounds while \`${step.measure.command}\` gets ${step.measure.direction === 'up' ? 'higher' : 'lower'}; stops after ${step.patience ?? 1} that do not help`
    : step.kind === 'report' ? `To ${step.to === 'needs-you' ? 'Needs you' : step.to === 'artifact' ? 'an artifact' : 'the board'}`
    : step.kind === 'run' ? `$ ${step.command}${step.onFail === 'continue' ? ' · carries on if it fails' : ''}`
    : step.kind === 'http' ? `${step.method} ${step.url}`
    : step.kind === 'set' ? Object.entries(step.values).map(([k, v]) => `${k} = ${v}`).join(' · ')
    : step.kind === 'branch' ? `If ${step.when.value} ${TEST_WORDS[step.when.is]}${step.when.to !== undefined ? ` ${step.when.to}` : ''}`
    : step.kind === 'decide' ? Object.entries(step.questions).map(([n, q]) => `${n} (${q.type === 'boolean' ? 'how likely' : q.type})`).join(' · ')
    : step.kind === 'action' ? `${step.action}${Object.keys(step.with).length ? ` · ${Object.entries(step.with).map(([k, v]) => `${k}: ${v}`).join(' · ')}` : ''}`
    : `${step.branches.length} branches at once${step.pick === 'measure' ? `; the best by \`${step.measure?.command}\` wins` : step.pick === 'you' ? '; you pick one' : ''}`;
  return (
    <div className={`rounded-xl border bg-card p-3 ${state?.status === 'waiting' ? 'border-amber-500/60' : state?.status === 'failed' ? 'border-red-500/50' : 'border-border'}`} data-testid={`step-${step.id}`}>
      <div className="flex items-start gap-2.5">
        <StatusIcon status={state?.status} />
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 text-sm font-medium">
            <Icon size={13} className="text-muted-foreground" /> {step.title}
            {DETERMINISTIC.has(step.kind) && <span className="rounded bg-muted px-1 text-[10px] font-normal text-muted-foreground" title="Runs the same way every time; no model">no model</span>}
            {step.kind === 'decide' && <span className="rounded bg-muted px-1 text-[10px] font-normal text-muted-foreground" title="A model gives probabilities and changes nothing; a branch acts on them">judged</span>}
            {state?.endedAt && state.startedAt && <span className="text-xs font-normal text-muted-foreground">· {Math.max(1, Math.round((state.endedAt - state.startedAt) / 1000))} s</span>}
          </p>
          <p className="line-clamp-2 text-xs text-muted-foreground">{detail}</p>
          {state?.note && <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-xs">{state.note}</p>}
          <p className="flex flex-wrap gap-3 pt-1 text-xs">
            {state?.sessionId && <Link className="underline underline-offset-2" to={`/sessions/${state.sessionId}`}>Open session</Link>}
            {state?.status === 'waiting' && <Link className="font-medium underline underline-offset-2" to="/needs-you">Decide in Needs you</Link>}
            {state?.artifactId && <Link className="underline underline-offset-2" to={`/artifacts/${state.artifactId}`}>Open document</Link>}
          </p>
          {step.kind === 'repeat' && state && <Rounds state={state} direction={step.measure.direction} />}
          {children}
        </div>
      </div>
    </div>
  );
}

/** The workflow drawn as it runs: each step with what happened to it in the chosen run. */
function Pipeline({ steps, run }: { steps: Step[]; run?: Run }) {
  return (
    <ol className="space-y-1">
      {steps.map((step, i) => (
        <li key={step.id}>
          {i > 0 && <ArrowDown size={14} className="mx-auto my-0.5 text-muted-foreground/60" aria-hidden />}
          <Node step={step} state={run?.steps[step.id]}>
            {step.kind === 'parallel' && (
              <div className="mt-2 grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(step.branches.length, 3)}, minmax(0, 1fr))` }}>
                {step.branches.map((branch, b) => {
                  const state = run?.steps[step.id];
                  const won = state?.picked === b;
                  const reading = state?.readings?.[b];
                  return (
                    <div key={b} className={`rounded-lg border p-2 ${won ? 'border-emerald-500/60 bg-emerald-500/5' : 'border-dashed border-border'}`}>
                      {(won || reading != null) && (
                        <p className="pb-1 text-xs text-muted-foreground">
                          {won && <span className="font-medium text-emerald-700 dark:text-emerald-400">Picked</span>}
                          {won && reading != null && ' · '}
                          {reading != null && `measured ${Number(reading.toFixed(3))}`}
                        </p>
                      )}
                      <Pipeline steps={branch} run={run} />
                    </div>
                  );
                })}
              </div>
            )}
            {step.kind === 'repeat' && (
              <div className="mt-2 rounded-lg border border-dashed border-border p-2">
                <Pipeline steps={step.steps} run={run} />
              </div>
            )}
            {step.kind === 'branch' && (
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                {([['Yes', step.then], ['No', step.else ?? []]] as const).map(([word, steps]) => (
                  <div key={word} className="rounded-lg border border-dashed border-border p-2">
                    <p className="pb-1 text-xs text-muted-foreground">{word}</p>
                    {steps.length ? <Pipeline steps={steps} run={run} /> : <p className="text-xs text-muted-foreground">Carry on</p>}
                  </div>
                ))}
              </div>
            )}
          </Node>
        </li>
      ))}
    </ol>
  );
}

const took = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`);

/** Recent runs, oldest first: how long each took, coloured by how it ended. Click one to open it. */
function RunChart({ runs, picked, pick }: { runs: Run[]; picked?: string; pick: (id: string) => void }) {
  const ordered = [...runs].reverse();
  const length = (r: Run) => (r.endedAt ?? Date.now()) - r.startedAt;
  const longest = Math.max(...ordered.map(length), 1);
  const done = ordered.filter(r => r.status === 'done').length;
  return (
    <div className="space-y-1">
      <div className="flex h-16 items-end gap-[2px] border-b border-border" role="img" aria-label={`Last ${ordered.length} runs: ${done} done. Longest took ${took(longest)}.`}>
        {ordered.map(r => (
          <button
            key={r.id}
            onClick={() => pick(r.id)}
            className="group relative flex h-full max-w-6 flex-1 items-end"
            aria-label={`${RUN_WORD[r.status]}, took ${took(length(r))}, ${ago(r.startedAt)}`}
          >
            <i className={`block w-full rounded-t-[4px] ${RUN_TONE[r.status]} ${r.id === picked ? '' : 'opacity-70 group-hover:opacity-100'}`} style={{ height: `${Math.max(8, (length(r) / longest) * 100)}%` }} />
            <span className="pointer-events-none absolute bottom-full right-0 z-10 mb-1 hidden w-max rounded-md border border-border bg-background px-2 py-1 text-xs shadow-md group-hover:block">
              {RUN_WORD[r.status]} · took {took(length(r))} · {ago(r.startedAt)}
            </span>
          </button>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        {done} of {ordered.length} done · longest {took(longest)}
      </p>
    </div>
  );
}

export function WorkflowPage() {
  const { id } = useParams();
  const wf = useApi<Listed>(`/workflows/${id}`);
  const runs = useApi<Run[]>(`/workflows/runs?workflow=${id}&limit=30`);
  const [picked, setPicked] = useState<string>();
  const [input, setInput] = useState('');
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const start = useSend<void, Run>(() => [`/workflows/${id}/run`, 'POST', { input }]);
  const stop = useSend<string>(runId => [`/workflows/runs/${runId}/stop`, 'POST', {}]);
  const remove = useSend<void>(() => [`/workflows/${id}`, 'DELETE']);
  const run = runs.data?.find(r => r.id === picked) ?? runs.data?.[0];
  // One run at a time per workflow, so any open run (not only the one shown) holds the next.
  const going = runs.data?.find(r => r.status === 'running' || r.status === 'waiting');
  if (wf.error) return <Page title="Workflow"><Problem error={wf.error} /></Page>;
  if (!wf.data) return <Page title="Workflow"><Empty>Loading…</Empty></Page>;
  const w = wf.data;
  const asks = needsInput(w.steps);
  return (
    <Page width="5xl"
      title={<><WorkflowIcon size={15} /> {w.name}</>}
      actions={
        <>
          <ShareButton collection="workflows" id={w.id} name={w.name} />
          <Button size="sm" variant="ghost" render={<Link to={`/workflows/${id}/edit`} />}>Edit</Button>
          <AskFirst size="sm" variant="ghost" aria-label="Delete workflow" ask={`Delete ${w.name}? Its triggers stop.`} yes="Delete" onYes={() => remove.mutate(undefined, { onSuccess: () => navigate('/workflows') })}><Trash2 size={14} /></AskFirst>
        </>
      }
    >
      <div className="mx-auto grid max-w-5xl gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="min-w-0 space-y-3">
          <Card className="space-y-2">
            <p className="flex flex-wrap items-center gap-2 text-sm">
              <span className="flex items-center gap-1 text-muted-foreground">{w.trigger.kind === 'event' ? <Zap size={13} /> : w.trigger.kind === 'schedule' ? <Clock size={13} /> : <Play size={13} />}{triggerText(w.trigger)}</span>
              {!w.enabled && <span className="rounded bg-muted px-1.5 text-xs text-muted-foreground">Off: only by hand</span>}
            </p>
            {w.description && <p className="text-sm text-muted-foreground">{w.description}</p>}
            {w.trigger.kind === 'event' && w.trigger.event === 'webhook' && <Webhook id={w.id} />}
            <div className="flex gap-2">
              <input
                className={field}
                placeholder={asks ? 'What should it do?' : 'Input for this run, as {{input}} (optional)'}
                aria-label={asks ? 'What should it do?' : 'Input for this run'}
                autoFocus={asks && search.get('run') === '1'}
                value={input}
                onChange={e => setInput(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && !going && !(asks && !input.trim()) && start.mutate(undefined, { onSuccess: r => (setPicked(r.id), setInput('')) })}
                data-testid="workflow-input"
              />
              <Button variant="primary" size="sm" disabled={!!going || (asks && !input.trim())} onClick={() => start.mutate(undefined, { onSuccess: r => (setPicked(r.id), setInput('')) })} data-testid="workflow-run">
                <Play size={13} /> Run now
              </Button>
            </div>
            {going && (
              <p className="text-xs text-muted-foreground">
                It runs one at a time. The next run can start once this one{' '}
                {going.status === 'waiting' ? (
                  <>
                    gets your answer in <Link className="underline" to="/needs-you">Needs you</Link> or is stopped
                  </>
                ) : (
                  'finishes or is stopped'
                )}
                .
              </p>
            )}
            <Problem error={start.error ?? stop.error ?? remove.error} />
          </Card>
          {run && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <i className={`size-2.5 rounded-full ${RUN_TONE[run.status]}`} />
              <span className="font-medium">{RUN_WORD[run.status]}</span>
              <span className="text-muted-foreground">· {run.cause} · {ago(run.startedAt)}</span>
              {(run.status === 'running' || run.status === 'waiting') && <Button size="sm" variant="ghost" onClick={() => stop.mutate(run.id)}>Stop</Button>}
              {run.error && <p className="w-full text-xs text-red-700 dark:text-red-400">{run.error}</p>}
            </div>
          )}
          <RunGraph steps={run?.workflow.steps ?? w.steps} run={run} />
          <Pipeline steps={run?.workflow.steps ?? w.steps} run={run} />
          {run && <RunTimeline run={run} />}
        </div>
        <aside className="space-y-2">
          <h2 className="text-sm font-medium">Runs</h2>
          {(runs.data?.length ?? 0) > 1 && <RunChart runs={runs.data!} picked={run?.id} pick={setPicked} />}
          {runs.data && <StepMedians runs={runs.data} steps={w.steps} />}
          {runs.data?.length === 0 && <p className="text-sm text-muted-foreground">Not run yet.</p>}
          <ul className="space-y-1">
            {runs.data?.map(r => (
              <li key={r.id}>
                <button
                  onClick={() => setPicked(r.id)}
                  className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm ${r.id === run?.id ? 'bg-muted' : 'hover:bg-card'}`}
                >
                  <i className={`size-2 shrink-0 rounded-full ${RUN_TONE[r.status]}`} />
                  <span className="min-w-0 flex-1 truncate">{RUN_WORD[r.status]}</span>
                  <span className="flex gap-px" aria-hidden>
                    {r.workflow.steps.map(s => (
                      <i key={s.id} className={`h-2.5 w-1.5 rounded-[2px] ${STEP_TONE[r.steps[s.id]?.status ?? 'idle']}`} />
                    ))}
                  </span>
                  <span className="text-xs text-muted-foreground">{ago(r.startedAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </Page>
  );
}

function Webhook({ id }: { id: string }) {
  const [secret, setSecret] = useState<string>();
  return (
    <div className="rounded-lg bg-muted p-2 text-xs">
      <p>
        POST to <code>{`${location.origin}/in/workflows`}</code> with <code>Authorization: Bearer …</code>. The body becomes <code>{'{{input}}'}</code>.
      </p>
      {secret ? (
        <code className="block select-all break-all pt-1">{secret}</code>
      ) : (
        <button className="pt-1 underline underline-offset-2" onClick={() => api<{ secret: string }>(`/workflows/${id}/secret`).then(r => setSecret(r.secret))}>
          Show the token
        </button>
      )}
    </div>
  );
}

// ---------- Building one ----------

/** Questions are edited as JSON: the shapes differ, and the guide says each in one line. */
function DecideFields({ step, up }: { step: Extract<Step, { kind: 'decide' }>; up: (patch: Partial<Step>) => void }) {
  const [text, setText] = useState(() => JSON.stringify(step.questions, null, 2));
  const [bad, setBad] = useState('');
  return (
    <>
      <textarea className={field} rows={2} placeholder="What to judge: {{last}}, {{steps.<id>}}" value={step.context} onChange={e => up({ context: e.target.value })} aria-label="Context" />
      <textarea
        className={`${field} font-mono text-xs`}
        rows={6}
        aria-label="Questions"
        value={text}
        onChange={e => {
          setText(e.target.value);
          try {
            up({ questions: JSON.parse(e.target.value) });
            setBad('');
          } catch {
            setBad('Not JSON yet');
          }
        }}
      />
      <p className="text-xs text-muted-foreground">
        {bad || 'Each question: {"type": "boolean", "instructions"}, {"type": "choice", "instructions", "options": {"name": "meaning"}} or {"type": "score", "instructions", "levels": ["lowest", …]}.'} Its answers are{' '}
        <code>{`{{steps.${step.id}.answers.<name>.probability}}`}</code>, <code>.choice</code> or <code>.score</code>: add an If after it to act on them.
      </p>
    </>
  );
}

let made = 0;
const fresh = (kind: Step['kind']): Step => {
  const id = `${kind}-${Date.now().toString(36).slice(-3)}${made++}`;
  switch (kind) {
    case 'agent': return { id, kind, title: 'Agent step', prompt: '' };
    case 'check': return { id, kind, title: 'Check', command: '', onFail: 'stop' };
    case 'approval': return { id, kind, title: 'Approve', merge: true };
    case 'parallel': return { id, kind, title: 'In parallel', branches: [[fresh('agent')], [fresh('agent')]] };
    case 'repeat': return { id, kind, title: 'Repeat until better', rounds: 5, patience: 2, measure: { command: '', direction: 'up' }, steps: [fresh('agent')] };
    case 'report': return { id, kind, title: 'Report', text: '{{last}}', to: 'needs-you' };
    case 'run': return { id, kind, title: 'Run', command: '', onFail: 'stop' };
    case 'http': return { id, kind, title: 'Web call', method: 'GET', url: 'https://' };
    case 'set': return { id, kind, title: 'Set values', values: { name: '{{last}}' } };
    case 'branch': return { id, kind, title: 'If', when: { value: '{{last}}', is: 'not-empty' }, then: [fresh('report')] };
    case 'action': return { id, kind, title: 'Action', action: '', with: {} };
    case 'decide': return { id, kind, title: 'Decide', context: '{{last}}', questions: { risky: { type: 'boolean', instructions: 'This change could break something people rely on.' } } };
  }
};

/** Named values as rows of name and template: a set step's values, a call's headers, an action's fields. */
function Pairs({ value, set, keyLabel = 'Name', placeholder = '{{last}}', fixed }: { value: Record<string, string>; set: (v: Record<string, string>) => void; keyLabel?: string; placeholder?: string; fixed?: WorkflowAction['fields'] }) {
  const rows = Object.entries(value);
  const names = fixed ? [...fixed.map(f => f.name), ...rows.map(([k]) => k).filter(k => !fixed.some(f => f.name === k))] : rows.map(([k]) => k);
  const rename = (from: string, to: string) => set(Object.fromEntries(rows.map(([k, v]) => [k === from ? to : k, v])));
  return (
    <div className="space-y-1">
      {names.map((name, i) => {
        const f = fixed?.find(x => x.name === name);
        return (
          <div key={i} className="grid grid-cols-[10rem_1fr_auto] items-center gap-1.5">
            {f ? <span className="truncate text-xs text-muted-foreground" title={f.description}>{f.name}{f.required ? '' : ' (optional)'}</span> : <input className={`${field} font-mono text-xs`} aria-label={keyLabel} value={name} onChange={e => rename(name, e.target.value)} />}
            <input className={`${field} font-mono text-xs`} placeholder={f?.description ?? placeholder} value={value[name] ?? ''} onChange={e => set({ ...value, [name]: e.target.value })} />
            {!f ? <button aria-label={`Remove ${name}`} className="text-muted-foreground" onClick={() => set(Object.fromEntries(rows.filter(([k]) => k !== name)))}><X size={12} /></button> : <span />}
          </div>
        );
      })}
      {!fixed && <button className="text-xs text-muted-foreground underline underline-offset-2" onClick={() => set({ ...value, [`value${rows.length + 1}`]: '' })}>Add {keyLabel.toLowerCase()}</button>}
    </div>
  );
}

type RunnerInfo = { id: string; label: string; unavailable: string | null; models?: { id: string; label: string }[] };

/** Which agent and model start this step's session, and which fallback chain its turns use. */
function ModelPicker({ step, set }: { step: Extract<Step, { kind: 'agent' }>; set: (patch: Partial<Step>) => void }) {
  const fallbacks = useApi<{ chains: { id: string; name: string; enabled: boolean }[]; runners: RunnerInfo[] }>('/fallbacks', { interval: false });
  const runners = useApi<RunnerInfo[]>('/runners', { interval: false });
  const list = fallbacks.data?.runners ?? runners.data ?? [];
  const runner = list.find(r => r.id === step.runner);
  const small = 'rounded-md border border-border bg-background px-2 py-1 text-xs';
  return (
    <>
      <select className={small} aria-label="Agent" value={step.runner ?? ''} onChange={e => set({ runner: e.target.value || undefined, model: undefined })}>
        <option value="">Workflow's agent, else Who does what</option>
        {list.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
      </select>
      {!!runner?.models?.length && (
        <select className={small} aria-label="Model" value={step.model ?? ''} onChange={e => set({ model: e.target.value || undefined })}>
          <option value="">Its default model</option>
          {runner.models!.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
      )}
      {fallbacks.data && (
        <select className={small} aria-label="Fallback chain" value={step.fallback ?? ''} onChange={e => set({ fallback: e.target.value || undefined })}>
          <option value="">Fallbacks: whichever chain matches</option>
          {fallbacks.data.chains.filter(c => c.enabled).map(c => <option key={c.id} value={c.id}>Fallbacks: {c.name}</option>)}
        </select>
      )}
    </>
  );
}

function StepFields({ step, set }: { step: Step; set: (s: Step) => void }) {
  const up = (patch: Partial<Step>) => set({ ...step, ...patch } as Step);
  switch (step.kind) {
    case 'agent':
      return (
        <>
          <textarea className={field} rows={3} placeholder="What to do. {{input}}, {{last}} and {{steps.<id>}} are filled in." value={step.prompt} onChange={e => up({ prompt: e.target.value })} />
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <input type="checkbox" checked={!!step.readOnly} onChange={e => up({ readOnly: e.target.checked || undefined })} /> Only look: change nothing
            </label>
            <ModelPicker step={step} set={up} />
          </div>
        </>
      );
    case 'check':
      return (
        <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
          <input className={`${field} font-mono`} placeholder="npm test" value={step.command} onChange={e => up({ command: e.target.value })} />
          <select className={field} value={step.onFail ?? 'stop'} onChange={e => up({ onFail: e.target.value as 'stop' })}>
            <option value="stop">If it fails: stop</option>
            <option value="fix">If it fails: agent fixes it</option>
            <option value="continue">If it fails: carry on</option>
          </select>
        </div>
      );
    case 'approval':
      return (
        <>
          <input className={field} placeholder="What you are deciding (optional)" value={step.detail ?? ''} onChange={e => up({ detail: e.target.value })} />
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <input type="checkbox" checked={!!step.merge} onChange={e => up({ merge: e.target.checked || undefined })} /> Approving merges (or pushes) the change
          </label>
        </>
      );
    case 'report':
      return (
        <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
          <textarea className={field} rows={2} value={step.text} onChange={e => up({ text: e.target.value })} />
          <select className={field} value={step.to} onChange={e => up({ to: e.target.value as 'artifact' })}>
            <option value="needs-you">To Needs you</option>
            <option value="artifact">As an artifact</option>
            <option value="board">To the board</option>
          </select>
        </div>
      );
    case 'run':
      return (
        <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
          <input className={`${field} font-mono`} placeholder={'curl -s … | jq length   (reads $INPUT, $LAST, $STEP_<ID>, $VAR_<NAME>)'} value={step.command} onChange={e => up({ command: e.target.value })} />
          <select className={field} value={step.onFail ?? 'stop'} onChange={e => up({ onFail: e.target.value as 'stop' })}>
            <option value="stop">If it fails: stop</option>
            <option value="continue">If it fails: carry on</option>
          </select>
        </div>
      );
    case 'http':
      return (
        <>
          <div className="grid gap-2 sm:grid-cols-[auto_1fr]">
            <select className={field} value={step.method} onChange={e => up({ method: e.target.value as 'GET' })} aria-label="Method">
              {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map(m => <option key={m}>{m}</option>)}
            </select>
            <input className={`${field} font-mono`} placeholder="https://api.example.com/items?q={{vars.query}}" value={step.url} onChange={e => up({ url: e.target.value })} />
          </div>
          <Pairs value={step.headers ?? {}} set={headers => up({ headers })} keyLabel="Header" placeholder="Value" />
          {step.method !== 'GET' && step.method !== 'DELETE' && <textarea className={`${field} font-mono text-xs`} rows={3} placeholder='{"text": "{{last}}"}' value={step.body ?? ''} onChange={e => up({ body: e.target.value || undefined })} />}
        </>
      );
    case 'set':
      return <Pairs value={step.values} set={values => up({ values })} placeholder="{{steps.fetch.items.0.title}}" />;
    case 'branch':
      return (
        <>
          <div className="grid gap-2 sm:grid-cols-[1fr_auto_1fr]">
            <input className={`${field} font-mono`} placeholder="{{last}}" value={step.when.value} onChange={e => up({ when: { ...step.when, value: e.target.value } })} aria-label="Value" />
            <select className={field} value={step.when.is} onChange={e => up({ when: { ...step.when, is: e.target.value as 'equals' } })} aria-label="Test">
              {Object.entries(TEST_WORDS).map(([k, w]) => <option key={k} value={k}>{w}</option>)}
            </select>
            {step.when.is !== 'empty' && step.when.is !== 'not-empty' && <input className={`${field} font-mono`} value={step.when.to ?? ''} onChange={e => up({ when: { ...step.when, to: e.target.value } })} aria-label="Compared with" />}
          </div>
          <div className="grid gap-2 md:grid-cols-2">
            <div className="space-y-2 rounded-lg border border-dashed border-border p-2">
              <p className="text-xs text-muted-foreground">If yes</p>
              <StepList steps={step.then} set={then => up({ then })} nested />
            </div>
            <div className="space-y-2 rounded-lg border border-dashed border-border p-2">
              <p className="text-xs text-muted-foreground">If no</p>
              {step.else?.length ? <StepList steps={step.else} set={s => up({ else: s.length ? s : undefined })} nested /> : <Button size="sm" variant="ghost" onClick={() => up({ else: [fresh('report')] })}>Add a step for no</Button>}
            </div>
          </div>
        </>
      );
    case 'action':
      return <ActionFields step={step} up={up} />;
    case 'decide':
      return <DecideFields step={step} up={up} />;
    case 'parallel':
      return (
        <>
        <div className="grid gap-2 sm:grid-cols-[auto_1fr_auto]">
          <select className={field} value={step.pick ?? ''} onChange={e => up({ pick: (e.target.value || undefined) as 'you', measure: e.target.value === 'measure' ? (step.measure ?? { command: '', direction: 'up' }) : undefined })} aria-label="Afterwards">
            <option value="">Keep every branch</option>
            <option value="measure">Keep the one that measures best</option>
            <option value="you">Keep the one I pick</option>
          </select>
          {step.pick === 'measure' && (
            <>
              <input className={`${field} font-mono`} placeholder="A command that prints a number" value={step.measure?.command ?? ''} onChange={e => up({ measure: { direction: 'up', ...step.measure, command: e.target.value } })} />
              <select className={field} value={step.measure?.direction ?? 'up'} onChange={e => up({ measure: { command: '', ...step.measure, direction: e.target.value as 'up' } })}>
                <option value="up">Higher is better</option>
                <option value="down">Lower is better</option>
              </select>
            </>
          )}
        </div>
        <div className="grid gap-2 md:grid-cols-2">
          {step.branches.map((branch, b) => (
            <div key={b} className="space-y-2 rounded-lg border border-dashed border-border p-2">
              <p className="flex items-center justify-between text-xs text-muted-foreground">
                Branch {b + 1}
                {step.branches.length > 2 && <button aria-label={`Remove branch ${b + 1}`} onClick={() => up({ branches: step.branches.filter((_, i) => i !== b) })}><X size={12} /></button>}
              </p>
              <StepList steps={branch} set={s => up({ branches: step.branches.map((x, i) => (i === b ? s : x)) })} nested />
            </div>
          ))}
          {step.branches.length < 6 && <Button size="sm" variant="ghost" onClick={() => up({ branches: [...step.branches, [fresh('agent')]] })}>Add branch</Button>}
        </div>
        </>
      );
    case 'repeat':
      return (
        <>
          <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto_auto]">
            <input className={`${field} font-mono`} placeholder="A command that prints a number" value={step.measure.command} onChange={e => up({ measure: { ...step.measure, command: e.target.value } })} />
            <select className={field} value={step.measure.direction} onChange={e => up({ measure: { ...step.measure, direction: e.target.value as 'up' } })}>
              <option value="up">Higher is better</option>
              <option value="down">Lower is better</option>
            </select>
            <Labeled label="Rounds"><input className={`${field} w-16`} type="number" min={1} max={20} value={step.rounds} onChange={e => up({ rounds: Number(e.target.value) })} /></Labeled>
            <Labeled label="Patience"><input className={`${field} w-16`} type="number" min={1} max={step.rounds} value={step.patience ?? 1} onChange={e => up({ patience: Number(e.target.value) })} /></Labeled>
          </div>
          <div className="space-y-2 rounded-lg border border-dashed border-border p-2">
            <p className="text-xs text-muted-foreground">Each round. A round that does not beat the measure, or that you turn down, is undone.</p>
            <StepList steps={step.steps} set={s => up({ steps: s })} nested />
          </div>
        </>
      );
  }
}

function ActionFields({ step, up }: { step: Extract<Step, { kind: 'action' }>; up: (patch: Partial<Step>) => void }) {
  const actions = useApi<WorkflowAction[]>('/workflows/actions', { interval: false });
  const chosen = actions.data?.find(a => a.id === step.action);
  return (
    <>
      <select className={field} value={step.action} onChange={e => up({ action: e.target.value, with: {} })} aria-label="Action">
        <option value="">{actions.data?.length ? 'Pick an action' : 'No integration offers an action yet (Slack and ntfy do, once on)'}</option>
        {actions.data?.map(a => <option key={a.id} value={a.id}>{a.label}</option>)}
        {step.action && !chosen && <option value={step.action}>{step.action} (not on offer now)</option>}
      </select>
      {chosen && <p className="text-xs text-muted-foreground">{chosen.description}</p>}
      {(chosen || Object.keys(step.with).length > 0) && <Pairs value={step.with} set={w => up({ with: w })} fixed={chosen?.fields} />}
    </>
  );
}

function StepList({ steps, set, nested = false }: { steps: Step[]; set: (steps: Step[]) => void; nested?: boolean }) {
  const kinds = (nested ? Object.keys(KIND).filter(k => k !== 'parallel' && k !== 'repeat') : Object.keys(KIND)) as Step['kind'][];
  return (
    <div className="space-y-2">
      {steps.map((step, i) => {
        const Icon = KIND[step.kind].icon;
        return (
          <div key={step.id} className="space-y-2 rounded-xl border border-border bg-card p-3">
            <div className="flex items-center gap-2">
              <span className="grid size-6 place-items-center rounded-md bg-muted text-muted-foreground" title={KIND[step.kind].label}><Icon size={13} /></span>
              <input className="min-w-0 flex-1 bg-transparent text-sm font-medium outline-none" value={step.title} aria-label="Step title" onChange={e => set(steps.map((s, j) => (j === i ? { ...s, title: e.target.value } : s)))} />
              <code className="text-xs text-muted-foreground" title="Use {{steps.id}} to refer to its output">{step.id}</code>
              {i > 0 && <button className="text-xs text-muted-foreground" aria-label="Move up" onClick={() => set(steps.map((s, j) => (j === i - 1 ? steps[i]! : j === i ? steps[i - 1]! : s)))}>↑</button>}
              {steps.length > 1 && <button aria-label={`Remove ${step.title}`} className="text-muted-foreground" onClick={() => set(steps.filter((_, j) => j !== i))}><X size={13} /></button>}
            </div>
            <StepFields step={step} set={s => set(steps.map((x, j) => (j === i ? s : x)))} />
          </div>
        );
      })}
      <div className="flex flex-wrap gap-1">
        {kinds.map(kind => {
          const Icon = KIND[kind].icon;
          return (
            <button key={kind} title={KIND[kind].blurb} onClick={() => set([...steps, fresh(kind)])} className="flex items-center gap-1 rounded-md border border-dashed border-border px-2 py-1 text-xs text-muted-foreground hover:border-foreground/40 hover:text-foreground" data-testid={`add-${kind}`}>
              <Plus size={11} /> <Icon size={11} /> {KIND[kind].label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

type Drafting = Composing & { status: 'composing' | 'ready' | 'failed' | 'gone'; reply?: string; activity?: string };

/**
 * Say what you want and an agent builds it: each draft it makes fills the form below as it comes,
 * already wired. Nothing is saved until you press the button yourself.
 */
function Describe({ workflowId, repoId, projectId, onDraft }: { workflowId?: string; repoId?: string; projectId?: string; onDraft: (d: NonNullable<Composing['draft']>) => void }) {
  const [params, setParams] = useSearchParams();
  const [text, setText] = useState(params.get('describe') ?? '');
  const [draftId, setDraftId] = useState(params.get('draft') ?? undefined);
  const [more, setMore] = useState('');
  const [seen, setSeen] = useState(0);
  const drafting = useApi<Drafting>(`/workflows/drafts/${draftId}`, { enabled: !!draftId, interval: 1000 });
  const start = useSend<string, Drafting>(description => ['/workflows/compose', 'POST', { description, workflowId, repoId: repoId || undefined, projectId }]);
  const follow = useSend<string, Drafting>(t => [`/workflows/drafts/${draftId}/messages`, 'POST', { text: t }]);
  const d = drafting.data;
  useEffect(() => {
    if (d?.draft && (d.versions ?? 0) > seen) {
      setSeen(d.versions ?? 0);
      onDraft(d.draft);
    }
  }, [d, seen, onDraft]);
  const begin = (description: string) =>
    start.mutate(description, {
      onSuccess: made => {
        setDraftId(made.id);
        setSeen(0);
        // The address keeps the draft, so a reload (or Keeper bringing you here) carries on.
        setParams(p => (p.delete('describe'), p.set('draft', made.id), p), { replace: true });
      },
    });
  // Opened as /workflows/new?describe=...: start at once.
  const [auto] = useState(() => !!params.get('describe') && !params.get('draft'));
  useEffect(() => {
    if (auto && text.trim()) begin(text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auto]);
  const busy = start.isPending || d?.status === 'composing';
  return (
    <Card className="space-y-2 p-3" data-testid="workflow-describe">
      <p className="flex items-center gap-1.5 text-sm font-medium"><Sparkles size={14} className="text-muted-foreground" /> {workflowId ? 'Describe a change' : 'Describe it, and an agent builds it'}</p>
      {!draftId ? (
        <>
          <textarea
            className={field}
            rows={2}
            placeholder="Every morning, fetch open issues labelled bug; if there are any, have an agent pick the easiest, fix it, run the tests, and ask me before merging."
            value={text}
            // A new workflow starts here, so the cursor does too; changing an existing one starts from its steps.
            autoFocus={!workflowId}
            onChange={e => setText(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && text.trim() && !busy) (e.preventDefault(), begin(text));
            }}
            data-testid="workflow-describe-text"
          />
          <Button size="sm" variant="primary" disabled={!text.trim() || busy} onClick={() => begin(text)} data-testid="workflow-describe-go">
            {busy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} Build it
          </Button>
        </>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">“{d?.description ?? text}”</p>
          {busy && (
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground" data-testid="workflow-composing">
              <Loader2 size={12} className="animate-spin" /> {d?.draft ? `Draft ${d.versions} is below; still working…` : d?.activity || 'Reading what there is…'}
            </p>
          )}
          {!busy && d?.status === 'ready' && (d.note || d.reply) && <p className="whitespace-pre-wrap text-sm">{d.note || d.reply}</p>}
          {!busy && d?.status === 'ready' && !d.draft && <p className="text-xs text-muted-foreground">No draft came back. Say more about what you want below.</p>}
          {!busy && d?.status === 'failed' && <p className="text-xs text-red-600">The agent stopped: {d.activity}</p>}
          {!busy && d?.status === 'gone' && <p className="text-xs text-muted-foreground">That builder has gone. <button className="underline" onClick={() => (setDraftId(undefined), setParams(p => (p.delete('draft'), p), { replace: true }))}>Start again</button></p>}
          {!busy && (d?.status === 'ready' || d?.status === 'failed') && (
            <div className="flex gap-2">
              <input className={field} autoFocus placeholder="Change something: “also post the result to Slack”" value={more} onChange={e => setMore(e.target.value)} onKeyDown={e => e.key === 'Enter' && more.trim() && follow.mutate(more, { onSuccess: () => setMore('') })} data-testid="workflow-describe-more" />
              <Button size="sm" disabled={!more.trim() || follow.isPending} onClick={() => follow.mutate(more, { onSuccess: () => setMore('') })}>Change</Button>
            </div>
          )}
        </>
      )}
      <Problem error={start.error ?? follow.error} />
    </Card>
  );
}

type Form = Pick<Workflow, 'name' | 'description' | 'repoId' | 'trigger' | 'steps' | 'notify' | 'enabled'> & { projectId?: string };

export function Builder() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const existing = useApi<Listed>(`/workflows/${id}`, { enabled: !!id, interval: false });
  const templates = useApi<Template[]>('/workflows/templates', { interval: false });
  const repos = useApi<Repo[]>('/repos', { interval: false });
  const projects = useApi<Project[]>('/projects', { interval: false });
  const current = useProject();
  const navigate = useNavigate();
  const [form, setForm] = useState<Form>();
  const [asText, setAsText] = useState<string>();
  const [textError, setTextError] = useState<Error>();

  useEffect(() => {
    if (form) return;
    if (id && existing.data) return setForm(existing.data);
    if (!id && templates.data) {
      const t = templates.data.find(x => x.id === params.get('template'));
      setForm({
        name: t?.workflow.name ?? '',
        description: t?.workflow.description ?? '',
        repoId: '',
        projectId: current || undefined,
        trigger: t?.workflow.trigger ?? { kind: 'manual' },
        steps: t?.workflow.steps ?? [fresh('agent')],
        notify: 'failures',
        enabled: true,
      });
    }
  }, [id, existing.data, templates.data, form, params, current]);

  const project = projects.data?.find(p => p.id === form?.projectId);
  const repoChoices = project ? repos.data?.filter(r => project.repoIds.includes(r.id)) : repos.data?.filter(r => !r.hidden);
  const repoId = repoChoices?.find(r => r.id === form?.repoId)?.id ?? repoChoices?.[0]?.id ?? '';
  const save = useSend<Form, Workflow>(body => [id ? `/workflows/${id}` : '/workflows', 'POST', body]);
  const takeDraft = useCallback((draft: NonNullable<Composing['draft']>) => {
    setForm(f => f && { ...f, ...draft, repoId: draft.repoId || f.repoId });
    setAsText(undefined);
  }, []);
  if (!form) return <Page title="New workflow"><Empty>Loading…</Empty></Page>;
  const set = (patch: Partial<Form>) => setForm({ ...form, ...patch });
  const t = form.trigger;
  const submit = () => {
    let body: Form = { ...form, repoId };
    if (asText !== undefined) {
      try {
        body = { ...body, ...JSON.parse(asText) };
      } catch (error) {
        return setTextError(error as Error);
      }
    }
    save.mutate(body, { onSuccess: saved => navigate(`/workflows/${saved.id}`) });
  };
  return (
    <Page width="3xl" title={id ? `Edit ${form.name}` : 'New workflow'}>
      <div className="mx-auto max-w-3xl space-y-4">
        <Describe
          workflowId={id}
          repoId={form.repoId || repoId}
          projectId={form.projectId}
          onDraft={takeDraft}
        />
        <p className="text-sm text-muted-foreground">Steps run in order. Agent steps build one change together; it reaches your repository only through an approval step or a review card in Needs you. Steps marked “no model” run the same way every time: if a command can decide it, use one of those, and keep agents for what no command can.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Labeled label="Name"><input className={field} value={form.name} onChange={e => set({ name: e.target.value })} data-testid="workflow-name" /></Labeled>
          <Labeled label="Project">
            <select className={field} value={form.projectId ?? ''} onChange={e => set({ projectId: e.target.value || undefined })}>
              <option value="">No project</option>
              {projects.data?.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Labeled>
          <Labeled label="Repository">
            <select className={field} value={repoId} onChange={e => set({ repoId: e.target.value })}>
              {repoChoices?.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </Labeled>
          <Labeled label="Starts">
            <select
              className={field}
              value={t.kind === 'event' ? `event:${t.event}` : t.kind}
              onChange={e => {
                const v = e.target.value;
                set({ trigger: v === 'manual' ? { kind: 'manual' } : v === 'schedule' ? { kind: 'schedule', everyMinutes: 1440 } : { kind: 'event', event: v.slice(6) as 'webhook' } });
              }}
              data-testid="workflow-trigger"
            >
              <option value="manual">By hand</option>
              <option value="schedule">On a schedule</option>
              {Object.entries(EVENT_LABELS).map(([k, label]) => <option key={k} value={`event:${k}`}>When {label}</option>)}
            </select>
          </Labeled>
          {t.kind === 'schedule' && (
            <Labeled label="Every (minutes)"><input className={field} type="number" min={5} value={t.everyMinutes} onChange={e => set({ trigger: { kind: 'schedule', everyMinutes: Number(e.target.value) } })} /></Labeled>
          )}
          {t.kind === 'event' && (
            <Labeled label="Only when it mentions (optional)"><input className={field} value={t.match ?? ''} onChange={e => set({ trigger: { ...t, match: e.target.value || undefined } })} /></Labeled>
          )}
          <Labeled label="Tell me">
            <select className={field} value={form.notify} onChange={e => set({ notify: e.target.value as 'always' })}>
              <option value="failures">Only when it needs me or stops</option>
              <option value="always">Also when it finishes</option>
            </select>
          </Labeled>
        </div>
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium">Steps</h2>
          <button className="text-xs text-muted-foreground underline underline-offset-2" onClick={() => setAsText(asText === undefined ? JSON.stringify({ steps: form.steps }, null, 2) : undefined)}>
            {asText === undefined ? 'Edit as text' : 'Back to the form'}
          </button>
        </div>
        {asText === undefined ? (
          <StepList steps={form.steps} set={steps => set({ steps })} />
        ) : (
          <textarea className={`${field} font-mono text-xs`} rows={18} value={asText} onChange={e => (setAsText(e.target.value), setTextError(undefined))} />
        )}
        <Problem error={textError ?? save.error} />
        <div className="flex gap-2">
          <Button variant="primary" size="sm" onClick={submit} data-testid="workflow-save">{id ? 'Save' : 'Create workflow'}</Button>
          <Button size="sm" variant="ghost" render={<Link to={id ? `/workflows/${id}` : '/workflows'} />}>Cancel</Button>
        </div>
      </div>
    </Page>
  );
}
