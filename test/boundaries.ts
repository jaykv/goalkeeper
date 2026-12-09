/** Reads which files import what, for test/boundaries.test.ts. */
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { root } from './helpers.ts';

const SOURCE = /\.(ts|tsx|mjs)$/;

export function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (entry.name === 'node_modules' || entry.name.startsWith('.')) return [];
    const path = join(dir, entry.name);
    return entry.isDirectory() ? files(path) : SOURCE.test(entry.name) ? [path] : [];
  });
}

export const imports = (file: string) => [...readFileSync(file, 'utf8').matchAll(/(?:from|import)\s*\(?\s*'([^']+)'/g)].map(m => m[1]!);

/**
 * "bots/service.ts -> repos/sandbox.ts" for each import of another integration's file other than its
 * public faces: `api.ts` (types, hooks, services and server helpers) and, from a page, `ui.tsx` (the
 * parts of its pages others may show). The server never loads a ui.tsx.
 */
export function reaches(): string[] {
  const base = join(root, 'integrations');
  const found = new Set<string>();
  for (const file of files(base)) {
    const from = relative(base, file);
    const own = from.split('/')[0];
    for (const spec of imports(file)) {
      const match = /^\.\.\/([a-z0-9-]+)\/(.+)$/.exec(spec);
      if (!match || match[1] === own || match[2] === 'api.ts' || (match[2] === 'ui.tsx' && from.endsWith('.tsx'))) continue;
      found.add(`${from} -> ${match[1]}/${match[2]}`);
    }
  }
  return [...found].sort();
}

