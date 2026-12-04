import { defineHook } from '@goalkeeper/sdk/hooks';
import { defineService } from '@goalkeeper/sdk/server';

/** A record about to be saved or removed (`value` absent), in any integration's collection. */
export interface Write {
  collection: string;
  id: string;
  value?: { id: string };
}

export const WriteHook = defineHook<Write>('store.write');

export interface Collection<T extends { id: string }> {
  all(): T[];
  get(id: string): T | undefined;
  put(item: T): T;
  delete(id: string): void;
}

export interface Store {
  collection<T extends { id: string }>(name: string): Collection<T>;
}

export const StoreService = defineService<Store>('store');
