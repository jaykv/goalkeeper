import type { Bot, Session } from '@goalkeeper/sdk';
import { Empty, field, Page } from '@goalkeeper/sdk/ui';
import { useApi } from '@goalkeeper/sdk/web';
import { Search as SearchIcon } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';

/** Where the words were found, when not in the title: a short stretch around the first match. */
const around = (text: string | undefined, q: string) => {
  if (!text) return undefined;
  const at = text.toLowerCase().indexOf(q);
  if (at < 0) return undefined;
  const from = Math.max(0, at - 40);
  return `${from ? '…' : ''}${text.slice(from, at + q.length + 60).replace(/\s+/g, ' ').trim()}${at + q.length + 60 < text.length ? '…' : ''}`;
};

/** The text with every match of q marked. */
function Marked({ text, q }: { text: string; q: string }) {
  const parts = text.split(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'ig'));
  return <>{parts.map((part, i) => (i % 2 ? <mark key={i} className="rounded-sm bg-amber-200/70 text-inherit dark:bg-amber-500/30">{part}</mark> : part))}</>;
}

export function Search() {
  const [query, setQuery] = useState('');
  const navigate = useNavigate();
  // Either list may be missing when its integration is off.
  const sessions = useApi<Session[]>('/sessions');
  const bots = useApi<Bot[]>('/bots');
  const workflows = useApi<{ id: string; name: string; description?: string }[]>('/workflows');
  const decisions = useApi<{ id: string; title: string; detail?: string; status: string }[]>('/decisions');
  const q = query.trim().toLowerCase();
  const hits = q
    ? [
        ...(bots.data ?? []).filter(b => `${b.name} ${b.goal}`.toLowerCase().includes(q)).map(b => ({ to: `/bots/${b.id}`, kind: 'Bot', title: b.name, more: b.name.toLowerCase().includes(q) ? undefined : around(b.goal, q) })),
        ...(workflows.data ?? []).filter(w => `${w.name} ${w.description ?? ''}`.toLowerCase().includes(q)).map(w => ({ to: `/workflows/${w.id}`, kind: 'Workflow', title: w.name, more: w.name.toLowerCase().includes(q) ? undefined : around(w.description, q) })),
        ...(decisions.data ?? [])
          .filter(d => d.status === 'open' && `${d.title} ${d.detail ?? ''}`.toLowerCase().includes(q))
          .map(d => ({ to: `/needs-you?open=${d.id}`, kind: 'Needs you', title: d.title, more: d.title.toLowerCase().includes(q) ? undefined : around(d.detail, q) })),
        ...(sessions.data ?? []).filter(s => s.title.toLowerCase().includes(q)).map(s => ({ to: `/sessions/${s.id}`, kind: 'Session', title: s.title, more: undefined as string | undefined })),
      ]
    : [];
  return (
    <Page width="xl" title="Search">
      <div className="mx-auto max-w-xl space-y-2">
        <input className={field} autoFocus aria-label="Search" placeholder="Search Bots, workflows, Needs you and sessions" value={query} onChange={e => setQuery(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && hits[0] && navigate(hits[0].to)} />
        {!q && (
          <p className="px-2 text-xs text-muted-foreground">
            Matches names and titles. To jump anywhere from any page, press {/Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'} K. What agents know is searched on{' '}
            <Link to="/knowledge" className="underline underline-offset-2 hover:text-foreground">Knowledge</Link>.
          </p>
        )}
        {hits.length > 0 && (
          <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {hits.map((hit, i) => (
              <Link key={hit.kind + hit.to + hit.title} to={hit.to} className={`flex gap-3 px-3 py-2 text-sm transition-colors hover:bg-muted ${i === 0 ? 'bg-muted/50' : ''}`}>
                <span className="w-20 shrink-0 pt-px text-xs text-muted-foreground">{hit.kind}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate"><Marked text={hit.title} q={q} /></span>
                  {hit.more && <span className="block truncate text-xs text-muted-foreground"><Marked text={hit.more} q={q} /></span>}
                </span>
                {/* Enter opens the first. */}
                {i === 0 && <kbd className="shrink-0 self-center rounded border border-border px-1 text-[10px] text-muted-foreground">Enter</kbd>}
              </Link>
            ))}
          </div>
        )}
        {q && !hits.length && <Empty>No matches.</Empty>}
      </div>
    </Page>
  );
}
