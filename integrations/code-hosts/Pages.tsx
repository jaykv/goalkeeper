import type { Session } from '@goalkeeper/sdk';
import { Button, Card, Empty, field, Problem } from '@goalkeeper/sdk/ui';
import { useApi, useSend } from '@goalkeeper/sdk/web';
import { CircleCheck, CircleDashed, CircleAlert, GitPullRequest } from 'lucide-react';
import { Link } from 'react-router';
import type { HostStatus, RepoHost } from './api.ts';
import type { HostInfo } from './web.tsx';




function StatusLine({ host }: { host: HostInfo }) {
  const { status } = host;
  if (!status.installed) {
    return (
      <p className="text-xs text-amber-800 dark:text-amber-400">
        <CircleDashed size={12} className="mr-1 inline align-[-2px]" />
        {status.cli} is not installed on the server. <a className="underline" href={status.install} target="_blank" rel="noreferrer">Get it</a>
      </p>
    );
  }
  if (!status.signedIn && status.via === 'token') {
    return (
      <div className="space-y-1 text-xs text-amber-800 [overflow-wrap:anywhere] dark:text-amber-400">
        <p>
          <CircleAlert size={12} className="mr-1 inline align-[-2px]" />
          No working token. {status.signIn}, under <Link className="underline" to="/settings/integrations">Integrations</Link>.
        </p>
        {status.detail && (
          <details className="text-muted-foreground">
            <summary className="cursor-pointer select-none">What it said</summary>
            <pre className="mt-1 whitespace-pre-wrap break-words font-mono text-[11px]">{status.detail}</pre>
          </details>
        )}
      </div>
    );
  }
  if (!status.signedIn) {
    return (
      <div className="space-y-1 text-xs text-amber-800 [overflow-wrap:anywhere] dark:text-amber-400">
        <p>
          <CircleAlert size={12} className="mr-1 inline align-[-2px]" />
          Not signed in. Run <code className="rounded bg-muted px-1">{status.signIn}</code> on the server, or set a token under{' '}
          <Link className="underline" to="/settings/integrations">Integrations</Link>.
        </p>
        {status.detail && (
          <details className="text-muted-foreground">
            <summary className="cursor-pointer select-none">What it said</summary>
            <pre className="mt-1 whitespace-pre-wrap break-words font-mono text-[11px]">{status.detail}</pre>
          </details>
        )}
      </div>
    );
  }
  return (
    <p className="flex items-center gap-1 text-xs text-green-800 dark:text-green-400">
      <CircleCheck size={12} /> Signed in{status.account ? ` as ${status.account}` : ''} {status.via === 'token' ? 'with a token' : `with ${status.cli}`}
    </p>
  );
}

export function CodeHostsSettings() {
  const hosts = useApi<HostInfo[]>('/code-hosts', { interval: 30_000 });
  const repos = useApi<(RepoHost & { name: string })[]>('/code-hosts/repos', { interval: 10_000 });
  const choose = useSend<{ repoId: string; host: string }>(({ repoId, host }) => [`/code-hosts/repos/${repoId}`, 'POST', { host }]);
  const name = (id?: string) => hosts.data?.find(h => h.id === id)?.name;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Where your repositories live and are reviewed. Each host is its own integration: turn on the ones your team uses under{' '}
        <Link className="underline" to="/settings/integrations">Integrations</Link>, or write one for another.
      </p>
      {hosts.data && !hosts.data.length && <Empty>No code host is switched on. Turn on GitHub, GitLab, Gitea or Bitbucket under Integrations.</Empty>}
      <div className="grid gap-2 sm:grid-cols-2">
        {hosts.data?.map(host => (
          <Card key={host.id} className="min-w-0 space-y-1">
            <p className="text-sm font-medium">{host.name}</p>
            <p className="text-xs text-muted-foreground">
              Opens {host.change.noun}s ({host.change.short} {host.change.ref}12){' '}
              {host.status.via === 'token' ? 'through its API' : <>with <code>{host.status.cli}</code></>}
            </p>
            <StatusLine host={host} />
          </Card>
        ))}
      </div>
      {!!hosts.data?.length && (
        <section className="space-y-2">
          <h2 className="text-sm font-medium">Repositories</h2>
          <Problem error={choose.error} />
          {repos.data && !repos.data.length && <Empty>No repositories yet.</Empty>}
          {!!repos.data?.length && (
          <Card className="divide-y divide-border !p-0">
          {repos.data.map(repo => (
            <div key={repo.repoId} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">{repo.name}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {repo.hostId ? `${name(repo.hostId)}${repo.chosen ? ', chosen by you' : `, from ${repo.remote}`}` : repo.remote ? `${repo.remote}: no host serves it` : 'Only on this machine'}
                </p>
              </div>
              <select
                className={`${field} !w-36 shrink-0 sm:!w-52`}
                aria-label={`Code host for ${repo.name}`}
                value={repo.chosen ? (repo.hostId ?? 'none') : ''}
                onChange={e => choose.mutate({ repoId: repo.repoId, host: e.target.value })}
              >
                <option value="">Work it out</option>
                {hosts.data?.map(h => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
                <option value="none">None, keep it local</option>
              </select>
            </div>
          ))}
          </Card>
          )}
        </section>
      )}
    </div>
  );
}
