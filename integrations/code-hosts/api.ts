import { defineHook } from '@goalkeeper/sdk/hooks';
import { defineService } from '@goalkeeper/sdk/server';

/** Whether the host's command line tool is there and signed in, and how to fix it if not. */
export interface HostStatus {
  /** The command it drives, such as gh or glab, or for a host reached by its API, the setting that holds the token. */
  cli: string;
  /** `token`: no tool to install, the host is reached over HTTP with a saved token. Default `cli`. */
  via?: 'cli' | 'token';
  installed: boolean;
  signedIn: boolean;
  account?: string;
  /** What the tool said, when something is wrong. */
  detail?: string;
  /** What to run on the server to sign in, or for a token host, where to make one. */
  signIn: string;
  /** Where to get the tool. */
  install: string;
}

export interface HostIssue {
  number: number;
  title: string;
  body: string;
  url?: string;
}

export interface ChangeRequest {
  url: string;
  number?: number;
}

/** What the host calls a request to merge a branch, and how it writes one's number. */
export interface ChangeWords {
  /** "pull request", "merge request" */
  noun: string;
  /** "PR", "MR" */
  short: string;
  /** "#", "!" */
  ref: string;
}

/**
 * Somewhere code lives and is reviewed: GitHub, GitLab, or any other an integration registers.
 * Everything that talks to one goes through here, so none of goalkeeper is tied to a particular host.
 */
export interface CodeHost {
  /** The id of the integration that registers it. */
  id: string;
  name: string;
  change: ChangeWords;
  /** Whether a remote on this host name belongs to it, such as github.com or gitlab.example.com. */
  serves(hostname: string): boolean;
  status(): Promise<HostStatus>;
  /** Opens a request to merge `branch`, already pushed to origin, into the default branch. */
  openChange(cwd: string, request: { branch: string; title: string; body: string }): Promise<ChangeRequest>;
  /** Open issues with the label. */
  issues(cwd: string, query: { label: string; limit: number }): Promise<HostIssue[]>;
}

export interface RepoHost {
  repoId: string;
  /** The host's id, or undefined when nothing serves the repository. */
  hostId?: string;
  /** Set by a person, rather than worked out from the remote. */
  chosen: boolean;
  /** The host name of origin, if there is one. */
  remote?: string;
}

export interface CodeHosts {
  /** Returns the call that takes it away again; pass it to `ctx.onDispose`. */
  register(host: CodeHost): () => void;
  list(): CodeHost[];
  /** The host a repository's work goes to, or undefined for one that lives only on this machine. */
  forRepo(repoId: string): CodeHost | undefined;
  describe(repoId: string): RepoHost;
}

/**
 * A request to merge is about to be opened. `before` may rewrite the title and body (to add a
 * checklist, a link to the provenance record) or throw to refuse; `after` hears its address.
 */
export const OpenChangeHook = defineHook<
  { repoId: string; sessionId: string; host: string; branch: string; title: string; body: string },
  { repoId: string; sessionId: string; host: string; branch: string; url: string }
>('change.open');

export const CodeHostsService = defineService<CodeHosts>('code-hosts');

/** The host name in an https, ssh or scp-style git address. */
export function remoteHost(remote: string): string | undefined {
  const url = /^[a-z+]+:\/\/(?:[^@/]+@)?([^/:]+)/i.exec(remote) ?? /^(?:[^@/]+@)?([^/:]+):/.exec(remote);
  return url?.[1]?.toLowerCase();
}

/** Where a git address lives: its host name, the web address of that host, and the path after it. */
export interface RemoteAddress {
  host: string;
  /** Such as https://gitea.example.com, or http://host:3000 for a plain http remote. */
  web: string;
  /** The path segments, without .git: ["owner", "repo"], or more where the host sits under a path. */
  path: string[];
}

export function remoteAddress(remote: string): RemoteAddress | undefined {
  const scp = /^(?:[^@/]+@)?([^/:]+):(?!\/\/)(.+)$/.exec(remote);
  let host: string, web: string, rest: string;
  if (/^[a-z+]+:\/\//i.test(remote)) {
    let url: URL;
    try {
      url = new URL(remote);
    } catch {
      return undefined;
    }
    if (!url.hostname) return undefined;
    host = url.hostname.toLowerCase();
    web = /^https?:$/.test(url.protocol) ? `${url.protocol}//${url.host.toLowerCase()}` : `https://${host}`;
    rest = url.pathname;
  } else if (scp) {
    host = scp[1]!.toLowerCase();
    web = `https://${host}`;
    rest = scp[2]!;
  } else return undefined;
  const path = rest.replace(/\.git\/?$/, '').split('/').filter(Boolean).map(decodeURIComponent);
  return { host, web, path };
}

// For code host integrations. Server-only: a web page that imports this file uses its types and hooks.
export { callApi, originOf, upstreamStatus } from './http.ts';
export { authStatus, lastUrl, mustRun, runCli, type CliResult } from './cli.ts';
