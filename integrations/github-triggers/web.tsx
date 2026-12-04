import { Button, Card, field, Labeled, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useSend } from '@goalkeeper/sdk/web';
import { useState } from 'react';
import type { Repo } from '../repos/api.ts';
import type { Watch } from './server.ts';

function Triggers() {
  const watches = useApi<Watch[]>('/github-triggers');
  const repos = useApi<Repo[]>('/repos');
  const [picked, setPicked] = useState('');
  const [label, setLabel] = useState('goalkeeper');
  const runners = useApi<{ id: string; label: string; unavailable: string | null }[]>('/runners');
  const [chosen, setChosen] = useState('');
  const runner = chosen || runners.data?.find(r => !r.unavailable)?.id || '';
  const repoId = picked || repos.data?.[0]?.id || '';
  const add = useSend<void>(() => ['/github-triggers', 'POST', { repoId, label, runner }]);
  const check = useSend<string, { started: number }>(id => [`/github-triggers/${id}/check`]);
  const remove = useSend<string>(id => [`/github-triggers/${id}`, 'DELETE']);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Checked every five minutes. Only people who can label issues can start a session.</p>
      {watches.data?.map(w => (
        <Card key={w.id} className="flex items-center justify-between gap-3">
          <div className="min-w-0 text-sm">
            <p>{repos.data?.find(r => r.id === w.repoId)?.name} · label “{w.label}”</p>
            <p className="truncate text-xs text-muted-foreground">{w.lastError ?? `${w.seen.length} issues started`}</p>
          </div>
          <div className="flex gap-1">
            <Button size="sm" onClick={() => check.mutate(w.id)}>Check now</Button>
            <Button size="sm" variant="ghost" onClick={() => remove.mutate(w.id)}>Delete</Button>
          </div>
        </Card>
      ))}
      {check.data && <p className="text-xs text-muted-foreground">Started {check.data.started}.</p>}
      <Card className="space-y-2">
        <Labeled label="Repository">
          <select className={field} value={repoId} onChange={e => setPicked(e.target.value)}>
            {repos.data?.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </Labeled>
        <Labeled label="Agent">
          <select className={field} value={runner} onChange={e => setChosen(e.target.value)}>
            {runners.data?.filter(r => !r.unavailable).map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
          </select>
        </Labeled>
        <Labeled label="Label"><input className={field} value={label} onChange={e => setLabel(e.target.value)} /></Labeled>
        <Problem error={add.error ?? check.error} />
        <Button size="sm" onClick={() => add.mutate()}>Add trigger</Button>
      </Card>
    </div>
  );
}

export default defineWebIntegration({ settings: [{ id: 'github', label: 'GitHub triggers', order: 4, Component: Triggers }] });
