import { AskFirst, ago, Button, Card, field, Labeled, Problem } from '@goalkeeper/sdk/ui';
import { useApi, useSend } from '@goalkeeper/sdk/web';
import { useState } from 'react';
import { Link } from 'react-router';
import type { RepoHost } from '../code-hosts/api.ts';
import type { Watch } from './server.ts';

export function Triggers() {
  const watches = useApi<(Watch & { host: string | null })[]>('/issue-triggers');
  const repos = useApi<(RepoHost & { name: string })[]>('/code-hosts/repos');
  const hosts = useApi<{ id: string; name: string }[]>('/code-hosts', { interval: 30_000 });
  const [picked, setPicked] = useState('');
  const [label, setLabel] = useState('goalkeeper');
  const runners = useApi<{ id: string; label: string; unavailable: string | null }[]>('/runners');
  const [chosen, setChosen] = useState('');
  const runner = chosen || runners.data?.find(r => !r.unavailable)?.id || '';
  const hosted = repos.data?.filter(r => r.hostId) ?? [];
  const repoId = picked || hosted[0]?.repoId || '';
  const hostOf = (id?: string) => hosts.data?.find(h => h.id === id)?.name;
  const add = useSend<void>(() => ['/issue-triggers', 'POST', { repoId, label, runner }]);
  const check = useSend<string, { started: number }>(id => [`/issue-triggers/${id}/check`]);
  const remove = useSend<string>(id => [`/issue-triggers/${id}`, 'DELETE']);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Checked every five minutes, on GitHub, GitLab or whichever <Link className="underline" to="/settings/code-hosts">code host</Link> the repository uses. Only people who can label issues there can start a session.
      </p>
      {!!watches.data?.length && (
      <Card className="divide-y divide-border !p-0">
      {watches.data?.map(w => (
        <div key={w.id} className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0 text-sm">
            <p>
              {repos.data?.find(r => r.repoId === w.repoId)?.name} · label “{w.label}”{w.host ? ` · ${w.host}` : ''}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {w.lastError ?? `${w.seen.length} issues started${w.lastChecked ? `, checked ${ago(w.lastChecked)}` : ''}`}
            </p>
          </div>
          <div className="flex gap-1">
            <Button size="sm" onClick={() => check.mutate(w.id)}>Check now</Button>
            <AskFirst size="sm" variant="ghost" ask="Delete this? New issues stop starting work." yes="Delete" onYes={() => remove.mutate(w.id)}>Delete</AskFirst>
          </div>
        </div>
      ))}
      </Card>
      )}
      {check.data && <p className="text-xs text-muted-foreground">Started {check.data.started}.</p>}
      <Card className="space-y-2">
        {repos.data && !hosted.length ? (
          <p className="text-sm text-muted-foreground">
            None of your repositories has a code host yet. Add one with a GitHub or GitLab remote, or pick a host under <Link className="underline" to="/settings/code-hosts">Code hosts</Link>.
          </p>
        ) : (
          <>
            <Labeled label="Repository">
              <select className={field} value={repoId} onChange={e => setPicked(e.target.value)}>
                {hosted.map(r => (
                  <option key={r.repoId} value={r.repoId}>
                    {r.name} ({hostOf(r.hostId)})
                  </option>
                ))}
              </select>
            </Labeled>
            <Labeled label="Agent">
              <select className={field} value={runner} onChange={e => setChosen(e.target.value)}>
                {runners.data?.filter(r => !r.unavailable).map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
              </select>
            </Labeled>
            <Labeled label="Label"><input className={field} value={label} onChange={e => setLabel(e.target.value)} /></Labeled>
            <Problem error={add.error ?? check.error} />
            <Button size="sm" disabled={!repoId} onClick={() => add.mutate()}>Add trigger</Button>
          </>
        )}
      </Card>
    </div>
  );
}
