/**
 * A run at a glance: every step as a node, left to right, coloured by what happened to it.
 * Branches fork and join, a loop shows its measure round by round, and the node waiting on you
 * stands out. Hover a node for its note; click it to jump to its card below.
 */
import { Bot, FileText, GitFork, Globe, Hand, Plug, Repeat, Scale, ShieldCheck, Split, Terminal, Variable } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Run, Step, StepState, StepStatus } from './api.ts';

const ICON: Record<Step['kind'], typeof Bot> = { agent: Bot, check: ShieldCheck, approval: Hand, parallel: GitFork, repeat: Repeat, report: FileText, run: Terminal, http: Globe, set: Variable, branch: Split, action: Plug, decide: Scale };

const TONE: Record<StepStatus | 'idle', string> = {
  idle: 'border-border bg-background text-muted-foreground',
  running: 'border-sky-500 bg-sky-500/10 text-foreground',
  done: 'border-emerald-500/70 bg-emerald-500/10 text-foreground',
  failed: 'border-red-500 bg-red-500/10 text-foreground',
  waiting: 'border-amber-500 bg-amber-500/15 text-foreground ring-2 ring-amber-500/30',
  skipped: 'border-dashed border-border bg-background text-muted-foreground',
};
const DOT: Record<StepStatus | 'idle', string> = {
  idle: 'bg-muted-foreground/30',
  running: 'bg-sky-500 animate-pulse',
  done: 'bg-emerald-500',
  failed: 'bg-red-500',
  waiting: 'bg-amber-500',
  skipped: 'bg-muted-foreground/30',
};

const seconds = (s?: StepState) => (s?.endedAt && s.startedAt ? Math.max(1, Math.round((s.endedAt - s.startedAt) / 1000)) : undefined);
const short = (n: number) => (n >= 60 ? `${Math.floor(n / 60)}m${n % 60 ? ` ${n % 60}s` : ''}` : `${n}s`);

function Chip({ step, state }: { step: Step; state?: StepState }) {
  const Icon = ICON[step.kind];
  const status = state?.status ?? 'idle';
  const took = seconds(state);
  return (
    <a
      href={`#step-${step.id}`}
      onClick={e => {
        e.preventDefault();
        document.querySelector(`[data-testid="step-${step.id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }}
      title={[step.title, state?.note].filter(Boolean).join('\n')}
      className={`flex max-w-44 shrink-0 items-center gap-1.5 rounded-lg border px-2 py-1 text-xs ${TONE[status]}`}
      data-testid={`node-${step.id}`}
    >
      <i className={`size-1.5 shrink-0 rounded-full ${DOT[status]}`} />
      <Icon size={12} className="shrink-0 text-muted-foreground" />
      <span className="truncate">{step.title}</span>
      {took !== undefined && <span className="shrink-0 tabular-nums text-muted-foreground">{short(took)}</span>}
    </a>
  );
}

const Edge = () => <span className="h-px w-4 shrink-0 bg-border" aria-hidden />;

function Row({ steps, run }: { steps: Step[]; run?: Run }) {
  return (
    <div className="flex items-center">
      {steps.map((step, i) => (
        <div key={step.id} className="flex items-center">
          {i > 0 && <Edge />}
          <Node step={step} run={run} />
        </div>
      ))}
    </div>
  );
}

function Group({ label, tone, children }: { label: ReactNode; tone: string; children: ReactNode }) {
  return (
    <div className={`shrink-0 rounded-xl border p-2 ${tone}`}>
      <p className="flex items-center gap-1 pb-1.5 text-[11px] text-muted-foreground">{label}</p>
      {children}
    </div>
  );
}

function Node({ step, run }: { step: Step; run?: Run }) {
  const state = run?.steps[step.id];
  if (step.kind === 'parallel') {
    const status = state?.status ?? 'idle';
    return (
      <Group
        tone={status === 'waiting' ? 'border-amber-500/60' : status === 'failed' ? 'border-red-500/50' : 'border-dashed border-border'}
        label={
          <>
            <i className={`size-1.5 rounded-full ${DOT[status]}`} />
            <GitFork size={11} /> {step.title}
            {step.pick && <span>· {step.pick === 'measure' ? 'best measure wins' : 'you pick'}</span>}
          </>
        }
      >
        <div className="flex flex-col gap-1.5">
          {step.branches.map((branch, b) => {
            const won = state?.picked === b;
            const reading = state?.readings?.[b];
            const lost = state?.picked !== undefined && !won;
            return (
              <div key={b} className={`flex items-center gap-1 rounded-lg ${won ? 'bg-emerald-500/10 ring-1 ring-emerald-500/50' : ''} ${lost ? 'opacity-50' : ''} p-0.5`}>
                <Row steps={branch} run={run} />
                {(won || reading != null) && (
                  <span className="shrink-0 px-1 text-[11px] tabular-nums text-muted-foreground">
                    {won && <span className="font-medium text-emerald-700 dark:text-emerald-400">won </span>}
                    {reading != null && Number(reading.toFixed(2))}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </Group>
    );
  }
  if (step.kind === 'repeat') {
    const status = state?.status ?? 'idle';
    const rounds = state?.rounds ?? [];
    return (
      <Group
        tone={status === 'waiting' ? 'border-amber-500/60' : status === 'failed' ? 'border-red-500/50' : 'border-dashed border-border'}
        label={
          <>
            <i className={`size-1.5 rounded-full ${DOT[status]}`} />
            <Repeat size={11} /> {step.title} · {rounds.length ? `round ${rounds.length}${status === 'running' || status === 'waiting' ? '+' : ''} of ≤${step.rounds}` : `≤${step.rounds} rounds`}
            {rounds.length > 0 && <span>· {rounds.filter(r => r.kept).length} kept</span>}
          </>
        }
      >
        <div className="flex items-center gap-3">
          <Row steps={step.steps} run={run} />
          {state?.baseline && <Trend state={state} direction={step.measure.direction} />}
        </div>
      </Group>
    );
  }
  if (step.kind === 'branch') {
    const status = state?.status ?? 'idle';
    // Which way it went: the path whose steps were not skipped.
    const took = (steps: Step[]) => steps.some(s => run?.steps[s.id] && run.steps[s.id]!.status !== 'skipped');
    const paths: [string, Step[]][] = [['yes', step.then], ['no', step.else ?? []]];
    return (
      <Group
        tone={status === 'failed' ? 'border-red-500/50' : 'border-dashed border-border'}
        label={
          <>
            <i className={`size-1.5 rounded-full ${DOT[status]}`} />
            <Split size={11} /> {step.title}
          </>
        }
      >
        <div className="flex flex-col gap-1.5">
          {paths.map(([word, steps]) => (
            <div key={word} className={`flex items-center gap-1 rounded-lg p-0.5 ${took(steps) ? 'bg-emerald-500/10 ring-1 ring-emerald-500/50' : run && status === 'done' ? 'opacity-50' : ''}`}>
              <span className="w-6 shrink-0 text-[11px] text-muted-foreground">{word}</span>
              {steps.length ? <Row steps={steps} run={run} /> : <span className="text-[11px] text-muted-foreground">carry on</span>}
            </div>
          ))}
        </div>
      </Group>
    );
  }
  return <Chip step={step} state={state} />;
}

/** The measure through a loop: the best so far as a line, each round as a dot (hollow if undone). */
export function Trend({ state, direction }: { state: StepState; direction: 'up' | 'down' }) {
  const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
  const start = mean(state.baseline ?? []);
  const rounds = (state.rounds ?? []).map(r => ({ value: mean(r.samples), kept: r.kept }));
  let best = start;
  const bests = [start, ...rounds.map(r => (r.kept ? (best = r.value) : best))];
  const values = [start, ...rounds.map(r => r.value)].filter(v => !Number.isNaN(v));
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  const W = 14;
  const H = 34;
  const width = Math.max(2, rounds.length + 1) * W;
  const y = (v: number) => {
    const t = (v - lo) / span;
    return 4 + (direction === 'up' ? 1 - t : t) * (H - 8);
  };
  const x = (i: number) => W / 2 + i * W;
  const path = bests.map((v, i) => `${i ? 'L' : 'M'}${x(i)},${y(v)}`).join(' ');
  const change = bests.at(-1)! - start;
  return (
    <span className="flex shrink-0 items-center gap-1.5" data-testid="loop-trend">
      <svg width={width} height={H} role="img" aria-label={`Measure from ${Number(start.toFixed(2))} to ${Number(bests.at(-1)!.toFixed(2))}, ${direction === 'up' ? 'higher' : 'lower'} is better`}>
        <path d={path} fill="none" strokeWidth={1.5} className="stroke-[#257de0] dark:stroke-[#338ced]" />
        <circle cx={x(0)} cy={y(start)} r={2.5} className="fill-muted-foreground" />
        {rounds.map((r, i) =>
          Number.isNaN(r.value) ? (
            <text key={i} x={x(i + 1)} y={H / 2 + 3} textAnchor="middle" fontSize={9} className="fill-muted-foreground">×</text>
          ) : (
            <circle key={i} cx={x(i + 1)} cy={y(r.value)} r={3} strokeWidth={1.5} className={r.kept ? 'fill-[#257de0] stroke-[#257de0] dark:fill-[#338ced] dark:stroke-[#338ced]' : 'fill-background stroke-[#c2c2c2] dark:stroke-[#474747]'}>
              <title>{`Round ${i + 1}: ${Number(r.value.toFixed(3))}, ${r.kept ? 'kept' : 'undone'}`}</title>
            </circle>
          ),
        )}
      </svg>
      {rounds.length > 0 && (
        <span className={`text-[11px] font-medium tabular-nums ${change === 0 ? 'text-muted-foreground' : 'text-emerald-700 dark:text-emerald-400'}`}>
          {change === 0 ? '±0' : `${change > 0 ? '+' : ''}${Number(change.toFixed(2))}`}
        </span>
      )}
    </span>
  );
}

const done = (n: number) => `${n} ${n === 1 ? 'step' : 'steps'} done`;

/** The figures under the graph: how long, how many agents, and what is waiting. */
function Facts({ run }: { run: Run }) {
  const states = Object.values(run.steps);
  const took = Math.round(((run.endedAt ?? Date.now()) - run.startedAt) / 1000);
  const waiting = states.filter(s => s.status === 'waiting').length;
  const facts = [
    `${short(took)}${run.endedAt ? '' : ' so far'}`,
    done(states.filter(s => s.status === 'done').length),
    `${run.sessionIds.length} agent ${run.sessionIds.length === 1 ? 'session' : 'sessions'}`,
    waiting && `${waiting} waiting on you`,
    states.some(s => s.status === 'failed') && `${states.filter(s => s.status === 'failed').length} failed`,
  ].filter(Boolean);
  return <p className="pt-2 text-xs text-muted-foreground">{facts.join(' · ')}</p>;
}

export function RunGraph({ steps, run }: { steps: Step[]; run?: Run }) {
  return (
    <div className="rounded-xl border border-border bg-card p-3" data-testid="run-graph">
      <div className="overflow-x-auto pb-1">
        <div className="flex w-max items-center">
          <span className="mr-1 size-2 shrink-0 rounded-full bg-foreground/40" aria-label="Start" />
          <Edge />
          <Row steps={steps} run={run} />
          <Edge />
          <span
            className={`ml-1 size-2 shrink-0 rounded-full ${run?.status === 'done' ? 'bg-emerald-500' : run?.status === 'failed' || run?.status === 'interrupted' ? 'bg-red-500' : 'bg-foreground/20'}`}
            aria-label="End"
          />
        </div>
      </div>
      {run && <Facts run={run} />}
    </div>
  );
}
