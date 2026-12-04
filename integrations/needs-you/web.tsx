import type { Decision, Session } from '@goalkeeper/sdk';
import { Page } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useProject } from '@goalkeeper/sdk/web';
import { Inbox } from 'lucide-react';
import { NavLink } from 'react-router';
import { DecisionStack } from './DecisionStack.tsx';

/** The chosen project's, and whatever belongs to no session, so nothing is lost from sight. */
function useDecisions() {
  const decisions = useApi<Decision[]>('/decisions');
  const sessions = useApi<Session[]>('/sessions');
  const project = useProject();
  if (!project) return decisions;
  const mine = new Set(sessions.data?.filter(s => s.projectId === project).map(s => s.id));
  return { ...decisions, data: decisions.data?.filter(d => !d.sessionId || mine.has(d.sessionId)) };
}

function NeedsYou() {
  const decisions = useDecisions();
  return (
    <Page title="Needs you">
      <div className="mx-auto max-w-2xl">
        <DecisionStack decisions={decisions.data ?? []} />
      </div>
    </Page>
  );
}

function PanelLink() {
  const decisions = useDecisions();
  const count = decisions.data?.filter(d => d.status === 'open').length ?? 0;
  return (
    <NavLink to="/needs-you" className={({ isActive }) => `flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm ${isActive ? 'bg-muted' : 'hover:bg-card'}`}>
      <Inbox size={14} /> Needs you
      {count > 0 && <span className="ml-auto rounded-full bg-foreground px-1.5 text-xs text-background">{count}</span>}
    </NavLink>
  );
}

export default defineWebIntegration({
  rail: [{ id: 'needs-you', label: 'Needs you', icon: Inbox, to: '/needs-you', order: 3 }],
  routes: [{ path: '/needs-you', element: <NeedsYou /> }],
  panel: [{ id: 'needs-you', order: 1, Component: PanelLink }],
});
