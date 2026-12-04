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

export interface IntegrationManifest {
  /** The environment variables it reads. It can read no others through its context. */
  env?: EnvVar[];
  id: string;
  name: string;
  description: string;
  /** Ids of integrations this one cannot run without. */
  requires?: string[];
  /** Used if they are on, and loaded first. It works without them. */
  optional?: string[];
  /** Cannot be switched off, because nothing else would work. */
  essential?: boolean;
  /** Starts switched off, because it widens what agents can do. */
  defaultOff?: boolean;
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
  vault: Vault;
  /** Folders no agent may read: the server's records and its key. */
  privatePaths: string[];
  route(method: 'GET' | 'POST' | 'DELETE', path: string, handler: RouteHandler): void;
  /** An address outside the token, at /in/<path>. The handler authenticates every request itself. */
  inbound(path: string, handler: (request: InboundRequest) => InboundReply | Promise<InboundReply>): void;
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
}

export type ServerSetup = (ctx: IntegrationContext) => void | Promise<void>;

/** Return from a route to send a file's bytes rather than JSON. */
export class FileReply {
  constructor(
    readonly path: string,
    readonly type: string,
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
