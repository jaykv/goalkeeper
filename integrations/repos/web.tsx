import { AskFirst, Button, Card, field, Labeled, Menu, Problem } from '@goalkeeper/sdk/ui';
import { defineWebIntegration, useApi, useSend } from '@goalkeeper/sdk/web';
import { useState } from 'react';
import type { Repo } from './api.ts';
import { setCurrentRepo, useCurrentRepo } from './current.ts';

function Repositories() {
  const repos = useApi<Repo[]>('/repos');
  const [path, setPath] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const [setupCommand, setSetupCommand] = useState('');
  const [allowedHosts, setAllowedHosts] = useState('');
  const add = useSend<void>(() => ['/repos', 'POST', { ...(/^(https|ssh):|^git@/.test(path) ? { url: path } : { path }), previewUrl, setupCommand, allowedHosts }]);
  const remove = useSend<string>(id => [`/repos/${id}`, 'DELETE']);
  // What works in each repository, so removing one says what it leaves without a place to work.
  const bots = useApi<{ name: string; repoId: string }[]>('/bots', { interval: false }).data ?? [];
  const flows = useApi<{ name: string; repoId: string }[]>('/workflows', { interval: false }).data ?? [];
  const users = (id: string) => [...bots, ...flows].filter(x => x.repoId === id).map(x => x.name);
  return (
    <div className="space-y-3">
      {!!repos.data?.length && (
      <Card className="divide-y divide-border !p-0">
      {repos.data.map(repo => (
        <div key={repo.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">{repo.name}</p>
            <p className="truncate font-mono text-xs text-muted-foreground">{repo.url ?? repo.path}</p>
            {users(repo.id).length > 0 && <p className="truncate text-xs text-muted-foreground">Used by {users(repo.id).join(', ')}</p>}
          </div>
          <AskFirst
            variant="ghost"
            size="sm"
            ask={
              users(repo.id).length
                ? `${users(repo.id).join(', ')} work${users(repo.id).length === 1 ? 's' : ''} here and would have nowhere to run. Remove it?`
                : `Remove ${repo.name}? The files on disk stay.`
            }
            yes="Remove"
            onYes={() => remove.mutate(repo.id)}
          >
            Remove
          </AskFirst>
        </div>
      ))}
      </Card>
      )}
      <h3 className="pt-2 text-sm font-medium">Add a repository</h3>
      <Card className="space-y-2">
        <Labeled label="A git address to clone, or the path of a repository on this machine">
          <input className={field} value={path} onChange={e => setPath(e.target.value)} placeholder="https://github.com/you/app.git, git@gitlab.com:you/app.git or /Users/you/code/app" />
        </Labeled>
        <Labeled label="Preview URL, if the app serves one (optional)">
          <input className={field} value={previewUrl} onChange={e => setPreviewUrl(e.target.value)} placeholder="http://localhost:3000" />
        </Labeled>
        <Labeled label="Setup command, run in each fresh copy before the agent starts (optional)">
          <input className={field} value={setupCommand} onChange={e => setSetupCommand(e.target.value)} placeholder="npm ci" />
        </Labeled>
        <Labeled label="Hosts agents may reach (optional; none by default)">
          <input className={field} value={allowedHosts} onChange={e => setAllowedHosts(e.target.value)} placeholder="registry.npmjs.org" />
        </Labeled>
        <Problem error={add.error} />
        <Button variant="primary" size="sm" disabled={!path.trim()} onClick={() => add.mutate(undefined, { onSuccess: () => setPath('') })}>
          Add repository
        </Button>
      </Card>
    </div>
  );
}

/** The switcher at the foot of the list, where Devin keeps the organisation. */
function Switcher() {
  const repos = useApi<Repo[]>('/repos');
  const current = useCurrentRepo();
  if (!repos.data?.length) return null;
  const chosen = repos.data.some(r => r.id === current) ? current : repos.data[0]!.id;
  return (
    <div className="sticky -bottom-2 -mb-2 mt-auto bg-background pb-2 pt-2">
      <Menu
        aria-label="Current repository"
        place="above"
        align="start"
        className="w-full justify-between rounded-lg border border-border px-2.5 py-1.5 text-sm hover:bg-muted/60"
        label={
          <span className="flex min-w-0 items-center gap-2">
            <span className="text-xs text-muted-foreground">Working in</span>
            <span className="truncate">{repos.data.find(r => r.id === chosen)?.name}</span>
          </span>
        }
        items={repos.data.map(r => ({ id: r.id, label: r.name, active: r.id === chosen }))}
        pick={setCurrentRepo}
      />
    </div>
  );
}

export default defineWebIntegration({ panel: [{ id: 'repo-switcher', order: 90, Component: Switcher }], settings: [{ id: 'repos', label: 'Repositories', group: 'Code', order: 1, Component: Repositories }] });
