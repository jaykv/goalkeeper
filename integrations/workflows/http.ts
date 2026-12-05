/** An `http` step's call: plain fetch, kept off this machine and its private network unless allowed. */
import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export interface HttpRequest {
  method: string;
  url: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface HttpReply {
  ok: boolean;
  status: number;
  url: string;
  body: string;
}

const LIMIT = 200_000;

/** Loopback, private, link-local (cloud metadata lives there), carrier-grade NAT and unspecified. */
export function privateAddress(ip: string): boolean {
  if (isIP(ip) === 6) {
    const v = ip.toLowerCase();
    if (v.startsWith('::ffff:')) return privateAddress(v.slice(7));
    return v === '::' || v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v);
  }
  const [a, b] = ip.split('.').map(Number) as [number, number];
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

export async function callHttp(request: HttpRequest, { allowPrivate = false, timeoutMs = 30_000 } = {}): Promise<HttpReply> {
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    throw new Error(`"${request.url.slice(0, 200)}" is not a web address`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('Only http:// and https:// addresses');
  if (url.username || url.password) throw new Error('Put credentials in a header, not the address');
  if (!allowPrivate) {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    const addresses = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map(a => a.address);
    if (!addresses.length) throw new Error(`Could not find ${host}`);
    if (addresses.some(privateAddress)) throw new Error(`${host} is on this machine or its private network; Settings → Integrations → Workflows can allow that`);
  }
  const response = await fetch(url, {
    method: request.method,
    headers: request.headers,
    body: request.method === 'GET' || request.method === 'DELETE' ? undefined : request.body,
    // A redirect could lead anywhere, the private network included: the step sees it instead.
    redirect: 'manual',
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  return { ok: response.ok, status: response.status, url: `${url.origin}${url.pathname}`, body: text.length > LIMIT ? `${text.slice(0, LIMIT)}…` : text };
}
