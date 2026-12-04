/** HTTP front for the kernel: one token, loopback only. */
import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { FileReply, HttpError } from '@goalkeeper/sdk/server';
import type { Kernel } from './kernel.ts';

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const isLoopback = (host: string) => /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host);

export function createApp(kernel: Kernel, token: string, publicHost?: string) {
  const app = new Hono();
  app.use(async (c, next) => {
    await next();
    c.header('x-frame-options', 'DENY');
    c.header('referrer-policy', 'no-referrer');
  });
  app.get('/healthz', c => c.json({ ok: true }));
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
      if (path === '/integrations' && method === 'GET') return c.json(kernel.list());
      const toggle = /^\/integrations\/([\w-]+)$/.exec(path);
      if (toggle && method === 'POST') {
        await kernel.setEnabled(toggle[1]!, body?.enabled === true);
        return c.json(kernel.list());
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
