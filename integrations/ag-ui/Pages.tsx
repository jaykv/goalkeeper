import { ago, AskFirst, Button, Card, Empty, field, say, Segmented, Toggle } from '@goalkeeper/sdk/ui';
import { useApi, useSend } from '@goalkeeper/sdk/web';
import { useState } from 'react';
import { LEVELS } from '../ask-first/api.ts';
import type { Repo } from '../repos/api.ts';
import type { AguiApp } from './api.ts';

type RunnerInfo = { id: string; label: string; unavailable: string | null };

const snippet = (app: AguiApp) => `import { HttpAgent } from '@ag-ui/client';

const agent = new HttpAgent({
  url: '${location.origin}/in/ag-ui',
  headers: { Authorization: 'Bearer ${app.key}' },
});`;

function App({ app, canAsk, repos, runners }: { app: AguiApp; canAsk: boolean; repos: Repo[]; runners: RunnerInfo[] }) {
  const save = useSend<Partial<AguiApp> & { newKey?: boolean }>(b => [`/ag-ui/${app.id}`, 'POST', b]);
  const remove = useSend<void>(() => [`/ag-ui/${app.id}`, 'DELETE']);
  const code = snippet(app);
  return (
    <Card className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium">{app.name}</p>
          <p className="text-xs text-muted-foreground">
            {repos.find(r => r.id === app.repoId)?.name ?? 'A repository that is gone'} · {app.lastUsed ? `${app.runs} ${app.runs === 1 ? 'run' : 'runs'}, last ${ago(app.lastUsed)}` : 'not used yet'}
          </p>
        </div>
        <div className="flex shrink-0 gap-1">
          <AskFirst size="sm" variant="ghost" ask="Make a new key? The old one stops working." yes="New key" onYes={() => save.mutate({ newKey: true })}>
            New key
          </AskFirst>
          <AskFirst size="sm" variant="ghost" ask={`Remove ${app.name}? Its key stops working. The sessions it started stay.`} yes="Remove" onYes={() => remove.mutate()}>
            Remove
          </AskFirst>
        </div>
      </div>
      <div className="relative">
        <pre className="overflow-x-auto rounded bg-muted p-3 pr-16 text-xs" tabIndex={0} aria-label={`How ${app.name} connects`}>
          {code}
        </pre>
        <div className="absolute right-2 top-2">
          <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard?.writeText(code).then(() => say('Copied'))}>
            Copy
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
        <Toggle checked={!app.readOnly} onChange={on => save.mutate({ readOnly: !on })}>
          May change code
        </Toggle>
        <Toggle checked={app.answers} onChange={answers => save.mutate({ answers })}>
          Questions are answered there
        </Toggle>
        {runners.length > 1 && (
          <select className={`${field} w-auto`} aria-label="Agent" value={app.runner ?? ''} onChange={e => save.mutate({ runner: e.target.value })}>
            <option value="">Your usual agent</option>
            {runners.map(r => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
        )}
      </div>
      {canAsk && !app.readOnly && <Segmented label="When it asks" value={app.asks} options={LEVELS.map(l => ({ value: l.id, label: l.label }))} onChange={asks => save.mutate({ asks })} />}
      <p className="text-xs text-muted-foreground">
        {app.answers ? `Whoever uses ${app.name} can approve what the agent asks for.` : 'What the agent asks waits for you here, in Needs you.'} Merging and pushing always wait for you here.
      </p>
    </Card>
  );
}

export function AguiSettings() {
  const { data } = useApi<{ canAsk: boolean; apps: AguiApp[] }>('/ag-ui');
  const repos = useApi<Repo[]>('/repos').data?.filter(r => !r.hidden) ?? [];
  const runners = useApi<RunnerInfo[]>('/runners', { interval: false }).data?.filter(r => !r.unavailable) ?? [];
  const add = useSend<{ name: string; repoId: string }>(b => ['/ag-ui', 'POST', b]);
  const [name, setName] = useState('');
  const [repoId, setRepoId] = useState('');
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Put goalkeeper’s agents inside another app: a CopilotKit chat, your own product, an internal tool. It talks to them over AG-UI, and everything it starts also shows here as a
        session. Give each app its own key, and keep that key on the app’s server.
      </p>
      {data?.apps.map(a => <App key={a.id} app={a} canAsk={data.canAsk} repos={repos} runners={runners} />)}
      {repos.length === 0 ? (
        <Empty>Add a repository first: an app’s agents work in one.</Empty>
      ) : (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={async e => {
            e.preventDefault();
            await add.mutateAsync({ name: name.trim(), repoId: repoId || repos[0]!.id });
            setName('');
          }}
        >
          <input className={`${field} w-56`} aria-label="App name" value={name} onChange={e => setName(e.target.value)} placeholder="Name of the app" />
          <select className={`${field} w-auto`} aria-label="Repository" value={repoId || repos[0]!.id} onChange={e => setRepoId(e.target.value)}>
            {repos.map(r => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
          <Button size="sm" type="submit" disabled={!name.trim() || add.isPending}>
            Add app
          </Button>
        </form>
      )}
    </div>
  );
}
