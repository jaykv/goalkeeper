import type { After, Before, Hook, HookOptions, Hooks } from '@goalkeeper/sdk/hooks';

interface Entry {
  integration: string;
  phase: 'before' | 'after';
  hook: string;
  priority: number;
  limitMs?: number;
  run: (payload: any) => any;
}

export interface Incident {
  integration: string;
  hook: string;
  kind: 'blocked' | 'failed';
  message: string;
  at: number;
}

export class HookRegistry implements Hooks {
  private entries: Entry[] = [];
  /** What was blocked or went wrong lately, so that a mod in the way can be found. */
  private incidents: Incident[] = [];

  constructor(private readonly beforeLimitMs = 30_000) {}

  private note(entry: Entry, kind: Incident['kind'], error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    this.incidents.push({ integration: entry.integration, hook: entry.hook, kind, message, at: Date.now() });
    if (this.incidents.length > 100) this.incidents.shift();
    return message;
  }

  has(hook: Hook<any, any>) {
    return this.entries.some(e => e.hook === hook.name);
  }

  incidentsOf(integration: string) {
    return this.incidents.filter(i => i.integration === integration);
  }

  /** A handler that never answers blocks, rather than holding everything up for good. */
  private async limited(entry: Entry, payload: unknown) {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(`"${entry.integration}" took too long in "before ${entry.hook}"`)), entry.limitMs ?? this.beforeLimitMs);
    });
    try {
      return await Promise.race([entry.run(payload), late]);
    } finally {
      clearTimeout(timer);
    }
  }

  private add(entry: Entry) {
    this.entries.push(entry);
    // Stable, so equal priorities keep load order.
    this.entries.sort((a, b) => a.priority - b.priority);
  }

  before<B>(integration: string, hook: Hook<B, any>, run: Before<B>, { priority = 0, limitMs }: HookOptions = {}) {
    this.add({ integration, phase: 'before', hook: hook.name, priority, limitMs, run });
  }

  after<A>(integration: string, hook: Hook<any, A>, run: After<A>, { priority = 0 }: HookOptions = {}) {
    this.add({ integration, phase: 'after', hook: hook.name, priority, run });
  }

  private handlers(phase: Entry['phase'], hook: string) {
    return this.entries.filter(e => e.phase === phase && e.hook === hook);
  }

  async filter<B>(hook: Hook<B, any>, payload: B): Promise<B> {
    for (const entry of this.handlers('before', hook.name)) {
      try {
        payload = (await this.limited(entry, payload)) ?? payload;
      } catch (error) {
        this.note(entry, 'blocked', error);
        throw error;
      }
    }
    return payload;
  }

  filterSync<B>(hook: Hook<B, any>, payload: B): B {
    for (const entry of this.handlers('before', hook.name)) {
      let result;
      try {
        result = entry.run(payload);
      } catch (error) {
        this.note(entry, 'blocked', error);
        throw error;
      }
      if (typeof result?.then === 'function') {
        result.then(undefined, () => {});
        throw new Error(`"${entry.integration}" must not be async in "before ${hook.name}"`);
      }
      payload = result ?? payload;
    }
    return payload;
  }

  async emit<A>(hook: Hook<any, A>, payload: A): Promise<string[]> {
    const problems: string[] = [];
    for (const entry of this.handlers('after', hook.name)) {
      try {
        await entry.run(payload);
      } catch (error) {
        const message = `${entry.integration}, after ${hook.name}: ${this.note(entry, 'failed', error)}`;
        console.error(message);
        problems.push(message);
      }
    }
    return problems;
  }

  /** What each integration hooks, for people to see. */
  of(integration: string): string[] {
    return [...new Set(this.entries.filter(e => e.integration === integration).map(e => `${e.phase} ${e.hook}`))];
  }

  clear() {
    this.entries = [];
  }
}
