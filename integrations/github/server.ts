import type { ServerSetup } from '@goalkeeper/sdk/server';
import { CodeHostsService, type HostIssue } from '../code-hosts/api.ts';
import { authStatus, lastUrl, mustRun } from '../code-hosts/cli.ts';

const setup: ServerSetup = ctx => {
  const env = () => ({ GH_TOKEN: ctx.env('GH_TOKEN'), GH_HOST: ctx.env('GH_HOST') });
  const enterprise = ctx.env('GH_HOST')?.toLowerCase();
  const unregister = ctx.use(CodeHostsService).register({
    id: 'github',
    name: 'GitHub',
    change: { noun: 'pull request', short: 'PR', ref: '#' },
    serves: host => host === 'github.com' || host === enterprise || host.endsWith('.ghe.com'),
    async status() {
      const found = await authStatus('gh', ['auth', 'status', ...(enterprise ? ['--hostname', enterprise] : [])], env());
      return { cli: 'gh', signIn: 'gh auth login', install: 'https://cli.github.com', ...found };
    },
    async openChange(cwd, { branch, title, body }) {
      const url = lastUrl(await mustRun('gh', ['pr', 'create', '--head', branch, '--title', title, '--body', body], { cwd, env: env() }));
      if (!url) throw new Error('gh did not say where the pull request is');
      return { url, number: Number(/\/pull\/(\d+)/.exec(url)?.[1]) || undefined };
    },
    async issues(cwd, { label, limit }) {
      const out = await mustRun('gh', ['issue', 'list', '--state', 'open', '--label', label, '--limit', String(limit), '--json', 'number,title,body,url'], { cwd, env: env(), timeout: 30_000 });
      return (JSON.parse(out) as HostIssue[]).map(i => ({ number: i.number, title: i.title, body: i.body ?? '', url: i.url }));
    },
  });
  ctx.onDispose(unregister);
};
export default setup;
