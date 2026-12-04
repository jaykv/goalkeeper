/** Loads plugins and wires them together. It has no product features of its own. */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  HttpError,
  type PluginContext,
  type PluginManifest,
  type RouteHandler,
  type ServerSetup,
  type ServiceKey,
} from '@goalkeeper/sdk/server';

export interface LoadedPlugin {
  manifest: PluginManifest;
  dir: string;
  setup?: ServerSetup;
  hasWeb: boolean;
}

export async function discoverPlugins(roots: string[]): Promise<LoadedPlugin[]> {
  const found: LoadedPlugin[] = [];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      const dir = join(root, entry.name);
      const manifestPath = join(dir, 'plugin.json');
      if (!entry.isDirectory() || !existsSync(manifestPath)) continue;
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as PluginManifest;
      if (found.some(p => p.manifest.id === manifest.id)) throw new Error(`Two plugins are named "${manifest.id}"`);
      const server = join(dir, 'server.ts');
      found.push({
        manifest,
        dir,
        setup: existsSync(server) ? (await import(pathToFileURL(server).href)).default : undefined,
        hasWeb: existsSync(join(dir, 'web.tsx')),
      });
    }
  }
  return found;
}

/** Dependencies first. Throws on a missing plugin or a cycle. */
export function loadOrder(plugins: LoadedPlugin[]): LoadedPlugin[] {
  const byId = new Map(plugins.map(p => [p.manifest.id, p]));
  const done = new Set<string>();
  const order: LoadedPlugin[] = [];
  const visit = (id: string, path: string[]) => {
    if (done.has(id)) return;
    if (path.includes(id)) throw new Error(`Plugins depend on each other in a circle: ${[...path, id].join(' → ')}`);
    const plugin = byId.get(id);
    if (!plugin) throw new Error(`Plugin "${path.at(-1)}" requires "${id}", which is not installed`);
    for (const dependency of plugin.manifest.requires ?? []) visit(dependency, [...path, id]);
    done.add(id);
    order.push(plugin);
  };
  for (const id of [...byId.keys()].sort()) visit(id, []);
  return order;
}

interface Route {
  method: string;
  pattern: string[];
  handler: RouteHandler;
}

export class Kernel {
  private routes: Route[] = [];
  private services = new Map<string, unknown>();
  private disposers: (() => void | Promise<void>)[] = [];
  private active = new Set<string>();
  private holds: (() => string | undefined)[] = [];
  private readonly statePath: string;

  constructor(
    private readonly plugins: LoadedPlugin[],
    private readonly dataDir: string,
  ) {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.statePath = join(dataDir, 'disabled-plugins.json');
  }

  private disabled(): Set<string> {
    return new Set(existsSync(this.statePath) ? JSON.parse(readFileSync(this.statePath, 'utf8')) : []);
  }

  async start(): Promise<void> {
    const disabled = this.disabled();
    for (const plugin of loadOrder(this.plugins)) {
      const { id, requires = [] } = plugin.manifest;
      if (disabled.has(id) || requires.some(dependency => !this.active.has(dependency))) continue;
      await plugin.setup?.(this.context(plugin));
      this.active.add(id);
    }
  }

  async stop(): Promise<void> {
    for (const dispose of this.disposers.reverse()) await dispose();
    this.disposers = [];
    this.routes = [];
    this.services.clear();
    this.holds = [];
    this.active.clear();
  }

  list() {
    const disabled = this.disabled();
    return this.plugins.map(({ manifest, hasWeb, setup }) => ({
      ...manifest,
      requires: manifest.requires ?? [],
      essential: manifest.essential ?? false,
      enabled: !disabled.has(manifest.id),
      active: this.active.has(manifest.id),
      hasWeb,
      hasServer: !!setup,
    }));
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    const plugin = this.plugins.find(p => p.manifest.id === id);
    if (!plugin) throw new HttpError(404, `No plugin "${id}"`);
    if (!enabled && plugin.manifest.essential) throw new HttpError(409, `"${id}" is essential and stays on`);
    const disabled = this.disabled();
    if (enabled) disabled.delete(id);
    else disabled.add(id);
    // Anything essential that would stop with it makes the change impossible.
    const stopped = this.dependentsOf(id);
    const blocked = !enabled && this.plugins.find(p => p.manifest.essential && stopped.has(p.manifest.id));
    if (blocked) throw new HttpError(409, `"${blocked.manifest.id}" needs "${id}"`);
    const held = this.holds.map(reason => reason()).find(Boolean);
    if (held) throw new HttpError(409, held);
    await this.stop();
    writeFileSync(this.statePath, JSON.stringify([...disabled]));
    await this.start();
  }

  private dependentsOf(id: string): Set<string> {
    const result = new Set<string>();
    for (const plugin of loadOrder(this.plugins)) {
      if ((plugin.manifest.requires ?? []).some(r => r === id || result.has(r))) result.add(plugin.manifest.id);
    }
    return result;
  }

  async handle(method: string, path: string, query: Record<string, string>, body: unknown): Promise<unknown> {
    const parts = path.split('/').filter(Boolean);
    for (const route of this.routes) {
      if (route.method !== method || route.pattern.length !== parts.length) continue;
      const params: Record<string, string> = {};
      const matches = route.pattern.every((segment, i) => {
        if (!segment.startsWith(':')) return segment === parts[i];
        params[segment.slice(1)] = decodeURIComponent(parts[i]!);
        return true;
      });
      if (matches) return (await route.handler({ params, query, body })) ?? { ok: true };
    }
    throw new HttpError(404, `No route for ${method} ${path}`);
  }

  private context(plugin: LoadedPlugin): PluginContext {
    const { manifest } = plugin;
    return {
      manifest,
      dataDir: this.dataDir,
      route: (method, path, handler) => {
        this.routes.push({ method, pattern: path.split('/').filter(Boolean), handler });
      },
      provide: <T>(key: ServiceKey<T>, value: T) => {
        if (this.services.has(key.id)) throw new Error(`"${key.id}" is already provided`);
        this.services.set(key.id, value);
      },
      use: <T>(key: ServiceKey<T>) => {
        if (!this.services.has(key.id)) {
          throw new Error(`"${manifest.id}" uses "${key.id}"; list the plugin that provides it under "requires"`);
        }
        return this.services.get(key.id) as T;
      },
      holdReload: reason => {
        this.holds.push(reason);
      },
      onDispose: dispose => {
        this.disposers.push(dispose);
      },
    };
  }
}
