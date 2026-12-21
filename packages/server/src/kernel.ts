/** Loads integrations and wires them together. It has no product features of its own. */
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ApiHook, IntegrationHook } from '@goalkeeper/sdk/events';
import {
  HttpError,
  type InboundReply,
  type InboundRequest,
  type Vault,
  type IntegrationContext,
  type IntegrationManifest,
  type RouteHandler,
  type ServerSetup,
  type ServiceKey,
  type UniverseHost,
  type App,
} from '@goalkeeper/sdk/server';
import { createVault } from './vault.ts';
import { HookRegistry } from './hooks.ts';

export interface LoadedIntegration {
  manifest: IntegrationManifest;
  dir: string;
  setup?: ServerSetup;
  hasWeb: boolean;
  /** Written for this universe rather than shipped: its failure must not take the app with it. */
  own?: boolean;
}

/** What was in the server's own environment, taken out so that agents never inherit it. */
export interface Environment {
  passphrase?: string;
  held: Map<string, string>;
}

export function takeEnvironment(integrations: LoadedIntegration[]): Environment {
  const passphrase = process.env.GOALKEEPER_SECRET_KEY || undefined;
  delete process.env.GOALKEEPER_SECRET_KEY;
  const held = new Map<string, string>();
  for (const { manifest } of integrations) {
    for (const variable of manifest.env ?? []) {
      const value = process.env[variable.name];
      if (!variable.secret || !value) continue;
      held.set(variable.name, value);
      delete process.env[variable.name];
    }
  }
  return { passphrase, held };
}

interface KernelOptions {
  environment?: Environment;
  /** Replaces the default of this data folder's own records and key. */
  privatePaths?: string[];
  universes?: UniverseHost;
}

/** `lazy`: nothing of an integration is run until it is set up. */
export async function discoverIntegrations(roots: string[], { lazy = false } = {}): Promise<LoadedIntegration[]> {
  const found: LoadedIntegration[] = [];
  for (const root of roots) {
    if (!existsSync(root)) continue;
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      const dir = join(root, entry.name);
      const manifestPath = join(dir, 'integration.json');
      if (!entry.isDirectory() || !existsSync(manifestPath)) continue;
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as IntegrationManifest;
      if (found.some(p => p.manifest.id === manifest.id)) throw new Error(`Two integrations are named "${manifest.id}"`);
      const server = ['server.ts', 'server.mjs'].map(name => join(dir, name)).find(existsSync);
      // The time in the address makes a changed file load afresh.
      const load = async (path: string) => (await import(`${pathToFileURL(path).href}${lazy ? `?at=${statSync(path).mtimeMs}` : ''}`)).default as ServerSetup;
      found.push({
        manifest,
        dir,
        setup: !server ? undefined : lazy ? async ctx => (await load(server))(ctx) : await load(server),
        hasWeb: existsSync(join(dir, 'web.tsx')),
        own: lazy,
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
    for (const dependency of integration.manifest.optional ?? []) if (byId.has(dependency)) visit(dependency, [...path, id]);
    done.add(id);
    order.push(integration);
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
  private failed = new Map<string, string>();
  private readonly hooks = new HookRegistry();
  private holds: (() => string | undefined)[] = [];
  private readonly vault: Vault;
  private readonly privatePaths: string[];
  private inbounds = new Map<string, (request: InboundRequest) => InboundReply | Promise<InboundReply>>();
  private inboundLimits = new Map<string, number>();
  /** Secrets taken out of the environment. */
  private readonly held: Map<string, string>;
  private readonly statePath: string;

  private readonly universes?: UniverseHost;

  constructor(
    private readonly integrations: LoadedIntegration[],
    private readonly dataDir: string,
    options: KernelOptions = {},
  ) {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    this.statePath = join(dataDir, 'integration-choices.json');
    const { passphrase, held } = options.environment ?? takeEnvironment(integrations);
    this.held = held;
    this.vault = createVault(dataDir, passphrase);
    const own = ['data', 'keys', 'sandbox'].map(name => {
      mkdirSync(join(dataDir, name), { recursive: true, mode: 0o700 });
      return realpathSync(join(dataDir, name));
    });
    this.privatePaths = options.privatePaths ?? own;
    this.universes = options.universes;
  }

  manifests() {
    return this.integrations.map(i => i.manifest);
  }

  readonly app: App = {
    request: (method, path, body) => {
      const url = new URL(path, 'http://goalkeeper');
      return this.handle(method, url.pathname, Object.fromEntries(url.searchParams), body);
    },
    integrations: () => this.list(),
    setEnabled: (id, enabled) => this.setEnabled(id, enabled),
    configure: (id, values) => this.configure(id, values),
  };

  /** Your choices, kept apart from each integration's own default. */
  private choices(): Record<string, boolean> {
    return existsSync(this.statePath) ? JSON.parse(readFileSync(this.statePath, 'utf8')) : {};
  }

  /** Settings saved from the interface, with the server's other records, which agents cannot read. */
  private saved(): Record<string, Record<string, string>> {
    const path = join(this.dataDir, 'data', 'integration-settings.json');
    if (!existsSync(path)) return {};
    const text = readFileSync(path, 'utf8');
    return JSON.parse(this.vault.isSealed(text) ? this.vault.open(text) : text);
  }

  private writeSaved(settings: Record<string, Record<string, string>>) {
    mkdirSync(join(this.dataDir, 'data'), { recursive: true, mode: 0o700 });
    writeFileSync(join(this.dataDir, 'data', 'integration-settings.json'), this.vault.seal(JSON.stringify(settings)), { mode: 0o600 });
  }

  private environment(name: string) {
    return this.held.get(name) ?? (process.env[name] || undefined);
  }

  /** Required settings that nothing provides. */
  private missing(manifest: IntegrationManifest, saved = this.saved()) {
    return (manifest.env ?? []).filter(v => v.required && !saved[manifest.id]?.[v.name] && !this.environment(v.name)).map(v => v.name);
  }

  /** Saves settings and reloads. A value the integration cannot start with is not kept. */
  async configure(id: string, values: Record<string, unknown>): Promise<void> {
    const integration = this.integrations.find(p => p.manifest.id === id);
    if (!integration) throw new HttpError(404, `No integration "${id}"`);
    const before = this.saved();
    const mine = { ...before[id] };
    for (const [name, value] of Object.entries(values)) {
      const variable = integration.manifest.env?.find(v => v.name === name);
      if (!variable) throw new HttpError(400, `"${id}" has no setting "${name}"`);
      const text = value === null || value === undefined ? '' : String(value).trim();
      if (!text) {
        delete mine[name];
        continue;
      }
      if (variable.type === 'number' && !Number.isFinite(Number(text))) throw new HttpError(400, `${name} must be a number`);
      if (variable.type === 'json') {
        try {
          JSON.parse(text);
        } catch {
          throw new HttpError(400, `${name} must be JSON`);
        }
      }
      mine[name] = text;
    }
    this.refuseIfHeld();
    await this.hooks.filter(IntegrationHook, { id, settings: Object.keys(values) });
    await this.stop();
    this.writeSaved({ ...before, [id]: mine });
    try {
      await this.start();
    } catch (error) {
      await this.stop();
      this.writeSaved(before);
      await this.start();
      throw new HttpError(400, error instanceof Error ? error.message : String(error));
    }
  }

  /** Throws while something is running that a reload would cut off. */
  refuseIfHeld() {
    const held = this.holds.map(reason => reason()).find(Boolean);
    if (held) throw new HttpError(409, held);
  }

  /** The most an address outside the token reads. */
  inboundLimit(path: string): number {
    return this.inboundLimits.get(path) ?? 1_000_000;
  }

  async receive(path: string, request: InboundRequest): Promise<InboundReply> {
    const handler = this.inbounds.get(path);
    if (!handler) throw new HttpError(404, 'Nothing here');
    return handler(request);
  }

  private isEnabled(manifest: IntegrationManifest, choices = this.choices()): boolean {
    return choices[manifest.id] ?? !(manifest.defaultOff || manifest.extra);
  }

  async start(): Promise<void> {
    const choices = this.choices();
    for (const integration of loadOrder(this.integrations)) {
      const { id, requires = [] } = integration.manifest;
      if (!this.isEnabled(integration.manifest, choices) || this.missing(integration.manifest).length || requires.some(dependency => !this.active.has(dependency))) continue;
      try {
        await integration.setup?.(this.context(integration));
      } catch (error) {
        if (!integration.own) throw error;
        console.error(`Integration "${id}" did not start:`, error);
        this.failed.set(id, error instanceof Error ? error.message : String(error));
        continue;
      }
      this.active.add(id);
    }
  }

  async stop(): Promise<void> {
    for (const dispose of this.disposers.reverse()) await dispose();
    this.disposers = [];
    this.routes = [];
    this.services.clear();
    this.holds = [];
    this.inbounds.clear();
    this.inboundLimits.clear();
    this.hooks.clear();
    this.active.clear();
    this.failed.clear();
  }

  list() {
    const choices = this.choices();
    const saved = this.saved();
    return this.integrations.map(({ manifest, hasWeb, setup }) => ({
      ...manifest,
      requires: manifest.requires ?? [],
      optional: manifest.optional ?? [],
      essential: manifest.essential ?? false,
      enabled: this.isEnabled(manifest, choices),
      /** What turning it on also turns on. */
      turnsOn: this.isEnabled(manifest, choices) ? [] : this.offRequirementsOf(manifest.id),
      active: this.active.has(manifest.id),
      env: (manifest.env ?? []).map(v => {
        const own = saved[manifest.id]?.[v.name];
        const value = own ?? this.environment(v.name);
        return {
          ...v,
          set: own ? ('saved' as const) : value ? ('environment' as const) : undefined,
          value: v.secret ? undefined : value,
        };
      }),
      missing: this.missing(manifest, saved),
      hasWeb,
      hasServer: !!setup,
      hooks: this.hooks.of(manifest.id),
      incidents: this.hooks.incidentsOf(manifest.id).slice(-5),
      failed: this.failed.get(manifest.id),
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
    this.refuseIfHeld();
    // Turning one on turns on what it cannot run without, so one click is enough.
    const also = enabled ? this.offRequirementsOf(id) : [];
    await this.hooks.filter(IntegrationHook, { id, enabled });
    await this.stop();
    writeFileSync(this.statePath, JSON.stringify({ ...this.choices(), ...Object.fromEntries(also.map(r => [r, true])), [id]: enabled }));
    await this.start();
  }

  /** What `id` needs, directly or through what it needs, that is switched off now. */
  offRequirementsOf(id: string): string[] {
    const choices = this.choices();
    const found = new Set<string>();
    const visit = (current: string) => {
      const integration = this.integrations.find(p => p.manifest.id === current);
      for (const r of integration?.manifest.requires ?? []) {
        const required = this.integrations.find(p => p.manifest.id === r);
        if (!required || found.has(r)) continue;
        if (!this.isEnabled(required.manifest, choices)) found.add(r);
        visit(r);
      }
    };
    visit(id);
    return [...found];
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
        return this.saved()[manifest.id]?.[name] ?? this.environment(name);
      },
      secretSettings: () => {
        const saved = this.saved();
        const found = new Map<string, string>();
        for (const { manifest: m } of this.integrations) {
          for (const v of m.env ?? []) {
            const value = v.secret ? (saved[m.id]?.[v.name] ?? this.environment(v.name)) : undefined;
            if (value) found.set(`${m.id}:${v.name}`, value);
          }
        }
        return [...found].map(([key, value]) => ({ name: key.slice(key.indexOf(':') + 1), value }));
      },
      route: (method, path, handler) => {
        this.routes.push({ method, pattern: path.split('/').filter(Boolean), handler });
      },
      vault: this.vault,
      privatePaths: this.privatePaths,
      inbound: (path, handler, options) => {
        const key = path.replace(/^\//, '');
        if (this.inbounds.has(key)) throw new Error(`/in/${key} is already taken`);
        this.inbounds.set(key, handler);
        if (options?.maxBytes) this.inboundLimits.set(key, options.maxBytes);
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
      optional: <T>(key: ServiceKey<T>) => this.services.get(key.id) as T | undefined,
      holdReload: reason => {
        this.holds.push(reason);
      },
      onDispose: dispose => {
        this.disposers.push(dispose);
      },
      before: (hook, handler, options) => this.hooks.before(manifest.id, hook, handler, options),
      after: (hook, handler, options) => this.hooks.after(manifest.id, hook, handler, options),
      hooks: this.hooks,
      universes: this.universes,
      app: this.universes?.app ?? this.app,
    };
  }
}
