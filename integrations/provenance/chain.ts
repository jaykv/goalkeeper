/**
 * An append-only hash chain. Each entry names the hash of the one before it, and each line is
 * sealed with the vault, so an entry cannot be altered, removed or reordered without the check
 * failing. Whoever holds the key and the disk could rewrite all of it: for that, copy the head
 * hash (or the export) somewhere they cannot reach.
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Vault } from '@goalkeeper/sdk/server';

export interface Entry {
  seq: number;
  at: number;
  type: string;
  sessionId?: string;
  data: Record<string, unknown>;
  prev: string;
  hash: string;
}

export const sha = (text: string) => createHash('sha256').update(text).digest('hex');

/** Keys in order, so that anyone can recompute a hash from an export. */
export const canonical = (value: unknown): string =>
  Array.isArray(value)
    ? `[${value.map(canonical).join(',')}]`
    : value && typeof value === 'object'
      ? `{${Object.keys(value)
          .filter(k => (value as any)[k] !== undefined)
          .sort()
          .map(k => `${JSON.stringify(k)}:${canonical((value as any)[k])}`)
          .join(',')}}`
      : JSON.stringify(value) ?? 'null';

export const hashOf = ({ hash: _, ...entry }: Entry) => sha(canonical(entry));

const GENESIS = '0'.repeat(64);

export function openChain(dir: string, vault: Vault) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const log = join(dir, 'log');
  const headFile = join(dir, 'head');
  const lines = () => (existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : []);
  const readHead = (): { seq: number; hash: string } =>
    existsSync(headFile) ? JSON.parse(vault.open(readFileSync(headFile, 'utf8'))) : { seq: 0, hash: GENESIS };
  let head = readHead();

  function read(): Entry[] {
    return lines().map(line => JSON.parse(vault.open(line)) as Entry);
  }

  return {
    head: () => head,
    read,
    /** Throws if it cannot be written, so that what cannot be recorded does not happen. */
    append(type: string, data: Record<string, unknown>, sessionId?: string): Entry {
      const entry: Entry = { seq: head.seq + 1, at: Date.now(), type, sessionId, data, prev: head.hash, hash: '' };
      entry.hash = hashOf(entry);
      appendFileSync(log, `${vault.seal(JSON.stringify(entry))}\n`, { mode: 0o600 });
      head = { seq: entry.seq, hash: entry.hash };
      writeFileSync(`${headFile}.tmp`, vault.seal(JSON.stringify(head)), { mode: 0o600 });
      renameSync(`${headFile}.tmp`, headFile);
      return entry;
    },
    verify(): { ok: boolean; entries: number; head: string; problem?: string } {
      let prev = GENESIS;
      let count = 0;
      const fail = (problem: string) => ({ ok: false, entries: count, head: head.hash, problem });
      for (const line of lines()) {
        let entry: Entry;
        try {
          entry = JSON.parse(vault.open(line));
        } catch {
          return fail(`Entry ${count + 1} was altered`);
        }
        if (entry.seq !== count + 1) return fail(`Entry ${count + 1} is missing or out of order`);
        if (entry.prev !== prev) return fail(`Entry ${entry.seq} does not follow the one before it`);
        if (hashOf(entry) !== entry.hash) return fail(`Entry ${entry.seq} was altered`);
        prev = entry.hash;
        count++;
      }
      const written = readHead();
      // An entry can reach the log a moment before the head does; fewer than the head means loss.
      if (count < written.seq) return fail(`The last ${written.seq - count} entries were removed`);
      if (written.seq > 0 && count === written.seq && written.hash !== prev) return fail('The end of the record was replaced');
      return { ok: true, entries: count, head: prev };
    },
  };
}
