/**
 * Architecture checks that a command decides, so no agent has to remember them. AGENTS.md says the
 * kernel and shell hold no features, and an integration reaches another through its `api.ts`. The
 * first holds everywhere. The second has older exceptions, kept in a list that may only shrink: a
 * new reach into another integration's insides fails here, and one that went away must be crossed
 * off, so the list never hides a new one.
 */
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { files, imports, reaches } from './boundaries.ts';
import { root } from './helpers.ts';

const KNOWN = join(root, 'test/fixtures/boundaries.json');

describe('boundaries', () => {
  it('keeps features out of the kernel and the shell', () => {
    const offenders = files(join(root, 'packages')).filter(f => imports(f).some(s => /(^|\/)integrations\//.test(s)));
    expect(offenders.map(f => relative(root, f))).toEqual([]);
  });

  it('reaches into another integration only through its api.ts, or a known older exception', () => {
    const known: string[] = JSON.parse(readFileSync(KNOWN, 'utf8'));
    const now = reaches();
    // New: use the other integration's api.ts (add to it there), or a hook. Gone: delete the line.
    expect({ new: now.filter(r => !known.includes(r)), gone: known.filter(r => !now.includes(r)) }).toEqual({ new: [], gone: [] });
  });
});
