import { every, type Bot, type Check, type Decision, type Project, type Session } from '@goalkeeper/sdk';
import { ago, Button, Card, Empty, field, Labeled, Page, Problem, Sections } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useInProject, useProject, useSend } from '@goalkeeper/sdk/web';
import { Bot as BotIcon, ClipboardPaste, Plus } from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink, useNavigate, useParams } from 'react-router';
import { DecisionStack } from '../needs-you/DecisionStack.tsx';
import type { Repo } from '../repos/api.ts';
import { Chat } from '../sessions/Chat.tsx';
import { Composer } from '../sessions/Composer.tsx';
import { ShareButton } from '../universes/Share.tsx';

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
    <Page
      title="Bots"
      actions={
        <>
          <Button variant="ghost" size="sm" render={<Link to="/share" />}><ClipboardPaste size={14} /> Paste a Bot</Button>
          <Button variant="primary" size="sm" render={<Link to="/bots/new" />}>New Bot</Button>
        </>
      }
    >
      {bots.data?.length === 0 && (
        <Empty icon={<BotIcon size={20} />} action={<Button size="sm" variant="primary" render={<Link to="/bots/new" />}><Plus size={14} /> New Bot</Button>}>
          Give a Bot a goal, not a backlog. It owns an outcome, such as "the service stays up", wakes on its own to work toward it, and asks you only when it must.
        </Empty>
      )}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {bots.data?.map(bot => (
          <Link key={bot.id} to={`/bots/${bot.id}`}>
            <Card className="flex h-full flex-col gap-2 transition-colors hover:border-foreground/30">
              <div className="flex items-center gap-2">
                <Avatar id={bot.id} size={36} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{bot.name}</p>
                  <p className={`text-xs ${bot.status === 'Needs you' ? 'text-amber-700 dark:text-amber-400' : bot.status === 'Working' ? 'text-sky-700 dark:text-sky-400' : 'text-muted-foreground'}`}>
                    {bot.status}
                    {bot.needsYou > 0 && ` · ${bot.needsYou} for you`}
                  </p>
                </div>
              </div>
              <p className="line-clamp-3 flex-1 text-sm">{bot.goal}</p>
              <p className="border-t border-border pt-2 text-xs text-muted-foreground">
                {bot.intervalMinutes ? `Wakes ${every(bot.intervalMinutes)}` : 'Wakes when asked'}
                {' · '}
                {bot.lastWakeAt ? `woke ${ago(bot.lastWakeAt)}` : 'not woken yet'}
                {bot.metric && ' · measured'}
              </p>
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
  const runners = useApi<{ id: string; label: string; unavailable: string | null; models?: { id: string; label: string }[] }[]>('/runners');
  const navigate = useNavigate();
  const [form, setForm] = useState({ name: '', repoId: '', runner: '', model: '', goal: '', measure: '', metricCommand: '', metricDirection: 'up', may: 'investigate, delegate work', askFirst: 'merging, spending money, changing how the product looks', intervalMinutes: '0', investigators: '0' });
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [key]: e.target.value }));
  const [chosen, setChosen] = useState<string>();
  const project = projects.data?.find(p => p.id === (chosen ?? current));
  const repos = { data: project ? all.data?.filter(r => project.repoIds.includes(r.id)) : all.data };
  const repoId = repos.data?.find(r => r.id === form.repoId)?.id ?? repos.data?.[0]?.id ?? '';
  const runner = form.runner || runners.data?.find(r => !r.unavailable)?.id || '';
  const models = runners.data?.find(r => r.id === runner)?.models ?? [];
  const create = useSend<void, Bot>(() => ['/bots', 'POST', { ...form, model: form.model || undefined, projectId: project?.id, repoId, runner, intervalMinutes: Number(form.intervalMinutes) }]);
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

const med = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/**
 * The Bot's measure over time: where it started, then the median after each change. A filled dot
 * held (beat every run before), a hollow one did not. Hover for the runs; the table has them all.
 */
function MeasureHistory({ checks }: { checks: Check[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const done = checks.filter(c => c.samples.length && c.baseline.length).sort((a, b) => a.createdAt - b.createdAt);
  if (!done.length) return null;
  const points = [
    { value: med(done[0]!.baseline), label: 'Before', runs: done[0]!.baseline, verdict: 'start', at: done[0]!.createdAt },
    ...done.map(c => ({ value: med(c.samples), label: c.expectation, runs: c.samples, verdict: c.verdict, at: c.createdAt })),
  ];
  const W = 340, H = 120, L = 30, R = 10, T = 16, B = 18;
  const values = points.map(p => p.value);
  const lo = Math.min(...values), hi = Math.max(...values);
  const pad = hi === lo ? Math.max(1, Math.abs(hi) * 0.1) : (hi - lo) * 0.15;
  const y0 = lo - pad, y1 = hi + pad;
  // Round numbers on the axis: a 1, 2 or 5 step that gives about three lines.
  const raw = (y1 - y0) / 3;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map(m => m * mag).find(m => m >= raw)!;
  const ticks = Array.from({ length: 6 }, (_, i) => Math.ceil(y0 / step) * step + i * step).filter(v => v <= y1);
  const x = (i: number) => L + (points.length === 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (points.length - 1));
  const y = (v: number) => T + (H - T - B) * (1 - (v - y0) / (y1 - y0));
  const fmt = (v: number) => (Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : Number(v.toFixed(2)).toString());
  const held = done.filter(c => c.verdict === 'held').length;
  const up = done[0]!.direction === 'up';
  return (
    <div data-testid="measure-history"><Card className="space-y-2 text-xs">
      <div className="flex items-baseline gap-2">
        <p className="flex-1 text-sm font-medium">Its measure</p>
        <span className="text-muted-foreground">{up ? 'higher' : 'lower'} is better · {held} of {done.length} held</span>
      </div>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Measure from ${fmt(points[0]!.value)} to ${fmt(points.at(-1)!.value)}`}>
          {ticks.map(v => (
            <g key={v}>
              <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="stroke-border" strokeWidth={1} />
              <text x={L - 5} y={y(v) + 3} textAnchor="end" className="fill-muted-foreground" fontSize={9}>{fmt(v)}</text>
            </g>
          ))}
          <path d={points.map((p, i) => `${i ? 'L' : 'M'}${x(i)},${y(p.value)}`).join(' ')} fill="none" className="stroke-[#257de0] dark:stroke-[#338ced]" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
          {points.map((p, i) => (
            <g key={i} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)}>
              <circle cx={x(i)} cy={y(p.value)} r={12} fill="transparent" />
              <circle
                cx={x(i)}
                cy={y(p.value)}
                r={hover === i ? 5.5 : 4.5}
                strokeWidth={2}
                className={p.verdict === 'held' || p.verdict === 'start' ? 'fill-[#257de0] stroke-card dark:fill-[#338ced]' : 'fill-card stroke-[#257de0] dark:stroke-[#338ced]'}
              />
            </g>
          ))}
          <text x={x(points.length - 1) - 8} y={y(points.at(-1)!.value) - 8} textAnchor="end" className="fill-foreground" fontSize={10} fontWeight={600}>
            {fmt(points.at(-1)!.value)}
          </text>
          <text x={x(0)} y={H - 4} textAnchor="start" className="fill-muted-foreground" fontSize={9}>before</text>
          <text x={x(points.length - 1)} y={H - 4} textAnchor="end" className="fill-muted-foreground" fontSize={9}>now</text>
        </svg>
        {hover !== null && (
          <div
            className="pointer-events-none absolute top-0 z-10 max-w-56 rounded-lg border border-border bg-background px-2 py-1 shadow-md"
            style={{ left: `${(x(hover) / W) * 100}%`, transform: `translateX(${hover === 0 ? '0' : hover === points.length - 1 ? '-100%' : '-50%'})` }}
          >
            <p className="font-medium">{points[hover]!.label}</p>
            <p>Runs {points[hover]!.runs.map(fmt).join(', ')}</p>
            <p className="text-muted-foreground">{points[hover]!.verdict === 'start' ? 'starting point' : points[hover]!.verdict} · {ago(points[hover]!.at)}</p>
          </div>
        )}
      </div>
      <details>
        <summary className="text-muted-foreground">Every change, as a table</summary>
        <table className="mt-1 w-full">
          <tbody>
            {done.map(c => (
              <tr key={c.id} className="border-t border-border align-top">
                <td className="py-1 pr-2">{c.expectation}</td>
                <td className="whitespace-nowrap py-1 pr-2 tabular-nums text-muted-foreground">{c.baseline.map(fmt).join(', ')} → {c.samples.map(fmt).join(', ')}</td>
                <td className="py-1">{c.verdict}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </Card></div>
  );
}

function BotPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const [pane, setPane] = useState<'about' | 'chat'>('about');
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
          <ShareButton collection="bots" id={bot.id} name={bot.name} />
          <Button size="sm" variant="ghost" onClick={() => confirm(`Delete ${bot.name}?`) && remove.mutate(undefined, { onSuccess: () => navigate('/bots') })}>Delete</Button>
          <Button size="sm" disabled={bot.status === 'Working'} onClick={() => wake.mutate('')}>Wake now</Button>
        </>
      }
    >
      <div className="-m-4 flex h-[calc(100%+2rem)] min-h-0 flex-col lg:flex-row">
        {/* On a narrow window the two halves take turns instead of squeezing each other. */}
        <div className="flex shrink-0 gap-1 border-b border-border p-2 lg:hidden" role="tablist" aria-label="Bot page">
          {(['about', 'chat'] as const).map(v => (
            <button key={v} role="tab" aria-selected={pane === v} onClick={() => setPane(v)} className={`flex-1 rounded-md px-2 py-1 text-sm ${pane === v ? 'bg-muted font-medium' : 'text-muted-foreground'}`}>
              {v === 'about' ? 'Goal and progress' : 'Conversation'}
            </button>
          ))}
        </div>
        <div className={`min-h-0 min-w-0 flex-1 flex-col lg:order-none lg:flex ${pane === 'chat' ? 'flex' : 'hidden'}`}>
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
        <aside className={`min-h-0 flex-1 overflow-auto p-3 lg:block lg:w-96 lg:flex-none lg:border-l lg:border-border ${pane === 'about' ? 'block' : 'hidden'}`}>
          <Sections
            page="bot"
            className="space-y-3"
            sections={[
              { id: 'needs-you', label: 'What needs you', node: <DecisionStack decisions={(decisions.data ?? []).filter(d => d.botId === id)} /> },
              {
                id: 'goal',
                label: 'Goal',
                node: (
                  <Card className="space-y-1 text-sm">
                    <p><b>Goal</b> {bot.goal}</p>
                    <p><b>How you know</b> {bot.measure}</p>
                    <p className="text-xs text-muted-foreground">Ask first: {bot.askFirst || 'nothing listed'}</p>
                  </Card>
                ),
              },
              ...(measured.some(c => c.samples.length && c.baseline.length) ? [{ id: 'measure', label: 'Its measure', node: <MeasureHistory checks={measured} /> }] : []),
              ...(mine.length
                ? [
                    {
                      id: 'sessions',
                      later: true,
                      label: 'Its sessions',
                      node: (
                        <Card className="space-y-1">
                          <p className="text-sm font-medium">Its sessions</p>
                          {mine.map(s => (
                            <Link key={s.id} to={`/sessions/${s.id}`} className="block truncate text-sm hover:underline">
                              {s.title} <span className="text-xs text-muted-foreground">· {s.activity || s.status}</span>
                            </Link>
                          ))}
                        </Card>
                      ),
                    },
                  ]
                : []),
              ...(measured.some(c => !c.samples.length)
                ? [
                    {
                      id: 'waiting',
                      label: 'Waiting to be measured',
                      node: (
                        <Card className="space-y-1 text-xs">
                          <p className="text-sm font-medium">Waiting to be measured</p>
                          {measured.filter(c => !c.samples.length).map(c => (
                            <p key={c.id}>
                              {c.expectation} <span className="text-muted-foreground">· from {c.baseline.join(', ')} · {ago(c.createdAt)}</span>
                            </p>
                          ))}
                        </Card>
                      ),
                    },
                  ]
                : []),
              ...(bot.memory.length
                ? [
                    {
                      id: 'memory',
                      later: true,
                      label: 'Memory',
                      node: (
                        <details className="text-xs">
                          <summary className="cursor-pointer">Memory ({bot.memory.length})</summary>
                          <ul className="mt-1 list-disc pl-4">{bot.memory.map((m, i) => <li key={i}>{m}</li>)}</ul>
                        </details>
                      ),
                    },
                  ]
                : []),
            ]}
          />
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
