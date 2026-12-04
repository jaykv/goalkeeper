import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Decision, Session } from '@goalkeeper/sdk';
import { glob } from '../integrations/principles/rules.ts';
import type { RunRequest } from '../integrations/sessions/api.ts';
import { gitRepo, product, until } from './helpers.ts';

describe('principles', () => {
  it('brief every agent, refuse forbidden calls, and keep protected files out of your repository', async () => {
    let told = '';
    const refused: (string | undefined)[] = [];
    const p = await product(async ({ session, instructions, toolHooks, emit }: RunRequest) => {
      if (session.mode === 'lead') return void emit({ type: 'text', text: '```json\n{"delegate":[{"title":"Migrate","task":"t","expectation":"e"}]}\n```' });
      told = instructions;
      refused.push((await toolHooks!.before({ tool: 'Bash', input: { command: 'git push --force' } })).deny);
      refused.push((await toolHooks!.before({ tool: 'Bash', input: { command: 'ls' } })).deny);
      mkdirSync(join(session.workdir, 'migrations'));
      writeFileSync(join(session.workdir, 'migrations', '1.sql'), 'drop table x;\n');
    });
    await p.call('POST', '/principles', { kind: 'principle', text: 'Never lose customer data' });
    await p.call('POST', '/principles', { kind: 'goal', text: 'Ship weekly' });
    await p.call('POST', '/principles', { kind: 'forbid', pattern: 'push\\s+--force', text: 'No force pushes' });
    const rule = await p.call('POST', '/principles', { kind: 'protect', pattern: 'migrations/**', text: 'A person writes migrations' });
    await p.call('POST', '/principles', { kind: 'principle', text: 'Other project only', projectId: 'elsewhere' });
    await expect(p.call('POST', '/principles', { kind: 'forbid', pattern: '(', text: 'x' })).rejects.toThrow('regular expression');

    const repo = await p.call('POST', '/repos', { path: gitRepo() });
    const bot = await p.call('POST', '/bots', { name: 'B', repoId: repo.id, runner: 'scripted', goal: 'g', measure: 'm' });
    await p.call('POST', `/bots/${bot.id}/wake`, {});
    const card = await until(async () => (await p.call<Decision[]>('GET', '/decisions')).find(d => d.kind === 'approve'));

    expect(told.startsWith('# Your organization')).toBe(true);
    expect(told).toContain('Never lose customer data');
    expect(told).toContain('Ship weekly');
    expect(told).not.toContain('Other project only');
    expect(refused).toEqual(['Not allowed here: No force pushes', undefined]);
    expect(card.evidence.find(e => e.label === 'Protected')!.value).toContain('migrations/1.sql');
    await expect(p.call('POST', `/decisions/${card.id}`, { resolution: 'approve' })).rejects.toThrow('A person writes migrations');
    // It stays open: a person can lift the rule, which is itself recorded, and approve again.
    await p.call('DELETE', `/principles/${rule.id}`);
    await p.call('POST', `/decisions/${card.id}`, { resolution: 'approve' });
    await p.kernel.stop();
  });

  it('matches paths the way people expect', () => {
    expect(glob('*.lock').test('bun.lock')).toBe(true);
    expect(glob('*.lock').test('a/bun.lock')).toBe(false);
    expect(glob('**/*.lock').test('bun.lock')).toBe(true);
    expect(glob('**/*.lock').test('a/b/bun.lock')).toBe(true);
    expect(glob('.github/**').test('.github/workflows/ci.yml')).toBe(true);
    expect(glob('a.b').test('axb')).toBe(false);
  });
});
