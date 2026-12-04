/** Reading a universe out of its folder, saying what bringing one in would do, and writing it. */
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, relative, isAbsolute } from 'node:path';
import type { IntegrationManifest, Portable, UniverseHost, Vault } from '@goalkeeper/sdk/server';
import { HttpError } from '@goalkeeper/sdk/server';
import { git } from '../repos/git.ts';
import { parseRemote } from '../repos/hosts.ts';
import { FORMAT, MAX_BYTES, type Bundle } from './format.ts';
import { labelOf, outline, ownManifests, type OutlineGroup } from './selection.ts';

const FILE_ROOTS = ['plugins', 'integrations'];

function readSealed<T>(path: string, vault: Vault, otherwise: T): T {
  if (!existsSync(path)) return otherwise;
  const text = readFileSync(path, 'utf8');
  return JSON.parse(vault.isSealed(text) ? vault.open(text) : text);
}

/** Built-in declarations, plus those of the universe's own integrations. */
function declared(manifests: IntegrationManifest[]) {
  const found = new Map<string, Portable>();
  for (const manifest of manifests) {
    for (const part of manifest.portable ?? []) {
      if (/^[a-z][a-z0-9-]*$/.test(part.collection) && !found.has(part.collection)) found.set(part.collection, part);
    }
  }
  return found;
}

const filled = (v: unknown) => v !== undefined && v !== null && v !== '' && !(typeof v === 'object' && Object.keys(v as object).length === 0);
function readFiles(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  let size = 0;
  const walk = (path: string) => {
    for (const name of readdirSync(path).sort()) {
      if (name === '.git' || name === 'node_modules' || name.startsWith('.new-')) continue;
      const full = join(path, name);
      const stat = lstatSync(full);
      if (stat.isDirectory()) walk(full);
      else if (stat.isFile()) {
        size += stat.size;
        if (size > MAX_BYTES / 2) throw new HttpError(413, 'Its plugins and integrations are too large to package');
        files[relative(dir, full).split('\\').join('/')] = readFileSync(full).toString('base64');
      }
    }
  };
  for (const root of FILE_ROOTS) if (existsSync(join(dir, root))) walk(join(dir, root));
  return files;
}

export interface ExportOptions {
  name: string;
  description: string;
  personal: boolean;
  /** Include what agents have learned. */
  learned: boolean;
}

/** `needs` are tied to their item, so that leaving it out also drops the need. */
export function exportBundle(host: UniverseHost, id: string, { name, description, personal, learned }: ExportOptions): { bundle: Bundle; needs: { item: string; text: string }[] } {
  const dir = host.dir(id);
  const vault = host.vault(id);
  const manifests = host.manifests();
  const needs: { item: string; text: string }[] = [];
  const trusted = host.list().find(u => u.id === id)?.trusted === true;
  const records: Bundle['records'] = {};
  for (const [collection, part] of declared(manifests)) {
    if (part.learned === true && !learned) continue;
    const kept: Record<string, any>[] = [];
    for (const original of readSealed<Record<string, any>[]>(join(dir, 'data', `${collection}.json`), vault, [])) {
      // The app's own, remade wherever it is needed.
      if (original.hidden) continue;
      const record = { ...original };
      for (const field of part.omit ?? []) delete record[field];
      if (part.learned && part.learned !== true && !learned) Object.assign(record, part.learned);
      if (collection === 'repos' && !personal) {
        // A local path says who you are; a clone inside the universe means nothing elsewhere.
        delete record.path;
        if (record.url) record.url = String(record.url).replace(/\/\/[^/@]*@/, '//');
      }
      if (!personal && part.credentials?.some(field => filled(record[field]))) {
        needs.push({ item: `record:${collection}:${record.id}`, text: `${part.label}: ${labelOf(record)}${record.hosts ? ` (for ${record.hosts.join(', ')})` : ''}` });
        continue;
      }
      kept.push(record);
    }
    if (kept.length) records[collection] = kept;
  }

  const choices = readSealed<Record<string, boolean>>(join(dir, 'integration-choices.json'), vault, {});
  const settings = readSealed<Record<string, Record<string, string>>>(join(dir, 'data', 'integration-settings.json'), vault, {});
  for (const manifest of manifests) {
    for (const variable of manifest.env ?? []) {
      const mine = settings[manifest.id]?.[variable.name];
      if (mine !== undefined && variable.secret && !personal) {
        delete settings[manifest.id]![variable.name];
        needs.push({ item: `state:${manifest.id}`, text: `${manifest.name}: ${variable.name}` });
      }
      if (mine !== undefined) continue;
      // Set on the server rather than in the app. Your own, locked copy takes it along, unless this
      // universe was brought in from someone else and so never had the server's credentials.
      const given = host.fromEnvironment(variable.name);
      if (!given) continue;
      if (personal && trusted) (settings[manifest.id] ??= {})[variable.name] = given;
      else needs.push({ item: `state:${manifest.id}`, text: `${manifest.name}: ${variable.name}, from this server's environment` });
    }
  }
  for (const [key, value] of Object.entries(settings)) if (!Object.keys(value).length) delete settings[key];
  return { bundle: { format: FORMAT, name, description, personal, integrations: { choices, settings }, records, files: readFiles(dir), needs: [] }, needs };
}

export interface ReviewItem {
  id: string;
  title: string;
  detail: string;
}

export interface RepoPlan {
  id: string;
  name: string;
  url?: string;
  /** A folder on this machine that already is this repository. */
  path?: string;
}

export interface Review {
  name: string;
  description: string;
  personal: boolean;
  /** Off unless the person says yes: each runs something, sends something or removes a safeguard. */
  ask: ReviewItem[];
  contents: { label: string; entries: string[] }[];
  repos: RepoPlan[];
  needs: string[];
  /** Everything that can be taken or left. */
  outline: OutlineGroup[];
}

export type RepoChoice = { path: string } | { clone: true } | { skip: true };

const isRepo = (path: string) => isAbsolute(path) && existsSync(join(path, '.git'));

function checkSafe(bundle: Bundle) {
  for (const path of Object.keys(bundle.files)) {
    const clean = posix.normalize(path);
    if (clean !== path || path.startsWith('/') || path.includes('\\') || path.split('/').includes('..') || !FILE_ROOTS.includes(path.split('/')[0]!) || path.includes('/.git/')) {
      throw new HttpError(400, `It holds a file that would land outside the universe: ${path}`);
    }
  }
  for (const [collection, list] of Object.entries(bundle.records)) {
    for (const record of list) {
      // Ids become file and folder names.
      if (typeof record.id !== 'string' || !/^[A-Za-z0-9_][A-Za-z0-9_.:@ -]{0,120}$/.test(record.id) || record.id.includes('..')) {
        throw new HttpError(400, `It holds a record in "${collection}" with an unusable id`);
      }
    }
  }
}

export function review(bundle: Bundle, manifests: IntegrationManifest[]): Review {
  checkSafe(bundle);
  const own = ownManifests(bundle);
  const everything = [...manifests, ...own];
  const parts = declared(everything);
  const ask: ReviewItem[] = [];
  for (const manifest of own) {
    ask.push({ id: `integration:${manifest.id}`, title: `Run its own integration "${manifest.name ?? manifest.id}"`, detail: 'Code that runs with everything the server can do. Read it first.' });
  }
  for (const manifest of manifests) {
    const choice = bundle.integrations.choices[manifest.id];
    if (choice === true && manifest.defaultOff) ask.push({ id: `integration:${manifest.id}`, title: `Turn on ${manifest.name}`, detail: manifest.description });
    if (choice === false && manifest.protective) ask.push({ id: `integration-off:${manifest.id}`, title: `Turn OFF ${manifest.name}`, detail: `Removes a safeguard: ${manifest.description}` });
    const values = bundle.integrations.settings[manifest.id];
    if (values && Object.keys(values).length) {
      const shown = Object.entries(values).map(([name, value]) => `${name} = ${manifest.env?.find(v => v.name === name)?.secret ? '(hidden)' : String(value).slice(0, 200)}`);
      ask.push({ id: `settings:${manifest.id}`, title: `Apply settings of ${manifest.name}`, detail: shown.join('; ') });
    }
  }
  const contents: Review['contents'] = [];
  for (const [collection, list] of Object.entries(bundle.records)) {
    const part = parts.get(collection);
    if (!part || !list.length) continue;
    // What agents will be told is shown in full: it steers them.
    contents.push({ label: part.label, entries: list.map(r => [labelOf(r), r.goal ?? r.body ?? r.prompt].filter(Boolean).join(': ').slice(0, 600)) });
    for (const record of list) {
      const what = `${part.label} “${labelOf(record)}”`;
      if (part.risky) ask.push({ id: `record:${collection}:${record.id}`, title: `Add ${what}`, detail: `${part.risky}. ${record.baseUrl ?? record.prompt ?? record.hosts?.join(', ') ?? ''}`.trim() });
      const runs = (part.runs ?? []).filter(field => filled(record[field]));
      if (runs.length) ask.push({ id: `runs:${collection}:${record.id}`, title: `Allow what ${what} runs or reaches`, detail: runs.map(field => `${field}: ${JSON.stringify(record[field])}`).join('; ') });
      const changed = Object.entries(part.arrive ?? {}).filter(([field, value]) => filled(record[field]) && record[field] !== value);
      if (changed.length) ask.push({ id: `arrive:${collection}:${record.id}`, title: `Keep ${what} switched on`, detail: changed.map(([field]) => `${field}: ${JSON.stringify(record[field])}`).join('; ') });
    }
  }
  const repos = (bundle.records.repos ?? []).map(r => ({
    id: r.id as string,
    name: String(r.name ?? r.id),
    url: typeof r.url === 'string' ? r.url : undefined,
    path: !r.url && typeof r.path === 'string' && isRepo(r.path) ? r.path : undefined,
  }));
  return { name: bundle.name, description: bundle.description, personal: bundle.personal, ask, contents, repos, needs: bundle.needs, outline: outline(bundle, manifests) };
}

export interface ImportDecisions {
  /** Ids from the review, or everything. */
  approve: string[] | 'all';
  repos: Record<string, RepoChoice>;
}

/** Writes into a universe that is not running. Returns what was left out, and why. */
export function applyBundle(host: UniverseHost, id: string, bundle: Bundle, { approve, repos }: ImportDecisions): string[] {
  checkSafe(bundle);
  const dir = host.dir(id);
  const vault = host.vault(id);
  const yes = (item: string) => approve === 'all' || approve.includes(item);
  const skipped: string[] = [];
  const own = ownManifests(bundle);
  const manifests = [...host.manifests(), ...own];
  const parts = declared(manifests);
  mkdirSync(join(dir, 'data'), { recursive: true, mode: 0o700 });

  for (const [path, content] of Object.entries(bundle.files)) {
    const target = join(dir, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, Buffer.from(content, 'base64'));
  }

  // Repositories first: records that name one that did not come are left out with it.
  const missing = new Set<string>();
  const arrivedRepos: Record<string, any>[] = [];
  for (const record of bundle.records.repos ?? []) {
    const choice: RepoChoice = repos[record.id] ?? (record.url ? { clone: true } : record.path && isRepo(record.path) ? { path: record.path } : { skip: true });
    try {
      if ('skip' in choice) throw new Error('not brought');
      if ('path' in choice) {
        if (!isRepo(choice.path)) throw new Error(`${choice.path} is not a git repository`);
        arrivedRepos.push({ ...record, url: undefined, path: git(choice.path, 'rev-parse', '--show-toplevel').trim() });
      } else {
        const url = String(record.url ?? '');
        parseRemote(url);
        const root = join(dir, 'repos');
        mkdirSync(root, { recursive: true });
        const target = join(root, record.id);
        if (!existsSync(target)) git(root, '-c', 'protocol.ext.allow=never', 'clone', '--quiet', '--', url, record.id);
        arrivedRepos.push({ ...record, path: target });
      }
    } catch (error) {
      missing.add(record.id);
      skipped.push(`Repository ${record.name ?? record.id}: ${(error as { stderr?: string }).stderr || (error as Error).message}`);
    }
  }

  const here = new Set([...arrivedRepos, ...readSealed<Record<string, any>[]>(join(dir, 'data', 'repos.json'), vault, [])].map(r => r.id));
  for (const [collection, list] of Object.entries(bundle.records)) {
    const part = parts.get(collection);
    if (!part) {
      skipped.push(`${collection}: nothing installed here keeps these`);
      continue;
    }
    const path = join(dir, 'data', `${collection}.json`);
    const existing = new Map(readSealed<Record<string, any>[]>(path, vault, []).map(r => [r.id, r]));
    for (const incoming of collection === 'repos' ? arrivedRepos : list) {
      if (part.risky && !yes(`record:${collection}:${incoming.id}`)) continue;
      const record = { ...incoming };
      if (record.repoId && (missing.has(record.repoId) || !here.has(record.repoId))) {
        skipped.push(`${part.label} “${labelOf(record)}”: its repository was not brought`);
        continue;
      }
      if (Array.isArray(record.repoIds)) record.repoIds = record.repoIds.filter((r: string) => !missing.has(r));
      const before = existing.get(record.id);
      if (!yes(`runs:${collection}:${record.id}`)) for (const field of part.runs ?? []) delete record[field];
      if (!yes(`arrive:${collection}:${record.id}`)) Object.assign(record, part.arrive);
      if (part.learned && part.learned !== true) for (const [field, empty] of Object.entries(part.learned)) record[field] ??= before?.[field] ?? empty;
      for (const field of part.stamp ?? []) record[field] = Date.now();
      // An update keeps what is history here.
      for (const field of part.omit ?? []) if (before?.[field] !== undefined) record[field] = before[field];
      existing.set(record.id, record);
    }
    const text = JSON.stringify([...existing.values()]);
    writeFileSync(path, part.credentials ? vault.seal(text) : text, { mode: 0o600 });
  }

  const choicesPath = join(dir, 'integration-choices.json');
  const choices = { ...readSealed<Record<string, boolean>>(choicesPath, vault, {}), ...bundle.integrations.choices };
  for (const manifest of host.manifests()) {
    if (choices[manifest.id] === true && manifest.defaultOff && !yes(`integration:${manifest.id}`)) delete choices[manifest.id];
    if (choices[manifest.id] === false && manifest.protective && !yes(`integration-off:${manifest.id}`)) delete choices[manifest.id];
  }
  // Its own code stays off unless asked for, whatever the bundle says.
  for (const manifest of own) choices[manifest.id] = yes(`integration:${manifest.id}`);
  writeFileSync(choicesPath, JSON.stringify(choices));

  const settingsPath = join(dir, 'data', 'integration-settings.json');
  const settings = readSealed<Record<string, Record<string, string>>>(settingsPath, vault, {});
  for (const [integration, values] of Object.entries(bundle.integrations.settings)) {
    if (yes(`settings:${integration}`)) settings[integration] = { ...settings[integration], ...values };
  }
  writeFileSync(settingsPath, vault.seal(JSON.stringify(settings)), { mode: 0o600 });
  return skipped;
}

// ---- kept in a git repository ----

export const FOLDER = '.goalkeeper/universes';
export const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'universe';

export function universesIn(repoPath: string): { file: string; name: string; description: string }[] {
  const dir = join(repoPath, FOLDER);
  if (!existsSync(dir) || lstatSync(dir).isSymbolicLink()) return [];
  return readdirSync(dir)
    .filter(file => /^[a-z0-9-]+\.json$/.test(file))
    .flatMap(file => {
      try {
        const parsed = JSON.parse(readInRepo(repoPath, file));
        return [{ file, name: String(parsed.name), description: String(parsed.description ?? '') }];
      } catch {
        return [];
      }
    });
}

export function readInRepo(repoPath: string, file: string): string {
  if (!/^[a-z0-9-]+\.json$/.test(file)) throw new HttpError(400, 'Not a universe file');
  const path = join(repoPath, FOLDER, file);
  if (!existsSync(path) || !lstatSync(path).isFile() || lstatSync(path).size > MAX_BYTES) throw new HttpError(404, 'No such universe file');
  return readFileSync(path, 'utf8');
}

/** Writes the one file and commits only it. Pushing is yours to do. */
export function saveInRepo(repoPath: string, name: string, text: string, commit: boolean): string {
  const file = `${slug(name)}.json`;
  const relativePath = `${FOLDER}/${file}`;
  for (const part of ['.goalkeeper', FOLDER, relativePath]) {
    const path = join(repoPath, part);
    if (existsSync(path) && lstatSync(path).isSymbolicLink()) throw new HttpError(409, `${part} is a link: not writing through it`);
  }
  mkdirSync(join(repoPath, FOLDER), { recursive: true });
  writeFileSync(join(repoPath, relativePath), text);
  if (commit) {
    git(repoPath, 'add', '--', relativePath);
    const changed = execFileSync('git', ['status', '--porcelain', '--', relativePath], { cwd: repoPath, encoding: 'utf8' }).trim();
    if (changed) git(repoPath, 'commit', '-q', '-m', `Universe: ${name}`, '--', relativePath);
  }
  return relativePath;
}
