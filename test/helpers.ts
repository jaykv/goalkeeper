import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AgentRunner, RunRequest } from '../plugins/sessions/api.ts';
import { SessionsService } from '../plugins/sessions/api.ts';
import { discoverPlugins, Kernel, type LoadedPlugin } from '../packages/server/src/kernel.ts';

export const root = resolve(import.meta.dirname, '..');
export const tmp = () => mkdtempSync(join(tmpdir(), 'gk-'));

export const sh = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' });

export function gitRepo(): string {
  const dir = tmp();
  sh(dir, 'init', '-q', '-b', 'main');
  sh(dir, 'config', 'user.name', 'Test');
  sh(dir, 'config', 'user.email', 'test@example.invalid');
  writeFileSync(join(dir, 'score'), '1\n');
  sh(dir, 'add', '-A');
  sh(dir, 'commit', '-qm', 'start');
  return dir;
}

/** The real plugins, with a scripted agent in place of a model. */
export async function product(script: (request: RunRequest) => void | Promise<void>) {
  const runner: AgentRunner = {
    id: 'scripted',
    label: 'Scripted',
    unavailable: () => undefined,
    run: async request => {
      await script(request);
      return {};
    },
  };
  const scripted: LoadedPlugin = {
    manifest: { id: 'zz-scripted', name: 'Scripted', description: 'test', requires: ['sessions'] },
    dir: '',
    hasWeb: false,
    setup: ctx => ctx.use(SessionsService).registerRunner(runner),
  };
  const plugins = await discoverPlugins([join(root, 'plugins')]);
  const data = tmp();
  const kernel = new Kernel([...plugins, scripted], data);
  await kernel.start();
  const call = <T = any>(method: string, path: string, body?: unknown) => {
    const url = new URL(path, 'http://x');
    return kernel.handle(method, url.pathname, Object.fromEntries(url.searchParams), body) as Promise<T>;
  };
  return { kernel, call, data };
}

export async function until<T>(read: () => Promise<T | undefined | false>): Promise<T> {
  for (let i = 0; i < 400; i++) {
    const value = await read();
    if (value) return value;
    await new Promise(r => setTimeout(r, 50));
  }
  throw new Error('Timed out');
}
