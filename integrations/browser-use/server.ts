import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, readdirSync as list, realpathSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FileReply, HttpError, requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { ReposService } from '../repos/api.ts';
import { SessionsService } from '../sessions/api.ts';
// @ts-expect-error plain JavaScript, so that an agent's tool process needs no TypeScript loader
import { browserEnv, RUNNING } from './proxy.mjs';

const proxy = fileURLToPath(new URL('./proxy.mjs', import.meta.url));
const cli = join(dirname(createRequire(import.meta.url).resolve('agent-browser/package.json')), 'bin', 'agent-browser.js');

const TYPES: Record<string, string> = { png: 'image/png', jpeg: 'image/jpeg', jpg: 'image/jpeg', webm: 'video/webm' };

/** Screenshots and videos only; anything else the browser saved is not served. */
export const typeOf = (name: string) => (/^[\w.@-]+$/.test(name) ? TYPES[name.split('.').at(-1)!.toLowerCase()] : undefined);

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  const root = join(ctx.dataDir, 'recordings');
  const folder = (sessionId: string) => join(root, sessions.get(sessionId).id);

  const repos = ctx.use(ReposService);

  sessions.addTools(session => {
    const out = join(root, session.id);
    mkdirSync(out, { recursive: true });
    writeFileSync(join(out, 'agent-browser.json'), '{}');
    const name = `gk-${session.id}`;
    // The browser may reach what the agent's commands may reach, and the app on this machine.
    const hosts = ['localhost', '127.0.0.1', ...(repos.get(session.repoId).allowedHosts ?? [])].join(',');
    const run = (...args: string[]) =>
      new Promise<void>(done =>
        execFile(process.execPath, [cli, '--config', join(out, 'agent-browser.json'), ...args], { env: browserEnv(out, name, hosts), cwd: out, timeout: 30_000 }, () => done()),
      );
    return {
      browser: {
        command: process.execPath,
        args: [proxy, out, name, hosts],
        needsLocalServer: true,
        async close() {
          if (!existsSync(join(out, RUNNING))) return;
          rmSync(join(out, RUNNING));
          await run('record', 'stop');
          await run('close');
        },
      },
    };
  });

  sessions.addContext(session =>
    session.mode === 'normal'
      ? 'You have a browser (the `browser` tools: open a URL, snapshot to get element refs, act on a ref, screenshot). When a change is visible in a UI, open it and take a screenshot as proof.'
      : '',
    'Browser',
  );

  ctx.route('GET', '/sessions/:id/recordings', ({ params }) => {
    const dir = folder(params.id!);
    let names: string[] = [];
    try {
      names = list(dir).filter(typeOf);
    } catch {
      // No browser has run in this session.
    }
    return names.map(name => ({ name, type: typeOf(name), size: statSync(join(dir, name)).size }));
  });
  ctx.route('GET', '/sessions/:id/recording', ({ params, query }) => {
    const name = requireString(query, 'name');
    const type = typeOf(name);
    if (!type) throw new HttpError(404, 'No such recording');
    try {
      const path = realpathSync(join(folder(params.id!), name));
      if (dirname(path) !== realpathSync(folder(params.id!))) throw new Error('outside');
      return new FileReply(path, type);
    } catch {
      throw new HttpError(404, 'No such recording');
    }
  });
};
export default setup;
