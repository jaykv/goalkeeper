import { Button, Card, field, Labeled, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useInProject, useProject, useSend } from '@goalkeeper/sdk/web';
import { useState } from 'react';
import type { Note } from './server.ts';

function Knowledge() {
  const found = useApi<Note[]>('/knowledge');
  const inProject = useInProject();
  const projectId = useProject() || undefined;
  const notes = { data: found.data && inProject(found.data, { shared: true }) };
  const [kind, setKind] = useState('note');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const add = useSend<void>(() => ['/knowledge', 'POST', { kind, title, body, projectId }]);
  const remove = useSend<string>(id => [`/knowledge/${id}`, 'DELETE']);
  return (
    <div className="space-y-3">
      {notes.data?.map(n => (
        <Card key={n.id} className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">{n.kind === 'playbook' ? `!${n.title}` : n.title}</p>
            <p className="line-clamp-2 text-xs text-muted-foreground">{n.body}</p>
          </div>
          <Button size="sm" variant="ghost" onClick={() => remove.mutate(n.id)}>Delete</Button>
        </Card>
      ))}
      <Card className="space-y-2">
        <Labeled label="Kind">
          <select className={field} value={kind} onChange={e => setKind(e.target.value)}>
            <option value="note">Note: every session reads it</option>
            <option value="playbook">Playbook: called with !name</option>
          </select>
        </Labeled>
        <Labeled label={kind === 'playbook' ? 'Name (letters, numbers, dashes)' : 'Title'}>
          <input className={field} value={title} onChange={e => setTitle(e.target.value)} />
        </Labeled>
        <Labeled label="Text"><textarea className={field} rows={4} value={body} onChange={e => setBody(e.target.value)} /></Labeled>
        <Problem error={add.error} />
        <Button variant="primary" size="sm" onClick={() => add.mutate(undefined, { onSuccess: () => (setTitle(''), setBody('')) })}>Add</Button>
      </Card>
    </div>
  );
}

export default defineWebIntegration({ settings: [{ id: 'knowledge', label: 'Knowledge', order: 2, Component: Knowledge }] });
