import { every as often } from '@goalkeeper/sdk';
import { AskFirst, Button, Card, Empty, field, Labeled, Page, Problem } from '@goalkeeper/sdk/ui';
import { useApi, useSend } from '@goalkeeper/sdk/web';
import { Clock, Play, Trash2 } from 'lucide-react';
import { Link } from 'react-router';
import { useState } from 'react';
import type { Repo } from '../repos/api.ts';
import type { Automation } from './server.ts';

/** "in 5 min", "in 3 h", "in 2 days", or "any minute now". */
const soon = (at: number) => {
  const min = Math.round((at - Date.now()) / 60_000);
  return min <= 1 ? 'any minute now' : min < 90 ? `in ${min} min` : min < 2880 ? `in ${Math.round(min / 60)} h` : `in ${Math.round(min / 1440)} days`;
};

const CHOICES = [60, 360, 1440, 10_080];

export function Automations() {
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
    <Page width="2xl" title="Automations">
      <div className="mx-auto max-w-2xl space-y-3">
        <p className="text-sm text-muted-foreground">
          An automation starts a session with the same prompt on a timer. Anything it changes waits on that session's own branch until you merge it. For several steps, checks or your approval along the way, use a{' '}
          <Link to="/workflows" className="underline underline-offset-2 hover:text-foreground">workflow</Link>.
        </p>
        {list.data?.length === 0 && repos.data?.length !== 0 && <Empty icon={<Clock size={18} />}>No automations yet. Add one below.</Empty>}
        {!!list.data?.length && (
        <Card className="divide-y divide-border !p-0">
        {list.data?.map(a => (
          <div key={a.id} className="flex items-center justify-between gap-3 px-4 py-3">
            <div className="min-w-0">
              <p className="text-sm font-medium">{a.name}</p>
              <p className="truncate text-xs text-muted-foreground">{often(a.everyMinutes).replace(/^e/, 'E')} · next {soon(a.lastRunAt + a.everyMinutes * 60_000)}{a.lastError && ` · ${a.lastError}`}</p>
            </div>
            <div className="flex gap-1">
              <Button size="sm" onClick={() => run.mutate(a.id)}><Play size={13} /> Run now</Button>
              <AskFirst size="sm" variant="ghost" aria-label={`Delete ${a.name}`} ask={`Delete ${a.name}? It stops running.`} yes="Delete" onYes={() => remove.mutate(a.id)}><Trash2 size={14} /></AskFirst>
            </div>
          </div>
        ))}
        </Card>
        )}
        {repos.data?.length === 0 ? (
          <Empty action={<Button size="sm" variant="primary" render={<Link to="/settings/repos" />}>Add a repository</Button>}>An automation works in a repository. Add one first.</Empty>
        ) : (
        <Card className="space-y-2">
          <h2 className="text-sm font-medium">New automation</h2>
          <Labeled label="Name"><input className={field} placeholder="Nightly dependency check" value={name} onChange={e => setName(e.target.value)} /></Labeled>
          <Labeled label="What the agent should do"><textarea className={field} rows={3} placeholder="Update outdated dependencies, run the tests, and report what changed" value={prompt} onChange={e => setPrompt(e.target.value)} /></Labeled>
          <Labeled label="Repository">
            <select className={field} value={repoId} onChange={e => setPicked(e.target.value)}>
              {repos.data?.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </Labeled>
          <Labeled label="How often">
            <select className={field} value={every} onChange={e => setEvery(e.target.value)}>
              {CHOICES.map(m => <option key={m} value={m}>{often(m).replace(/^e/, 'E')}</option>)}
            </select>
          </Labeled>
          <Problem error={add.error ?? run.error} />
          <Button variant="primary" size="sm" disabled={!name.trim() || !prompt.trim() || !repoId || add.isPending} onClick={() => add.mutate(undefined, { onSuccess: () => (setName(''), setPrompt('')) })}>Add automation</Button>
        </Card>
        )}
      </div>
    </Page>
  );
}
