import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Session } from '@goalkeeper/sdk';
import { HttpError, requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { SessionsService } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';
import { SecretsService, SecretUseHook, type Secret } from './api.ts';
import { check, parseHostList, scrub, send } from './broker.ts';

const mcp = fileURLToPath(new URL('./mcp.mjs', import.meta.url));
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'];
const MAX_REQUESTS = 50;

const setup: ServerSetup = ctx => {
  const secrets = ctx.use(StoreService).collection<Secret>('secrets', { sealed: true });
  const sessions = ctx.use(SessionsService);
  const visible = (session: Session) => secrets.all().filter(s => !s.projectId || s.projectId === session.projectId);
  // Records from before brokering say neither; they were handed over, and still are.
  const exposed = (s: Secret) => s.expose ?? !s.hosts?.length;
  const brokered = (session: Session) => visible(session).filter(s => s.hosts?.length);

  ctx.provide(SecretsService, { values: () => secrets.all().map(s => ({ name: s.id, value: s.value })) });
  sessions.addEnv(session => Object.fromEntries(visible(session).filter(exposed).map(s => [s.id, s.value])));
  sessions.addContext(session => {
    const usable = brokered(session);
    if (!usable.length) return '';
    return `Credentials you can use but not see, with the \`secret_request\` tool:\n${usable
      .map(s => `- {{secret:${s.id}}} → ${s.hosts!.join(', ')} (${(s.methods ?? ['GET']).join(', ')})`)
      .join('\n')}`;
  });

  async function answer(session: Session, raw: string): Promise<object> {
    const request = JSON.parse(raw);
    const allowed = check(request, brokered(session));
    const use = { session, names: allowed.names, method: allowed.method, url: `${allowed.url.origin}${allowed.url.pathname}` };
    await ctx.hooks.filter(SecretUseHook, use);
    const reply = await send(request, allowed, secrets.all());
    await ctx.hooks.emit(SecretUseHook, { ...use, status: reply.status });
    return { text: reply.text };
  }

  sessions.addTools((session): Record<string, any> => {
    if (!brokered(session).length) return {};
    const dir = join(ctx.dataDir, 'broker', session.id);
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    let served = 0;
    const timer = setInterval(() => {
      for (const name of readdirSync(dir).filter(n => n.endsWith('.req'))) {
        const base = join(dir, name.slice(0, -4));
        const raw = readFileSync(`${base}.req`, 'utf8');
        rmSync(`${base}.req`);
        const work = ++served > MAX_REQUESTS ? Promise.reject(new Error('Too many requests in one turn')) : answer(session, raw);
        void work
          // An error can quote what was sent, so it is cleaned like any reply.
          .catch(error => ({ error: scrub(String(error.cause?.message ?? error.message), secrets.all()) }))
          .then(reply => {
            writeFileSync(`${base}.tmp`, JSON.stringify(reply));
            renameSync(`${base}.tmp`, `${base}.res`);
          })
          // The turn may have ended and taken the folder with it.
          .catch(() => {});
      }
    }, 50);
    return {
      secrets: {
        command: process.execPath,
        args: [mcp, dir],
        async close() {
          clearInterval(timer);
          rmSync(dir, { recursive: true, force: true });
        },
      },
    };
  });

  const shown = ({ value: _, ...rest }: Secret) => ({ ...rest, expose: exposed({ ...rest, value: '' }) });
  ctx.route('GET', '/secrets', () => secrets.all().map(shown));
  ctx.route('POST', '/secrets', ({ body }) => {
    const id = requireString(body, 'name');
    if (!/^[A-Z][A-Z0-9_]*$/.test(id) || /^(PATH|HOME|SHELL|NODE_OPTIONS|LD_|DYLD_|GIT_|GOALKEEPER_)/.test(id)) {
      throw new HttpError(400, 'Use an UPPER_CASE name that does not change how programs run');
    }
    let hosts: string[];
    try {
      hosts = parseHostList(body.hosts);
    } catch (error) {
      throw new HttpError(400, (error as Error).message);
    }
    const expose = body.expose === true;
    if (!hosts.length && !expose) throw new HttpError(400, 'Say which hosts it may be sent to, or choose to hand it to agents');
    const methods = (Array.isArray(body.methods) && body.methods.length ? body.methods : ['GET']).map((m: unknown) => String(m).toUpperCase());
    if (methods.some((m: string) => !METHODS.includes(m))) throw new HttpError(400, `Methods are ${METHODS.join(', ')}`);
    secrets.put({ id, value: requireString(body, 'value'), hosts, methods, expose, projectId: body.projectId || undefined });
  });
  ctx.route('DELETE', '/secrets/:id', ({ params }) => secrets.delete(params.id!));
};
export default setup;
