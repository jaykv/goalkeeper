import { waitingNow, type Decision, type Project, type Session } from '@goalkeeper/sdk';
import { field, Page, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useInProject, useProject, useSend, useSlots } from '@goalkeeper/sdk/web';
import { ChevronDown, CircleCheck, CircleDot, GitPullRequest, House, LoaderCircle, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useNavigate, useParams, useSearchParams } from 'react-router';
import type { Repo } from '../repos/api.ts';
import { setCurrentRepo, useCurrentRepo } from '../repos/ui.tsx';
import { Chat, type SessionDetail } from './Chat.tsx';
import { Composer } from './Composer.tsx';

interface RunnerInfo {
  id: string;
  label: string;
  unavailable: string | null;
  models?: { id: string; label: string }[];
}

function Home() {
  const all = useApi<Repo[]>('/repos');
  const projects = useApi<Project[]>('/projects');
  const projectId = useProject();
  const project = projects.data?.find(p => p.id === projectId);
  const repos = { data: project ? all.data?.filter(r => project.repoIds.includes(r.id)) : all.data };
  const runners = useApi<RunnerInfo[]>('/runners');
  const current = useCurrentRepo();
  const [runner, setRunner] = useState('');
  const [model, setModel] = useState('');
  const navigate = useNavigate();
  const ready = (runners.data ?? []).filter(r => !r.unavailable);
  // No agent picked: the job's own choice (Settings › Who does what), or the first that can run.
  const models = ready.find(r => r.id === runner)?.models ?? [];
  const chosen = models.find(m => m.id === model)?.id;
  const repo = repos.data?.find(r => r.id === current)?.id ?? repos.data?.[0]?.id ?? '';
  const create = useSend<{ prompt: string; mode: string }, Session>(({ prompt, mode }) => [
    '/sessions',
    'POST',
    { prompt, mode, repoId: repo, projectId: project?.id, runner: runner || undefined, model: runner ? chosen : undefined },
  ]);
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] place-items-center overflow-auto p-4">
      <div className="w-full max-w-2xl space-y-4">
        <Waiting />
        <h1 className="text-center text-2xl">What should we work on?</h1>
        <Composer
          placeholder="Ask goalkeeper to build features, fix bugs, or work on your code"
          pickMode
          suggestions={[
            'Find and fix the flakiest test',
            'Explain how this codebase is organised',
            'Add tests where coverage is thinnest',
            'Tidy up the README',
          ]}
          busy={create.isPending}
          commandScope={repo ? { repoId: repo } : undefined}
          error={create.error}
          onSend={(prompt, mode, done) =>
            create.mutate({ prompt, mode }, { onSuccess: session => (done(), navigate(`/sessions/${session.id}`)) })
          }
        >
          <select className="max-w-40 bg-transparent outline-none" value={repo} onChange={e => setCurrentRepo(e.target.value)} aria-label="Repository">
            {repos.data?.map(r => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          <select className="bg-transparent outline-none" value={runner} onChange={e => setRunner(e.target.value)} aria-label="Agent">
            <option value="">Default agent</option>
            {ready.map(r => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
          {models.length > 0 && (
            <select className="max-w-40 bg-transparent outline-none" value={chosen ?? models[0]!.id} onChange={e => setModel(e.target.value)} aria-label="Model">
              {models.map(m => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          )}
        </Composer>
        {repos.data?.length === 0 && (
          <p className="text-center text-sm text-muted-foreground">
            <Link className="underline" to="/settings/repos">
              Add a repository
            </Link>{' '}
            to start.
          </p>
        )}
        {runners.data && ready.length === 0 && <Problem error={new Error('No agent runner is available. See Settings.')} />}
      </div>
    </div>
  );
}

/** A quiet pointer to what needs you, so the front door never hides it. */
function Waiting() {
  const decisions = useApi<Pick<Decision, 'status' | 'snoozedUntil'>[]>('/decisions', { interval: 5000 });
  const count = decisions.data?.filter(d => waitingNow(d)).length ?? 0;
  if (!count) return null;
  return (
    <Link
      to="/needs-you"
      className="mx-auto flex w-fit items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-xs transition-colors hover:border-foreground/30"
    >
      <span className="size-1.5 rounded-full bg-amber-500" aria-hidden />
      {count} {count === 1 ? 'thing needs' : 'things need'} you
    </Link>
  );
}

function SessionPage() {
  const { id = '' } = useParams();
  const { sessionTabs, sessionActions } = useSlots();
  const session = useApi<SessionDetail>(`/sessions/${id}`, { interval: 1000 });
  // ?tab=<id> opens a side panel, so another page can link straight to it.
  const [search] = useSearchParams();
  const [tab, setTab] = useState(search.get('tab') ?? '');
  useEffect(() => setTab(search.get('tab') ?? ''), [search]);
  const current = sessionTabs.find(t => t.id === tab);
  const FIRST = 4;
  const firstTabs = sessionTabs.slice(0, FIRST);
  // A panel opened from More shows as a tab too, so you can see which one is open and close it.
  const shownTabs = current && !firstTabs.includes(current) ? [...firstTabs, current] : firstTabs;
  const moreTabs = sessionTabs.filter(t => !shownTabs.includes(t));
  return (
    <Page
      bleed
      title={session.data?.title ?? 'Session'}
      actions={
        <>
          {session.data && sessionActions.map(({ id, Component }) => <Component key={id} session={session.data!} />)}
          {sessionActions.length > 0 && sessionTabs.length > 0 && <span className="h-4 w-px shrink-0 bg-border" aria-hidden />}
          {/* The first few side panels as tabs; the rest wait under More, so the header stays readable. */}
          <div className="flex min-w-0 items-center gap-1">
          <div role="tablist" aria-label="Side panel" className="flex min-w-0 items-center gap-1">
            {shownTabs.map(t => (
              <button
                key={t.id}
                role="tab"
                aria-selected={tab === t.id}
                className={`shrink-0 whitespace-nowrap rounded-md px-2 py-1 text-xs transition-colors ${tab === t.id ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
                onClick={() => setTab(tab === t.id ? '' : t.id)}
              >
                {t.label}
              </button>
            ))}
          </div>
            {moreTabs.length > 0 && <MoreTabs tabs={moreTabs} pick={setTab} />}
          </div>
        </>
      }
    >
      <div className="flex h-full min-h-0">
        <div className="flex min-w-0 flex-1 flex-col">
          <Chat key={id} sessionId={id} placeholder="Ask goalkeeper to build features, fix bugs, or work on your code" />
        </div>
        {current && session.data && (
          <div className="absolute inset-0 top-24 z-10 flex min-w-0 flex-col overflow-auto bg-background p-3 md:static md:w-1/2 md:border-l md:border-border">
            <current.Component key={`${current.id}-${id}`} session={session.data} />
          </div>
        )}
      </div>
    </Page>
  );
}

/** The side panels past the first few: one button that opens a short list. */
function MoreTabs({ tabs, pick }: { tabs: { id: string; label: string }[]; pick: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus();
    const away = (e: PointerEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  return (
    <div ref={box} className="relative shrink-0">
      <button
        type="button"
        aria-label="More side panels"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className={`flex items-center gap-0.5 rounded-md px-2 py-1 text-xs transition-colors ${open ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground'}`}
      >
        More <ChevronDown size={12} />
      </button>
      {open && (
        <div role="menu" className="absolute right-0 top-full z-30 mt-1 min-w-40 rounded-xl border border-border bg-background p-1 shadow-lg">
          {tabs.map(t => (
            <button
              key={t.id}
              role="menuitem"
              className="block w-full rounded-lg px-2.5 py-1.5 text-left text-[13px] text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:bg-muted"
              onClick={() => (pick(t.id), setOpen(false))}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const STATUS = {
  working: { Icon: LoaderCircle, tone: 'text-sky-600 dark:text-sky-400 animate-spin', label: 'Working' },
  waiting: { Icon: CircleDot, tone: 'text-amber-600 dark:text-amber-400', label: 'Waiting for you' },
  complete: { Icon: CircleCheck, tone: 'text-emerald-600 dark:text-emerald-400', label: 'Complete' },
  failed: { Icon: TriangleAlert, tone: 'text-red-600 dark:text-red-400', label: 'Failed' },
} as const;

function SessionRow({ session }: { session: Session }) {
  const { Icon, tone, label } = STATUS[session.status] ?? STATUS.complete;
  return (
    <NavLink
      to={`/sessions/${session.id}`}
      className={({ isActive }) => `flex items-start gap-2 rounded-lg px-2 py-1.5 transition-colors ${isActive ? 'bg-muted' : 'hover:bg-card'}`}
    >
      <Icon size={12} className={`mt-1 shrink-0 ${tone}`} aria-label={label} role="img" />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-1 break-all text-sm" title={session.title}>{session.title}</span>
        <span className="line-clamp-1 break-all text-xs text-muted-foreground">{session.activity || label}</span>
      </span>
      {session.hasChanges && <GitPullRequest size={12} className="mt-1 shrink-0 text-muted-foreground" aria-label="Has changes" role="img" />}
    </NavLink>
  );
}

function SessionList() {
  const sessions = useApi<Session[]>('/sessions');
  const inProject = useInProject();
  const [filter, setFilter] = useState('');
  const shown = inProject(sessions.data ?? []).filter(s => s.title.toLowerCase().includes(filter.toLowerCase()));
  const groups = [
    ['Working', shown.filter(s => s.status === 'working')],
    ['Complete', shown.filter(s => s.status !== 'working').slice(0, 50)],
  ] as const;
  return (
    <section className="mt-3">
      <h2 className="px-2 text-sm font-medium">Sessions</h2>
      {(sessions.data?.length ?? 0) > 8 && (
        <input className={`${field} mt-1`} placeholder="Filter" value={filter} onChange={e => setFilter(e.target.value)} />
      )}
      {groups.map(([label, items]) => (
        <div key={label} className="mt-2">
          <p className="px-2 text-xs text-muted-foreground">
            {label} {items.length}
          </p>
          {items.map(s => (
            <SessionRow key={s.id} session={s} />
          ))}
        </div>
      ))}
    </section>
  );
}

export default defineWebIntegration({
  rail: [{ id: 'home', label: 'Home', icon: House, to: '/', order: 1 }],
  routes: [
    { path: '/', element: <Home />, list: true },
    { path: '/sessions/:id', element: <SessionPage />, list: true },
  ],
  panel: [{ id: 'sessions', order: 20, Component: SessionList }],
});
