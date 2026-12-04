import { Button, Card, field, Labeled, Problem } from '@goalkeeper/sdk/ui';
import { defineWebPlugin, useApi, useSend } from '@goalkeeper/sdk/web';
import { useState } from 'react';
import type { Repo } from './api.ts';

function Repositories() {
  const repos = useApi<Repo[]>('/repos');
  const [path, setPath] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const [setupCommand, setSetupCommand] = useState('');
  const add = useSend<void>(() => ['/repos', 'POST', { path, previewUrl, setupCommand }]);
  const remove = useSend<string>(id => [`/repos/${id}`, 'DELETE']);
  return (
    <div className="space-y-3">
      {repos.data?.map(repo => (
        <Card key={repo.id} className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">{repo.name}</p>
            <p className="truncate text-xs text-muted-foreground">{repo.path}</p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => remove.mutate(repo.id)}>
            Remove
          </Button>
        </Card>
      ))}
      <Card className="space-y-2">
        <Labeled label="Path to a local git repository">
          <input className={field} value={path} onChange={e => setPath(e.target.value)} placeholder="/Users/you/code/app" />
        </Labeled>
        <Labeled label="Preview URL, if the app serves one (optional)">
          <input className={field} value={previewUrl} onChange={e => setPreviewUrl(e.target.value)} placeholder="http://localhost:3000" />
        </Labeled>
        <Labeled label="Setup command, run in each fresh copy before the agent starts (optional; agents have no network)">
          <input className={field} value={setupCommand} onChange={e => setSetupCommand(e.target.value)} placeholder="npm ci" />
        </Labeled>
        <Problem error={add.error} />
        <Button size="sm" disabled={!path.trim()} onClick={() => add.mutate(undefined, { onSuccess: () => setPath('') })}>
          Add repository
        </Button>
      </Card>
    </div>
  );
}

export default defineWebPlugin({ settings: [{ id: 'repos', label: 'Repositories', order: 1, Component: Repositories }] });
