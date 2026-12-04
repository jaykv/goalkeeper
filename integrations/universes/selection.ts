/**
 * Choosing what travels. The same ids work when packaging and when bringing in, so one person can
 * leave something out of what they share, and another take only part of what they are given.
 *
 *   record:<collection>:<id>   one record
 *   state:<integration>        whether it is on, and its settings
 *   own:<folder>               one of your own integrations, code and all
 */
import type { IntegrationManifest } from '@goalkeeper/sdk/server';
import type { Bundle } from './format.ts';

export interface OutlineGroup {
  label: string;
  items: { id: string; label: string }[];
}

export const labelOf = (r: Record<string, any>) => String(r.name ?? r.title ?? r.text ?? r.id).slice(0, 80);

const ownFolder = (path: string) => /^integrations\/([^/]+)\//.exec(path)?.[1];

export function ownManifests(bundle: Bundle): (IntegrationManifest & { folder: string })[] {
  return Object.entries(bundle.files).flatMap(([path, content]) => {
    const folder = ownFolder(path);
    if (!folder || path !== `integrations/${folder}/integration.json`) return [];
    try {
      const manifest = JSON.parse(Buffer.from(content, 'base64').toString('utf8'));
      return typeof manifest.id === 'string' ? [{ ...(manifest as IntegrationManifest), folder }] : [];
    } catch {
      return [];
    }
  });
}

/** Everything in a bundle that can be taken or left, by group. */
export function outline(bundle: Bundle, manifests: IntegrationManifest[]): OutlineGroup[] {
  const own = ownManifests(bundle);
  const all = [...manifests, ...own];
  const groups: OutlineGroup[] = Object.entries(bundle.records).map(([collection, records]) => ({
    label: all.flatMap(m => m.portable ?? []).find(p => p.collection === collection)?.label ?? collection,
    items: records.map(r => ({ id: `record:${collection}:${r.id}`, label: labelOf(r) })),
  }));
  const states = [...new Set([...Object.keys(bundle.integrations.choices), ...Object.keys(bundle.integrations.settings)])]
    .filter(id => !own.some(m => m.id === id))
    .sort();
  if (states.length) {
    groups.push({ label: 'Integrations switched on or off, and their settings', items: states.map(id => ({ id: `state:${id}`, label: manifests.find(m => m.id === id)?.name ?? id })) });
  }
  const folders = [...new Set(Object.keys(bundle.files).flatMap(path => ownFolder(path) ?? []))];
  if (folders.length) {
    groups.push({ label: 'Your own integrations', items: folders.map(folder => ({ id: `own:${folder}`, label: own.find(m => m.folder === folder)?.name ?? folder })) });
  }
  return groups.filter(g => g.items.length);
}

/** The bundle without what was left out, and what had to go with it. */
export function without(bundle: Bundle, exclude: string[]): { bundle: Bundle; alsoLeft: string[] } {
  const out = new Set(exclude);
  const alsoLeft: string[] = [];
  const goneRepos = new Set((bundle.records.repos ?? []).filter(r => out.has(`record:repos:${r.id}`)).map(r => r.id));

  const records: Bundle['records'] = {};
  for (const [collection, list] of Object.entries(bundle.records)) {
    const kept = list.flatMap(record => {
      if (out.has(`record:${collection}:${record.id}`)) return [];
      if (record.repoId && goneRepos.has(record.repoId)) {
        alsoLeft.push(`“${labelOf(record)}” works in a repository that is left out`);
        return [];
      }
      return [Array.isArray(record.repoIds) ? { ...record, repoIds: record.repoIds.filter((id: string) => !goneRepos.has(id)) } : record];
    });
    if (kept.length) records[collection] = kept;
  }

  const own = ownManifests(bundle);
  const goneOwn = new Set(own.filter(m => out.has(`own:${m.folder}`)).map(m => m.id));
  const files = Object.fromEntries(
    Object.entries(bundle.files).filter(([path]) => {
      const folder = ownFolder(path);
      if (folder) return !out.has(`own:${folder}`);
      const plugin = /^plugins\/([^/]+)\//.exec(path)?.[1];
      return !plugin || !out.has(`record:plugins:${plugin}`);
    }),
  );
  const keep = <T,>(values: Record<string, T>) => Object.fromEntries(Object.entries(values).filter(([id]) => !out.has(`state:${id}`) && !goneOwn.has(id)));
  return {
    bundle: { ...bundle, records, files, integrations: { choices: keep(bundle.integrations.choices), settings: keep(bundle.integrations.settings) } },
    alsoLeft,
  };
}
