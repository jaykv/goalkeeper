import type { Bot, Session } from '@goalkeeper/sdk';
import { Empty, field, Page } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi } from '@goalkeeper/sdk/web';
import { Search as SearchIcon } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';

function Search() {
  const [query, setQuery] = useState('');
  // Either list may be missing when its integration is off.
  const sessions = useApi<Session[]>('/sessions');
  const bots = useApi<Bot[]>('/bots');
  const workflows = useApi<{ id: string; name: string; description?: string }[]>('/workflows');
  const decisions = useApi<{ id: string; title: string; status: string }[]>('/decisions');
  const q = query.trim().toLowerCase();
  const hits = q
    ? [
        ...(bots.data ?? []).filter(b => `${b.name} ${b.goal}`.toLowerCase().includes(q)).map(b => ({ to: `/bots/${b.id}`, kind: 'Bot', title: b.name })),
        ...(workflows.data ?? []).filter(w => `${w.name} ${w.description ?? ''}`.toLowerCase().includes(q)).map(w => ({ to: `/workflows/${w.id}`, kind: 'Workflow', title: w.name })),
        ...(decisions.data ?? []).filter(d => d.status === 'open' && d.title.toLowerCase().includes(q)).map(d => ({ to: '/needs-you', kind: 'Needs you', title: d.title })),
        ...(sessions.data ?? []).filter(s => s.title.toLowerCase().includes(q)).map(s => ({ to: `/sessions/${s.id}`, kind: 'Session', title: s.title })),
      ]
    : [];
  return (
    <Page title="Search">
      <div className="mx-auto max-w-xl space-y-2">
        <input className={field} autoFocus aria-label="Search" placeholder="Search Bots, workflows, Needs you and sessions" value={query} onChange={e => setQuery(e.target.value)} />
        {!q && (
          <p className="px-2 text-xs text-muted-foreground">
            Matches names and titles. To jump anywhere from any page, press {/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'} K. What agents know is searched on{' '}
            <Link to="/knowledge" className="underline underline-offset-2 hover:text-foreground">Knowledge</Link>.
          </p>
        )}
        {hits.map(hit => (
          <Link key={hit.kind + hit.to + hit.title} to={hit.to} className="block rounded-lg px-2 py-1.5 text-sm hover:bg-card">
            <span className="mr-2 inline-block w-20 text-xs text-muted-foreground">{hit.kind}</span>
            {hit.title}
          </Link>
        ))}
        {q && !hits.length && <Empty>No matches.</Empty>}
      </div>
    </Page>
  );
}

export default defineWebIntegration({
  rail: [{ id: 'search', label: 'Search', icon: SearchIcon, to: '/search', order: 4 }],
  routes: [{ path: '/search', element: <Search /> }],
});
