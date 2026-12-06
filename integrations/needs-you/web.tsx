import { waitingNow, type Decision, type Session } from '@goalkeeper/sdk';
import { ago, Card, Page } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useProject, useSend } from '@goalkeeper/sdk/web';
import { AlarmClock, BookOpen, CircleCheck, GitMerge, Inbox, ListChecks, PartyPopper } from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import { Link, NavLink } from 'react-router';
import { DecisionCard } from './DecisionStack.tsx';

/** The chosen project's, and whatever belongs to no session, so nothing is lost from sight. */
function useDecisions() {
  const decisions = useApi<Decision[]>('/decisions');
  const sessions = useApi<Session[]>('/sessions');
  const project = useProject();
  if (!project) return decisions;
  const mine = new Set(sessions.data?.filter(s => s.projectId === project).map(s => s.id));
  return { ...decisions, data: decisions.data?.filter(d => !d.sessionId || mine.has(d.sessionId)) };
}

const KIND = {
  approve: { Icon: GitMerge, label: 'Approve' },
  choose: { Icon: ListChecks, label: 'Choose' },
  read: { Icon: BookOpen, label: 'Read' },
} as const;

// What blocks work comes first, oldest first; reports wait behind.
/** Past this many, the queue is grouped by the Bot or workflow that raised each item. */
const GROUP_FROM = 6;

const byUrgency = (a: Decision, b: Decision) => Number(a.kind === 'read') - Number(b.kind === 'read') || a.createdAt - b.createdAt;

function NeedsYou() {
  const decisions = useDecisions();
  const bots = useApi<{ id: string; name: string }[]>('/bots', { interval: 10000 });
  // What raised it: a Bot, or a workflow whose run holds the decision or its session.
  const runs = useApi<{ id: string; workflowId: string; status: string; workflow: { name: string; steps: { id: string; title: string }[] }; sessionIds: string[]; steps: Record<string, { decisionId?: string; startedAt?: number }> }[]>('/workflows/runs?limit=200', { interval: 10000 });
  const raisedBy = (d: Decision) =>
    bots.data?.find(b => b.id === d.botId)?.name ??
    runs.data?.find(r => Object.values(r.steps).some(s => s.decisionId === d.id) || (d.sessionId && r.sessionIds.includes(d.sessionId)))?.workflow.name;
  // What is paused behind it: a workflow run stopped at this decision, and how much of it is still to come.
  const holding = (d: Decision) => {
    const run = runs.data?.find(r => r.status === 'waiting' && Object.values(r.steps).some(s => s.decisionId === d.id));
    if (!run) return undefined;
    const at = run.workflow.steps.findIndex(s => run.steps[s.id]?.decisionId === d.id);
    const after = at >= 0 ? run.workflow.steps.length - at - 1 : 0;
    return {
      to: `/workflows/${run.workflowId}`,
      text: `${run.workflow.name} is paused until you decide${after ? `, with ${after} ${after === 1 ? 'step' : 'steps'} still to run` : ''}`,
    };
  };
  const urgent = (decisions.data ?? []).filter(d => waitingNow(d)).sort(byUrgency);
  // A long queue reads better by where it came from: groups in the order of their most urgent item.
  const grouped = urgent.length > GROUP_FROM;
  const source = (d: Decision) => raisedBy(d) ?? 'Your sessions';
  const groupOrder = [...new Set(urgent.map(source))];
  const open = grouped ? [...urgent].sort((a, b) => groupOrder.indexOf(source(a)) - groupOrder.indexOf(source(b))) : urgent;
  const snoozed = (decisions.data ?? []).filter(d => d.status === 'open' && !waitingNow(d)).sort((a, b) => a.snoozedUntil! - b.snoozedUntil!);
  const wake = useSend<string>(id => [`/decisions/${id}/snooze`, 'POST', { until: 0 }]);
  const decided = (decisions.data ?? [])
    .filter(d => d.status === 'resolved' && d.resolvedAt)
    .sort((a, b) => b.resolvedAt! - a.resolvedAt!)
    .slice(0, 6);
  // Written by Overview's last-seen keeper when this visit began; absent without it.
  const [since] = useState(() => Number(sessionStorage.getItem('goalkeeper.awaySince') || 0));
  const newSince = since ? open.filter(d => d.createdAt > since).length : 0;
  // Reports only inform, so they can be cleared together; approvals and choices are one at a time.
  const reports = open.filter(d => d.kind === 'read');
  const ack = useSend<string>(id => [`/decisions/${id}`, 'POST', { resolution: 'ack' }]);
  const [clearing, setClearing] = useState(false);
  const readAll = () => {
    setClearing(true);
    void Promise.allSettled(reports.map(d => ack.mutateAsync(d.id))).finally(() => setClearing(false));
  };
  const [chosen, setChosen] = useState('');
  const at = Math.max(0, open.findIndex(d => d.id === chosen));
  const current = open[at];

  // j and k move through the queue when no field has the keyboard.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || t.closest('input, textarea, select, [contenteditable]')) return;
      const step = e.key === 'j' ? 1 : e.key === 'k' ? -1 : 0;
      if (!step || !open.length) return;
      e.preventDefault();
      setChosen(open[Math.min(open.length - 1, Math.max(0, at + step))]!.id);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open.map(d => d.id).join(), at]);

  return (
    <Page title={<>Needs you {open.length > 0 && <span className="text-muted-foreground">{open.length}</span>}</>}>
      {!decisions.data ? null : open.length === 0 ? (
        <div className="mx-auto max-w-xl space-y-6 py-10 text-center">
          <PartyPopper className="mx-auto text-muted-foreground" size={32} aria-hidden />
          <div className="space-y-1">
            <p className="text-lg font-medium">You're all caught up</p>
            <p className="text-sm text-muted-foreground">Nothing needs you. Your Bots keep working, and anything that needs a person lands here.</p>
          </div>
          <Link to="/overview" className="inline-block text-sm underline underline-offset-2">
            See how things stand
          </Link>
        </div>
      ) : (
        <div className="mx-auto grid max-w-5xl gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <nav aria-label="Waiting for you" className="space-y-1">
            {newSince > 0 && (
              <p className="mb-2 rounded-lg bg-card px-2 py-1.5 text-xs" data-testid="away-line">
                {newSince} new since you were last here.{' '}
                <Link to="/overview" className="text-muted-foreground underline underline-offset-2 hover:text-foreground">What else happened</Link>
              </p>
            )}
            <div className="flex items-center gap-2 px-2 text-xs text-muted-foreground">
              <p className="flex-1">
                {grouped ? 'Waiting, by where it came from' : 'Waiting, most urgent first'} <span className="hidden xl:inline">· j and k to move, s to snooze, o to open</span>
              </p>
              {reports.length > 1 && (
                <button className="shrink-0 underline underline-offset-2 hover:text-foreground disabled:opacity-50" disabled={clearing} onClick={readAll} data-testid="read-all">
                  Read all {reports.length} reports
                </button>
              )}
            </div>
            {open.map((d, i) => {
              const { Icon, label } = KIND[d.kind];
              const bot = raisedBy(d);
              const heading = grouped && (i === 0 || source(open[i - 1]!) !== source(d));
              return (
                <Fragment key={d.id}>
                {heading && (
                  <h2 className="flex items-center gap-2 px-2 pb-0.5 pt-3 text-xs font-medium">
                    {source(d)}
                    <span className="font-normal text-muted-foreground">
                      {open.filter(x => source(x) === source(d)).length}
                      <span className="sr-only"> waiting</span>
                    </span>
                  </h2>
                )}
                <button
                  onClick={() => setChosen(d.id)}
                  aria-current={i === at ? 'true' : undefined}
                  className={`flex w-full items-start gap-2 rounded-lg px-2 py-2 text-left transition-colors ${i === at ? 'bg-muted' : 'hover:bg-card'}`}
                >
                  <Icon size={14} className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{d.title}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {label}
                      {bot && !grouped && ` · ${bot}`} · {ago(d.createdAt)}
                    </span>
                  </span>
                </button>
                </Fragment>
              );
            })}
          </nav>
          {current && (
            <Card className="order-first h-fit md:order-none">
              <DecisionCard key={current.id} decision={current} keys holding={holding(current)} />
            </Card>
          )}
        </div>
      )}
      {snoozed.length > 0 && (
        <section className="mx-auto mt-8 max-w-5xl space-y-1" data-testid="snoozed">
          <h2 className="px-2 text-xs text-muted-foreground">Snoozed</h2>
          {snoozed.map(d => (
            <div key={d.id} className="flex items-center gap-2 rounded-lg px-2 py-1 text-sm text-muted-foreground">
              <AlarmClock size={14} className="shrink-0" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-foreground">{d.title}</span>
              <span className="shrink-0 text-xs">back {until(d.snoozedUntil!)}</span>
              <button className="shrink-0 text-xs underline underline-offset-2 hover:text-foreground" onClick={() => wake.mutate(d.id)}>
                Now
              </button>
            </div>
          ))}
        </section>
      )}
      {decided.length > 0 && (
        <section className="mx-auto mt-8 max-w-5xl space-y-1">
          <h2 className="px-2 text-xs text-muted-foreground">Decided lately</h2>
          {decided.map(d => (
            <Link
              key={d.id}
              to={d.sessionId ? `/sessions/${d.sessionId}` : '/needs-you'}
              className="flex items-center gap-2 rounded-lg px-2 py-1 text-sm text-muted-foreground hover:bg-card"
            >
              <CircleCheck size={14} className="shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
              <span className="min-w-0 flex-1 truncate text-foreground">{d.title}</span>
              <span className="shrink-0 text-xs">
                {({ ack: 'read', dismiss: 'dismissed', approve: 'approved' } as Record<string, string>)[d.resolution ?? ''] ?? d.resolution} · {ago(d.resolvedAt!)}
              </span>
            </Link>
          ))}
        </section>
      )}
    </Page>
  );
}

/** "at 3:00 PM", "tomorrow 9:00 AM", "Mon 9:00 AM". */
function until(t: number) {
  const d = new Date(t);
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000);
  return days <= 0 ? `at ${time}` : days === 1 ? `tomorrow ${time}` : `${d.toLocaleDateString([], { weekday: 'short' })} ${time}`;
}

/** The app icon with an amber dot, for a tab or dock that has something waiting. */
const BADGED = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#191919"/><path d="M14 46V22a4 4 0 0 1 4-4h28a4 4 0 0 1 4 4v24" fill="none" stroke="#efefef" stroke-width="4" stroke-linecap="round"/><circle cx="32" cy="44" r="6" fill="#338ced"/><circle cx="50" cy="14" r="12" fill="#fbb315" stroke="#191919" stroke-width="4"/></svg>',
)}`;

/** The count on the rail icon, so it shows even with the list column hidden. */
function RailBadge() {
  const decisions = useDecisions();
  const count = decisions.data?.filter(d => waitingNow(d)).length ?? 0;
  if (!count) return null;
  return (
    <span className="absolute -right-1 -top-1 grid h-4 min-w-4 place-items-center rounded-full bg-amber-500 px-1 text-[10px] font-semibold tabular-nums text-black" aria-label={`${count} waiting`}>
      {count > 99 ? '99+' : count}
    </span>
  );
}

function PanelLink() {
  const decisions = useDecisions();
  const count = decisions.data?.filter(d => waitingNow(d)).length ?? 0;
  // The browser tab shows the count, so it can be seen from another tab.
  useEffect(() => {
    document.title = count ? `(${count}) goalkeeper` : 'goalkeeper';
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (icon) icon.href = count ? BADGED : '/icon.svg';
  }, [count]);
  return (
    <NavLink to="/needs-you" className={({ isActive }) => `flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm transition-colors ${isActive ? 'bg-muted' : 'hover:bg-card'}`}>
      <Inbox size={14} /> Needs you
      {count > 0 && <span className="ml-auto rounded-full bg-foreground px-1.5 text-xs tabular-nums text-background">{count}</span>}
    </NavLink>
  );
}

export default defineWebIntegration({
  rail: [{ id: 'needs-you', label: 'Needs you', icon: Inbox, to: '/needs-you', order: 3, badge: RailBadge }],
  routes: [{ path: '/needs-you', element: <NeedsYou /> }],
  panel: [{ id: 'needs-you', order: 1, Component: PanelLink }],
});
