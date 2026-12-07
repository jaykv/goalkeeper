import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { entries, ROLES } from '../integrations/gallery/gallery.ts';
import { TEST, fill } from '../integrations/presets/presets.ts';
import { decode } from '../integrations/universes/share.ts';
import { checkWorkflow } from '../integrations/workflows/define.ts';
import { gitRepo, product } from './helpers.ts';

describe('starter gallery', () => {
  it('lists each Bot and workflow once, valid, for roles that exist', () => {
    const all = entries();
    expect(new Set(all.map(e => e.id)).size).toBe(all.length);
    expect(all.filter(e => e.kind === 'bots').length).toBeGreaterThanOrEqual(5);
    expect(all.filter(e => e.kind === 'workflows').length).toBeGreaterThanOrEqual(8);
    const roles = new Set(ROLES.map(r => r.id));
    for (const e of all) {
      expect(e.roles.length).toBeGreaterThan(0);
      for (const r of e.roles) expect(roles).toContain(r);
      expect(e.blurb.length).toBeGreaterThan(10);
      if (e.kind === 'workflows') expect(() => checkWorkflow({ ...fill(e.item, 'pnpm test'), repoId: 'r' } as any)).not.toThrow();
    }
    // Shared by several presets: listed once, tagged with each.
    expect(all.find(e => e.id === 'keep-it-green')!.roles).toEqual(expect.arrayContaining(['solo', 'platform', 'maintainer']));
    // Every role has something to start from.
    for (const r of ROLES) expect(all.some(e => e.roles.includes(r.id))).toBe(true);
  });

  it('hands out share codes with the repository’s test command, that add through the usual preview', async () => {
    const { kernel, call } = await product(() => {});
    try {
      const dir = gitRepo();
      writeFileSync(join(dir, 'go.mod'), 'module example.com/x\n');
      execFileSync('git', ['add', '-A'], { cwd: dir });
      execFileSync('git', ['commit', '-qm', 'go'], { cwd: dir });
      const repo = await call('POST', '/repos', { path: dir });
      const listed = await call('GET', `/gallery?repoId=${repo.id}`);
      expect(listed.test.command).toBe('go test ./...');
      // Workflow templates start from the same guess.
      const templates = await call('GET', `/workflows/templates?repoId=${repo.id}`);
      const checks = templates.flatMap((t: any) => t.workflow.steps).filter((s: any) => s.kind === 'check' && s.command);
      expect(checks.some((s: any) => s.command === 'go test ./...')).toBe(true);
      expect(checks.some((s: any) => s.command === 'npm test')).toBe(false);
      expect(listed.roles.length).toBe(ROLES.length);
      for (const e of listed.entries) {
        expect(e.code).toMatch(new RegExp(`^gk1\\.${e.kind}\\.`));
        expect(JSON.stringify(decode(e.code).item)).not.toContain(TEST);
      }

      const flow = listed.entries.find((e: any) => e.id === 'build-check-approve');
      const review = await call('POST', '/share/workflows/review', { text: flow.code });
      expect(review.item.steps.find((s: any) => s.kind === 'check').command).toBe('go test ./...');
      const added = await call('POST', '/share/workflows/add', { text: flow.code, repoId: repo.id, keep: [] });
      expect(added.name).toBe('Build, check, approve');
      expect(added.enabled).toBe(false);

      const bot = listed.entries.find((e: any) => e.id === 'dependency-security');
      const made = await call('POST', '/share/bots/add', { text: bot.code, repoId: repo.id, runner: 'scripted', keep: [] });
      expect(made.intervalMinutes).toBe(0);
      expect((await call('GET', '/bots')).map((b: any) => b.name)).toContain('Dependency security');
    } finally {
      await kernel.stop();
    }
  });

  it('leaves out what cannot be added while its integration is off', async () => {
    const { kernel, call } = await product(() => {});
    try {
      await kernel.setEnabled('bots', false);
      const listed = await call('GET', '/gallery');
      expect(listed.entries.length).toBeGreaterThan(0);
      expect(listed.entries.every((e: any) => e.kind === 'workflows')).toBe(true);
      expect(listed.test.command).toBe('npm test');
    } finally {
      await kernel.stop();
    }
  });
});
