import { ago, Button, Card, field, Labeled, Page, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useSend } from '@goalkeeper/sdk/web';
import { Clock } from 'lucide-react';
import { useState } from 'react';
import type { Repo } from '../repos/api.ts';
import type { Automation } from './server.ts';

function Automations() {
  const list = useApi<Automation[]>('/automations');
  const repos = useApi<Repo[]>('/repos');
  const [name, setName] = useState('');
  const [prompt, setPrompt] = useState('');
  const [every, setEvery] = useState('1440');
  const [picked, setPicked] = useState('');
  const repoId = picked || repos.data?.[0]?.id || '';
  const add = useSend<void>(() => ['/automations', 'POST', { name, prompt, repoId, everyMinutes: Number(every) }]);
  const run = useSend<string>(id => [`/automations/${id}/run`]);
  const remove = useSend<string>(id => [`/automations/${id}`, 'DELETE']);
  return (
    <Page title="Automations">
      <div className="mx-auto max-w-2xl space-y-3">
        {list.data?.map(a => (
          <Card key={a.id} className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium">{a.name}</p>
              <p className="truncate text-xs text-muted-foreground">Every {a.everyMinutes} min · last {ago(a.lastRunAt)}{a.lastError && ` · ${a.lastError}`}</p>
            </div>
            <div className="flex gap-1">
              <Button size="sm" onClick={() => run.mutate(a.id)}>Run now</Button>
              <Button size="sm" variant="ghost" onClick={() => remove.mutate(a.id)}>Delete</Button>
            </div>
          </Card>
        ))}
        <Card className="space-y-2">
          <Labeled label="Name"><input className={field} value={name} onChange={e => setName(e.target.value)} /></Labeled>
          <Labeled label="Prompt"><textarea className={field} rows={3} value={prompt} onChange={e => setPrompt(e.target.value)} /></Labeled>
          <Labeled label="Repository">
            <select className={field} value={repoId} onChange={e => setPicked(e.target.value)}>
              {repos.data?.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </Labeled>
          <Labeled label="Every N minutes"><input className={field} value={every} onChange={e => setEvery(e.target.value)} /></Labeled>
          <Problem error={add.error ?? run.error} />
          <Button variant="primary" size="sm" onClick={() => add.mutate(undefined, { onSuccess: () => (setName(''), setPrompt('')) })}>Add automation</Button>
        </Card>
      </div>
    </Page>
  );
}

export default defineWebIntegration({
  rail: [{ id: 'automations', label: 'Automations', icon: Clock, to: '/automations', order: 6 }],
  routes: [{ path: '/automations', element: <Automations /> }],
});
