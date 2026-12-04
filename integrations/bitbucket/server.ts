import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import { CodeHostsService } from '../code-hosts/api.ts';
import { callApi, originOf, upstreamStatus } from '../code-hosts/http.ts';

interface BitbucketIssue {
  id: number;
  title: string;
  content?: { raw?: string | null };
  links?: { html?: { href?: string } };
}

const setup: ServerSetup = ctx => {
  const api = () => (ctx.env('BITBUCKET_API') ?? 'https://api.bitbucket.org/2.0').replace(/\/+$/, '');
  /** A personal API token goes with its account's email; an access token stands alone. */
  const auth = () => {
    const token = ctx.env('BITBUCKET_TOKEN');
    if (!token) return undefined;
    const email = ctx.env('BITBUCKET_EMAIL');
    return email ? `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}` : `Bearer ${token}`;
  };
  const mustAuth = () => auth() ?? (() => { throw new HttpError(409, 'Bitbucket needs a token: save BITBUCKET_TOKEN under Settings → Integrations'); })();
  const where = (cwd: string) => {
    const [workspace, slug] = originOf(cwd).path.slice(-2).map(encodeURIComponent);
    return `${api()}/repositories/${workspace}/${slug}`;
  };

  const unregister = ctx.use(CodeHostsService).register({
    id: 'bitbucket',
    name: 'Bitbucket',
    change: { noun: 'pull request', short: 'PR', ref: '#' },
    serves: host => host === 'bitbucket.org',
    async status() {
      const base = {
        cli: 'BITBUCKET_TOKEN',
        via: 'token' as const,
        installed: true,
        signIn: 'Make an API token with Bitbucket scopes at id.atlassian.com → Security, then save it as BITBUCKET_TOKEN with BITBUCKET_EMAIL',
        install: '',
      };
      const authorization = auth();
      if (!authorization) return { ...base, signedIn: false };
      try {
        const me = await callApi<{ username?: string; display_name?: string }>('Bitbucket', `${api()}/user`, { auth: authorization, timeout: 10_000 });
        return { ...base, signedIn: true, account: me.username ?? me.display_name };
      } catch (error) {
        // An access token belongs to a repository or workspace, not a person, so /user is not for it to read.
        if (authorization.startsWith('Bearer')) return { ...base, signedIn: true, account: 'an access token' };
        return { ...base, signedIn: false, detail: error instanceof Error ? error.message : String(error) };
      }
    },
    async openChange(cwd, { branch, title, body }) {
      // With no destination, Bitbucket aims at the repository's main branch.
      const made = await callApi<{ id: number; links?: { html?: { href?: string } } }>('Bitbucket', `${where(cwd)}/pullrequests`, {
        method: 'POST',
        auth: mustAuth(),
        body: { title, description: body, source: { branch: { name: branch } } },
      });
      const url = made.links?.html?.href;
      if (!url) throw new Error('Bitbucket did not say where the pull request is');
      return { url, number: made.id };
    },
    async issues(cwd, { label, limit }) {
      // Bitbucket issues have no labels; a component plays the part, so the trigger's label names one.
      const q = `(state="new" OR state="open") AND component.name="${label.replace(/["\\]/g, '\\$&')}"`;
      const query = new URLSearchParams({ q, pagelen: String(Math.min(limit, 50)), sort: '-created_on' });
      const found = await callApi<{ values?: BitbucketIssue[] }>('Bitbucket', `${where(cwd)}/issues?${query}`, { auth: auth() }).catch(error => {
        if (upstreamStatus(error) === 404) throw new HttpError(409, 'This Bitbucket repository has no issue tracker switched on');
        throw error;
      });
      return (found.values ?? []).map(i => ({ number: i.id, title: i.title, body: i.content?.raw ?? '', url: i.links?.html?.href }));
    },
  });
  ctx.onDispose(unregister);
};
export default setup;
