/**
 * A universe as text: JSON, the same compressed for pasting, or locked with a passphrase when it
 * carries credentials.
 */
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { HttpError } from '@goalkeeper/sdk/server';

export const FORMAT = 'goalkeeper.universe/1';
export const MAX_BYTES = 8_000_000;

export interface Bundle {
  format: typeof FORMAT;
  name: string;
  description: string;
  /** Made for its owner: carries credentials, local paths and what agents learned. */
  personal: boolean;
  integrations: { choices: Record<string, boolean>; settings: Record<string, Record<string, string>> };
  records: Record<string, Record<string, any>[]>;
  /** Plugins and your own integrations, as base64 by path. */
  files: Record<string, string>;
  /** What could not travel and has to be given again. */
  needs: string[];
}

export const json = (bundle: Bundle) => `${JSON.stringify(bundle, null, 2)}\n`;
export const compact = (bundle: Bundle) => `gku1:${gzipSync(JSON.stringify(bundle)).toString('base64')}`;

const key = (passphrase: string, salt: Buffer) => scryptSync(passphrase, salt, 32, { N: 2 ** 15, maxmem: 64 * 1024 * 1024 });

export function lock(bundle: Bundle, passphrase: string): string {
  if (passphrase.length < 12) throw new HttpError(400, 'Use a passphrase of 12 characters or more');
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(passphrase, salt), iv);
  const sealed = Buffer.concat([cipher.update(gzipSync(JSON.stringify(bundle))), cipher.final()]);
  return `gkp1:${Buffer.concat([salt, iv, cipher.getAuthTag(), sealed]).toString('base64')}`;
}

export const isLocked = (text: string) => text.trim().startsWith('gkp1:');

const inflate = (data: Buffer) => gunzipSync(data, { maxOutputLength: MAX_BYTES }).toString('utf8');

export function parse(text: string, passphrase?: string): Bundle {
  const trimmed = text.trim();
  let source: string;
  try {
    if (isLocked(trimmed)) {
      if (!passphrase) throw new HttpError(400, 'This universe is locked: give its passphrase');
      const raw = Buffer.from(trimmed.slice(5), 'base64');
      const decipher = createDecipheriv('aes-256-gcm', key(passphrase, raw.subarray(0, 16)), raw.subarray(16, 28));
      decipher.setAuthTag(raw.subarray(28, 44));
      source = inflate(Buffer.concat([decipher.update(raw.subarray(44)), decipher.final()]));
    } else source = trimmed.startsWith('gku1:') ? inflate(Buffer.from(trimmed.slice(5), 'base64')) : trimmed;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, isLocked(trimmed) ? 'Wrong passphrase, or the text is incomplete' : 'The text is incomplete or damaged');
  }
  let bundle: any;
  try {
    bundle = JSON.parse(source);
  } catch {
    throw new HttpError(400, 'This is not a universe');
  }
  if (bundle?.format !== FORMAT) throw new HttpError(400, 'This is not a universe this version can read');
  const object = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v);
  if (!object(bundle.integrations?.choices) || !object(bundle.integrations?.settings) || !object(bundle.records) || !object(bundle.files)) {
    throw new HttpError(400, 'This universe is missing parts');
  }
  if (Object.values(bundle.records).some(list => !Array.isArray(list) || list.some(r => !object(r)))) throw new HttpError(400, 'This universe holds records that are not records');
  return {
    ...bundle,
    name: String(bundle.name ?? 'Imported universe').slice(0, 80),
    description: String(bundle.description ?? '').slice(0, 500),
    personal: bundle.personal === true,
    needs: Array.isArray(bundle.needs) ? bundle.needs.map(String) : [],
  };
}
