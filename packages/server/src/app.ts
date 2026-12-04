/** HTTP front for the kernel: one token, loopback only. */
import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { FileReply, HttpError } from '@goalkeeper/sdk/server';
import type { Kernel } from './kernel.ts';
import type { Universes } from './universes.ts';

/** One universe's kernel, or whichever is current. */
type Front = Pick<Kernel, 'setEnabled' | 'configure' | 'receive' | 'handle'> & ({ list: Kernel['list'] } | { catalogue: Universes['catalogue'] });

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const isLoopback = (host: string) => /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host);

export function createApp(kernel: Front, token: string, publicHost?: string) {
  const integrations = async () => ('catalogue' in kernel ? kernel.catalogue() : kernel.list());
  const app = new Hono();
  app.use(async (c, next) => {
    await next();
    c.header('x-frame-options', 'DENY');
    c.header('referrer-policy', 'no-referrer');
  });
  app.get('/healthz', c => c.json({ ok: true }));
  /** Calls from other programs. No token here: each handler checks its own. */
  app.all('/in/*', async c => {
    const host = c.req.header('host') ?? new URL(c.req.url).host;
    if (!isLoopback(host) && host !== publicHost) return c.json({ error: 'forbidden' }, 403);
    try {
      if (Number(c.req.header('content-length') ?? 0) > 1_000_000) throw new HttpError(413, 'Too large');
      const raw = await c.req.text();
      if (raw.length > 1_000_000) throw new HttpError(413, 'Too large');
      const reply = await kernel.receive(new URL(c.req.url).pathname.slice('/in/'.length), { method: c.req.method, headers: c.req.header(), raw });
      const status = (reply.status ?? 200) as any;
      return reply.body === undefined ? c.body(null, status) : c.json(reply.body as any, status);
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) console.error(error);
      return c.json({ error: status === 500 ? 'failed' : (error as Error).message }, status as any);
    }
  });
  app.use('/api/*', async (c, next) => {
    // A page on another site can reach this server; the Host check stops DNS rebinding and the
    // token stops everything else, agents running on this machine included.
    const host = c.req.header('host') ?? new URL(c.req.url).host;
    if (!isLoopback(host) && host !== publicHost) return c.json({ error: 'forbidden' }, 403);
    if (!same(c.req.header('x-goalkeeper-token') ?? '', token)) return c.json({ error: 'unauthorized' }, 401);
    await next();
  });
  app.all('/api/*', async c => {
    const url = new URL(c.req.url);
    const path = url.pathname.slice('/api'.length);
    const method = c.req.method;
    try {
      const body = method === 'POST' ? await c.req.json().catch(() => ({})) : undefined;
      if (path === '/integrations' && method === 'GET') return c.json(await integrations());
      const toggle = /^\/integrations\/([\w-]+)$/.exec(path);
      if (toggle && method === 'POST') {
        await kernel.setEnabled(toggle[1]!, body?.enabled === true);
        return c.json(await integrations());
      }
      const configure = /^\/integrations\/([\w-]+)\/settings$/.exec(path);
      if (configure && method === 'POST') {
        await kernel.configure(configure[1]!, body?.values ?? {});
        return c.json(await integrations());
      }
      const reply = await kernel.handle(method, path, Object.fromEntries(url.searchParams), body);
      if (reply instanceof FileReply) {
        return c.body(readFileSync(reply.path), 200, { 'content-type': reply.type, 'x-content-type-options': 'nosniff' });
      }
      return c.json(reply as any);
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) console.error(error);
      return c.json({ error: error instanceof Error ? error.message : String(error) }, status as any);
    }
  });
  return app;
}
