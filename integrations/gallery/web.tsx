/**
 * The starter gallery: ready-made Bots and workflows to start from. Picking one opens it in the share
 * preview, the same place a pasted code goes, so it is seen whole and placed before anything is added.
 */
import { every } from '@goalkeeper/sdk';
import { Button, Card, Page, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi } from '@goalkeeper/sdk/web';
import { Bot, Check, Link2, Workflow } from 'lucide-react';
import { useShareLink } from '../universes/Share.tsx';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import type { Kind, Role } from './gallery.ts';

export interface Listed {
  roles: Role[];
  test: { command: string; from: string | null; repo: string | null };
  entries: { id: string; kind: Kind; name: string; blurb: string; roles: string[]; item: Record<string, any>; code: string }[];
}

const DETERMINISTIC = new Set(['check', 'run', 'http', 'set', 'branch', 'action', 'report', 'approval']);
const kinds = (steps: any[] = []): string[] =>
  steps.flatMap(s => [s.kind, ...kinds(s.steps), ...kinds(s.then), ...kinds(s.else), ...(s.branches ?? []).flatMap((b: any[]) => kinds(b))]);

/** When it runs, in a few words. */
function when(kind: Kind, item: Record<string, any>) {
  if (kind === 'bots') return item.intervalMinutes ? `Wakes ${every(item.intervalMinutes)}` : 'Wakes when asked';
  const t = item.trigger;
  if (t?.kind === 'schedule') return `Runs ${every(t.everyMinutes)}`;
  if (t?.kind === 'event') return t.event === 'webhook' ? 'Runs when called' : t.event === 'session.failed' ? 'Runs when a session fails' : t.event === 'change.merged' ? 'Runs after a merge' : `Runs on ${t.event}`;
  return 'Runs when you start it';
}

function Entry({ entry, roles }: { entry: Listed['entries'][number]; roles: Role[] }) {
  const Icon = entry.kind === 'bots' ? Bot : Workflow;
  const navigate = useNavigate();
  const link = useShareLink();
  const [copied, setCopied] = useState(false);
  const noModel = entry.kind === 'workflows' && kinds(entry.item.steps).every(k => DETERMINISTIC.has(k));
  return (
    <Card className="flex min-w-0 flex-col gap-2">
      <div className="flex items-start gap-2">
        <Icon size={16} className="mt-0.5 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <p className="font-medium leading-tight">{entry.name}</p>
          <p className="text-xs text-muted-foreground">
            {when(entry.kind, entry.item)}
            {noModel ? ' · no model' : ''}
          </p>
        </div>
      </div>
      <p className="flex-1 text-sm text-muted-foreground">{entry.blurb}</p>
      <div className="flex items-center justify-between gap-2">
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{entry.roles.map(r => roles.find(x => x.id === r)?.name ?? r).join(' · ')}</span>
        <span className="flex shrink-0 items-center gap-1">
        <Button
          size="sm"
          variant="ghost"
          aria-label={`Copy public link to ${entry.name}`}
          title="Copy public link: anyone can see it, and add it to their own goalkeeper"
          onClick={async () => {
            await navigator.clipboard?.writeText(link(entry.code)).catch(() => undefined);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
        >
          {copied ? <Check size={14} /> : <Link2 size={14} />}
        </Button>
        <Button size="sm" aria-label={`Look at ${entry.name}`} onClick={() => navigate(`/share?from=gallery&code=${encodeURIComponent(entry.code)}`)}>
          Look
        </Button>
        </span>
      </div>
    </Card>
  );
}

export function Gallery() {
  const [params, setParams] = useSearchParams();
  const listed = useApi<Listed>('/gallery', { interval: false });
  const [role, setRole] = useState(params.get('role') ?? '');
  const pick = (id: string) => {
    setRole(id);
    setParams(id ? { role: id } : {}, { replace: true });
  };
  const data = listed.data;
  const shown = (data?.entries ?? []).filter(e => !role || e.roles.includes(role));
  const chip = (id: string, label: string) => (
    <button
      key={id || 'all'}
      aria-pressed={role === id}
      onClick={() => pick(id)}
      className={`rounded-full border px-3 py-1 text-xs transition-colors ${role === id ? 'border-foreground bg-foreground text-background' : 'border-border hover:bg-card'}`}
    >
      {label}
    </button>
  );
  return (
    <Page title="Starter gallery">
      <div className="mx-auto max-w-4xl space-y-4">
        <p className="text-sm text-muted-foreground">
          Bots and workflows to start from. Look at one to see it whole and pick where it works; schedules and commands stay off until you say so.
        </p>
        <Problem error={listed.error} />
        {data && (
          <>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="For">
              {chip('', 'Everyone')}
              {data.roles.map(r => chip(r.id, r.name))}
            </div>
            {(['bots', 'workflows'] as const).map(kind => {
              const list = shown.filter(e => e.kind === kind);
              return list.length ? (
                <section key={kind} className="space-y-2">
                  <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{kind === 'bots' ? 'Bots' : 'Workflows'}</h2>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {list.map(e => <Entry key={e.id} entry={e} roles={data.roles} />)}
                  </div>
                </section>
              ) : null;
            })}
            {!data.entries.length && <p className="text-sm text-muted-foreground">Turn on Bots or Workflows under Integrations to see what you can start from.</p>}
            {data.entries.some(e => JSON.stringify(e.item).includes(data.test.command)) && (
              <p className="text-xs text-muted-foreground">
                Tests run with <code className="font-mono">{data.test.command}</code>
                {data.test.from ? `, read from ${data.test.from} in ${data.test.repo}` : ''}. You can change it once added.
              </p>
            )}
          </>
        )}
      </div>
    </Page>
  );
}

export default defineWebIntegration({
  routes: [{ path: '/gallery', element: <Gallery /> }],
  commands: [{ id: 'gallery.open', label: 'Browse starter Bots and workflows', group: 'Share', keywords: ['gallery', 'starter', 'templates', 'examples', 'ideas'], to: '/gallery' }],
});
