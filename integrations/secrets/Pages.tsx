import { AskFirst, Button, Card, field, Labeled, Problem } from '@goalkeeper/sdk/ui';
import { useApi, useInProject, useProject, useSend } from '@goalkeeper/sdk/web';
import { useState } from 'react';
import type { Secret } from './api.ts';

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

export function Secrets() {
  const list = useApi<Omit<Secret, 'value'>[]>('/secrets');
  const inProject = useInProject();
  const projectId = useProject() || undefined;
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const [hosts, setHosts] = useState('');
  const [methods, setMethods] = useState(['GET']);
  const [expose, setExpose] = useState(false);
  const add = useSend<void>(() => ['/secrets', 'POST', { name, value, hosts: expose ? '' : hosts, methods, expose, projectId }]);
  const remove = useSend<string>(id => [`/secrets/${id}`, 'DELETE']);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Agents use these without seeing them: they write the name, and the value is added to requests for the hosts you allow. Encrypted on disk.
      </p>
      {inProject(list.data ?? [], { shared: true }).length > 0 && (
      <Card className="divide-y divide-border !p-0">
      {inProject(list.data ?? [], { shared: true }).map(s => (
        <div key={s.id} className="flex items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <code className="text-sm">{s.id}</code>
            <p className="text-xs text-muted-foreground">
              {s.expose ? 'Handed to agents, which can read it' : `Brokered to ${s.hosts!.join(', ')} · ${(s.methods ?? ['GET']).join(', ')}`}
              {s.projectId && ' · this project only'}
            </p>
          </div>
          <AskFirst size="sm" variant="ghost" ask={`Delete ${s.id}? Anything that uses it stops getting it.`} yes="Delete" onYes={() => remove.mutate(s.id)}>Delete</AskFirst>
        </div>
      ))}
      </Card>
      )}
      <Card className="space-y-2">
        <Labeled label="Name"><input className={field} data-testid="secret-name" value={name} onChange={e => setName(e.target.value)} placeholder="STRIPE_TEST_KEY" /></Labeled>
        <Labeled label="Value"><input className={field} data-testid="secret-value" type="password" value={value} onChange={e => setValue(e.target.value)} /></Labeled>
        {!expose && (
          <>
            <Labeled label="Hosts it may be sent to">
              <input className={field} data-testid="secret-hosts" value={hosts} onChange={e => setHosts(e.target.value)} placeholder="api.stripe.com" />
            </Labeled>
            <fieldset className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
              <legend className="text-xs text-muted-foreground">Allowed methods</legend>
              {METHODS.map(m => (
                <label key={m} className="flex items-center gap-1">
                  <input type="checkbox" checked={methods.includes(m)} onChange={e => setMethods(e.target.checked ? [...methods, m] : methods.filter(x => x !== m))} />
                  {m}
                </label>
              ))}
            </fieldset>
          </>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={expose} onChange={e => setExpose(e.target.checked)} />
          Hand the value to agents instead (they can read it)
        </label>
        <Problem error={add.error} />
        <Button variant="primary" size="sm" data-testid="secret-save" disabled={!name.trim() || !value || (!expose && !hosts.trim()) || add.isPending} title={!expose && !hosts.trim() ? 'Name the hosts it may be sent to' : undefined} onClick={() => add.mutate(undefined, { onSuccess: () => (setName(''), setValue(''), setHosts('')) })}>Save</Button>
      </Card>
    </div>
  );
}
