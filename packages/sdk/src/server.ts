/** The server half of the integration contract. */
import type { After, Before, Hook, HookOptions, Hooks } from './hooks.ts';

export interface EnvVar {
  name: string;
  description: string;
  /** Without it the integration stays off and the server boots without it. */
  required?: boolean;
  /** Never shown again once set, and kept out of the environment child processes inherit. */
  secret?: boolean;
  /** How Settings edits it; text unless said. */
  type?: 'text' | 'number' | 'boolean' | 'json';
}

/** A call from outside, under /in/. It carries no goalkeeper token: the handler must check who it is. */
export interface InboundRequest {
  method: string;
  headers: Record<string, string>;
  /** The bytes as sent, for checking signatures. */
  raw: string;
}

export interface Vault {
  seal(text: string): string;
  isSealed(text: string): boolean;
  /** Throws if the key is wrong or the text was altered. */
  open(text: string): string;
}

export interface InboundReply {
  status?: number;
  body?: unknown;
}

/** How one of an integration's collections travels with a universe. Undeclared ones stay behind. */
export interface Portable {
  collection: string;
  label: string;
  /** Fields that are history, not setup. */
  omit?: string[];
  /** What agents have learned: true for the whole collection, or fields with their empty values. */
  learned?: true | Record<string, unknown>;
  /** Fields that travel only in your own, passphrase-locked export. */
  credentials?: string[];
  /** Fields that run commands or widen reach: imported only if the person says so. */
  runs?: string[];
  /** What these fields become on import unless the person says to keep them. */
  arrive?: Record<string, unknown>;
  /** Why a record is imported only if the person says so. */
  risky?: string;
  /** Fields set to the time of import. */
  stamp?: string[];
}

export interface UniverseInfo {
  id: string;
  name: string;
  description: string;
  current: boolean;
  /** Made here, or declared your own on import: it may use the server's environment credentials. */
  trusted: boolean;
  createdAt: number;
  /** Where it was imported from, so that it can be updated. */
  source?: { repo: string; file: string };
}

/** The server's own handle on universes; only the `universes` integration needs it. */
export interface App {
  request(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<unknown>;
  integrations(): { id: string; name: string; description: string; enabled: boolean; active: boolean; screens?: ScreenDeclaration[]; missing: string[]; env: { name: string; description: string; secret?: boolean; value?: string }[] }[];
  setEnabled(id: string, enabled: boolean): Promise<void>;
  configure(id: string, values: Record<string, unknown>): Promise<void>;
}

export interface UniverseHost {
  /** Reaches whichever universe is running, even after a restart. */
  app: App;
  list(): UniverseInfo[];
  dir(id: string): string;
  vault(id: string): Vault;
  /** A setting given only in the server's own environment, for packaging your own universe. */
  fromEnvironment(name: string): string | undefined;
  manifests(): IntegrationManifest[];
  create(info: { name: string; description?: string; trusted: boolean; source?: UniverseInfo['source'] }): string;
  update(id: string, patch: Partial<Pick<UniverseInfo, 'name' | 'description' | 'source' | 'trusted'>>): void;
  remove(id: string): void;
  switch(id: string): Promise<void>;
  rewrite(id: string, change: () => void | Promise<void>): Promise<void>;
}

export interface IntegrationManifest {
  portable?: Portable[];
  /** Switching it off removes a safeguard, so an import may not do it unasked. */
  protective?: boolean;
  /** The environment variables it reads. It can read no others through its context. */
  env?: EnvVar[];
  id: string;
  name: string;
  description: string;
  /** Where it is listed under Settings → Integrations, such as "Code and review". */
  category?: string;
  /** Ids of integrations this one cannot run without. */
  requires?: string[];
  /** Used if they are on, and loaded first. It works without them. */
  optional?: string[];
  /** Cannot be switched off, because nothing else would work. */
  essential?: boolean;
  /** Starts switched off, because it widens what agents can do. */
  defaultOff?: boolean;
  /**
   * Starts switched off so a new setup stays simple. Unlike `defaultOff`, nothing about it is risky:
   * turning it on, or bringing in a universe that has it on, asks nothing more.
   */
  extra?: boolean;
  /**
   * Pages it adds with no interface code: each is drawn from what its own route
   * `GET /<integration id>/screens/<screen id>` returns, a spec in Generative UI's components.
   */
  screens?: ScreenDeclaration[];
}

export interface ScreenDeclaration {
  id: string;
  label: string;
}

export interface RouteRequest {
  params: Record<string, string>;
  query: Record<string, string>;
  body: any;
}

export type RouteHandler = (request: RouteRequest) => unknown;

/** A typed name for something one integration offers to others. */
export interface ServiceKey<T> {
  id: string;
  /** Type carrier only. */
  readonly _type?: T;
}

export const defineService = <T>(id: string): ServiceKey<T> => ({ id });

export interface IntegrationContext {
  manifest: IntegrationManifest;
  dataDir: string;
  /** One of the variables the manifest declares: as saved in Settings, else from the environment. */
  env(name: string): string | undefined;
  /**
   * Every integration's secret settings that hold a value, as saved or from the environment, for a
   * protective mod that keeps them out of what people and agents read. Settings change only with a
   * reload, so what this returns at setup stays true.
   */
  secretSettings(): { name: string; value: string }[];
  vault: Vault;
  /** Folders no agent may read: the server's records and its key. */
  privatePaths: string[];
  route(method: 'GET' | 'POST' | 'DELETE', path: string, handler: RouteHandler): void;
  /**
   * An address outside the token, at /in/<path>. The handler authenticates every request itself. It takes up
   * to 1 MB unless `maxBytes` says otherwise.
   */
  inbound(path: string, handler: (request: InboundRequest) => InboundReply | Promise<InboundReply>, options?: { maxBytes?: number }): void;
  provide<T>(key: ServiceKey<T>, value: T): void;
  use<T>(key: ServiceKey<T>): T;
  /** A service from an `optional` integration, or undefined while that one is off. */
  optional<T>(key: ServiceKey<T>): T | undefined;
  /** Return why integrations cannot be reloaded right now, or undefined when they can. */
  holdReload(reason: () => string | undefined): void;
  /** Run when the integration is switched off or the server stops. */
  onDispose(dispose: () => void | Promise<void>): void;
  /** Change or block something before it happens. */
  before<B>(hook: Hook<B, any>, handler: Before<B>, options?: HookOptions): void;
  /** Be told once it has. */
  after<A>(hook: Hook<any, A>, handler: After<A>, options?: HookOptions): void;
  /** For raising your own events. */
  hooks: Hooks;
  /**
   * The app as a person uses it. Whatever is done through here is done as them, so only do on their
   * word what they have seen.
   */
  app: App;
  /** Absent where there is only the one setup, as in tests. */
  universes?: UniverseHost;
}

export type ServerSetup = (ctx: IntegrationContext) => void | Promise<void>;

/** Return from a route to send a file's bytes rather than JSON. */
export class FileReply {
  constructor(
    readonly path: string,
    readonly type: string,
  ) {}
}

/**
 * Return from a route, or as an inbound reply's `body`, to answer a piece at a time for as long as there is
 * news. `open` is called once the reader is there and returns what to do when they leave.
 */
export class StreamReply {
  constructor(
    readonly open: (send: (text: string) => void, end: () => void) => () => void,
    readonly type = 'text/event-stream',
  ) {}
}

/** Throw from a route to answer with a status other than 500. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const requireString = (body: any, key: string): string => {
  const value = body?.[key];
  if (typeof value !== 'string' || !value.trim()) throw new HttpError(400, `"${key}" is required`);
  return value.trim();
};
