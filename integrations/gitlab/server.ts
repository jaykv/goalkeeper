import type { ServerSetup } from '@goalkeeper/sdk/server';
import { CodeHostsService } from '../code-hosts/api.ts';
import { authStatus, lastUrl, mustRun } from '../code-hosts/cli.ts';

interface GlabIssue {
  iid: number;
  title: string;
  description?: string | null;
  web_url?: string;
}

const setup: ServerSetup = ctx => {
  const env = () => ({ GITLAB_TOKEN: ctx.env('GITLAB_TOKEN'), GITLAB_HOST: ctx.env('GITLAB_HOST')?.split(/[\s,]+/)[0] });
  // Your own GitLab may be at any address, so it is named rather than guessed, past the usual gitlab.* names.
  const own = (ctx.env('GITLAB_HOST') ?? '')
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(h => h.replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase());
  const unregister = ctx.use(CodeHostsService).register({
    id: 'gitlab',
    name: 'GitLab',
    change: { noun: 'merge request', short: 'MR', ref: '!' },
    serves: host => host === 'gitlab.com' || own.includes(host) || host.startsWith('gitlab.'),
    async status() {
      const found = await authStatus('glab', ['auth', 'status', ...(own[0] ? ['--hostname', own[0]] : [])], env());
      return { cli: 'glab', signIn: 'glab auth login', install: 'https://gitlab.com/gitlab-org/cli#installation', ...found };
    },
    async openChange(cwd, { branch, title, body }) {
      const out = await mustRun('glab', ['mr', 'create', '--source-branch', branch, '--title', title, '--description', body, '--yes'], { cwd, env: env() });
      const url = lastUrl(out);
      if (!url) throw new Error('glab did not say where the merge request is');
      return { url, number: Number(/\/merge_requests\/(\d+)/.exec(url)?.[1]) || undefined };
    },
    async issues(cwd, { label, limit }) {
      const out = await mustRun('glab', ['issue', 'list', '--label', label, '--per-page', String(limit), '--output', 'json'], { cwd, env: env(), timeout: 30_000 });
      return (JSON.parse(out) as GlabIssue[]).map(i => ({ number: i.iid, title: i.title, body: i.description ?? '', url: i.web_url }));
    },
  });
  ctx.onDispose(unregister);
};
export default setup;
