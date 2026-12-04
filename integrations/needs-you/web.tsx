import type { Decision } from '@goalkeeper/sdk';
import { Page } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi } from '@goalkeeper/sdk/web';
import { Inbox } from 'lucide-react';
import { NavLink } from 'react-router';
import { DecisionStack } from './DecisionStack.tsx';

function NeedsYou() {
  const decisions = useApi<Decision[]>('/decisions');
  return (
    <Page title="Needs you">
      <div className="mx-auto max-w-2xl">
        <DecisionStack decisions={decisions.data ?? []} />
      </div>
    </Page>
  );
}

function PanelLink() {
  const decisions = useApi<Decision[]>('/decisions');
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
