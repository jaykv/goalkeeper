import { HttpError } from '@goalkeeper/sdk/server';
import { git } from '../repos/git.ts';
import { remoteAddress, type RemoteAddress } from './api.ts';

/** Where the clone at `cwd` pushes to, for hosts that are reached by their API rather than a tool. */
export function originOf(cwd: string): RemoteAddress {
  let remote = '';
  try {
    remote = git(cwd, 'remote', 'get-url', 'origin').trim();
  } catch {
    // Said below.
  }
  const address = remoteAddress(remote);
  if (!address || address.path.length < 2) throw new HttpError(409, `This repository's origin (${remote || 'none'}) is not an owner/repository address`);
  return address;
}

/** A host's answer, or an error with what the host said. A `who` such as "Gitea" opens the error. */
export async function callApi<T>(who: string, url: string, init: { method?: string; auth?: string; body?: unknown; timeout?: number } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      method: init.method ?? 'GET',
      headers: {
        accept: 'application/json',
        ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(init.auth ? { authorization: init.auth } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(init.timeout ?? 30_000),
    });
  } catch (error) {
    throw new HttpError(502, `Could not reach ${who} at ${new URL(url).host}: ${error instanceof Error ? error.message : error}`);
  }
  const text = await response.text();
  if (!response.ok) {
    let said = text.slice(0, 300);
    try {
      const json = JSON.parse(text);
      said = json?.error?.message ?? json?.message ?? said;
    } catch {
      // Not JSON: keep the text.
    }
    throw Object.assign(new HttpError(502, `${who} answered ${response.status}: ${said || response.statusText}`), { upstream: response.status });
  }
  return (text ? JSON.parse(text) : undefined) as T;
}

/** The status code a host answered with, when `callApi` failed because of one. */
export const upstreamStatus = (error: unknown) => (error as { upstream?: number })?.upstream;
