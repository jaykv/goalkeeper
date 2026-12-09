/**
 * AGENTS.md: "One process, files for state. Do not add a service to deploy; make it an integration that
 * stays off without its environment." And: "Never skip or `allow` a check to get green."
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { files } from './boundaries.ts';
import { product, root } from './helpers.ts';

describe('one process', () => {
  it('deploys as one service', () => {
    const compose = parse(readFileSync(join(root, 'docker-compose.yml'), 'utf8'));
    expect(Object.keys(compose.services)).toEqual(['goalkeeper']);
  });

  it('keeps every integration off while a setting it needs is missing, even when turned on', async () => {
    const p = await product(() => {});
    const loose = p.kernel.list().filter(i => i.missing.length > 0 && i.active);
    expect(loose.map(i => i.id)).toEqual([]);
    // Some do need settings this test does not give, so the check is still looking at something.
    expect(p.kernel.list().filter(i => i.missing.length > 0).length).toBeGreaterThan(0);
    await p.kernel.stop();
  });
});

describe('vet', () => {
  it('has no check allowed to fail', () => {
    for (const file of [join(root, 'vet.config.ts'), ...files(join(root, 'flows'))]) expect(readFileSync(file, 'utf8'), file).not.toMatch(/\ballow\b/);
  });
});
