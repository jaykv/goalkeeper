/** HTTP front for the kernel: one token, loopback only. */
import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { FileReply, HttpError, StreamReply } from '@goalkeeper/sdk/server';
import type { Kernel } from './kernel.ts';
import type { Universes } from './universes.ts';

/** One universe's kernel, or whichever is current. */
type Front = Pick<Kernel, 'setEnabled' | 'configure' | 'receive' | 'inboundLimit' | 'handle'> & ({ list: Kernel['list'] } | { catalogue: Universes['catalogue'] });

const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const isLoopback = (host: string) => /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host);

/** Longer than this unread and the reader is gone or stuck; it can come back and catch up. */
const MAX_UNREAD = 8_000_000;
const HEARTBEAT_MS = 15_000;

/** Sends a reply as it is written, and tells its writer when the reader leaves. */
function streamed(reply: StreamReply): Response {
  const encoder = new TextEncoder();
  let finish = () => {};
  const body = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        let over = false;
        let left: (() => void) | undefined;
        let beat: ReturnType<typeof setInterval> | undefined;
        finish = () => {
          if (over) return;
          over = true;
          clearInterval(beat);
          left?.();
          try {
            controller.close();
          } catch {
            // The reader had already gone.
          }
        };
        const send = (text: string) => {
          if (over) return;
          const bytes = encoder.encode(text);
          if ((controller.desiredSize ?? 0) < bytes.length) return finish();
          controller.enqueue(bytes);
        };
        // A comment line now and then keeps a proxy from closing a quiet stream.
        if (reply.type === 'text/event-stream') beat = setInterval(() => send(': still here\n\n'), HEARTBEAT_MS);
        left = reply.open(send, () => finish());
        // It ended while it was being opened.
        if (over) left();
      },
      cancel: () => finish(),
    },
    new ByteLengthQueuingStrategy({ highWaterMark: MAX_UNREAD }),
  );
  return new Response(body, { headers: { 'content-type': reply.type, 'cache-control': 'no-cache', 'x-accel-buffering': 'no' } });
}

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
      const path = new URL(c.req.url).pathname.slice('/in/'.length);
      const limit = kernel.inboundLimit(path);
      if (Number(c.req.header('content-length') ?? 0) > limit) throw new HttpError(413, 'Too large');
      const raw = await c.req.text();
      if (raw.length > limit) throw new HttpError(413, 'Too large');
      const reply = await kernel.receive(path, { method: c.req.method, headers: c.req.header(), raw });
      const status = (reply.status ?? 200) as any;
      if (reply.body instanceof StreamReply) return streamed(reply.body);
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
      if (reply instanceof StreamReply) return streamed(reply);
      return c.json(reply as any);
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      if (status === 500) console.error(error);
      return c.json({ error: error instanceof Error ? error.message : String(error) }, status as any);
    }
  });
  return app;
}
