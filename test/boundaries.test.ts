/**
 * Architecture checks that a command decides, so no agent has to remember them. AGENTS.md says the
 * kernel and shell hold no features, and an integration reaches another only through its public
 * faces: `api.ts`, and from a page its `ui.tsx`.
 */
import { basename, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { files, imports, reaches } from './boundaries.ts';
import { root } from './helpers.ts';

describe('boundaries', () => {
  it('keeps features out of the kernel and the shell', () => {
    const offenders = files(join(root, 'packages')).filter(f => imports(f).some(s => /(^|\/)integrations\//.test(s)));
    expect(offenders.map(f => relative(root, f))).toEqual([]);
  });

  it('reaches into another integration only through its api.ts, or from a page its ui.tsx', () => {
    // Add what you need to the other integration's api.ts or ui.tsx, or use a hook.
    expect(reaches()).toEqual([]);
  });

  it('keeps pages out of api.ts, so the server never loads React', () => {
    const apis = files(join(root, 'integrations')).filter(f => basename(f) === 'api.ts');
    expect(apis.filter(f => imports(f).some(s => s.endsWith('.tsx'))).map(f => relative(root, f))).toEqual([]);
  });
});
