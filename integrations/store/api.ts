import { defineService } from '@goalkeeper/sdk/server';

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
