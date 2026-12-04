import { HttpError } from '@goalkeeper/sdk/server';

/** Host names only, one wildcard label at most: no schemes, ports, paths or "everything". */
export function parseHosts(input: unknown): string[] {
  const hosts = String(input ?? '')
    .split(/[\s,]+/)
    .filter(Boolean)
    .map(h => h.toLowerCase());
  const bad = hosts.find(h => !/^(\*\.)?([a-z0-9-]+\.)+[a-z]{2,}$/.test(h));
  if (bad) throw new HttpError(400, `"${bad}" is not a host name such as registry.npmjs.org or *.example.com`);
  return hosts;
}

/** An https or ssh git address; returns the repository's name. Nothing that could run a command. */
export function parseRemote(url: string): string {
  const match = /^(https:\/\/[\w.-]+(:\d+)?|ssh:\/\/[\w.-]+@[\w.-]+(:\d+)?|git@[\w.-]+:)\/?[\w.~\/-]+$/.exec(url);
  const name = url.replace(/\/$/, '').split(/[/:]/).at(-1)!.replace(/\.git$/, '');
  if (!match || !/^[\w.-]+$/.test(name)) throw new HttpError(400, 'Use an https:// or git@host: repository address, without a password in it');
  return name;
}
