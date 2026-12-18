/**
 * A new Bot, briefed in the order that makes it work: what it is for, how you do it today, its
 * limits, how it checks itself, and only last when it runs. It reads the brief back as you type.
 */
import { RuleOutcome } from '../outcomes/ui.tsx';
import type { Bot, Project } from '@goalkeeper/sdk';
import { Button, Card, field, Labeled, Page, Problem } from '@goalkeeper/sdk/ui';
import { useApi, useProject, useSend } from '@goalkeeper/sdk/web';
import { Lightbulb, MessageSquareQuote, ShieldCheck } from 'lucide-react';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import type { BotView } from './Avatar.tsx';
import { DesignPanel } from './DesignPanel.tsx';
import type { BriefDraft } from './design.ts';
import type { Repo } from '../repos/api.ts';
import { COVER, cover, goalHint, numberHint, readBack } from './hints.ts';

/** What the repository itself will hold every change to, so nobody writes as a rule what a check already decides. */
function RepoGates({ repoId }: { repoId: string }) {
  const found = useApi<{ gates: { name: string }[] }>(`/gates?repoId=${repoId}`, { enabled: !!repoId, interval: false });
  if (!found.data) return null;
  const names = found.data.gates.map(g => g.name);
  return (
    <p className="flex items-start gap-1.5 text-xs text-muted-foreground" data-testid="bot-gates">
      <ShieldCheck size={13} className="mt-px shrink-0" />
      {names.length ? (
        <span>Every change it makes must also pass this repository’s gates ({names.join(', ')}). What fails goes back to it with the output, not to you.</span>
      ) : (
        <span>
          This repository has no gates yet, so its changes reach you on its own word.{' '}
          <Link className="underline" to="/settings/gates">
            Gate on the checks it already has
          </Link>
        </span>
      )}
    </p>
  );
}

const SCHEDULES = [
  { value: '0', label: 'Only when I ask' },
  { value: '30', label: 'Every 30 minutes' },
  { value: '60', label: 'Every hour' },
  { value: '240', label: 'Every 4 hours' },
  { value: '1440', label: 'Every day' },
];

function Step({ n, title, why, children }: { n: number; title: string; why: string; children: ReactNode }) {
  return (
    <section className="space-y-3" aria-labelledby={`step-${n}`}>
      <div className="flex gap-3">
        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-muted text-xs font-medium tabular-nums">{n}</span>
        <div>
          <h2 id={`step-${n}`} className="text-sm font-medium">{title}</h2>
          <p className="text-xs text-muted-foreground">{why}</p>
        </div>
      </div>
      <div className="space-y-3 pl-9">{children}</div>
    </section>
  );
}

const Hint = ({ children }: { children?: string }) =>
  children ? (
    <p className="flex items-start gap-1.5 text-xs text-amber-800 dark:text-amber-400" role="note">
      <Lightbulb size={13} className="mt-px shrink-0" /> {children}
    </p>
  ) : null;

function Check({ checked, onChange, label, detail }: { checked: boolean; onChange: (v: boolean) => void; label: string; detail: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-border p-2.5 text-sm hover:border-foreground/30">
      <input type="checkbox" className="mt-0.5" checked={checked} onChange={e => onChange(e.target.checked)} />
      <span>
        <span className="block">{label}</span>
        <span className="block text-xs text-muted-foreground">{detail}</span>
      </span>
    </label>
  );
}

/** The same brief, filled in from a Bot you already have. */
export function EditBot() {
  const { id = '' } = useParams();
  const bots = useApi<BotView[]>('/bots', { interval: false });
  const bot = bots.data?.find(b => b.id === id);
  if (!bot) return <Page title="Change the brief"><p className="text-sm text-muted-foreground">{bots.data ? 'No such Bot.' : 'Loading…'}</p></Page>;
  return <NewBot editing={bot} />;
}

export function NewBot({ editing }: { editing?: BotView } = {}) {
  const all = useApi<Repo[]>('/repos');
  const projects = useApi<Project[]>('/projects');
  const current = useProject();
  const runners = useApi<{ id: string; label: string; unavailable: string | null; models?: { id: string; label: string }[] }[]>('/runners');
  const navigate = useNavigate();
  const [form, setForm] = useState(() =>
    editing
      ? {
          processMode: editing.processMode ?? '',
          name: editing.name, repoId: editing.repoId, runner: editing.runner, model: editing.model ?? '',
          reviewer: editing.reviewer ? `${editing.reviewer.runner}|${editing.reviewer.model ?? ''}` : '', goal: editing.goal, measure: editing.measure,
          process: editing.process ?? '', metricCommand: editing.metric?.command ?? '', metricDirection: editing.metric?.direction ?? 'up',
          may: editing.may, askFirst: editing.askFirst, never: editing.never ?? '', intervalMinutes: String(editing.intervalMinutes), investigators: String(editing.investigators ?? 0),
        }
      : {
          processMode: '', name: '', repoId: '', runner: '', model: '', reviewer: '', goal: '', measure: '', process: '', metricCommand: '', metricDirection: 'up',
          may: 'investigate, delegate work', askFirst: 'merging, spending money, changing how the product looks', never: '', intervalMinutes: '0', investigators: '0',
        },
  );
  const processBox = useRef<HTMLTextAreaElement>(null);
  const [supervised, setSupervised] = useState(editing ? editing.supervised !== false : true);
  const [sayBack, setSayBack] = useState(!editing);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [key]: e.target.value }));
  const [chosen, setChosen] = useState<string | undefined>(editing ? (editing.projectId ?? '') : undefined);
  const project = projects.data?.find(p => p.id === (chosen ?? current));
  const repos = { data: project ? all.data?.filter(r => project.repoIds.includes(r.id)) : all.data };
  const repoId = repos.data?.find(r => r.id === form.repoId)?.id ?? repos.data?.[0]?.id ?? '';
  const runner = form.runner || runners.data?.find(r => !r.unavailable)?.id || '';
  const models = runners.data?.find(r => r.id === runner)?.models ?? [];
  const interval = Number(form.intervalMinutes);
  const create = useSend<void, Bot>(() => [
    editing ? `/bots/${editing.id}/brief` : '/bots',
    'POST',
    { ...form, model: form.model || undefined, reviewerRunner: form.reviewer.split('|')[0] || undefined, reviewerModel: form.reviewer.split('|')[1] || undefined, projectId: project?.id, repoId, runner, intervalMinutes: interval, supervised, sayBack },
  ]);
  const again = useSend<string>(id => [`/bots/${id}/say-back`, 'POST']);
  const input = (key: keyof typeof form, label: string, placeholder = '') => (
    <Labeled label={label}>
      <input className={field} value={form[key]} onChange={set(key)} placeholder={placeholder} />
    </Labeled>
  );
  // The designer's draft fills the form; what it has not settled stays as you left it.
  const applyDraft = useCallback((draft: BriefDraft) => {
    setForm(f => ({
      ...f,
      ...Object.fromEntries(Object.entries(draft).filter(([k]) => k !== 'intervalMinutes' && k !== 'processMode')),
      ...(draft.processMode ? { processMode: draft.processMode } : {}),
      ...(draft.intervalMinutes !== undefined ? { intervalMinutes: String(SCHEDULES.some(o => o.value === String(draft.intervalMinutes)) ? draft.intervalMinutes : f.intervalMinutes) } : {}),
    }));
  }, []);
  const lines = readBack({ ...form, intervalMinutes: interval, supervised });
  // When changing a brief, what it heard before: so you see exactly what your edit changes.
  const before = useRef(lines).current;
  const dropped = editing ? before.filter(line => !lines.includes(line)) : [];
  // Names are how a person tells Bots apart on the Board, in the palette and in Needs you.
  const taken = useApi<{ id: string; name: string }[]>('/bots', { interval: false }).data?.find(
    b => b.id !== editing?.id && b.name.trim().toLowerCase() === form.name.trim().toLowerCase(),
  );
  const ready = !!(form.name.trim() && !taken && form.goal.trim() && form.measure.trim() && repoId && runner);
  return (
    <Page width="5xl" title={editing ? `Change ${editing.name}'s brief` : 'New Bot'}>
      <div className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-6">
          <p className="text-sm text-muted-foreground">
            Brief it like a capable new colleague: the outcome first, then how you do it today. It finds the work itself.
          </p>
          {!editing && <DesignPanel repoId={repoId} runner={runner} onDraft={applyDraft} />}
          {editing && <RuleOutcome kind="brief" id={editing.id} open />}
          <Step n={1} title="What it is for" why="A goal, not a task. The process is only a way there, so it may find a shorter one.">
            {input('name', 'Name', 'Release Bot')}
            {taken && <p className="-mt-1 text-xs text-amber-800 dark:text-amber-400">You already have a Bot called {taken.name}. Give this one its own name so you can tell them apart.</p>}
            <Labeled label="Goal">
              <textarea className={field} rows={2} value={form.goal} onChange={set('goal')} placeholder="Releases never break checkout" />
            </Labeled>
            <Hint>{goalHint(form.goal)}</Hint>
            <Labeled label="How you know it is working">
              <textarea className={field} rows={2} value={form.measure} onChange={set('measure')} placeholder="Zero failed checkouts in the week after a release" />
            </Labeled>
            <Hint>{numberHint(form.goal, form.measure, form.metricCommand)}</Hint>
          </Step>
          <Step n={2} title="How you do it today" why="Talk it through, as you would to a new hire. Don't tidy it up; dictate if you like. Small things you do without thinking matter most.">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Things to cover">
              {COVER.map(c => {
                const done = form.process.includes(c.start);
                return (
                  <button
                    key={c.label}
                    type="button"
                    onClick={() => {
                      const next = cover(form.process, c.start);
                      setForm(f => ({ ...f, process: next }));
                      // Straight on to writing it: the caret goes to the end of that line.
                      requestAnimationFrame(() => {
                        const box = processBox.current;
                        if (!box) return;
                        const at = next.indexOf(c.start) + c.start.length + 1;
                        const end = next.indexOf('\n', at);
                        box.focus();
                        box.setSelectionRange(end < 0 ? next.length : end, end < 0 ? next.length : end);
                      });
                    }}
                    className={`rounded-full border px-2.5 py-0.5 text-xs ${done ? 'border-transparent bg-muted text-muted-foreground' : 'border-border hover:border-foreground/40'}`}
                  >
                    {done ? '✓ ' : '+ '}
                    {c.label}
                  </button>
                );
              })}
            </div>
            <Labeled label="Your process (optional)">
              <textarea
                ref={processBox}
                className={field}
                rows={5}
                value={form.process}
                onChange={set('process')}
                placeholder="I run the end-to-end tests, then click through checkout on a phone. If the tests pass but payments look slow, I trust the payment dashboard."
              />
            </Labeled>
            {form.process.trim() && (
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="How closely to follow it">
                {[
                  { value: '', label: 'Find a better way', detail: 'It may take a shorter path to the goal, and tells you when it does.' },
                  { value: 'exact', label: 'Follow it exactly', detail: 'It does the steps as written and only suggests changes.' },
                ].map(o => (
                  <label key={o.value} className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 text-sm ${form.processMode === o.value ? 'border-foreground/50' : 'border-border hover:border-foreground/30'}`}>
                    <input type="radio" name="processMode" className="mt-0.5" checked={form.processMode === o.value} onChange={() => setForm(f => ({ ...f, processMode: o.value }))} />
                    <span>
                      <span className="block">{o.label}</span>
                      <span className="block text-xs text-muted-foreground">{o.detail}</span>
                    </span>
                  </label>
                ))}
              </div>
            )}
          </Step>
          <Step n={3} title="Where it works" why="The code it reads and the agent that does the thinking.">
            <Labeled label="Project">
              <select className={field} value={project?.id ?? ''} onChange={e => setChosen(e.target.value)}>
                <option value="">No project: one repository</option>
                {projects.data?.map(p => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
              </select>
            </Labeled>
            <Labeled label={project ? 'Works from (it can delegate to any repository in the project)' : 'Repository'}>
              <select className={field} value={repoId} onChange={set('repoId')}>
                {repos.data?.map(r => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </select>
            </Labeled>
            <div className="grid gap-3 sm:grid-cols-2">
              <Labeled label="Agent">
                <select className={field} value={runner} onChange={e => setForm(f => ({ ...f, runner: e.target.value, model: '' }))}>
                  {runners.data?.filter(r => !r.unavailable).map(r => (
                    <option key={r.id} value={r.id}>{r.label}</option>
                  ))}
                </select>
              </Labeled>
              {!!models.length && (
                <Labeled label="Model">
                  <select className={field} value={form.model} onChange={set('model')}>
                    <option value="">Its default model</option>
                    {models.map(m => (
                      <option key={m.id} value={m.id}>{m.label}</option>
                    ))}
                  </select>
                </Labeled>
              )}
              <Labeled label="Second opinion from">
                <select className={field} value={form.reviewer} onChange={set('reviewer')}>
                  <option value="">As set in Who does what</option>
                  {runners.data?.filter(r => !r.unavailable).flatMap(r => [
                    <option key={r.id} value={`${r.id}|`}>{r.label}</option>,
                    ...(r.models ?? []).map(m => (
                      <option key={`${r.id}|${m.id}`} value={`${r.id}|${m.id}`}>{`${r.label} · ${m.label}`}</option>
                    )),
                  ])}
                </select>
              </Labeled>
            </div>
          </Step>
          <Step n={4} title="Its limits" why="One job, done well. What it may do alone, what comes to you first, and what it never does. Nothing merges without you either way.">
            {input('may', 'On its own it may')}
            {input('askFirst', 'It asks you before')}
            {input('never', 'It never does (its anti-jobs, even if asked)', 'sends email to customers, deletes data')}
          </Step>
          <Step n={5} title="How it checks itself" why="Feedback it can read beats a better prompt. If a command can decide it, a command decides it: your measure runs before and after each change.">
            {input('metricCommand', 'Measure command that prints a number (optional; only you can set it)', 'bun run vet gate >/dev/null && echo 1 || echo 0')}
            <RepoGates repoId={repoId} />
            <div className="grid gap-3 sm:grid-cols-2">
              <Labeled label="Better is">
                <select className={field} value={form.metricDirection} onChange={set('metricDirection')}>
                  <option value="up">Higher</option>
                  <option value="down">Lower</option>
                </select>
              </Labeled>
              <Labeled label="Investigators who look first (each costs a session)">
                <select className={field} value={form.investigators} onChange={set('investigators')}>
                  <option value="0">None</option>
                  <option value="2">Two</option>
                  <option value="3">Three</option>
                </select>
              </Labeled>
            </div>
          </Step>
          <Step n={6} title="When it runs" why="Last on purpose: a schedule repeats whatever it does, mistakes included, so it earns its schedule with you watching.">
            <Labeled label="Wakes">
              <select className={field} value={form.intervalMinutes} onChange={set('intervalMinutes')}>
                {SCHEDULES.map(s => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
            </Labeled>
            <Check
              checked={sayBack}
              onChange={setSayBack}
              label={editing ? 'Say its job back to me after saving' : 'Say its job back to me first'}
              detail="That session only talks: it restates the job and asks about real cases you have handled. You correct it until it is right, then say go ahead. Nothing changes before that."
            />
            <Check
              checked={supervised}
              onChange={setSupervised}
              label="Check each run with me until it has earned trust"
              detail="Each scheduled run waits until you have read the last. After three, Needs you asks whether it may go on alone."
            />
          </Step>
          <div className="pl-9">
            <Problem error={create.error} />
            <Button
              variant="primary"
              disabled={!ready || create.isPending || again.isPending}
              onClick={() =>
                create.mutate(undefined, {
                  onSuccess: bot => (editing && sayBack ? again.mutate(bot.id, { onSettled: () => navigate(`/bots/${bot.id}`) }) : navigate(`/bots/${bot.id}`)),
                })
              }
            >
              {editing ? (sayBack ? 'Save and hear it back' : 'Save the brief') : sayBack ? 'Create and hear it back' : 'Create Bot'}
            </Button>
          </div>
        </div>
        <aside className="lg:sticky lg:top-0 lg:self-start">
          <Card className="space-y-2">
            <p className="flex items-center gap-1.5 text-sm font-medium"><MessageSquareQuote size={15} /> What it will hear</p>
            <ul className="space-y-1.5 text-sm">
              {lines.map(line =>
                editing && !before.includes(line) ? (
                  <li key={line} className="border-l-2 border-foreground pl-2" data-testid="brief-changed">
                    <span className="mr-1.5 rounded bg-muted px-1 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">new</span>
                    {line}
                  </li>
                ) : (
                  <li key={line} className="border-l-2 border-border pl-2">{line}</li>
                ),
              )}
              {dropped.map(line => (
                <li key={`was ${line}`} className="border-l-2 border-border pl-2 text-muted-foreground line-through" aria-label={`No longer: ${line}`}>
                  {line}
                </li>
              ))}
            </ul>
            <p className="flex items-start gap-1.5 border-t border-border pt-2 text-xs text-muted-foreground">
              <ShieldCheck size={13} className="mt-px shrink-0" />
              {sayBack
                ? 'Then it says this back in its own words in Needs you. You correct it until it is right, then say go ahead.'
                : editing
                  ? lines.length === before.length && !dropped.length
                    ? 'Nothing changed yet.'
                    : 'The new brief applies from its next wake.'
                  : 'It starts on the first wake.'}
            </p>
          </Card>
        </aside>
      </div>
    </Page>
  );
}
