/**
 * Credential brokering: the agent writes `{{secret:NAME}}` where a credential goes, and the
 * request is made here, with the value put in only on its way to a host a person allowed.
 */
import type { Secret } from './api.ts';

export interface BrokeredRequest {
  url: string;
  method?: string;
  headers?: Record<string, string>;
  body?: string;
}

const PLACEHOLDER = /\{\{secret:([A-Z][A-Z0-9_]*)\}\}/g;
const MAX_REPLY = 20_000;

/** `API.example.com` and `localhost:4000` as written in a URL; a port only if it is not the usual one. */
export function parseHostList(input: unknown): string[] {
  const list = (Array.isArray(input) ? input : String(input ?? '').split(/[\s,]+/)).map(h => String(h).trim().toLowerCase()).filter(Boolean);
  for (const host of list) {
    if (!/^([a-z0-9-]+\.)*[a-z0-9-]+(:\d{1,5})?$/.test(host)) throw new Error(`"${host}" is not a host name`);
  }
  return list;
}

/** Every secret named must be allowed to go where this is going. */
export function check(request: BrokeredRequest, secrets: Secret[]) {
  const url = new URL(String(request.url));
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) throw new Error('Secrets are only sent over https');
  if (url.username || url.password) throw new Error('Put credentials in headers, not in the URL');
  const method = String(request.method ?? 'GET').toUpperCase();
  const headers = Object.entries(request.headers ?? {}).map(([k, v]) => [k, String(v)] as const);
  if ([url.href, request.body ?? '', ...headers.map(h => h[0])].some(text => decodeURIComponent(text).includes('{{secret:'))) {
    throw new Error('A placeholder may only be in a header value');
  }
  const names = [...new Set(headers.flatMap(([, v]) => [...v.matchAll(PLACEHOLDER)].map(m => m[1]!)))];
  if (!names.length) throw new Error('Name a secret in a header, as {{secret:NAME}}');
  const used = names.map(name => {
    const secret = secrets.find(s => s.id === name);
    if (!secret?.hosts?.length) throw new Error(`There is no brokered secret "${name}"`);
    if (!secret.hosts.includes(url.host)) throw new Error(`${name} may not be sent to ${url.host}`);
    if (!(secret.methods ?? ['GET']).includes(method)) throw new Error(`${name} may not be used with ${method}`);
    return secret;
  });
  return { url, method, headers, names, used };
}

/** Takes every secret's value, plain or lightly encoded, out of what comes back. */
export function scrub(text: string, secrets: Secret[]): string {
  return secrets
    .filter(s => s.value.length >= 4)
    .reduce(
      (out, s) =>
        [s.value, encodeURIComponent(s.value), Buffer.from(s.value).toString('base64')].reduce((done, form) => done.split(form).join(`[${s.id}]`), out),
      text,
    );
}

export async function send(request: BrokeredRequest, { url, method, headers }: ReturnType<typeof check>, secrets: Secret[]) {
  const value = (name: string) => secrets.find(s => s.id === name)!.value;
  const response = await fetch(url, {
    method,
    headers: headers.map(([k, v]) => [k, v.replace(PLACEHOLDER, (_, name) => value(name))] as [string, string]),
    body: ['GET', 'HEAD'].includes(method) ? undefined : request.body,
    // A redirect would carry the credential somewhere nobody allowed.
    redirect: 'manual',
    signal: AbortSignal.timeout(30_000),
  });
  const text = scrub(await response.text(), secrets).slice(0, MAX_REPLY);
  const kept = ['content-type', 'location', 'link', 'retry-after'].flatMap(name => {
    const header = response.headers.get(name);
    return header ? [`${name}: ${scrub(header, secrets)}`] : [];
  });
  return { status: response.status, text: [`HTTP ${response.status}`, ...kept, '', text].join('\n') };
}
