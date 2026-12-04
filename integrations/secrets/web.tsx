import { Button, Card, field, Labeled, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useSend } from '@goalkeeper/sdk/web';
import { useState } from 'react';

function Secrets() {
  const list = useApi<{ id: string }[]>('/secrets');
  const [name, setName] = useState('');
  const [value, setValue] = useState('');
  const add = useSend<void>(() => ['/secrets', 'POST', { name, value }]);
  const remove = useSend<string>(id => [`/secrets/${id}`, 'DELETE']);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">Handed to agents as environment variables, so an agent can read them. Stored unencrypted in your data folder.</p>
      {list.data?.map(s => (
        <Card key={s.id} className="flex items-center justify-between">
          <code className="text-sm">{s.id}</code>
          <Button size="sm" variant="ghost" onClick={() => remove.mutate(s.id)}>Delete</Button>
        </Card>
      ))}
      <Card className="space-y-2">
        <Labeled label="Name"><input className={field} value={name} onChange={e => setName(e.target.value)} placeholder="STRIPE_TEST_KEY" /></Labeled>
        <Labeled label="Value"><input className={field} type="password" value={value} onChange={e => setValue(e.target.value)} /></Labeled>
        <Problem error={add.error} />
        <Button size="sm" onClick={() => add.mutate(undefined, { onSuccess: () => (setName(''), setValue('')) })}>Save</Button>
      </Card>
    </div>
  );
}

export default defineWebIntegration({ settings: [{ id: 'secrets', label: 'Secrets', order: 3, Component: Secrets }] });
