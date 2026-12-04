/** Encryption for credentials at rest. On by default; there is nothing to set up. */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Vault } from '@goalkeeper/sdk/server';

const PREFIX = 'sealed:v1:';

/** With `passphrase` the key never touches the disk; without, one is made and kept in `keys/`. */
export function createVault(dataDir: string, passphrase?: string): Vault {
  let key: Buffer;
  if (passphrase) {
    if (passphrase.length < 24) throw new Error('GOALKEEPER_SECRET_KEY needs 24 characters or more');
    key = scryptSync(passphrase, 'goalkeeper-vault', 32);
  } else {
    const dir = join(dataDir, 'keys');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const path = join(dir, 'secret.key');
    if (!existsSync(path)) writeFileSync(path, randomBytes(32).toString('hex'), { mode: 0o600, flag: 'wx' });
    key = Buffer.from(readFileSync(path, 'utf8').trim(), 'hex');
  }
  return {
    seal(text) {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const sealed = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return PREFIX + Buffer.concat([iv, cipher.getAuthTag(), sealed]).toString('base64');
    },
    isSealed: text => text.startsWith(PREFIX),
    open(text) {
      const raw = Buffer.from(text.slice(PREFIX.length), 'base64');
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
        decipher.setAuthTag(raw.subarray(12, 28));
        return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
      } catch {
        // Never fall back to an empty record: that would overwrite what is there.
        throw new Error('Could not decrypt: the key is not the one this was sealed with, or the file was altered');
      }
    },
  };
}
