import { cpSync, mkdirSync, mkdtempSync, renameSync, rmSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Session } from '@goalkeeper/sdk';
import { HttpError, requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { git } from '../repos/api.ts';
import { SessionsService, type ToolServer } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';
import { loadPlugin, type Plugin } from './load.ts';

const launch = fileURLToPath(new URL('./launch.mjs', import.meta.url));

interface Installed {
  /** The plugin's name. */
  id: string;
  source: string;
  enabled: boolean;
  projectId?: string;
}

const safeName = (text: string) => text.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 40);

const setup: ServerSetup = ctx => {
  const installed = ctx.use(StoreService).collection<Installed>('plugins');
  const sessions = ctx.use(SessionsService);
  const home = join(ctx.dataDir, 'plugins');
  const dataOf = (name: string) => {
    const path = join(ctx.dataDir, 'plugin-data', name);
    mkdirSync(path, { recursive: true });
    return path;
  };
  mkdirSync(home, { recursive: true });

  const get = (id: string) => {
    const record = installed.get(id);
    if (!record) throw new HttpError(404, 'No such plugin');
    return record;
  };
  function read(record: Installed): Plugin | { problems: string[]; skills: []; servers: []; description?: string; version?: string } {
    try {
      return loadPlugin(join(home, record.id), dataOf);
    } catch (error) {
      return { problems: [(error as Error).message], skills: [], servers: [] };
    }
  }
  const active = (session: Session) =>
    installed
      .all()
      .filter(r => r.enabled && (!r.projectId || r.projectId === session.projectId))
      .map(r => ({ record: r, plugin: read(r) }));

  /** Copies it in. It arrives switched off: you see what it would run before it can. */
  function install(source: string, projectId?: string): Installed {
    const staging = mkdtempSync(join(home, '.new-'));
    try {
      const copy = join(staging, 'plugin');
      if (/^https:\/\/[\w.-]+(:\d+)?\/[\w.~\/-]+$/.test(source)) {
        git(staging, '-c', 'protocol.ext.allow=never', 'clone', '--quiet', '--depth', '1', '--', source, 'plugin');
      } else if (isAbsolute(source)) {
        // Links are copied as written, so that one pointing outside is seen and refused.
        cpSync(source, copy, { recursive: true, verbatimSymlinks: true, filter: path => !/(^|\/)\.git(\/|$)/.test(path.slice(source.length)) });
      } else throw new Error('Give an https git address, or a folder’s full path');
      const { name } = loadPlugin(copy, dataOf);
      rmSync(join(home, name), { recursive: true, force: true });
      renameSync(copy, join(home, name));
      return installed.put({ id: name, source, enabled: false, projectId });
    } catch (error) {
      const message = (error as { stderr?: string }).stderr || (error as Error).message;
      throw new HttpError(400, `Not installed: ${message}`);
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  }

  sessions.addContext(session => {
    const skills = active(session).flatMap(({ plugin }) => plugin.skills);
    if (!skills.length) return '';
    return `# Skills\nWhen one fits the task, read its file first and follow it. Paths inside it are relative to its folder.\n${skills
      .map(s => `- ${s.name}: ${s.description} (${s.path})`)
      .join('\n')}`;
  }, 'Agent plugin skills');
  // "/name do this" points the agent at that skill.
  sessions.addCommands(({ session }) =>
    !session
      ? []
      : active(session).flatMap(({ record, plugin }) =>
          plugin.skills.map(s => ({ name: s.name, description: s.description, from: `Plugin: ${record.id}`, expand: (rest: string) => `Read ${s.path} and follow it.\n\n${rest}`.trim() })),
        ),
  );
  sessions.addTools(session =>
    Object.fromEntries(
      active(session).flatMap(({ record, plugin }) =>
        plugin.servers.map((server): [string, ToolServer] => [
          `${safeName(record.id)}_${safeName(server.name)}`,
          server.type === 'stdio'
            ? { command: process.execPath, args: [launch, server.cwd, server.command, ...server.args], env: server.env, outside: true }
            : { command: '', args: [], url: server.url, headers: server.headers, outside: true },
        ]),
      ),
    ),
  );

  ctx.route('GET', '/plugins', () =>
    installed.all().map(record => {
      const plugin = read(record);
      return {
        ...record,
        description: plugin.description,
        version: plugin.version,
        skills: plugin.skills.map(s => ({ name: s.name, description: s.description })),
        servers: plugin.servers.map(s => ({ name: s.name, runs: s.type === 'stdio' ? [s.command, ...s.args].join(' ') : s.url })),
        problems: plugin.problems,
      };
    }),
  );
  ctx.route('POST', '/plugins', ({ body }) => install(requireString(body, 'source').trim(), body.projectId || undefined));
  ctx.route('POST', '/plugins/:id', ({ params, body }) => installed.put({ ...get(params.id!), enabled: body.enabled === true }));
  ctx.route('DELETE', '/plugins/:id', ({ params }) => {
    const { id } = get(params.id!);
    rmSync(join(home, id), { recursive: true, force: true });
    rmSync(join(ctx.dataDir, 'plugin-data', id), { recursive: true, force: true });
    installed.delete(id);
  });
};
export default setup;
