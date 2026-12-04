import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ServerSetup } from '@goalkeeper/sdk/server';
import type { Hooks } from '@goalkeeper/sdk/hooks';
import { StoreService, WriteHook, type Collection } from './api.ts';

export function fileStore(dir: string, hooks?: Hooks) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const open = new Map<string, Collection<any>>();
  return {
    collection<T extends { id: string }>(name: string): Collection<T> {
      const existing = open.get(name);
      if (existing) return existing;
      const path = join(dir, `${name}.json`);
      const items = new Map<string, T>(
        (existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as T[]) : []).map(item => [item.id, item]),
      );
      const save = () => {
        writeFileSync(`${path}.tmp`, JSON.stringify([...items.values()]), { mode: 0o600 });
        renameSync(`${path}.tmp`, path);
      };
      const collection: Collection<T> = {
        all: () => [...items.values()],
        get: id => items.get(id),
        put: proposed => {
          const item = (hooks?.filterSync(WriteHook, { collection: name, id: proposed.id, value: proposed }).value ?? proposed) as T;
          items.set(item.id, item);
          save();
          void hooks?.emit(WriteHook, { collection: name, id: item.id, value: item });
          return item;
        },
        delete: id => {
          if (!items.has(id)) return;
          hooks?.filterSync(WriteHook, { collection: name, id });
          items.delete(id);
          save();
          void hooks?.emit(WriteHook, { collection: name, id });
        },
      };
      open.set(name, collection);
      return collection;
    },
  };
}

const setup: ServerSetup = ctx => ctx.provide(StoreService, fileStore(join(ctx.dataDir, 'data'), ctx.hooks));
export default setup;
