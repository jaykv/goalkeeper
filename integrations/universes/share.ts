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
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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

/**
 * About the share itself, after the Standard Agents spec's package metadata: which version of the
 * thing this is, when it was made, who says they made it, and what it needs where it lands. Every
 * field is optional, so codes from before it still open.
 */
export interface About {
  /** Goes up each time the thing is shared after a change. */
  version?: number;
  madeAt?: number;
  /** A name the sharer typed. Nothing checks it. */
  author?: string;
  /** Integrations and agents it uses: `slack`, `runner:standard-agents`. */
  requires?: string[];
}

export interface Shared {
  format: typeof SHARE_FORMAT;
  kind: string;
  item: Record<string, any>;
  about?: About;
}

/** One thing it will do where it lands, said plainly. */
export interface Disclosure {
  /** `asks`: a point where it waits for you. `stops`: a limit on how long it keeps going. */
  what: 'runs' | 'calls' | 'does' | 'uses' | 'asks' | 'stops';
  detail: string;
}

const host = (url: string) => {
  try {
    return new URL(url).host || url;
  } catch {
    return url;
  }
};

/**
 * Everything in it that acts outside goalkeeper or picks an agent, found anywhere in the record: the
 * commands it runs, the addresses it calls, the actions it takes and the agents it asks for. A
 * person sees all of it before adding, as the spec asks of a composed agent's hooks.
 */
export function discloses(item: Record<string, any>): { disclosures: Disclosure[]; requires: string[] } {
  const disclosures: Disclosure[] = [];
  const requires = new Set<string>();
  const seen = new Set<string>();
  const add = (what: Disclosure['what'], detail: string) => {
    if (seen.has(`${what}:${detail}`)) return;
    seen.add(`${what}:${detail}`);
    disclosures.push({ what, detail });
  };
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) return value.forEach(walk);
    if (!value || typeof value !== 'object') return;
    const o = value as Record<string, any>;
    if (typeof o.command === 'string' && o.command.trim()) add('runs', o.command.trim());
    if (o.kind === 'http' && typeof o.url === 'string') add('calls', `${o.method ?? 'GET'} ${host(o.url)}`);
    if (o.kind === 'action' && typeof o.action === 'string') {
      add('does', o.action);
      requires.add(o.action.split('.')[0]!);
    }
    if (typeof o.runner === 'string' && o.runner) {
      add('uses', typeof o.model === 'string' && o.model ? `${o.runner} · ${o.model}` : o.runner);
      requires.add(`runner:${o.runner}`);
    }
    if (typeof o.fallback === 'string' && o.fallback) {
      add('uses', `fallback chain ${o.fallback}`);
      requires.add(`fallback:${o.fallback}`);
    }
    const title = typeof o.title === 'string' ? `"${o.title}"` : 'A step';
    if (o.kind === 'approval') add('asks', `${title}: waits for your yes${o.merge ? ', then merges or pushes' : ''}`);
    if (o.kind === 'parallel' && o.pick === 'you') add('asks', `${title}: you pick the branch that wins`);
    if (typeof o.askFirst === 'string' && o.askFirst.trim()) add('asks', `Before ${o.askFirst.trim().replace(/^[A-Z](?=[a-z])/, c => c.toLowerCase())}`);
    if (o.kind === 'repeat' && Number.isFinite(o.rounds)) add('stops', `${title}: at most ${o.rounds} rounds${o.patience ? `, or after ${o.patience} in a row that did not help` : ''}`);
    if (o.kind === 'check' && o.onFail === 'fix') add('stops', `${title}: the agent tries to fix a failure up to ${o.attempts ?? 2} times`);
    Object.values(o).forEach(walk);
  };
  walk(item);
  return { disclosures, requires: [...requires].sort() };
}

const cleanAbout = (about: any): About | undefined => {
  if (!about || typeof about !== 'object' || Array.isArray(about)) return undefined;
  const out: About = {};
  if (Number.isInteger(about.version) && about.version > 0) out.version = about.version;
  if (Number.isFinite(about.madeAt)) out.madeAt = about.madeAt;
  if (typeof about.author === 'string' && about.author.trim()) out.author = about.author.trim().slice(0, 60);
  if (Array.isArray(about.requires)) out.requires = about.requires.filter((r: unknown) => typeof r === 'string').map((r: string) => r.slice(0, 80)).slice(0, 30);
  return Object.keys(out).length ? out : undefined;
};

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

export function encode(kind: string, item: Record<string, any>, about?: About): string {
  const shared: Shared = { format: SHARE_FORMAT, kind, item, ...(about && { about }) };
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
  const about = cleanAbout(shared.about);
  return { format: shared.format, kind: shared.kind, item: shared.item, ...(about && { about }) };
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
  const opened = (body: any) => {
    const shared = decode(requireString(body, 'text'));
    if (shared.kind !== owner.collection) throw new HttpError(400, `This is not one of ${part.label}`);
    return shared;
  };
  const read = (body: any) => opened(body).item;
  /** The version each record was last shared at, and what it was then. */
  const versionsFile = join(ctx.dataDir, `share-versions-${owner.collection}.json`);
  const versions = (): Record<string, { version: number; hash: string }> => (existsSync(versionsFile) ? JSON.parse(readFileSync(versionsFile, 'utf8')) : {});
  ctx.route('POST', `${base}/make`, ({ body }) => {
    const id = requireString(body, 'id');
    const { item, left } = forShare(owner.get(id), part);
    const scrubbed = ctx.hooks.filterSync(ShareHook, { collection: owner.collection, item }).item;
    const hash = createHash('sha256').update(JSON.stringify(scrubbed)).digest('hex');
    const known = versions();
    const last = known[id];
    const version = !last ? 1 : last.hash === hash ? last.version : last.version + 1;
    if (last?.hash !== hash) writeFileSync(versionsFile, JSON.stringify({ ...known, [id]: { version, hash } }), { mode: 0o600 });
    const author = typeof body.author === 'string' && body.author.trim() ? body.author.trim().slice(0, 60) : undefined;
    const { requires } = discloses(scrubbed);
    const about: About = { version, madeAt: Date.now(), ...(author && { author }), requires: [ctx.manifest.id, ...requires] };
    return { code: encode(owner.collection, scrubbed, about), left, version };
  });
  ctx.route('POST', `${base}/review`, ({ body }) => {
    const { item, about } = opened(body);
    return { kind: owner.collection, label: part.label, item, asks: asks(item, part), risky: part.risky, about, ...discloses(item) };
  });
  ctx.route('POST', `${base}/add`, ({ body }) => {
    const keep = Array.isArray(body.keep) ? body.keep.map(String) : [];
    const item = settle(read(body), part, keep);
    const placement: Placement = { repoId: requireString(body, 'repoId'), projectId: body.projectId || undefined, runner: body.runner || undefined };
    return owner.add(item, placement);
  });
}
