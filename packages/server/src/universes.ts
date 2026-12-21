/**
 * A Universe is a whole setup with its own data folder, so nothing of one is visible from another.
 * This swaps the running kernel between them; what a Universe contains, and how it travels, belongs
 * to the `universes` integration.
 */
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { HttpError, type App, type InboundRequest, type UniverseHost, type UniverseInfo } from '@goalkeeper/sdk/server';
import { discoverIntegrations, Kernel, takeEnvironment, type Environment, type LoadedIntegration } from './kernel.ts';
import { createVault } from './vault.ts';

/** The first universe lives in the data folder itself, where everything was before there were others. */
const HOME = 'home';

type Record_ = Omit<UniverseInfo, 'current'>;

export class Universes implements UniverseHost {
  private kernel!: Kernel;
  private ready: Promise<unknown> = Promise.resolve();
  private readonly environment: Environment;

  constructor(
    private readonly builtins: LoadedIntegration[],
    private readonly root: string,
  ) {
    mkdirSync(root, { recursive: true, mode: 0o700 });
    this.environment = takeEnvironment(builtins);
  }

  private read(): { current: string; universes: Record_[] } {
    const path = join(this.root, 'universes.json');
    if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf8'));
    return { current: HOME, universes: [{ id: HOME, name: 'My universe', description: '', trusted: true, createdAt: Date.now() }] };
  }

  private write(state: ReturnType<Universes['read']>) {
    const path = join(this.root, 'universes.json');
    writeFileSync(`${path}.tmp`, JSON.stringify(state), { mode: 0o600 });
    renameSync(`${path}.tmp`, path);
  }

  private record(id: string): Record_ {
    const found = this.read().universes.find(u => u.id === id);
    if (!found) throw new HttpError(404, 'No such universe');
    return found;
  }

  list(): UniverseInfo[] {
    const { current, universes } = this.read();
    return universes.map(u => ({ ...u, current: u.id === current }));
  }

  dir(id: string): string {
    this.record(id);
    return id === HOME ? this.root : join(this.root, 'universes', id);
  }

  vault(id: string) {
    return createVault(this.dir(id), this.environment.passphrase);
  }

  fromEnvironment(name: string): string | undefined {
    return this.environment.held.get(name) ?? (process.env[name] || undefined);
  }

  create({ name, description = '', trusted, source }: { name: string; description?: string; trusted: boolean; source?: UniverseInfo['source'] }): string {
    const id = randomUUID().slice(0, 8);
    const state = this.read();
    this.write({ ...state, universes: [...state.universes, { id, name, description, trusted, source, createdAt: Date.now() }] });
    mkdirSync(this.dir(id), { recursive: true, mode: 0o700 });
    return id;
  }

  update(id: string, patch: Partial<Pick<UniverseInfo, 'name' | 'description' | 'source' | 'trusted'>>): void {
    this.record(id);
    const state = this.read();
    this.write({ ...state, universes: state.universes.map(u => (u.id === id ? { ...u, ...patch } : u)) });
  }

  remove(id: string): void {
    if (id === HOME) throw new HttpError(409, 'Your first universe cannot be removed');
    const state = this.read();
    if (state.current === id) throw new HttpError(409, 'Switch to another universe first');
    const dir = this.dir(id);
    this.write({ ...state, universes: state.universes.filter(u => u.id !== id) });
    rmSync(dir, { recursive: true, force: true });
  }

  /** Every universe's records and key are closed to every agent, whichever universe it runs in. */
  private privatePaths(): string[] {
    return this.read().universes.flatMap(({ id }) =>
      ['data', 'keys', 'sandbox'].map(name => {
        const path = join(this.dir(id), name);
        mkdirSync(path, { recursive: true, mode: 0o700 });
        return realpathSync(path);
      }),
    );
  }

  private async boot(id: string): Promise<Kernel> {
    // A universe's own integrations are loaded only once switched on: importing one runs its code.
    const own = await discoverIntegrations([join(this.dir(id), 'integrations')], { lazy: true });
    const taken = new Set(this.builtins.map(i => i.manifest.id));
    const kernel = new Kernel([...this.builtins, ...own.filter(i => !taken.has(i.manifest.id))], this.dir(id), {
      // Credentials from the server's environment are not handed to a universe you brought in.
      environment: this.record(id).trusted ? this.environment : { passphrase: this.environment.passphrase, held: new Map() },
      privatePaths: this.privatePaths(),
      universes: this,
    });
    await kernel.start();
    return kernel;
  }

  async start(): Promise<void> {
    this.kernel = await this.boot(this.read().current);
  }

  stop(): Promise<void> {
    return this.kernel.stop();
  }

  /** Runs one change at a time; requests wait for it rather than finding nothing there. */
  private exclusively(change: () => Promise<void>): Promise<void> {
    const next = this.ready.then(change);
    this.ready = next.catch(() => {});
    return next;
  }

  async switch(id: string): Promise<void> {
    this.record(id);
    await this.exclusively(async () => {
      const state = this.read();
      if (state.current === id) return;
      this.kernel.refuseIfHeld();
      await this.kernel.stop();
      try {
        this.write({ ...this.read(), current: id });
        this.kernel = await this.boot(id);
      } catch (error) {
        this.write({ ...this.read(), current: state.current });
        this.kernel = await this.boot(state.current);
        throw new HttpError(500, `Could not open that universe: ${(error as Error).message}`);
      }
    });
  }

  /** For writing a universe's files: if it is the one running, it is stopped around the change. */
  async rewrite(id: string, change: () => void | Promise<void>): Promise<void> {
    await this.exclusively(async () => {
      const running = this.read().current === id;
      if (running) {
        this.kernel.refuseIfHeld();
        await this.kernel.stop();
      }
      try {
        await change();
      } finally {
        if (running) this.kernel = await this.boot(id);
      }
    });
  }

  manifests() {
    return this.kernel.manifests();
  }

  readonly app: App = {
    request: (method, path, body) => this.kernel.app.request(method, path, body),
    integrations: () => this.kernel.app.integrations(),
    setEnabled: (id, enabled) => this.kernel.setEnabled(id, enabled),
    configure: (id, values) => this.kernel.configure(id, values),
  };

  // The server's front: whatever the current universe is.
  catalogue = async () => (await this.ready, this.kernel.list());
  setEnabled = async (id: string, enabled: boolean) => (await this.ready, this.kernel.setEnabled(id, enabled));
  configure = async (id: string, values: Record<string, unknown>) => (await this.ready, this.kernel.configure(id, values));
  inboundLimit = (path: string) => this.kernel.inboundLimit(path);
  receive = async (path: string, request: InboundRequest) => (await this.ready, this.kernel.receive(path, request));
  handle = async (method: string, path: string, query: Record<string, string>, body: unknown) => (await this.ready, this.kernel.handle(method, path, query, body));
}
