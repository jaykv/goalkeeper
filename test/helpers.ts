import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { ToolServer } from '../integrations/sessions/api.ts';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { Usage } from '@goalkeeper/sdk';
import type { AgentRunner, RunRequest } from '../integrations/sessions/api.ts';
import { SessionsService } from '../integrations/sessions/api.ts';
import { discoverIntegrations, Kernel, type LoadedIntegration } from '../packages/server/src/kernel.ts';
import { Universes } from '../packages/server/src/universes.ts';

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

/** The real integrations, with a scripted agent in place of the model runners. */
/** Turns on, in a data folder not yet used, every integration a new setup leaves off to stay simple. */
export function extrasOn(data: string, integrations: LoadedIntegration[]) {
  const choices = join(data, 'integration-choices.json');
  if (existsSync(choices)) return;
  mkdirSync(data, { recursive: true, mode: 0o700 });
  writeFileSync(choices, JSON.stringify(Object.fromEntries(integrations.filter(i => i.manifest.extra).map(i => [i.manifest.id, true]))));
}

/**
 * `extras: false` starts with only what a new setup has on; by default every extra is on too, so a test
 * can reach any integration without turning it on first. `remote` keeps the AG-UI runner, which has no
 * agent of its own: it can only reach the address a test gives it.
 */
export async function product(script: (request: RunRequest) => void | Usage | Promise<void | Usage>, { roots = [] as string[], universes = false, data = tmp(), extras = true, remote = false } = {}) {
  const runner: AgentRunner = {
    id: 'scripted',
    label: 'Scripted',
    unavailable: () => undefined,
    run: async request => {
      // A script may say what its turn used, as a real runner reports it.
      const usage = await script(request);
      return usage ? { usage } : {};
    },
  };
  const scripted: LoadedIntegration = {
    manifest: { id: 'zz-scripted', name: 'Scripted', description: 'test', requires: ['sessions'] },
    dir: '',
    hasWeb: false,
    setup: ctx => ctx.use(SessionsService).registerRunner(runner),
  };
  // No real runners: a test, or a flow clicking the default agent, must never start a paid model.
  const integrations = (await discoverIntegrations([join(root, 'integrations'), ...roots])).filter(i => !i.manifest.id.startsWith('runner-') || (remote && i.manifest.id === 'runner-ag-ui'));
  if (extras) extrasOn(data, integrations);
  // With `universes`, the server's real front: several setups to switch between.
  const kernel = universes ? new Universes([...integrations, scripted], data) : new Kernel([...integrations, scripted], data);
  await kernel.start();
  const call = <T = any>(method: string, path: string, body?: unknown) => {
    const url = new URL(path, 'http://x');
    return kernel.handle(method, url.pathname, Object.fromEntries(url.searchParams), body) as Promise<T>;
  };
  return { kernel: kernel as Kernel, call, data };
}

export async function until<T>(read: () => Promise<T | undefined | false>): Promise<T> {
  for (let i = 0; i < 400; i++) {
    const value = await read();
    if (value) return value;
    await new Promise(r => setTimeout(r, 50));
  }
  throw new Error('Timed out');
}

/** Speaks MCP to a tool server the way an agent would. */
export async function useTool(server: ToolServer, name: string, args: object) {
  const child = spawn(server.command, server.args);
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })}\n`);
  const { result } = JSON.parse((await lines.next()).value);
  child.kill();
  return { text: result.content[0].text as string, failed: result.isError as boolean };
}
