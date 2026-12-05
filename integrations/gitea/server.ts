import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import { CodeHostsService } from '../code-hosts/api.ts';
import { callApi, originOf, upstreamStatus } from '../code-hosts/http.ts';

interface GiteaIssue {
  number: number;
  title: string;
  body?: string | null;
  html_url?: string;
}

/** Hosts that are Gitea or Forgejo whoever runs goalkeeper. */
const KNOWN = ['codeberg.org', 'gitea.com'];

const setup: ServerSetup = ctx => {
  // A server may sit under a path (https://example.com/gitea), so each named one keeps its full address.
  const own = new Map<string, string>();
  for (const entry of (ctx.env('GITEA_HOST') ?? '').split(/[\s,]+/).filter(Boolean)) {
    const url = new URL(/^https?:\/\//i.test(entry) ? entry : `https://${entry}`);
    own.set(url.hostname.toLowerCase(), `${url.origin}${url.pathname.replace(/\/+$/, '')}`);
  }
  const auth = () => {
    const token = ctx.env('GITEA_TOKEN');
    return token ? `token ${token}` : undefined;
  };
  const mustAuth = () => auth() ?? (() => { throw new HttpError(409, 'Gitea needs a token: save GITEA_TOKEN under Settings → Integrations'); })();

  /**
   * The token belongs to one server, so it goes only to the servers named in GITEA_HOST, or to
   * Codeberg when none is. A repository's origin is anyone's to write: one at gitea.example.net
   * must not be handed a token made for another server.
   */
  const trusted = (host: string) => (own.size ? own.has(host) : host === KNOWN[0]);

  /** The API root and owner/repo of the clone at `cwd`, and the token if it may go there. */
  const where = (cwd: string) => {
    const origin = originOf(cwd);
    // An address nobody named is spoken to over HTTPS, whatever the remote says.
    const web = own.get(origin.host) ?? origin.web.replace(/^http:\/\//, 'https://');
    const [owner, repo] = origin.path.slice(-2).map(encodeURIComponent);
    return { api: `${web}/api/v1`, repo: `${owner}/${repo}`, host: origin.host, auth: trusted(origin.host) ? auth() : undefined };
  };

  const unregister = ctx.use(CodeHostsService).register({
    id: 'gitea',
    name: 'Gitea',
    change: { noun: 'pull request', short: 'PR', ref: '#' },
    serves: host => KNOWN.includes(host) || own.has(host) || host.startsWith('gitea.') || host.startsWith('forgejo.'),
    async status() {
      const web = [...own.values()][0] ?? `https://${KNOWN[0]}`;
      const base = { cli: 'GITEA_TOKEN', via: 'token' as const, installed: true, signIn: `Make a token at ${web}/user/settings/applications and save it as GITEA_TOKEN`, install: '' };
      const token = auth();
      if (!token) return { ...base, signedIn: false };
      try {
        const me = await callApi<{ login?: string }>('Gitea', `${web}/api/v1/user`, { auth: token, timeout: 10_000 });
        return { ...base, signedIn: true, account: me.login };
      } catch (error) {
        return { ...base, signedIn: false, detail: error instanceof Error ? error.message : String(error) };
      }
    },
    async openChange(cwd, { branch, title, body }) {
      const { api, repo, host, auth: authorization } = where(cwd);
      mustAuth();
      if (!authorization) throw new HttpError(409, `Your Gitea token is not sent to ${host}: add ${host} to GITEA_HOST under Settings → Integrations if the token is for that server`);
      const info = await callApi<{ default_branch?: string }>('Gitea', `${api}/repos/${repo}`, { auth: authorization });
      try {
        const made = await callApi<{ number: number; html_url: string }>('Gitea', `${api}/repos/${repo}/pulls`, {
          method: 'POST',
          auth: authorization,
          body: { head: branch, base: info.default_branch || 'main', title, body },
        });
        return { url: made.html_url, number: made.number };
      } catch (error) {
        // Gitea answers 409 when one is already open for the branch; point at it rather than fail.
        if (upstreamStatus(error) !== 409) throw error;
        const open = await callApi<{ number: number; html_url: string; head?: { ref?: string } }[]>('Gitea', `${api}/repos/${repo}/pulls?state=open&limit=50`, { auth: authorization });
        const same = open.find(p => p.head?.ref === branch);
        if (!same) throw error;
        return { url: same.html_url, number: same.number };
      }
    },
    async issues(cwd, { label, limit }) {
      const { api, repo, auth: authorization } = where(cwd);
      const query = new URLSearchParams({ state: 'open', type: 'issues', labels: label, limit: String(limit) });
      const found = await callApi<GiteaIssue[]>('Gitea', `${api}/repos/${repo}/issues?${query}`, { auth: authorization });
      return found.map(i => ({ number: i.number, title: i.title, body: i.body ?? '', url: i.html_url }));
    },
  });
  ctx.onDispose(unregister);
};
export default setup;
