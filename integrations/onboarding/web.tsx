/**
 * The first run: a code host, a repository, a model with somewhere to fall back to, and something
 * that runs by itself. Then Needs you, the one place a person keeps checking.
 */
import { Button, Card, field, Labeled, Page, Problem } from '@goalkeeper/sdk/ui';
import { api, defineWebIntegration, useApi, useSend, useSlots } from '@goalkeeper/sdk/web';
import { ArrowRight, Bot, Check, CircleAlert, CircleCheck, CircleDashed, Cpu, FolderGit2, GitPullRequest, Inbox, Rocket, Users, Workflow, X } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type ComponentType, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import type { HostStatus } from '../code-hosts/api.ts';
import type { Repo } from '../repos/api.ts';
import type { Onboarding, StepId, StepState } from './api.ts';

interface IntegrationInfo {
  id: string;
  name: string;
  description: string;
  category?: string;
  requires: string[];
  enabled: boolean;
  active: boolean;
  env: { name: string; description: string; required?: boolean; secret?: boolean; set?: 'saved' | 'environment'; value?: string }[];
}

interface HostInfo {
  id: string;
  name: string;
  change: { noun: string; short: string };
  status: HostStatus;
}

interface Runner {
  id: string;
  label: string;
  unavailable: string | null;
  models?: { id: string; label: string }[];
}

interface Chain {
  id: string;
  then: { runner: string; model?: string }[];
  on: string[];
  retries: number;
  firstResponseSec: number;
}

const STEPS: Record<StepId, { title: string; blurb: string; icon: ComponentType<{ size?: number; className?: string }> }> = {
  host: {
    title: 'Connect a code host',
    blurb: 'Where your code lives and is reviewed. Agents push branches and open pull or merge requests there. They never merge on their own.',
    icon: GitPullRequest,
  },
  repo: {
    title: 'Add a repository',
    blurb: 'The code your agents work on. Each session works in its own copy, so nothing reaches your branches without you.',
    icon: FolderGit2,
  },
  model: {
    title: 'Choose a model',
    blurb: 'The agent that does the work, and what to try next when it is rate limited, down or slow.',
    icon: Cpu,
  },
  first: {
    title: 'Start something that runs itself',
    blurb: 'A Bot owns a goal and finds the work; a workflow runs the same steps each time. Both come to you only for decisions. A role preset sets up both for how you work.',
    icon: Rocket,
  },
};
const ORDER: StepId[] = ['host', 'repo', 'model', 'first'];
const SEEN = 'goalkeeper.onboarding.shown';

/** A write of several calls, refreshing everything once it is done. */
function useRun(run: () => Promise<unknown>) {
  const client = useQueryClient();
  return useMutation<unknown, Error, void>({ mutationFn: run, onSuccess: () => client.invalidateQueries() });
}

const useOnboarding = (interval: number | false = 4000) => useApi<Onboarding>('/onboarding', { interval });
const useActive = () => {
  const all = useApi<IntegrationInfo[]>('/integrations', { interval: false });
  return { all: all.data, on: (id: string) => !!all.data?.find(i => i.id === id)?.active };
};

function Mark({ step, index, current }: { step: StepState; index: number; current: boolean }) {
  if (step.done) {
    return (
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-green-600 text-white dark:bg-green-500">
        <Check size={14} />
      </span>
    );
  }
  return (
    <span
      className={`grid size-6 shrink-0 place-items-center rounded-full border text-xs tabular-nums ${
        current ? 'border-foreground bg-foreground text-background' : step.skipped ? 'border-dashed border-border text-muted-foreground' : 'border-border'
      }`}
    >
      {step.skipped ? '–' : index + 1}
    </span>
  );
}

/** Settings an integration declares, saved the same way Settings → Integrations saves them. */
function Fields({ integration, only, onSaved }: { integration: IntegrationInfo; only?: (name: string) => boolean; onSaved?: () => void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const save = useSend<void>(() => [`/integrations/${integration.id}/settings`, 'POST', { values }]);
  const env = integration.env.filter(v => !only || only(v.name));
  if (!env.length) return null;
  return (
    <form
      className="space-y-2"
      onSubmit={e => {
        e.preventDefault();
        save.mutate(undefined, {
          onSuccess: () => {
            setValues({});
            // Ask the host again rather than wait for the remembered answer to age.
            void api('/onboarding?fresh=1').then(onSaved);
          },
        });
      }}
    >
      {env.map(v => (
        <Labeled key={v.name} label={v.description}>
          <input
            className={field}
            type={v.secret ? 'password' : 'text'}
            autoComplete="off"
            aria-label={v.name}
            data-testid={v.name}
            value={values[v.name] ?? (v.secret ? '' : (v.value ?? ''))}
            placeholder={v.secret && v.set ? 'Saved. Type to replace it.' : v.name}
            onChange={e => setValues({ ...values, [v.name]: e.target.value })}
          />
        </Labeled>
      ))}
      <Problem error={save.error} />
      <Button size="sm" variant="primary" type="submit" disabled={!Object.values(values).some(Boolean) || save.isPending}>
        {save.isPending ? 'Checking…' : 'Save and check'}
      </Button>
    </form>
  );
}

function HostBadge({ status }: { status: HostStatus }) {
  if (status.signedIn) return <span className="rounded-full bg-green-100 px-2 py-0.5 text-[10px] text-green-900 dark:bg-green-950 dark:text-green-300">Connected</span>;
  if (!status.installed) return <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">{status.cli} not installed</span>;
  return <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] text-amber-900 dark:bg-amber-950 dark:text-amber-300">Not connected</span>;
}

function HostStep() {
  const hosts = useApi<HostInfo[]>('/code-hosts', { interval: 15_000 });
  const integrations = useActive();
  const [picked, setPicked] = useState<string>();
  const enable = useSend<string>(id => [`/integrations/${id}`, 'POST', { enabled: true }]);
  const host = hosts.data?.find(h => h.id === (picked ?? hosts.data?.find(x => x.status.signedIn)?.id));
  const integration = integrations.all?.find(i => i.id === host?.id);
  const registered = new Set(hosts.data?.map(h => h.id));
  // Hosts someone turned off: offered here too, so the first one is a click away.
  const off = integrations.all?.filter(i => i.requires.includes('code-hosts') && i.category === 'Code and review' && !i.enabled && !registered.has(i.id)) ?? [];
  return (
    <div className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2">
        {hosts.data?.map(h => (
          <button
            key={h.id}
            onClick={() => setPicked(h.id)}
            aria-pressed={host?.id === h.id}
            className={`flex items-center justify-between gap-2 rounded-xl border p-3 text-left transition-colors ${
              host?.id === h.id ? 'border-foreground bg-card' : 'border-border hover:bg-card'
            }`}
          >
            <span className="min-w-0">
              <span className="block text-sm font-medium">{h.name}</span>
              <span className="block text-xs text-muted-foreground">
                {h.change.noun}s {h.status.via === 'token' ? 'through its API' : `with ${h.status.cli}`}
              </span>
            </span>
            <HostBadge status={h.status} />
          </button>
        ))}
        {off.map(i => (
          <button key={i.id} onClick={() => enable.mutate(i.id)} className="rounded-xl border border-dashed border-border p-3 text-left hover:bg-card">
            <span className="block text-sm font-medium">{i.name}</span>
            <span className="block text-xs text-muted-foreground">Turned off. Click to turn it on.</span>
          </button>
        ))}
      </div>
      <Problem error={enable.error} />
      {hosts.data && !hosts.data.length && !off.length && (
        <p className="text-sm text-muted-foreground">
          No code host integration is installed. Add one under <Link className="underline" to="/settings/integrations">Integrations</Link>.
        </p>
      )}
      {host && (
        <Card className="space-y-3">
          {host.status.signedIn ? (
            <p className="flex items-center gap-1.5 text-sm text-green-800 dark:text-green-400">
              <CircleCheck size={14} /> Connected to {host.name}
              {host.status.account ? ` as ${host.status.account}` : ''}.
            </p>
          ) : host.status.via === 'token' ? (
            <p className="flex items-start gap-1.5 text-sm">
              <CircleAlert size={14} className="mt-0.5 shrink-0 text-amber-600" /> {host.status.signIn}, then paste it here. Nothing to install.
            </p>
          ) : (
            <div className="space-y-1 text-sm">
              <p className="flex items-start gap-1.5">
                <CircleAlert size={14} className="mt-0.5 shrink-0 text-amber-600" />
                <span>
                  {host.status.installed ? (
                    <>
                      Run <code className="rounded bg-muted px-1">{host.status.signIn}</code> on the server, or paste a token below.
                    </>
                  ) : (
                    <>
                      <code className="rounded bg-muted px-1">{host.status.cli}</code> is not installed on the server.{' '}
                      <a className="underline" href={host.status.install} target="_blank" rel="noreferrer">
                        Get it
                      </a>
                      , then sign in or paste a token below.
                    </>
                  )}
                </span>
              </p>
            </div>
          )}
          {host.status.detail && !host.status.signedIn && (
            <p className="truncate text-xs text-muted-foreground" title={host.status.detail}>
              {host.status.detail}
            </p>
          )}
          {integration && !host.status.signedIn && <Fields integration={integration} onSaved={() => void hosts.refetch()} />}
        </Card>
      )}
    </div>
  );
}

function RepoStep() {
  const repos = useApi<(Repo & { name: string })[]>('/repos');
  const hosts = useApi<{ repoId: string; hostId?: string; remote?: string }[]>('/code-hosts/repos', { interval: 10_000 });
  const names = useApi<HostInfo[]>('/code-hosts', { interval: false });
  const [where, setWhere] = useState('');
  const [setupCommand, setSetupCommand] = useState('');
  const add = useSend<void>(() => ['/repos', 'POST', { ...(/^(https?|ssh):|^git@/.test(where.trim()) ? { url: where.trim() } : { path: where.trim() }), setupCommand }]);
  const hostOf = (id: string) => {
    const found = hosts.data?.find(h => h.repoId === id);
    const name = names.data?.find(h => h.id === found?.hostId)?.name;
    return name ? `Reviewed on ${name}` : found?.remote ? `${found.remote}: no code host serves it` : 'Only on this machine';
  };
  return (
    <div className="space-y-3">
      {repos.data?.map(repo => (
        <Card key={repo.id} className="flex items-center gap-3">
          <FolderGit2 size={16} className="shrink-0 text-muted-foreground" />
          <div className="min-w-0">
            <p className="text-sm font-medium">{repo.name}</p>
            <p className="truncate text-xs text-muted-foreground">
              {repo.url ?? repo.path} · {hostOf(repo.id)}
            </p>
          </div>
        </Card>
      ))}
      <form
        className="space-y-2"
        onSubmit={e => (e.preventDefault(), add.mutate(undefined, { onSuccess: () => (setWhere(''), setSetupCommand('')) }))}
      >
        <Labeled label="A git address to clone, or the path of a repository on the server">
          <input className={field} value={where} onChange={e => setWhere(e.target.value)} data-testid="onboarding-repo" placeholder="https://github.com/you/app.git or /srv/code/app" />
        </Labeled>
        <Labeled label="Setup command, run in each fresh copy before an agent starts (optional)">
          <input className={field} value={setupCommand} onChange={e => setSetupCommand(e.target.value)} placeholder="npm ci" />
        </Labeled>
        <Problem error={add.error} />
        <Button size="sm" variant="primary" type="submit" disabled={!where.trim() || add.isPending}>
          {add.isPending ? 'Adding…' : repos.data?.length ? 'Add another' : 'Add repository'}
        </Button>
      </form>
    </div>
  );
}

function ProviderForm() {
  const [form, setForm] = useState({ name: '', baseUrl: '', apiKey: '', models: '' });
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [key]: e.target.value }));
  const save = useSend<boolean>(force => [
    '/providers',
    'POST',
    { name: form.name, baseUrl: form.baseUrl, apiKey: form.apiKey || undefined, auth: 'bearer', models: form.models.split(/[\s,]+/).filter(Boolean), force },
  ]);
  return (
    <form className="space-y-2" onSubmit={e => (e.preventDefault(), save.mutate(false, { onSuccess: () => setForm({ name: '', baseUrl: '', apiKey: '', models: '' }) }))}>
      <div className="grid gap-2 sm:grid-cols-2">
        <Labeled label="Name">
          <input className={field} value={form.name} onChange={set('name')} placeholder="openrouter" data-testid="onboarding-provider-name" />
        </Labeled>
        <Labeled label="Base URL">
          <input className={field} value={form.baseUrl} onChange={set('baseUrl')} placeholder="https://openrouter.ai/api/v1" data-testid="onboarding-provider-url" />
        </Labeled>
        <Labeled label="API key">
          <input className={field} type="password" autoComplete="off" value={form.apiKey} onChange={set('apiKey')} />
        </Labeled>
        <Labeled label="Model ids">
          <input className={field} value={form.models} onChange={set('models')} placeholder="qwen3-coder, gpt-5" data-testid="onboarding-provider-models" />
        </Labeled>
      </div>
      <Problem error={save.error} />
      <div className="flex gap-2">
        <Button size="sm" variant="primary" type="submit" disabled={!form.name || !form.baseUrl || save.isPending}>
          {save.isPending ? 'Testing…' : 'Test and add'}
        </Button>
        {save.error && (
          <Button size="sm" variant="ghost" type="button" onClick={() => save.mutate(true)}>
            Add anyway
          </Button>
        )}
      </div>
    </form>
  );
}

const choiceId = (s: { runner: string; model?: string }) => `${s.runner}|${s.model ?? ''}`;

function FallbackPicker({ runners }: { runners: Runner[] }) {
  const chains = useApi<{ chains: Chain[] }>('/fallbacks', { interval: false });
  const chain = chains.data?.chains.find(c => c.id === 'default');
  const choices = runners
    .filter(r => !r.unavailable)
    .flatMap(r => [{ runner: r.id, model: undefined as string | undefined, label: `${r.label}, its default model` }, ...(r.models ?? []).map(m => ({ runner: r.id, model: m.id, label: `${r.label}: ${m.label}` }))]);
  const [picked, setPicked] = useState<string>();
  const current = chain?.then[0] ? choiceId(chain.then[0]) : '';
  const value = picked ?? current;
  const save = useSend<void>(() => {
    const step = choices.find(c => choiceId(c) === value);
    return [
      '/fallbacks/default',
      'POST',
      { then: step ? [{ runner: step.runner, model: step.model }] : [], on: chain?.on, retries: chain?.retries, firstResponseSec: chain?.firstResponseSec },
    ];
  });
  return (
    <div className="space-y-2 border-t border-border pt-3">
      <p className="text-sm font-medium">If it fails</p>
      <p className="text-xs text-muted-foreground">
        A rate limit, an outage or a hung answer is tried again {chain?.retries ?? 2} times, then moves to the model you pick here. Nothing else is tried unless you say:
        another provider would be sent your code.
      </p>
      {choices.length < 2 && <p className="text-xs text-muted-foreground">Add a second model above to have something to fall back to.</p>}
      <div className="flex flex-wrap items-center gap-2">
        <select className={`${field} !w-auto min-w-64`} aria-label="Fall back to" value={value} onChange={e => setPicked(e.target.value)}>
          <option value="">Nothing: wait and retry only</option>
          {choices.map(c => (
            <option key={choiceId(c)} value={choiceId(c)}>
              {c.label}
            </option>
          ))}
        </select>
        <Button size="sm" disabled={value === current || save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => setPicked(undefined) })}>
          Save
        </Button>
        {chain?.then.length ? (
          <span className="flex items-center gap-1 text-xs text-green-800 dark:text-green-400">
            <CircleCheck size={12} /> Fallback set
          </span>
        ) : null}
      </div>
      <Problem error={save.error} />
      <p className="text-xs text-muted-foreground">
        Chains per agent, Bot or project are under <Link className="underline" to="/settings/fallbacks">Settings → Fallbacks</Link>.
      </p>
    </div>
  );
}

function ModelStep() {
  const runners = useApi<Runner[]>('/runners', { interval: 5000 });
  const integrations = useActive();
  const [adding, setAdding] = useState(false);
  const ready = runners.data?.filter(r => !r.unavailable) ?? [];
  return (
    <div className="space-y-3">
      <div className="space-y-2">
        {runners.data?.map(r => (
          <Card key={r.id} className="flex items-center gap-3">
            {r.unavailable ? <CircleDashed size={16} className="shrink-0 text-muted-foreground" /> : <CircleCheck size={16} className="shrink-0 text-green-600" />}
            <div className="min-w-0">
              <p className="text-sm font-medium">{r.label}</p>
              <p className="truncate text-xs text-muted-foreground">
                {r.unavailable ? `Not ready: ${r.unavailable}` : r.models?.length ? r.models.map(m => m.label).join(', ') : 'Ready'}
              </p>
            </div>
          </Card>
        ))}
        {runners.data && !runners.data.length && <p className="text-sm text-muted-foreground">No agent is switched on. Turn one on under Integrations.</p>}
      </div>
      {integrations.on('providers') &&
        (adding || !ready.length ? (
          <Card className="space-y-2">
            <p className="text-sm font-medium">Add a model from any OpenAI-compatible endpoint</p>
            <p className="text-xs text-muted-foreground">A gateway such as OpenRouter or LiteLLM, or your own model server. Claude Code uses your Claude sign-in instead.</p>
            <ProviderForm />
          </Card>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => setAdding(true)}>
            Add another model
          </Button>
        ))}
      {integrations.on('fallbacks') && runners.data && <FallbackPicker runners={runners.data} />}
    </div>
  );
}

function FirstStep({ onCreated }: { onCreated: () => void }) {
  const repos = useApi<Repo[]>('/repos', { interval: false });
  const runners = useApi<Runner[]>('/runners', { interval: false });
  const integrations = useActive();
  // Role presets draw their own picker; it is offered first, as the quickest way to a full setup.
  const Presets = useSlots().settings.find(s => s.id === 'presets')?.Component;
  const kinds = (['presets', 'bots', 'workflows'] as const).filter(k => (k === 'presets' ? !!Presets : integrations.on(k)));
  const [kind, setKind] = useState<(typeof kinds)[number]>();
  const shown = kind ?? kinds[0];
  const [repoId, setRepoId] = useState('');
  const [runner, setRunner] = useState('');
  const repo = repoId || repos.data?.[0]?.id || '';
  const agent = runner || runners.data?.find(r => !r.unavailable)?.id || '';
  const [bot, setBot] = useState({ name: 'Keep it green', goal: 'The tests keep passing and the build stays healthy as the code changes', measure: 'The test command passes on the default branch', wake: true });
  const [flow, setFlow] = useState({ task: '', command: 'npm test' });
  const makeBot = useRun(async () => {
    const made = await api<{ id: string }>('/bots', 'POST', { name: bot.name, goal: bot.goal, measure: bot.measure, repoId: repo, runner: agent, intervalMinutes: 0 });
    if (bot.wake) await api(`/bots/${made.id}/wake`, 'POST', {});
  });
  const makeFlow = useRun(async () => {
    const made = await api<{ id: string }>('/workflows', 'POST', {
      name: 'Build, check, approve',
      repoId: repo,
      runner: agent || undefined,
      trigger: { kind: 'manual' },
      steps: [
        { id: 'build', kind: 'agent', title: 'Build it', prompt: '{{input}}' },
        { id: 'tests', kind: 'check', title: 'Tests pass', command: flow.command, onFail: 'fix', attempts: 2 },
        { id: 'approve', kind: 'approval', title: 'Merge the change', merge: true },
      ],
    });
    if (flow.task.trim()) await api(`/workflows/${made.id}/run`, 'POST', { input: flow.task.trim() });
  });
  if (repos.data && !repos.data.length) return <p className="text-sm text-muted-foreground">Add a repository first: Bots and workflows work in one.</p>;
  if (!kinds.length) return <p className="text-sm text-muted-foreground">Turn on Bots or Workflows under Integrations to start one here.</p>;
  const pending = makeBot.isPending || makeFlow.isPending;
  return (
    <div className="space-y-3">
      {kinds.length > 1 && (
        <div className={`grid gap-2 ${kinds.length > 2 ? 'sm:grid-cols-3' : 'sm:grid-cols-2'}`} role="group" aria-label="Start a">
          {(
            [
              ['presets', Users, 'For my role', 'Bots, workflows and Needs you rules for how you work, set up at once.'],
              ['bots', Bot, 'A Bot', 'Owns a goal. Looks for the work, delegates it and brings you decisions.'],
              ['workflows', Workflow, 'A workflow', 'The same steps each time: build, check, and you approve the merge.'],
            ] as const
          )
            .filter(([id]) => kinds.includes(id))
            .map(([id, Icon, label, text]) => (
            <button
              key={id}
              aria-pressed={shown === id}
              onClick={() => setKind(id)}
              className={`flex gap-2 rounded-xl border p-3 text-left transition-colors ${shown === id ? 'border-foreground bg-card' : 'border-border hover:bg-card'}`}
            >
              <Icon size={16} className="mt-0.5 shrink-0" />
              <span>
                <span className="block text-sm font-medium">{label}</span>
                <span className="block text-xs text-muted-foreground">{text}</span>
              </span>
            </button>
          ))}
        </div>
      )}
      {shown === 'presets' && Presets && <Presets />}
      {integrations.on('gallery') && (
        <p className="text-xs text-muted-foreground">
          Or start from one ready-made:{' '}
          <Link className="underline" to="/gallery">
            browse the starter gallery
          </Link>
          .
        </p>
      )}
      {shown !== 'presets' && (
        <div className="grid gap-2 sm:grid-cols-2">
          <Labeled label="Repository">
            <select className={field} value={repo} onChange={e => setRepoId(e.target.value)}>
              {repos.data?.map(r => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </Labeled>
          <Labeled label="Agent">
            <select className={field} value={agent} onChange={e => setRunner(e.target.value)}>
              {runners.data
                ?.filter(r => !r.unavailable)
                .map(r => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
            </select>
          </Labeled>
        </div>
      )}
      {shown === 'presets' ? null : shown === 'bots' ? (
        <form className="space-y-2" onSubmit={e => (e.preventDefault(), makeBot.mutate(undefined, { onSuccess: onCreated }))}>
          <Labeled label="Name">
            <input className={field} value={bot.name} onChange={e => setBot({ ...bot, name: e.target.value })} />
          </Labeled>
          <Labeled label="Goal: the outcome it owns">
            <textarea className={field} rows={2} value={bot.goal} onChange={e => setBot({ ...bot, goal: e.target.value })} />
          </Labeled>
          <Labeled label="How you know it is met">
            <textarea className={field} rows={2} value={bot.measure} onChange={e => setBot({ ...bot, measure: e.target.value })} />
          </Labeled>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={bot.wake} onChange={e => setBot({ ...bot, wake: e.target.checked })} />
            Wake it now (starts one agent session; its questions arrive in Needs you)
          </label>
          <Problem error={makeBot.error} />
          <Button size="sm" variant="primary" type="submit" disabled={!agent || !bot.name.trim() || !bot.goal.trim() || !bot.measure.trim() || pending}>
            {makeBot.isPending ? 'Starting…' : 'Create Bot'}
          </Button>
        </form>
      ) : (
        <form className="space-y-2" onSubmit={e => (e.preventDefault(), makeFlow.mutate(undefined, { onSuccess: onCreated }))}>
          <Labeled label="What to build first (optional; leave empty to run it later)">
            <textarea className={field} rows={2} value={flow.task} onChange={e => setFlow({ ...flow, task: e.target.value })} placeholder="Add a /healthz endpoint that returns 200" />
          </Labeled>
          <Labeled label="Command that must pass before you are asked to merge">
            <input className={field} value={flow.command} onChange={e => setFlow({ ...flow, command: e.target.value })} />
          </Labeled>
          <Problem error={makeFlow.error} />
          <div className="flex items-center gap-3">
            <Button size="sm" variant="primary" type="submit" disabled={!flow.command.trim() || pending}>
              {makeFlow.isPending ? 'Creating…' : flow.task.trim() ? 'Create and run' : 'Create workflow'}
            </Button>
            <Link className="text-xs underline" to="/workflows">
              More templates
            </Link>
          </div>
        </form>
      )}
    </div>
  );
}

function Finished({ onClose }: { onClose: () => void }) {
  return (
    <Card className="space-y-3 text-center">
      <span className="mx-auto grid size-10 place-items-center rounded-full bg-green-600 text-white dark:bg-green-500">
        <Check size={20} />
      </span>
      <p className="text-base font-medium">You are set up</p>
      <p className="mx-auto max-w-md text-sm text-muted-foreground">
        From here everything runs itself. Needs you is the one place to check: decisions, approvals and anything an agent could not settle on its own.
      </p>
      <Button variant="primary" onClick={onClose}>
        <Inbox size={14} /> Go to Needs you
      </Button>
    </Card>
  );
}

function GetStarted() {
  const onboarding = useOnboarding(3000);
  const navigate = useNavigate();
  const [chosen, setChosen] = useState<StepId>();
  const update = useSend<{ skip?: StepId; unskip?: StepId; dismissed?: boolean }>(body => ['/onboarding', 'POST', body]);
  const steps = onboarding.data?.steps ?? [];
  const open = steps.find(s => !s.done && !s.skipped)?.id;
  const current = chosen ?? open;
  const index = current ? ORDER.indexOf(current) : -1;
  const step = steps.find(s => s.id === current);
  const finished = steps.filter(s => s.done).length;
  const skipped = steps.filter(s => !s.done && s.skipped).length;
  const next = () => setChosen(ORDER.slice(index + 1).find(id => !steps.find(s => s.id === id)?.done) ?? (onboarding.data?.complete ? undefined : open));
  const close = (to: string) => update.mutate({ dismissed: true }, { onSuccess: () => navigate(to) });
  return (
    <Page
      title="Get started"
      actions={
        <Button size="sm" variant="ghost" onClick={() => close('/needs-you')}>
          <X size={14} /> Close guide
        </Button>
      }
    >
      <div className="mx-auto grid max-w-4xl gap-6 md:grid-cols-[15rem_1fr]">
        <nav aria-label="Steps" className="space-y-1">
          <div className="mb-3 space-y-1 px-2">
            <p className="text-xs text-muted-foreground">
              {finished} of {ORDER.length} done{skipped ? `, ${skipped} skipped` : ''}
            </p>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={ORDER.length} aria-valuenow={finished}>
              <div className="h-full rounded-full bg-green-600 transition-all dark:bg-green-500" style={{ width: `${(finished / ORDER.length) * 100}%` }} />
            </div>
          </div>
          {steps.map((s, i) => (
            <button
              key={s.id}
              onClick={() => setChosen(s.id)}
              aria-current={s.id === current ? 'step' : undefined}
              className={`flex w-full items-start gap-2 rounded-lg px-2 py-2 text-left transition-colors ${s.id === current ? 'bg-muted' : 'hover:bg-card'}`}
            >
              <Mark step={s} index={i} current={s.id === current} />
              <span className="min-w-0">
                <span className="block text-sm">{STEPS[s.id].title}</span>
                <span className="block truncate text-xs text-muted-foreground">{s.done ? s.detail : s.skipped ? 'Skipped' : ''}</span>
              </span>
            </button>
          ))}
        </nav>
        <section className="min-w-0 space-y-4">
          {!onboarding.data ? null : !step ? (
            <Finished onClose={() => close('/needs-you')} />
          ) : (
            <>
              <header className="space-y-1">
                <p className="text-xs text-muted-foreground">
                  Step {index + 1} of {ORDER.length}
                </p>
                <h2 className="flex items-center gap-2 text-lg font-medium">
                  {(() => {
                    const Icon = STEPS[step.id].icon;
                    return <Icon size={18} />;
                  })()}
                  {STEPS[step.id].title}
                </h2>
                <p className="text-sm text-muted-foreground">{STEPS[step.id].blurb}</p>
              </header>
              {step.id === 'host' && <HostStep />}
              {step.id === 'repo' && <RepoStep />}
              {step.id === 'model' && <ModelStep />}
              {step.id === 'first' && <FirstStep onCreated={() => setChosen(undefined)} />}
              <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                {step.done ? (
                  <span className="flex items-center gap-1 text-sm text-green-800 dark:text-green-400">
                    <CircleCheck size={14} /> {step.detail ?? 'Done'}
                  </span>
                ) : (
                  <button
                    className="text-xs text-muted-foreground underline"
                    onClick={() => update.mutate({ skip: step.id }, { onSuccess: () => setChosen(undefined) })}
                  >
                    {step.id === 'host' ? 'Skip: my code stays on this machine for now' : 'Skip for now'}
                  </button>
                )}
                {(() => {
                  // Finish only once nothing else is left open; otherwise go to what is.
                  const rest = steps.filter(s => s.id !== step.id && !s.done && !s.skipped);
                  const last = index === ORDER.length - 1 || !rest.some(s => ORDER.indexOf(s.id) > index);
                  const finish = last && !rest.length && (step.done || step.skipped);
                  return (
                    <Button size="sm" variant={step.done ? 'primary' : 'ghost'} onClick={finish ? () => close('/needs-you') : last ? () => setChosen(rest[0]?.id) : next}>
                      {finish ? 'Finish' : 'Next'} <ArrowRight size={14} />
                    </Button>
                  );
                })()}
              </footer>
            </>
          )}
          <Problem error={update.error} />
        </section>
      </div>
    </Page>
  );
}

/** The first visit to a server with nothing set up goes to the guide, once a browser session. */
function FirstRun() {
  const onboarding = useOnboarding(false);
  const location = useLocation();
  const navigate = useNavigate();
  const data = onboarding.data;
  useEffect(() => {
    if (!data?.fresh || data.dismissed || location.pathname !== '/' || sessionStorage.getItem(SEEN)) return;
    sessionStorage.setItem(SEEN, '1');
    navigate('/get-started', { replace: true });
  }, [data, location.pathname, navigate]);
  return null;
}

/** In the list column until every step is done or the guide is closed. */
function Progress() {
  const onboarding = useOnboarding();
  const dismiss = useSend<void>(() => ['/onboarding', 'POST', { dismissed: true }]);
  const location = useLocation();
  const data = onboarding.data;
  if (!data || data.complete || data.dismissed || location.pathname === '/get-started') return null;
  const done = data.steps.filter(s => s.done).length;
  const next = data.steps.find(s => !s.done && !s.skipped);
  return (
    <div className="group relative mt-2 rounded-xl border border-border bg-card p-2.5">
      <Link to="/get-started" className="block space-y-1.5">
        <span className="flex items-center gap-1.5 text-sm font-medium">
          <Rocket size={14} /> Get started
          <span className="ml-auto text-xs font-normal tabular-nums text-muted-foreground">
            {done}/{data.steps.length}
          </span>
        </span>
        <span className="block h-1 overflow-hidden rounded-full bg-muted">
          <span className="block h-full rounded-full bg-green-600 dark:bg-green-500" style={{ width: `${(done / data.steps.length) * 100}%` }} />
        </span>
        {next && <span className="block truncate text-xs text-muted-foreground">Next: {STEPS[next.id].title.toLowerCase()}</span>}
      </Link>
      <button
        aria-label="Hide the guide"
        title="Hide (it stays under Settings → Get started)"
        className="absolute right-1 top-1 hidden rounded p-0.5 text-muted-foreground hover:bg-muted group-hover:block"
        onClick={() => dismiss.mutate()}
      >
        <X size={12} />
      </button>
    </div>
  );
}

function Reopen() {
  const onboarding = useOnboarding(false);
  const navigate = useNavigate();
  const reopen = useSend<void>(() => ['/onboarding', 'POST', { dismissed: false }]);
  const rows: ReactNode[] =
    onboarding.data?.steps.map(s => (
      <li key={s.id} className="flex items-center gap-2 text-sm">
        {s.done ? <CircleCheck size={14} className="text-green-600" /> : <CircleDashed size={14} className="text-muted-foreground" />}
        {STEPS[s.id].title}
        <span className="truncate text-xs text-muted-foreground">{s.done ? s.detail : s.skipped ? 'skipped' : ''}</span>
      </li>
    )) ?? [];
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">The guide a new setup starts with: a code host, a repository, a model and its fallback, and a first Bot or workflow.</p>
      <ul className="space-y-1.5">{rows}</ul>
      <Button size="sm" variant="primary" onClick={() => reopen.mutate(undefined, { onSuccess: () => navigate('/get-started') })}>
        Open the guide
      </Button>
    </div>
  );
}

export default defineWebIntegration({
  routes: [{ path: '/get-started', element: <GetStarted /> }],
  overlays: [{ id: 'first-run', Component: FirstRun }],
  panel: [{ id: 'get-started', order: 1.5, Component: Progress }],
  settings: [{ id: 'get-started', label: 'Get started', group: 'You', order: 8.5, Component: Reopen }],
});
