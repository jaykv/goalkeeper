/** The server half of the plugin contract. */

export interface PluginManifest {
  id: string;
  name: string;
  description: string;
  /** Ids of plugins this one cannot run without. */
  requires?: string[];
  /** Cannot be switched off, because nothing else would work. */
  essential?: boolean;
}

export interface RouteRequest {
  params: Record<string, string>;
  query: Record<string, string>;
  body: any;
}

export type RouteHandler = (request: RouteRequest) => unknown;

/** A typed name for something one plugin offers to others. */
export interface ServiceKey<T> {
  id: string;
  /** Type carrier only. */
  readonly _type?: T;
}

export const defineService = <T>(id: string): ServiceKey<T> => ({ id });

export interface PluginContext {
  manifest: PluginManifest;
  dataDir: string;
  route(method: 'GET' | 'POST' | 'DELETE', path: string, handler: RouteHandler): void;
  provide<T>(key: ServiceKey<T>, value: T): void;
  use<T>(key: ServiceKey<T>): T;
  /** Return why plugins cannot be reloaded right now, or undefined when they can. */
  holdReload(reason: () => string | undefined): void;
  /** Run when the plugin is switched off or the server stops. */
  onDispose(dispose: () => void | Promise<void>): void;
}

export type ServerSetup = (ctx: PluginContext) => void | Promise<void>;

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
