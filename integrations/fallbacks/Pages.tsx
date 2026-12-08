import type { Bot, Project } from '@goalkeeper/sdk';
import { ago, Button, Card, field, Labeled, Problem, AskFirst } from '@goalkeeper/sdk/ui';
import { useApi, useSend } from '@goalkeeper/sdk/web';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { JOBS } from '../purposes/api.ts';
import type { Chain, Fallback, FailureKind, Health, Step } from './api.ts';

interface State {
  chains: Chain[];
  kinds: { id: FailureKind; label: string; transient: boolean }[];
  runners: { id: string; label: string; unavailable: string | null; models: { id: string; label: string }[] }[];
  modes: { id: string; label: string }[];
  health: Health[];
  recent: Fallback[];
}

const stepId = (s: Step) => `${s.runner}|${s.model ?? ''}`;
const fromId = (id: string): Step => {
  const [runner, model] = id.split('|');
  return { runner: runner!, ...(model && { model }) };
};
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/** Every agent and model a chain can name, as "Agent · model". */
function choices(state: State) {
  return state.runners.flatMap(r =>
    r.models.length ? r.models.map(m => ({ id: stepId({ runner: r.id, model: m.id }), label: `${r.label} · ${m.label}` })) : [{ id: stepId({ runner: r.id }), label: r.label }],
  );
}
const nameOf = (state: State, s: Step) => choices(state).find(c => c.id === stepId(s))?.label ?? s.model ?? s.runner;

function Order({ state, chain }: { state: State; chain: Chain }) {
  const pill = 'rounded-full border border-border px-2 py-0.5 text-xs';
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className={`${pill} text-muted-foreground`}>{chain.when.model ? nameOf(state, { runner: chain.when.runner ?? '', model: chain.when.model }) : 'The model the session chose'}</span>
      {chain.then.map(s => (
        <span key={stepId(s)} className="flex items-center gap-1.5">
          <span aria-hidden className="text-muted-foreground">→</span>
          <span className={pill}>{nameOf(state, s)}</span>
        </span>
      ))}
      {!chain.then.length && <span className="text-xs text-muted-foreground">then nothing else: only retries</span>}
    </div>
  );
}

function covers(state: State, chain: Chain, bots: Bot[], projects: Project[]) {
  const { runner, model, bot, project, mode } = chain.when;
  const parts = [
    runner && !model && `agent ${state.runners.find(r => r.id === runner)?.label ?? runner}`,
    model && `model ${nameOf(state, { runner: runner ?? '', model })}`,
    bot && `Bot ${bots.find(b => b.id === bot)?.name ?? bot}`,
    project && `project ${projects.find(p => p.id === project)?.name ?? project}`,
    mode && `${state.modes.find(m => m.id === mode)?.label ?? mode} mode`,
  ].filter(Boolean);
  return parts.length ? `Turns by ${parts.join(', ')}` : 'Every turn no other chain covers';
}

function Editor({ state, chain, bots, projects, onDone }: { state: State; chain: Chain; bots: Bot[]; projects: Project[]; onDone: () => void }) {
  const [draft, setDraft] = useState(chain);
  const [id, setId] = useState(chain.id);
  const save = useSend<void>(() => [`/fallbacks/${id}`, 'POST', draft]);
  const isDefault = chain.id === 'default';
  const set = (patch: Partial<Chain>) => setDraft(d => ({ ...d, ...patch }));
  const when = (key: keyof Chain['when']) => (e: { target: { value: string } }) => set({ when: { ...draft.when, [key]: e.target.value || undefined } });
  const move = (i: number, by: number) => {
    const then = [...draft.then];
    [then[i], then[i + by]] = [then[i + by]!, then[i]!];
    set({ then });
  };
  const all = choices(state);
  const left = all.filter(c => !draft.then.some(s => stepId(s) === c.id));
  return (
    <Card className="space-y-3">
      {!isDefault && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Labeled label="Name">
            <input className={field} value={draft.name} onChange={e => (set({ name: e.target.value }), chain.id || setId(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)))} placeholder="Reviews on a cheaper model" data-testid="chain-name" />
          </Labeled>
          <Labeled label="Agent">
            <select className={field} value={draft.when.runner ?? ''} onChange={when('runner')}>
              <option value="">Any agent</option>
              {state.runners.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
            </select>
          </Labeled>
          <Labeled label="Model">
            <select className={field} value={draft.when.model ?? ''} onChange={when('model')} data-testid="chain-model">
              <option value="">Any model</option>
              {state.runners.flatMap(r => r.models.map(m => <option key={m.id} value={m.id}>{`${r.label} · ${m.label}`}</option>))}
            </select>
          </Labeled>
          <Labeled label="Bot">
            <select className={field} value={draft.when.bot ?? ''} onChange={when('bot')}>
              <option value="">Any Bot, or none</option>
              {bots.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </Labeled>
          <Labeled label="Project">
            <select className={field} value={draft.when.project ?? ''} onChange={when('project')}>
              <option value="">Any project</option>
              {projects.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </Labeled>
          <Labeled label="Mode">
            <select className={field} value={draft.when.mode ?? ''} onChange={when('mode')}>
              <option value="">Any mode</option>
              {state.modes.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </Labeled>
          <Labeled label="Job">
            <select className={field} value={draft.when.purpose ?? ''} onChange={when('purpose')}>
              <option value="">Any job</option>
              {JOBS.map(j => <option key={j.id} value={j.id}>{j.label}</option>)}
            </select>
          </Labeled>
        </div>
      )}
      <div className="space-y-1.5">
        <p className="text-xs font-medium text-muted-foreground">Then try, in order</p>
        {draft.then.map((s, i) => (
          <div key={stepId(s)} className="flex items-center gap-2 rounded-lg border border-border px-3 py-1.5 text-sm">
            <span className="w-5 text-xs tabular-nums text-muted-foreground">{i + 1}</span>
            <span className="min-w-0 flex-1 truncate">{nameOf(state, s)}</span>
            <Button size="sm" variant="ghost" aria-label="Earlier" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="size-3.5" /></Button>
            <Button size="sm" variant="ghost" aria-label="Later" disabled={i === draft.then.length - 1} onClick={() => move(i, 1)}><ArrowDown className="size-3.5" /></Button>
            <Button size="sm" variant="ghost" aria-label="Remove" onClick={() => set({ then: draft.then.filter((_, j) => j !== i) })}><X className="size-3.5" /></Button>
          </div>
        ))}
        {left.length > 0 && (
          <select className={field} value="" onChange={e => e.target.value && set({ then: [...draft.then, fromId(e.target.value)] })} data-testid="chain-add">
            <option value="">+ Add a model to fall back on</option>
            {left.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        )}
        {draft.then.length > 0 && <p className="text-xs text-muted-foreground">Your code and prompts go to whichever of these takes over.</p>}
      </div>
      <fieldset className="space-y-1">
        <legend className="text-xs font-medium text-muted-foreground">Move on when it is</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {state.kinds.map(k => (
            <label key={k.id} className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" checked={draft.on.includes(k.id)} onChange={e => set({ on: e.target.checked ? [...draft.on, k.id] : draft.on.filter(x => x !== k.id) })} />
              {k.label}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="grid gap-2 sm:grid-cols-2">
        <Labeled label="Tries again on the same model first (busy, slow or down only)">
          <input className={field} type="number" min={0} max={5} value={draft.retries} onChange={e => set({ retries: Number(e.target.value) })} />
        </Labeled>
        <Labeled label="Give up if nothing comes back within, seconds (0: wait)">
          <input className={field} type="number" min={0} max={3600} value={draft.firstResponseSec} onChange={e => set({ firstResponseSec: Number(e.target.value) })} />
        </Labeled>
      </div>
      <Problem error={save.error} />
      <div className="flex gap-2">
        <Button size="sm" variant="primary" disabled={save.isPending || (!isDefault && !id)} onClick={() => save.mutate(undefined, { onSuccess: onDone })}>Save chain</Button>
        <Button size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
    </Card>
  );
}

function Lately({ state }: { state: State }) {
  const clear = useSend<void>(() => ['/fallbacks/health/clear', 'POST']);
  const resting = state.health.filter(h => (h.coolUntil ?? 0) > Date.now());
  if (!state.health.length && !state.recent.length) {
    return <p className="text-sm text-muted-foreground">No model has failed since the server started.</p>;
  }
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {state.health.map(h => {
          const rest = (h.coolUntil ?? 0) > Date.now();
          const share = h.ok + h.failed ? Math.round((100 * h.ok) / (h.ok + h.failed)) : 100;
          return (
            <Card key={h.key} className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <p className="min-w-0 truncate text-sm font-medium">{nameOf(state, h)}</p>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${rest ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'}`}>
                  {rest ? `Resting until ${clock(h.coolUntil!)}` : 'Taking turns'}
                </span>
              </div>
              <div className="flex h-1.5 gap-[2px] overflow-hidden rounded-full bg-muted" role="img" aria-label={`${share}% of tries worked`} title={`${share}% of tries worked`}>
                {/* Worked in the chart blue, failed in red, with a gap between them. */}
                {h.ok > 0 && <div className="h-full bg-[#257de0] dark:bg-[#338ced]" style={{ width: `${share}%` }} />}
                {h.failed > 0 && <div className="h-full flex-1 bg-[#dc3c3d]" />}
              </div>
              <p className="text-xs text-muted-foreground tabular-nums">{h.ok} worked · {h.failed} failed{h.lastAt ? ` · ${ago(h.lastAt)}` : ''}</p>
              {h.lastError && <p className="line-clamp-2 text-xs text-muted-foreground">{h.lastError}</p>}
            </Card>
          );
        })}
      </div>
      {resting.length > 0 && <Button size="sm" variant="ghost" onClick={() => clear.mutate(undefined)}>Try resting models again now</Button>}
      {state.recent.length > 0 && (
        <ul className="divide-y divide-border rounded-lg border border-border text-sm">
          {state.recent.slice(0, 10).map(f => (
            <li key={`${f.at}-${f.sessionId}-${f.to}`} className="flex items-center gap-2 px-3 py-1.5">
              <span className="w-12 shrink-0 text-xs tabular-nums text-muted-foreground">{clock(f.at)}</span>
              <Link className="min-w-0 flex-1 truncate hover:underline" to={`/sessions/${f.sessionId}`}>{f.title}</Link>
              <span className="shrink-0 truncate text-xs text-muted-foreground">{f.from === f.to ? `${f.to}` : `${f.from} → ${f.to}`}</span>
              <span className={`shrink-0 text-xs ${f.ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}`}>{f.ok ? 'worked' : (f.kind ?? 'failed')}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const NEW: Chain = { id: '', name: '', when: {}, then: [], on: ['rate-limit', 'timeout', 'server'], retries: 2, firstResponseSec: 0, enabled: true };

export function Fallbacks() {
  const state = useApi<State>('/fallbacks');
  const bots = useApi<Bot[]>('/bots', { interval: false });
  const projects = useApi<Project[]>('/projects', { interval: false });
  const [editing, setEditing] = useState<Chain | undefined>();
  const remove = useSend<string>(id => [`/fallbacks/${id}`, 'DELETE']);
  const s = state.data;
  if (!s) return <Problem error={state.error} />;
  const lists = { bots: bots.data ?? [], projects: projects.data ?? [] };
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        When a model is busy, down, slow to answer or out of room, goalkeeper tries it again, then moves along a chain you set. A model that just failed rests for a
        while, so new turns start on the next one. Nothing goes to another provider unless a chain names it.
      </p>
      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Chains</h3>
        {s.chains.map(chain =>
          editing?.id === chain.id ? (
            <Editor key={chain.id} state={s} chain={chain} {...lists} onDone={() => setEditing(undefined)} />
          ) : (
            <Card key={chain.id} className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{chain.name}</p>
                  <p className="truncate text-xs text-muted-foreground">{covers(s, chain, lists.bots, lists.projects)}</p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <Button size="sm" variant="ghost" onClick={() => setEditing(chain)}>Edit</Button>
                  {chain.id !== 'default' && <AskFirst size="sm" variant="ghost" ask={`Remove ${chain.name}?`} yes="Remove" onYes={() => remove.mutate(chain.id)}>Remove</AskFirst>}
                </div>
              </div>
              <Order state={s} chain={chain} />
              <p className="text-xs text-muted-foreground">
                On {chain.on.map(k => s.kinds.find(x => x.id === k)?.label.toLowerCase()).join(', ') || 'nothing'} · {chain.retries} {chain.retries === 1 ? 'retry' : 'retries'} first
                {chain.firstResponseSec ? ` · gives up after ${chain.firstResponseSec}s of silence` : ''}
              </p>
            </Card>
          ),
        )}
        {editing && !editing.id ? (
          <Editor state={s} chain={editing} {...lists} onDone={() => setEditing(undefined)} />
        ) : (
          <Button size="sm" onClick={() => setEditing(NEW)} data-testid="chain-new">Add a chain</Button>
        )}
      </section>
      <section className="space-y-2">
        <h3 className="text-sm font-semibold">Lately</h3>
        <Lately state={s} />
      </section>
    </div>
  );
}
