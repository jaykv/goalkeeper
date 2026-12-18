import type { Session } from '@goalkeeper/sdk';
import { ago, Button, Card, Empty, Page } from '@goalkeeper/sdk/ui';
import { api, useApi } from '@goalkeeper/sdk/web';
import { Link2, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import type { Entry } from './chain.ts';

interface Verdict {
  ok: boolean;
  entries: number;
  head: string;
  problem?: string;
}

/** One short line; opening the entry shows all of it. */
function summary({ type: kind, data }: Entry) {
  const text = String(
    kind === 'workflow.run'
      ? `${data.workflow}${data.step ? ` · ${data.step}` : ''}: ${data.status}`
      : kind === 'request'
        ? `${data.method ?? ''} ${data.path ?? ''}`.trim()
        : data.title ?? data.target ?? data.tool ?? data.path ?? data.prompt ?? data.text ?? data.status ?? data.repo ?? data.id ?? '',
  ).replace(/\s+/g, ' ');
  return text.length > 60 ? `${text.slice(0, 59)}…` : text;
}

function Rows({ entries, linked }: { entries: Entry[]; linked?: boolean }) {
  return (
    <ol className="space-y-1">
      {entries.map(e => (
        <li key={e.seq}>
          <details className="rounded-lg border border-border px-2 py-1 text-xs">
            <summary className="flex cursor-pointer list-none gap-2 [&::-webkit-details-marker]:hidden">
              <span className="w-10 shrink-0 text-muted-foreground">#{e.seq}</span>
              <span className="w-32 shrink-0 font-medium">{e.type}</span>
              <span className="min-w-0 flex-1 break-words">{summary(e)}</span>
              <span className="shrink-0 text-muted-foreground">{ago(e.at)}</span>
            </summary>
            <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap">{JSON.stringify(e.data, null, 2)}</pre>
            <p className="break-all text-muted-foreground">hash {e.hash}</p>
            {linked && e.sessionId && (
              <Link className="underline" to={`/sessions/${e.sessionId}`}>
                Open the session
              </Link>
            )}
          </details>
        </li>
      ))}
    </ol>
  );
}

async function download() {
  const url = URL.createObjectURL(new Blob([JSON.stringify(await api('/provenance/export'), null, 1)], { type: 'application/json' }));
  Object.assign(document.createElement('a'), { href: url, download: 'provenance.json' }).click();
  URL.revokeObjectURL(url);
}

export function Provenance() {
  const entries = useApi<Entry[]>('/provenance', { interval: 4000 });
  const verdict = useApi<Verdict>('/provenance/verify', { interval: 10_000 });
  const [kind, setKind] = useState('');
  const all = [...(entries.data ?? [])].reverse();
  // The kinds there are, most frequent first, to narrow the record by.
  const counts = all.reduce<Record<string, number>>((n, e) => ((n[e.type] = (n[e.type] ?? 0) + 1), n), {});
  const kinds = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  const shown = kind ? all.filter(e => e.type === kind) : all;
  const chip = (id: string, label: string, n: number) => (
    <button
      key={id || 'all'}
      onClick={() => setKind(id)}
      aria-pressed={kind === id}
      className={`rounded-full border px-2.5 py-0.5 text-xs transition-colors ${kind === id ? 'border-foreground/40 bg-muted text-foreground' : 'border-border text-muted-foreground hover:text-foreground'}`}
    >
      {label} <span className="tabular-nums opacity-60">{n}</span>
    </button>
  );
  return (
    <Page width="3xl" title="Provenance" actions={<Button size="sm" onClick={() => void download()}>Export</Button>}>
      <div className="mx-auto max-w-3xl space-y-3">
        <p className="text-sm text-muted-foreground">
          Every change, request and agent turn, in order. Each entry seals the one before it, so a gap or an edit shows up here as
          broken.
        </p>
        {verdict.data && (
          <Card className="flex items-start gap-3 text-sm">
            {verdict.data.ok ? (
              <ShieldCheck size={20} className="shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
            ) : (
              <ShieldAlert size={20} className="shrink-0 text-red-600 dark:text-red-400" aria-hidden />
            )}
            <div className="min-w-0">
              <p className="font-medium">{verdict.data.ok ? `Intact: ${verdict.data.entries} entries` : `Broken: ${verdict.data.problem}`}</p>
              <p className="break-all text-xs text-muted-foreground">Head {verdict.data.head}</p>
            </div>
          </Card>
        )}
        {kinds.length > 1 && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show only">
            {chip('', 'All', all.length)}
            {kinds.map(([id, n]) => chip(id, id, n))}
          </div>
        )}
        {entries.data?.length === 0 && <Empty>Nothing recorded yet.</Empty>}
        <Rows entries={shown} linked />
      </div>
    </Page>
  );
}

export function SessionProvenance({ session }: { session: Session }) {
  const entries = useApi<Entry[]>(`/provenance?session=${session.id}`, { interval: 3000 });
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">This session, what started it and what it started.</p>
      <Rows entries={entries.data ?? []} />
    </div>
  );
}
