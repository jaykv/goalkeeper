import type { Bot, Check, Decision, Project, Session } from '@goalkeeper/sdk';
import { ago, Button, Card, Empty, field, Labeled, Page, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useInProject, useProject, useSend } from '@goalkeeper/sdk/web';
import { Bot as BotIcon, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink, useNavigate, useParams } from 'react-router';
import { DecisionStack } from '../needs-you/DecisionStack.tsx';
import type { Repo } from '../repos/api.ts';
import { Chat } from '../sessions/Chat.tsx';
import { Composer } from '../sessions/Composer.tsx';

type BotView = Bot & { status: string; needsYou: number };

/** A stable colour per Bot, so each is recognisable at a glance. */
function Avatar({ id, size = 28 }: { id: string; size?: number }) {
  const hue = [...id].reduce((sum, c) => sum + c.charCodeAt(0), 0) % 360;
  return (
    <span className="grid shrink-0 place-items-center rounded-lg text-white" style={{ width: size, height: size, background: `hsl(${hue} 65% 48%)` }}>
      <BotIcon size={size * 0.6} />
    </span>
  );
}

function BotList() {
  const found = useApi<BotView[]>('/bots');
  const inProject = useInProject();
  const bots = { data: found.data && inProject(found.data) };
  return (
    <section className="mt-3">
      <div className="flex items-center justify-between px-2">
        <h2 className="text-sm font-medium">Bots</h2>
        <Link to="/bots/new" aria-label="New Bot">
          <Plus size={14} />
        </Link>
      </div>
      {bots.data?.map(bot => (
        <NavLink key={bot.id} to={`/bots/${bot.id}`} className={({ isActive }) => `flex items-center gap-2 rounded-lg px-2 py-1.5 ${isActive ? 'bg-muted' : 'hover:bg-card'}`}>
          <Avatar id={bot.id} />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm">{bot.name}</span>
            <span className="block text-xs text-muted-foreground">{bot.status}</span>
          </span>
          {bot.needsYou > 0 && <span className="text-xs text-muted-foreground">{bot.needsYou}</span>}
        </NavLink>
      ))}
    </section>
  );
}

function AllBots() {
  const found = useApi<BotView[]>('/bots');
  const inProject = useInProject();
  const bots = { data: found.data && inProject(found.data) };
  return (
    <Page title="Bots" actions={<Button variant="primary" size="sm" render={<Link to="/bots/new" />}>New Bot</Button>}>
      {bots.data?.length === 0 && <Empty>Give a Bot a goal, not a backlog.</Empty>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {bots.data?.map(bot => (
          <Link key={bot.id} to={`/bots/${bot.id}`}>
            <Card className="h-full space-y-2">
              <div className="flex items-center gap-2">
                <Avatar id={bot.id} size={36} />
                <div>
                  <p className="text-sm font-medium">{bot.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {bot.status}
                    {bot.needsYou > 0 && ` · ${bot.needsYou} for you`}
                  </p>
                </div>
              </div>
              <p className="line-clamp-3 text-sm">{bot.goal}</p>
            </Card>
          </Link>
        ))}
      </div>
    </Page>
  );
}

function NewBot() {
  const all = useApi<Repo[]>('/repos');
  const projects = useApi<Project[]>('/projects');
  const current = useProject();
  const runners = useApi<{ id: string; label: string; unavailable: string | null }[]>('/runners');
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', repoId: '', runner: '', goal: '', measure: '', metricCommand: '', metricDirection: 'up', may: 'investigate, delegate work', askFirst: 'merging, spending money, changing how the product looks', intervalMinutes: '0', investigators: '0' });
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [key]: e.target.value }));
  const [chosen, setChosen] = useState<string>();
  const project = projects.data?.find(p => p.id === (chosen ?? current));
  const repos = { data: project ? all.data?.filter(r => project.repoIds.includes(r.id)) : all.data };
  const repoId = repos.data?.find(r => r.id === form.repoId)?.id ?? repos.data?.[0]?.id ?? '';
  const runner = form.runner || runners.data?.find(r => !r.unavailable)?.id || '';
  const create = useSend<void, Bot>(() => ['/bots', 'POST', { ...form, projectId: project?.id, repoId, runner, intervalMinutes: Number(form.intervalMinutes) }]);
  const input = (key: keyof typeof form, label: string, placeholder = '') => (
    <Labeled label={label}>
      <input className={field} value={form[key]} onChange={set(key)} placeholder={placeholder} />
    </Labeled>
  );
  return (
    <Page title="New Bot">
      <div className="mx-auto max-w-xl space-y-3">
        <p className="text-sm text-muted-foreground">Describe the outcome it owns. It finds the work itself.</p>
        {input('name', 'Name', 'Release Bot')}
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
        <Labeled label="Agent">
          <select className={field} value={runner} onChange={set('runner')}>
            {runners.data?.filter(r => !r.unavailable).map(r => (
              <option key={r.id} value={r.id}>{r.label}</option>
            ))}
          </select>
        </Labeled>
        <Labeled label="Goal">
          <textarea className={field} rows={2} value={form.goal} onChange={set('goal')} placeholder="Keep the app smooth as it changes" />
        </Labeled>
        <Labeled label="How you know">
          <textarea className={field} rows={2} value={form.measure} onChange={set('measure')} placeholder="Tests pass and no screen shifts while loading" />
        </Labeled>
        {input('metricCommand', 'Measure command that prints a number (optional; only you can set it)', 'bun run vet gate >/dev/null && echo 1 || echo 0')}
        <Labeled label="Better is">
          <select className={field} value={form.metricDirection} onChange={set('metricDirection')}>
            <option value="up">Higher</option>
            <option value="down">Lower</option>
          </select>
        </Labeled>
        <Labeled label="Investigators who look separately before it decides (each costs a session)">
          <select className={field} value={form.investigators} onChange={set('investigators')}>
            <option value="0">None</option>
            <option value="2">Two</option>
            <option value="3">Three</option>
          </select>
        </Labeled>
        {input('may', 'You may')}
        {input('askFirst', 'Ask first')}
        {input('intervalMinutes', 'Wake every N minutes (0 = only when you ask)')}
        <Problem error={create.error} />
        <Button variant="primary" disabled={create.isPending} onClick={() => create.mutate(undefined, { onSuccess: bot => navigate(`/bots/${bot.id}`) })}>
          Create Bot
        </Button>
      </div>
    </Page>
  );
}

function BotPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const bots = useApi<BotView[]>('/bots');
  const decisions = useApi<Decision[]>('/decisions');
  const checks = useApi<Check[]>('/checks');
  const sessions = useApi<Session[]>('/sessions');
  const wake = useSend<string>(note => [`/bots/${id}/wake`, 'POST', { note }]);
  const remove = useSend<void>(() => [`/bots/${id}`, 'DELETE']);
  const bot = bots.data?.find(b => b.id === id);
  if (!bot) return <Empty>{bots.data ? 'No such Bot.' : 'Loading…'}</Empty>;
  const mine = (sessions.data ?? []).filter(s => s.botId === id && s.parentId);
  const measured = (checks.data ?? []).filter(c => c.botId === id);
  return (
    <Page
      title={<><Avatar id={bot.id} size={22} /> {bot.name}</>}
      actions={
        <>
          <Button size="sm" variant="ghost" onClick={() => confirm(`Delete ${bot.name}?`) && remove.mutate(undefined, { onSuccess: () => navigate('/bots') })}>Delete</Button>
          <Button size="sm" disabled={bot.status === 'Working'} onClick={() => wake.mutate('')}>Wake now</Button>
        </>
      }
    >
      <div className="-m-4 flex h-[calc(100%+2rem)] min-h-0 flex-col-reverse lg:flex-row">
        <div className="flex min-w-0 flex-1 flex-col">
          {bot.leadSessionId ? (
            <>
              <div className="flex min-h-0 flex-1 flex-col">
                <Chat key={bot.leadSessionId} sessionId={bot.leadSessionId} placeholder={`Ask ${bot.name} to build features, fix bugs, or work on your code`} />
              </div>
              <Problem error={wake.error} />
            </>
          ) : (
            <div className="m-auto w-full max-w-xl space-y-3 p-4">
              <p className="text-center text-sm">{bot.goal}</p>
              <Composer placeholder={`Tell ${bot.name} something, or just wake it`} busy={wake.isPending} error={wake.error} onSend={(text, _m, done) => wake.mutate(text, { onSuccess: done })} />
            </div>
          )}
        </div>
        <aside className="max-h-[55%] shrink-0 space-y-3 overflow-auto border-t border-border p-3 lg:max-h-none lg:w-96 lg:border-l lg:border-t-0">
          <DecisionStack decisions={(decisions.data ?? []).filter(d => d.botId === id)} />
          <Card className="space-y-1 text-sm">
            <p><b>Goal</b> {bot.goal}</p>
            <p><b>How you know</b> {bot.measure}</p>
            <p className="text-xs text-muted-foreground">Ask first: {bot.askFirst || 'nothing listed'}</p>
          </Card>
          {mine.length > 0 && (
            <Card className="space-y-1">
              <p className="text-sm font-medium">Its sessions</p>
              {mine.map(s => (
                <Link key={s.id} to={`/sessions/${s.id}`} className="block truncate text-sm">
                  {s.title} <span className="text-xs text-muted-foreground">· {s.activity || s.status}</span>
                </Link>
              ))}
            </Card>
          )}
          {measured.length > 0 && (
            <Card className="space-y-2 text-xs">
              <p className="text-sm font-medium">Expected and measured</p>
              {measured.map(c => (
                <div key={c.id}>
                  <p>{c.expectation}</p>
                  <p className="text-muted-foreground">
                    {c.verdict} · {c.baseline.join(', ')} → {c.samples.join(', ') || 'waiting'} · {ago(c.createdAt)}
                  </p>
                </div>
              ))}
            </Card>
          )}
          {bot.memory.length > 0 && (
            <details className="text-xs">
              <summary className="cursor-pointer">Memory ({bot.memory.length})</summary>
              <ul className="mt-1 list-disc pl-4">{bot.memory.map((m, i) => <li key={i}>{m}</li>)}</ul>
            </details>
          )}
        </aside>
      </div>
    </Page>
  );
}

export default defineWebIntegration({
  rail: [{ id: 'bots', label: 'Bots', icon: BotIcon, to: '/bots', order: 2 }],
  routes: [
    { path: '/bots', element: <AllBots /> },
    { path: '/bots/new', element: <NewBot /> },
    { path: '/bots/:id', element: <BotPage /> },
  ],
  panel: [{ id: 'bots', order: 10, Component: BotList }],
});
