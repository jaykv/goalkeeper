/**
 * One thing (a Bot, a workflow) as a line of text anyone can paste: no server holds it. The code says
 * what it is in the clear, so whoever reads it knows where it goes before opening it:
 *
 *   gk1.<collection>.<base64url of gzipped JSON>
 *
 * It travels as setup only. What is history, what agents learned, credentials and where it lived here
 * (repository, project) stay behind, and secrets' values are scrubbed by any mod on `ShareHook`.
 * Bringing one in shows it whole first; what runs commands or wakes on its own arrives off unless the
 * person says to keep it.
 */
import { gunzipSync, gzipSync } from 'node:zlib';
import { HttpError, requireString, type IntegrationContext, type Portable } from '@goalkeeper/sdk/server';
import { every } from '@goalkeeper/sdk';
import { ShareHook } from './api.ts';

export const SHARE_FORMAT = 'goalkeeper.share/1';
/** The public page (site/ in this repository, on GitHub Pages) that shows a code to anyone. */
export const PUBLIC_SHARE_PAGE = 'https://jaykv.github.io/goalkeeper/';

/**
 * Where share links point, from GOALKEEPER_SHARE_PAGE: the public page by default, "here" for this
 * goalkeeper's own /share, or any http(s) address that serves a copy of site/.
 */
export function sharePage(setting: string | undefined): string {
  const value = (setting ?? '').trim();
  if (!value) return PUBLIC_SHARE_PAGE;
  if (value === 'here') return 'here';
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' || url.protocol === 'https:') return `${url.origin}${url.pathname}`;
  } catch {}
  return PUBLIC_SHARE_PAGE;
}
const MAX_BYTES = 200_000;
/** Found anywhere in what was pasted: a bare code, a link carrying one, a chat message around it. */
export const CODE = /gk1\.([a-z][a-z0-9-]*)\.([A-Za-z0-9_-]+)/;

export interface Shared {
  format: typeof SHARE_FORMAT;
  kind: string;
  item: Record<string, any>;
}

/** Fields that only mean something on the machine they were made on. */
const LOCAL = ['id', 'createdAt', 'repoId', 'repoIds', 'projectId'];

export interface Ask {
  /** `runs` or `arrive`: ticked to keep. */
  id: 'runs' | 'arrive';
  title: string;
  detail: string;
}

const filled = (v: unknown) => v !== undefined && v !== null && v !== '' && !(typeof v === 'object' && Object.keys(v as object).length === 0);

/** What may travel, and a line for each thing that stayed behind. */
export function forShare(record: Record<string, any>, part: Portable): { item: Record<string, any>; left: string[] } {
  const item = structuredClone(record);
  const left: string[] = [];
  for (const field of [...LOCAL, ...(part.omit ?? []), ...(part.stamp ?? [])]) delete item[field];
  if (part.learned && part.learned !== true) {
    for (const [field, empty] of Object.entries(part.learned)) {
      if (filled(item[field])) left.push(`What it learned (${field})`);
      item[field] = structuredClone(empty);
    }
  }
  for (const field of part.credentials ?? []) {
    if (filled(item[field])) left.push(`Its ${field}: a new one is made where it is added`);
    delete item[field];
  }
  return { item, left };
}

export function encode(kind: string, item: Record<string, any>): string {
  const shared: Shared = { format: SHARE_FORMAT, kind, item };
  return `gk1.${kind}.${gzipSync(JSON.stringify(shared)).toString('base64url')}`;
}

export function decode(text: string): Shared {
  const found = CODE.exec(String(text ?? ''));
  if (!found) throw new HttpError(400, 'Paste a share code (it starts gk1.) or a link that carries one');
  let shared: any;
  try {
    shared = JSON.parse(gunzipSync(Buffer.from(found[2]!, 'base64url'), { maxOutputLength: MAX_BYTES }).toString('utf8'));
  } catch {
    throw new HttpError(400, 'The code is incomplete or damaged: copy all of it');
  }
  if (shared?.format !== SHARE_FORMAT || shared.kind !== found[1] || !shared.item || typeof shared.item !== 'object' || Array.isArray(shared.item)) {
    throw new HttpError(400, 'This is not something this version can read');
  }
  // Whatever it says, it lands as new here.
  for (const field of LOCAL) delete shared.item[field];
  return shared;
}

/** A field as a person would say it, where we know how; otherwise the raw value, which is exact. */
const said = (field: string, value: unknown) =>
  field === 'intervalMinutes' && typeof value === 'number' ? `Wakes ${every(value)}` : field === 'enabled' && value === true ? 'Switched on' : `${field}: ${JSON.stringify(value)}`;

/** What it would run or start doing on its own: each arrives off unless ticked. */
export function asks(item: Record<string, any>, part: Portable): Ask[] {
  const found: Ask[] = [];
  const runs = (part.runs ?? []).filter(field => filled(item[field]));
  if (runs.length) found.push({ id: 'runs', title: 'Keep what it runs on your machine', detail: runs.map(field => `${field}: ${JSON.stringify(item[field])}`).join('; ') });
  const changed = Object.entries(part.arrive ?? {}).filter(([field, value]) => filled(item[field]) && item[field] !== value);
  if (changed.length) found.push({ id: 'arrive', title: 'Keep it switched on as shared', detail: changed.map(([field]) => said(field, item[field])).join('; ') });
  return found;
}

/** The item as it will be added, given what the person ticked. */
export function settle(item: Record<string, any>, part: Portable, keep: string[]): Record<string, any> {
  const out = structuredClone(item);
  if (!keep.includes('runs')) for (const field of part.runs ?? []) delete out[field];
  if (!keep.includes('arrive')) Object.assign(out, structuredClone(part.arrive ?? {}));
  if (part.learned && part.learned !== true) for (const [field, empty] of Object.entries(part.learned)) out[field] = structuredClone(empty);
  for (const field of part.credentials ?? []) delete out[field];
  return out;
}

export interface Placement {
  repoId: string;
  projectId?: string;
  runner?: string;
}

interface Owner {
  collection: string;
  /** The record as kept here, with everything. */
  get(id: string): Record<string, any>;
  /** Adds it through the owner's own checks; returns the new record. */
  add(item: Record<string, any>, placement: Placement): { id: string };
}

/**
 * Lets an integration's records be shared by code, using its manifest's `portable` declaration:
 *   POST /share/<collection>/make   { id }                      → { code, left }
 *   POST /share/<collection>/review { text }                    → { item, asks }
 *   POST /share/<collection>/add    { text, keep, repoId, … }   → { id }
 */
export function shareable(ctx: IntegrationContext, owner: Owner): void {
  const part = ctx.manifest.portable?.find(p => p.collection === owner.collection);
  if (!part) throw new Error(`${ctx.manifest.id} does not declare "${owner.collection}" portable`);
  const base = `/share/${owner.collection}`;
  const read = (body: any) => {
    const shared = decode(requireString(body, 'text'));
    if (shared.kind !== owner.collection) throw new HttpError(400, `This is not one of ${part.label}`);
    return shared.item;
  };
  ctx.route('POST', `${base}/make`, ({ body }) => {
    const { item, left } = forShare(owner.get(requireString(body, 'id')), part);
    const scrubbed = ctx.hooks.filterSync(ShareHook, { collection: owner.collection, item }).item;
    return { code: encode(owner.collection, scrubbed), left };
  });
  ctx.route('POST', `${base}/review`, ({ body }) => {
    const item = read(body);
    return { kind: owner.collection, label: part.label, item, asks: asks(item, part), risky: part.risky };
  });
  ctx.route('POST', `${base}/add`, ({ body }) => {
    const keep = Array.isArray(body.keep) ? body.keep.map(String) : [];
    const item = settle(read(body), part, keep);
    const placement: Placement = { repoId: requireString(body, 'repoId'), projectId: body.projectId || undefined, runner: body.runner || undefined };
    return owner.add(item, placement);
  });
}
