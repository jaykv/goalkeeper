import { chmodSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Onboarding } from '../integrations/onboarding/api.ts';
import { gitRepo, product, tmp } from './helpers.ts';

/** A gh that says it is signed in, and a glab that says it is not. */
let path: string | undefined;
beforeEach(() => {
  const bin = tmp();
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho "  ✓ Logged in to github.com account octo (keyring)" >&2\n`);
  writeFileSync(join(bin, 'glab'), `#!/bin/sh\necho "x Not logged in" >&2; exit 1\n`);
  chmodSync(join(bin, 'gh'), 0o755);
  chmodSync(join(bin, 'glab'), 0o755);
  path = process.env.PATH;
  process.env.PATH = `${bin}:${path}`;
});
afterEach(() => {
  process.env.PATH = path;
});

const step = (o: Onboarding, id: string) => o.steps.find(s => s.id === id)!;

describe('getting started', () => {
  it('follows what is set up, from a fresh server to a first Bot', async () => {
    const { kernel, call } = await product(() => {});
    try {
      let o = await call<Onboarding>('GET', '/onboarding?fresh=1');
      expect(o.fresh).toBe(true);
      expect(o.dismissed).toBe(false);
      expect(step(o, 'host')).toMatchObject({ done: true, detail: 'Signed in to GitHub as octo' });
      expect(step(o, 'repo').done).toBe(false);
      // The scripted agent stands in for a model, and is ready.
      expect(step(o, 'model').done).toBe(true);
      expect(step(o, 'first').done).toBe(false);
      expect(o.complete).toBe(false);

      const repo = await call('POST', '/repos', { path: gitRepo() });
      o = await call<Onboarding>('GET', '/onboarding');
      expect(o.fresh).toBe(false);
      expect(step(o, 'repo').done).toBe(true);

      await call('POST', '/bots', { name: 'Green Bot', repoId: repo.id, runner: 'scripted', goal: 'Stay green', measure: 'Tests pass' });
      o = await call<Onboarding>('GET', '/onboarding');
      expect(step(o, 'first')).toMatchObject({ done: true, detail: 'Green Bot' });
      expect(o.complete).toBe(true);
    } finally {
      await kernel.stop();
    }
  });

  it('remembers skipped steps and a closed guide', async () => {
    const { kernel, call } = await product(() => {});
    try {
      let o = await call<Onboarding>('POST', '/onboarding', { skip: 'repo' });
      expect(step(o, 'repo').skipped).toBe(true);
      o = await call<Onboarding>('POST', '/onboarding', { skip: 'first', dismissed: true });
      expect(o.complete).toBe(true);
      expect(o.dismissed).toBe(true);
      o = await call<Onboarding>('POST', '/onboarding', { unskip: 'repo', dismissed: false });
      expect(step(o, 'repo').skipped).toBe(false);
      expect(o.complete).toBe(false);
      await expect(call('POST', '/onboarding', { skip: 'nope' })).rejects.toThrow('No step');
    } finally {
      await kernel.stop();
    }
  });
});
