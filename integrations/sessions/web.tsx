import { waitingNow, type Decision, type Project, type Session } from '@goalkeeper/sdk';
import { field, Menu, Page, Problem, say } from '@goalkeeper/sdk/ui';
import { api, defineWebIntegration, useApi, useInProject, useProject, useSend, useSlots } from '@goalkeeper/sdk/web';
import { Archive, ArchiveRestore, Plus, CircleCheck, CircleDot, GitPullRequest, House, LoaderCircle, TriangleAlert, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link, NavLink, useNavigate, useParams, useSearchParams } from 'react-router';
import type { Repo } from '../repos/api.ts';
import { setCurrentRepo, useCurrentRepo } from '../repos/ui.tsx';
import type { SentFile } from './api.ts';
import { Chat } from './Chat.tsx';
import type { SessionDetail } from './follow.ts';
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
  const create = useSend<{ prompt: string; mode: string; files: SentFile[] }, Session>(({ prompt, mode, files }) => [
    '/sessions',
    'POST',
    { prompt, mode, files, repoId: repo, projectId: project?.id, runner: runner || undefined, model: runner ? chosen : undefined },
  ]);
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)] place-items-center overflow-auto p-4 gk-home">
      <div className="w-full max-w-2xl space-y-4">
        <Waiting />
        <h1 className="text-center text-[26px] font-semibold tracking-tight">What should we work on?</h1>
        <Composer
          placeholder="Ask goalkeeper to build features, fix bugs, or work on your code"
          autoFocus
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
          attaches
          onSend={(prompt, mode, done, files) =>
            create.mutate({ prompt, mode, files }, { onSuccess: session => (done(), navigate(`/sessions/${session.id}`)) })
          }
        >
          {repos.data && repos.data.length > 0 && (
            <Menu
              aria-label="Repository"
              align="start"
              className="max-w-44 px-1.5 py-1 text-xs text-muted-foreground hover:text-foreground"
              label={repos.data.find(r => r.id === repo)?.name ?? 'Repository'}
              items={repos.data.map(r => ({ id: r.id, label: r.name, active: r.id === repo }))}
              pick={setCurrentRepo}
            />
          )}
          <Menu
            aria-label="Agent"
            align="start"
            className="max-w-44 px-1.5 py-1 text-xs text-muted-foreground hover:text-foreground"
            label={ready.find(r => r.id === runner)?.label ?? 'Default agent'}
            items={[{ id: '', label: 'Default agent', active: !runner }, ...ready.map(r => ({ id: r.id, label: r.label, active: r.id === runner }))]}
            pick={setRunner}
          />
          {models.length > 0 && (
            <Menu
              aria-label="Model"
              align="start"
              className="max-w-44 px-1.5 py-1 text-xs text-muted-foreground hover:text-foreground"
              label={models.find(m => m.id === (chosen ?? models[0]!.id))?.label}
              items={models.map(m => ({ id: m.id, label: m.label, active: m.id === (chosen ?? models[0]!.id) }))}
              pick={setModel}
            />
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

/** The session's name: press it to rename, Enter keeps, Escape leaves it as it was. */
function SessionTitle({ id, title }: { id: string; title: string }) {
  const [editing, setEditing] = useState<string | null>(null);
  const rename = useSend<string>(t => [`/sessions/${id}/title`, 'POST', { title: t }]);
  const keep = () => {
    const next = editing?.trim();
    if (next && next !== title) rename.mutate(next);
    setEditing(null);
  };
  if (editing !== null)
    return (
      <input
        autoFocus
        aria-label="Session name"
        className="max-w-full rounded-md border border-border bg-transparent px-1.5"
        size={Math.max(24, editing.length + 2)}
        value={editing}
        maxLength={120}
        onChange={e => setEditing(e.target.value)}
        onBlur={keep}
        onKeyDown={e => {
          if (e.key === 'Enter') (e.preventDefault(), keep());
          else if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), setEditing(null));
        }}
      />
    );
  return (
    <button className="-mx-1 min-w-0 truncate rounded-md px-1 text-left hover:bg-muted" title="Rename" onClick={() => setEditing(title)}>
      {title}
    </button>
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
  // Escape closes the side panel, unless you have something typed or a menu is open to take it first.
  useEffect(() => {
    if (!tab) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing = t.closest('input, select, [contenteditable], [role=menu], [role=dialog]') || (t instanceof HTMLTextAreaElement && t.value);
      if (e.key !== 'Escape' || e.defaultPrevented || typing) return;
      setTab('');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tab]);
  const current = sessionTabs.find(t => t.id === tab);
  const FIRST = 4;
  const firstTabs = sessionTabs.slice(0, FIRST);
  // A panel opened from More shows as a tab too, so you can see which one is open and close it.
  const shownTabs = current && !firstTabs.includes(current) ? [...firstTabs, current] : firstTabs;
  const moreTabs = sessionTabs.filter(t => !shownTabs.includes(t));
  return (
    <Page
      bleed
      title={session.data ? <SessionTitle id={id} title={session.data.title} /> : 'Session'}
      actions={session.data && sessionActions.map(({ id, Component }) => <Component key={id} session={session.data!} />)}
    >
      <div className="flex h-full min-h-0 flex-col">
        {/* Side panels open beside the chat: the first few as tabs, the rest under More. */}
        {sessionTabs.length > 0 && (
          <div className="flex h-9 shrink-0 items-center justify-end gap-1 border-b border-border px-4">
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
            {moreTabs.length > 0 && <Menu label="More" aria-label="More side panels" items={moreTabs} pick={setTab} />}
            {current && (
              <button className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Close side panel" title="Close (Esc)" onClick={() => setTab('')}>
                <X size={13} />
              </button>
            )}
          </div>
        )}
        <div className="relative flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
            <Chat key={id} sessionId={id} placeholder="Reply, or ask for the next change" />
          </div>
          {current && session.data && (
            <div className="absolute inset-0 z-10 flex min-w-0 flex-col overflow-auto bg-background p-3 md:static md:w-1/2 md:border-l md:border-border">
              <current.Component key={`${current.id}-${id}`} session={session.data} />
            </div>
          )}
        </div>
      </div>
    </Page>
  );
}

/** How long ago, in as few letters as a narrow list needs: 4m, 2h, 3d, 5w. */
const short = (at: number) => {
  const m = Math.max(0, Math.round((Date.now() - at) / 60_000));
  return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 60 * 48 ? `${Math.round(m / 60)}h` : m < 60 * 24 * 14 ? `${Math.round(m / 1440)}d` : `${Math.round(m / 10080)}w`;
};

const STATUS = {
  working: { Icon: LoaderCircle, tone: 'text-sky-600 dark:text-sky-400 animate-spin', label: 'Working' },
  waiting: { Icon: CircleDot, tone: 'text-amber-600 dark:text-amber-400', label: 'Waiting for you' },
  complete: { Icon: CircleCheck, tone: 'text-emerald-600 dark:text-emerald-400', label: 'Complete' },
  failed: { Icon: TriangleAlert, tone: 'text-red-600 dark:text-red-400', label: 'Failed' },
} as const;

function SessionRow({ session, archived }: { session: Session; archived?: boolean }) {
  const { Icon, tone, label } = STATUS[session.status] ?? STATUS.complete;
  const queries = useQueryClient();
  // The row is gone by the time Undo is pressed, so the way back does not depend on it.
  const bringBack = () => void api(`/sessions/${session.id}/archive`, 'POST', { on: false }).then(() => queries.invalidateQueries(), (e: Error) => say(e.message, { error: true }));
  return (
    <div className="group relative">
    <NavLink
      to={`/sessions/${session.id}`}
      className={({ isActive }) => `flex items-start gap-2 rounded-lg px-2 py-1.5 transition-colors ${isActive ? 'bg-muted' : 'hover:bg-card'}`}
    >
      <Icon size={12} className={`mt-1 shrink-0 ${tone}`} aria-label={label} role="img" />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-1 break-all text-sm" title={session.title}>{session.title}</span>
        <span className="flex gap-1 text-xs text-muted-foreground">
          <span className="line-clamp-1 min-w-0 break-all">{session.activity || label}</span>
          {session.status !== 'working' && <span className="shrink-0 tabular-nums">· {short(session.updatedAt)}</span>}
        </span>
      </span>
      {session.hasChanges && <GitPullRequest size={12} className="mt-1 shrink-0 text-muted-foreground group-focus-within:invisible group-hover:invisible" aria-label="Has changes" role="img" />}
    </NavLink>
    {session.status !== 'working' && (
      <button
        className="absolute right-1 top-1 hidden size-6 place-items-center rounded-md bg-card text-muted-foreground hover:text-foreground focus-visible:grid group-hover:grid"
        aria-label={archived ? `Bring back ${session.title}` : `Archive ${session.title}`}
        title={archived ? 'Bring back to the list' : 'Archive: out of the list, nothing deleted'}
        onClick={() =>
          // Said as soon as it is done: the row leaves the list once the list is read again.
          void api(`/sessions/${session.id}/archive`, 'POST', { on: !archived })
            .then(() => (archived || say(`Archived “${session.title}”`, { undo: bringBack }), queries.invalidateQueries()))
            .catch((e: Error) => say(e.message, { error: true }))
        }
      >
        {archived ? <ArchiveRestore size={13} /> : <Archive size={13} />}
      </button>
    )}
    </div>
  );
}

function SessionList() {
  const sessions = useApi<Session[]>('/sessions');
  const put = new Set(useApi<string[]>('/sessions-archived').data ?? []);
  const inProject = useInProject();
  const [filter, setFilter] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const matching = inProject(sessions.data ?? []).filter(s => s.title.toLowerCase().includes(filter.toLowerCase()));
  const shown = matching.filter(s => !put.has(s.id));
  const archived = matching.filter(s => put.has(s.id));
  const groups = [
    ['Working', shown.filter(s => s.status === 'working')],
    ['Recent', shown.filter(s => s.status !== 'working').slice(0, 50)],
  ] as const;
  return (
    <section className="mt-3">
      <div className="flex items-center justify-between px-2">
        <h2 className="text-sm font-medium">Sessions</h2>
        <Link to="/" aria-label="New session" title="New session" className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
          <Plus size={14} />
        </Link>
      </div>
      {(sessions.data?.length ?? 0) > 8 && (
        <input className={`${field} mt-1`} placeholder="Filter" value={filter} onChange={e => setFilter(e.target.value)} />
      )}
      {groups.filter(([, items]) => items.length > 0).map(([label, items], _, all) => (
        <div key={label} className="mt-2">
          {/* One group needs no name of its own. */}
          {all.length > 1 && <p className="px-2 pb-0.5 text-xs text-muted-foreground">{label}</p>}
          {items.map(s => (
            <SessionRow key={s.id} session={s} />
          ))}
        </div>
      ))}
      {archived.length > 0 && (
        <div className="mt-2">
          <button className="px-2 text-xs text-muted-foreground hover:text-foreground" aria-expanded={showArchived || !!filter} onClick={() => setShowArchived(v => !v)}>
            Archived {archived.length}
          </button>
          {/* A filter looks through archived ones too, so an old session is found by its name. */}
          {(showArchived || !!filter) && archived.map(s => <SessionRow key={s.id} session={s} archived />)}
        </div>
      )}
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
