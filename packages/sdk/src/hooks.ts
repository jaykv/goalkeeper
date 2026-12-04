/**
 * The modding surface: named events every layer announces. A `before` handler may change what is
 * about to happen, or throw to stop it. An `after` handler is told what happened.
 *
 * Hooking an event needs only its name, not the integration that raises it under `requires`: if
 * that one is off, the handler is simply never called.
 */

export interface Hook<Before, After = Before> {
  readonly name: string;
  /** Type carriers only. */
  readonly _before?: Before;
  readonly _after?: After;
}

export const defineHook = <Before, After = Before>(name: string): Hook<Before, After> => ({ name });

/** Return a new payload to change it, nothing to leave it. Throw to block. An async one has 30 seconds. */
export type Before<T> = (payload: T) => T | void | Promise<T | void>;
export type After<T> = (payload: T) => void | Promise<void>;

export interface HookOptions {
  /** Lower runs first. Handlers of equal priority run in the order integrations load. */
  priority?: number;
  /** For an async `before` that is slow by nature, such as one that runs an agent. Default 30 seconds. */
  limitMs?: number;
}

/** For the integration that raises an event. */
export interface Hooks {
  /** Whether anything hooks it, for when raising it costs something. */
  has(hook: Hook<any, any>): boolean;
  /** What the `before` handlers leave of the payload. Throws if one blocks. */
  filter<B>(hook: Hook<B, any>, payload: B): Promise<B>;
  /** The same where the caller cannot wait; a handler that returns a promise is an error. */
  filterSync<B>(hook: Hook<B, any>, payload: B): B;
  /** Tells the `after` handlers. Never throws; returns what went wrong. */
  emit<A>(hook: Hook<any, A>, payload: A): Promise<string[]>;
}
