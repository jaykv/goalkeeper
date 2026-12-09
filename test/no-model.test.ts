/**
 * AGENTS.md: "Tests and the vet harness must never start a real model: `test/helpers.ts` leaves the
 * runners out." Both start the product through `product()`, so what it offers is what they can run.
 */
import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { files } from './boundaries.ts';
import { product, root } from './helpers.ts';

describe('tests never start a real model', () => {
  it('offers only the scripted agent, with every integration on', async () => {
    const p = await product(() => {});
    expect((await p.call<{ id: string }[]>('GET', '/runners')).map(r => r.id)).toEqual(['scripted']);
    await p.kernel.stop();
  });

  it('registers a runner only from a runner integration, or from Your agents once a person turns one on', () => {
    // A new place that registers a runner must be left out by test/helpers.ts too: name it runner-*.
    const registering = files(join(root, 'integrations'))
      .filter(f => /\.(ts|mjs)$/.test(f) && /\bregisterRunner\(/.test(readFileSync(f, 'utf8')))
      .map(f => relative(join(root, 'integrations'), f).split('/')[0]!)
      .filter(id => id !== 'sessions' && !id.startsWith('runner-'));
    expect(registering).toEqual(['harnesses']);
  });

  it('starts the vet harness through product(), never a kernel of its own', () => {
    for (const file of files(join(root, 'test', 'vet'))) {
      const source = readFileSync(file, 'utf8');
      expect(source, relative(root, file)).not.toMatch(/new (Kernel|Universes)\(|discoverIntegrations\(/);
    }
    expect(readFileSync(join(root, 'vet.config.ts'), 'utf8')).toMatch(/test\/vet\//);
  });
});
