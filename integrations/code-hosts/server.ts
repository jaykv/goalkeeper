import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import { git } from '../repos/git.ts';
import { ReposService } from '../repos/api.ts';
import { SessionsService } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';
import { CodeHostsService, OpenChangeHook, remoteHost, type CodeHost, type CodeHosts, type HostStatus, type RepoHost } from './api.ts';

/** A host a person picked for a repository, over what its remote suggests. `none`: keep it local. */
interface Choice {
  id: string;
  host: string;
}

interface Opened {
  id: string;
  host: string;
  url: string;
  number?: number;
  at: number;
}

const STATUS_FOR_MS = 30_000;

const setup: ServerSetup = ctx => {
  const store = ctx.use(StoreService);
  const repos = ctx.use(ReposService);
  const sessions = ctx.use(SessionsService);
  const choices = store.collection<Choice>('code-host-choices');
  const opened = store.collection<Opened>('change-requests');
  const hosts = new Map<string, CodeHost>();
  const statuses = new Map<string, { at: number; status: Promise<HostStatus> }>();
  const opening = new Set<string>();

  const origin = (repoId: string) => {
    const repo = repos.get(repoId);
    if (repo.url) return repo.url;
    try {
      return git(repo.path, 'remote', 'get-url', 'origin').trim() || undefined;
    } catch {
      return undefined;
    }
  };

  const describe = (repoId: string): RepoHost => {
    const remote = remoteHost(origin(repoId) ?? '');
    const chosen = choices.get(repoId)?.host;
    if (chosen) return { repoId, remote, chosen: true, hostId: chosen === 'none' || !hosts.has(chosen) ? undefined : chosen };
    const found = remote ? [...hosts.values()].find(h => h.serves(remote)) : undefined;
    return { repoId, remote, chosen: false, hostId: found?.id };
  };

  const service: CodeHosts = {
    register(host) {
      if (hosts.has(host.id)) throw new Error(`A code host "${host.id}" is already registered`);
      hosts.set(host.id, host);
      return () => {
        hosts.delete(host.id);
        statuses.delete(host.id);
      };
    },
    list: () => [...hosts.values()],
    forRepo: repoId => {
      const id = describe(repoId).hostId;
      return id ? hosts.get(id) : undefined;
    },
    describe,
  };
  ctx.provide(CodeHostsService, service);

  const status = (host: CodeHost, fresh: boolean) => {
    const known = statuses.get(host.id);
    if (known && !fresh && Date.now() - known.at < STATUS_FOR_MS) return known.status;
    const status = host.status().catch(error => ({ cli: '', installed: false, signedIn: false, signIn: '', install: '', detail: String(error.message ?? error) }));
    statuses.set(host.id, { at: Date.now(), status });
    return status;
  };

  const summary = (host: CodeHost) => ({ id: host.id, name: host.name, change: host.change });

  ctx.route('GET', '/code-hosts', async ({ query }) =>
    Promise.all(service.list().map(async host => ({ ...summary(host), status: await status(host, query.fresh === '1') }))),
  );
  ctx.route('GET', '/code-hosts/repos', () => repos.list().map(r => ({ ...describe(r.id), name: r.name })));
  ctx.route('POST', '/code-hosts/repos/:id', ({ params, body }) => {
    const repo = repos.get(params.id!);
    const host = String(body?.host ?? '');
    if (!host) choices.delete(repo.id);
    else if (host !== 'none' && !hosts.has(host)) throw new HttpError(400, `No code host "${host}" is switched on`);
    else choices.put({ id: repo.id, host });
    return describe(repo.id);
  });

  ctx.route('GET', '/sessions/:id/change-request', ({ params }) => {
    const s = sessions.get(params.id!);
    const host = service.forRepo(s.repoId);
    return { host: host ? summary(host) : null, opened: opened.get(s.id) ?? null };
  });

  ctx.route('POST', '/sessions/:id/change-request', async ({ params, body }) => {
    const s = sessions.get(params.id!);
    if (s.status === 'working') throw new HttpError(409, 'Wait for the session to finish');
    const host = service.forRepo(s.repoId);
    if (!host) throw new HttpError(409, 'This repository has no code host. Pick one under Settings → Code hosts.');
    const already = opened.get(s.id);
    if (already) return already;
    if (opening.has(s.id)) throw new HttpError(409, `Already opening the ${host.change.noun}`);
    if (!repos.diff(s.workdir, s.baseSha).trim()) throw new HttpError(409, `There is nothing to open a ${host.change.noun} for`);
    opening.add(s.id);
    try {
      const request = await ctx.hooks.filter(OpenChangeHook, {
        repoId: s.repoId,
        sessionId: s.id,
        host: host.id,
        branch: s.branch,
        title: typeof body?.title === 'string' && body.title.trim() ? body.title.trim() : s.title,
        body: typeof body?.body === 'string' && body.body.trim() ? body.body.trim() : `Opened from goalkeeper session ${s.id}.`,
      });
      const { path } = repos.get(s.repoId);
      // `publish` asks the repo.merge hook first, so principles and mods can still refuse.
      repos.publish(s.repoId, s.workdir, s.branch);
      try {
        git(path, 'push', '--quiet', '--set-upstream', 'origin', `refs/heads/${s.branch}:refs/heads/${s.branch}`);
      } catch (error) {
        throw new HttpError(502, `Could not push ${s.branch}: ${(error as { stderr?: string }).stderr || error}`);
      }
      const made = await host.openChange(path, { branch: s.branch, title: request.title, body: request.body });
      const record = opened.put({ id: s.id, host: host.id, url: made.url, number: made.number, at: Date.now() });
      void ctx.hooks.emit(OpenChangeHook, { repoId: s.repoId, sessionId: s.id, host: host.id, branch: s.branch, url: made.url });
      return record;
    } finally {
      opening.delete(s.id);
    }
  });
  ctx.holdReload(() => (opening.size ? 'Wait for the request to finish opening' : undefined));
};
export default setup;
