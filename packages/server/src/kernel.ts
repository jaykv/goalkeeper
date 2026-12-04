/** Loads integrations and wires them together. It has no product features of its own. */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ApiHook } from '@goalkeeper/sdk/events';
import {
  HttpError,
  type IntegrationContext,
  type IntegrationManifest,
  type RouteHandler,
  type ServerSetup,
  type ServiceKey,
} from '@goalkeeper/sdk/server';
import { HookRegistry } from './hooks.ts';

export interface LoadedIntegration {
  manifest: IntegrationManifest;
  dir: string;
  setup?: ServerSetup;
  hasWeb: boolean;
}

export async function discoverIntegrations(roots: string[]): Promise<LoadedIntegration[]> {
  const found: LoadedIntegration[] = [];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      const dir = join(root, entry.name);
      const manifestPath = join(dir, 'integration.json');
      if (!entry.isDirectory() || !existsSync(manifestPath)) continue;
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as IntegrationManifest;
      if (found.some(p => p.manifest.id === manifest.id)) throw new Error(`Two integrations are named "${manifest.id}"`);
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

/** Dependencies first. Throws on a missing integration or a cycle. */
export function loadOrder(integrations: LoadedIntegration[]): LoadedIntegration[] {
  const byId = new Map(integrations.map(p => [p.manifest.id, p]));
  const done = new Set<string>();
  const order: LoadedIntegration[] = [];
  const visit = (id: string, path: string[]) => {
    if (done.has(id)) return;
    if (path.includes(id)) throw new Error(`Integrations depend on each other in a circle: ${[...path, id].join(' → ')}`);
    const integration = byId.get(id);
    if (!integration) throw new Error(`Integration "${path.at(-1)}" requires "${id}", which is not installed`);
    for (const dependency of integration.manifest.requires ?? []) visit(dependency, [...path, id]);
    done.add(id);
    order.push(integration);
  };
  for (const id of [...byId.keys()].sort()) visit(id, []);
  return order;
}

/** Required variables that are not set. */
export const missingEnv = (manifest: IntegrationManifest) =>
  (manifest.env ?? []).filter(v => v.required && !process.env[v.name]).map(v => v.name);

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
  private readonly hooks = new HookRegistry();
  private holds: (() => string | undefined)[] = [];
  private readonly statePath: string;

  constructor(
    private readonly integrations: LoadedIntegration[],
    private readonly dataDir: string,
  ) {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.statePath = join(dataDir, 'integration-choices.json');
  }

  /** Your choices, kept apart from each integration's own default. */
  private choices(): Record<string, boolean> {
    return existsSync(this.statePath) ? JSON.parse(readFileSync(this.statePath, 'utf8')) : {};
  }

  private isEnabled(manifest: IntegrationManifest, choices = this.choices()): boolean {
    return choices[manifest.id] ?? !manifest.defaultOff;
  }

  async start(): Promise<void> {
    const choices = this.choices();
    for (const integration of loadOrder(this.integrations)) {
      const { id, requires = [] } = integration.manifest;
      if (!this.isEnabled(integration.manifest, choices) || missingEnv(integration.manifest).length || requires.some(dependency => !this.active.has(dependency))) continue;
      await integration.setup?.(this.context(integration));
      this.active.add(id);
    }
  }

  async stop(): Promise<void> {
    for (const dispose of this.disposers.reverse()) await dispose();
    this.disposers = [];
    this.routes = [];
    this.services.clear();
    this.holds = [];
    this.hooks.clear();
    this.active.clear();
  }

  list() {
    const choices = this.choices();
    return this.integrations.map(({ manifest, hasWeb, setup }) => ({
      ...manifest,
      requires: manifest.requires ?? [],
      essential: manifest.essential ?? false,
      enabled: this.isEnabled(manifest, choices),
      active: this.active.has(manifest.id),
      env: manifest.env ?? [],
      missing: missingEnv(manifest),
      hasWeb,
      hasServer: !!setup,
      hooks: this.hooks.of(manifest.id),
      incidents: this.hooks.incidentsOf(manifest.id).slice(-5),
    }));
  }

  async setEnabled(id: string, enabled: boolean): Promise<void> {
    const integration = this.integrations.find(p => p.manifest.id === id);
    if (!integration) throw new HttpError(404, `No integration "${id}"`);
    if (!enabled && integration.manifest.essential) throw new HttpError(409, `"${id}" is essential and stays on`);
    // Anything essential that would stop with it makes the change impossible.
    const stopped = this.dependentsOf(id);
    const blocked = !enabled && this.integrations.find(p => p.manifest.essential && stopped.has(p.manifest.id));
    if (blocked) throw new HttpError(409, `"${blocked.manifest.id}" needs "${id}"`);
    const held = this.holds.map(reason => reason()).find(Boolean);
    if (held) throw new HttpError(409, held);
    await this.stop();
    writeFileSync(this.statePath, JSON.stringify({ ...this.choices(), [id]: enabled }));
    await this.start();
  }

  private dependentsOf(id: string): Set<string> {
    const result = new Set<string>();
    for (const integration of loadOrder(this.integrations)) {
      if ((integration.manifest.requires ?? []).some(r => r === id || result.has(r))) result.add(integration.manifest.id);
    }
    return result;
  }

  async handle(method: string, path: string, query: Record<string, string>, body: unknown): Promise<unknown> {
    const request = await this.hooks.filter(ApiHook, { method, path, query, body });
    ({ method, path, query, body } = request);
    const parts = path.split('/').filter(Boolean);
    for (const route of this.routes) {
      if (route.method !== method || route.pattern.length !== parts.length) continue;
      const params: Record<string, string> = {};
      const matches = route.pattern.every((segment, i) => {
        if (!segment.startsWith(':')) return segment === parts[i];
        params[segment.slice(1)] = decodeURIComponent(parts[i]!);
        return true;
      });
      if (!matches) continue;
      const result = (await route.handler({ params, query, body })) ?? { ok: true };
      await this.hooks.emit(ApiHook, { ...request, result });
      return result;
    }
    throw new HttpError(404, `No route for ${method} ${path}`);
  }

  private context(integration: LoadedIntegration): IntegrationContext {
    const { manifest } = integration;
    return {
      manifest,
      dataDir: this.dataDir,
      env: name => {
        if (!manifest.env?.some(v => v.name === name)) throw new Error(`"${manifest.id}" reads ${name} without declaring it`);
        return process.env[name] || undefined;
      },
      route: (method, path, handler) => {
        this.routes.push({ method, pattern: path.split('/').filter(Boolean), handler });
      },
      provide: <T>(key: ServiceKey<T>, value: T) => {
        if (this.services.has(key.id)) throw new Error(`"${key.id}" is already provided`);
        this.services.set(key.id, value);
      },
      use: <T>(key: ServiceKey<T>) => {
        if (!this.services.has(key.id)) {
          throw new Error(`"${manifest.id}" uses "${key.id}"; list the integration that provides it under "requires"`);
        }
        return this.services.get(key.id) as T;
      },
      holdReload: reason => {
        this.holds.push(reason);
      },
      onDispose: dispose => {
        this.disposers.push(dispose);
      },
      before: (hook, handler, options) => this.hooks.before(manifest.id, hook, handler, options?.priority),
      after: (hook, handler, options) => this.hooks.after(manifest.id, hook, handler, options?.priority),
      hooks: this.hooks,
    };
  }
}
