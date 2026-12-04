import { existsSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Bot, Decision, Project, Session } from '@goalkeeper/sdk';
import type { RunRequest } from '../integrations/sessions/api.ts';
import { gitRepo, product, until } from './helpers.ts';

describe('projects', () => {
  it('let one Bot work across repositories, with each change approved into its own', async () => {
    const [api, web] = [gitRepo(), gitRepo()];
    const seen: { mode: string; repoId: string; projectId?: string; instructions: string; prompt: string }[] = [];
    const p = await product(({ session, instructions, prompt, emit }: RunRequest) => {
      seen.push({ mode: session.mode, repoId: session.repoId, projectId: session.projectId, instructions, prompt });
      if (session.mode === 'lead') {
        const delegate = [
          { title: 'Client', task: 'x', expectation: 'y', repo: basename(web) },
          { title: 'Elsewhere', task: 'x', expectation: 'y', repo: 'not-ours' },
        ];
        emit({ type: 'text', text: `\`\`\`json\n${JSON.stringify({ report: 'r', delegate })}\n\`\`\`` });
      } else writeFileSync(join(session.workdir, 'client.txt'), 'made\n');
    });
    const a = await p.call('POST', '/repos', { path: api });
    const w = await p.call('POST', '/repos', { path: web });
    const lone = await p.call('POST', '/repos', { path: gitRepo() });
    await expect(p.call('POST', '/projects', { name: 'x', goal: 'y', repoIds: [] })).rejects.toThrow('at least one');
    const project = await p.call<Project>('POST', '/projects', { name: 'Shop', goal: 'People can buy things', repoIds: [a.id, w.id] });
    await expect(p.call('POST', '/sessions', { prompt: 'x', repoId: lone.id, projectId: project.id, runner: 'scripted' })).rejects.toThrow('not part of');

    await p.call('POST', '/knowledge', { kind: 'note', title: 'Shop only', body: 'prices-are-in-cents', projectId: project.id });
    const bot = await p.call<Bot>('POST', '/bots', { name: 'Shop Bot', repoId: a.id, projectId: project.id, runner: 'scripted', goal: 'g', measure: 'm' });
    await p.call('POST', `/bots/${bot.id}/wake`, {});
    const card = await until(async () => (await p.call<Decision[]>('GET', '/decisions')).find(d => d.title === 'Review: Client'));

    const lead = seen.find(s => s.mode === 'lead')!;
    expect(lead.projectId).toBe(project.id);
    expect(lead.instructions).toContain('People can buy things');
    expect(lead.instructions).toContain('prices-are-in-cents');
    expect(lead.prompt).toContain(basename(web));
    const child = seen.find(s => s.mode === 'normal')!;
    expect(child).toMatchObject({ repoId: w.id, projectId: project.id });
    expect(card.evidence).toContainEqual({ label: 'Repository', value: basename(web) });
    expect((await p.call<Bot[]>('GET', '/bots'))[0]!.memory.join()).toContain('no repository "not-ours"');

    await p.call('POST', `/decisions/${card.id}`, { resolution: 'approve' });
    expect(existsSync(join(web, 'client.txt'))).toBe(true);
    expect(existsSync(join(api, 'client.txt'))).toBe(false);

    // Outside the project, its knowledge is not read.
    const { id } = await p.call<Session>('POST', '/sessions', { prompt: 'x', repoId: lone.id, runner: 'scripted' });
    await until(async () => (await p.call<Session>('GET', `/sessions/${id}`)).status !== 'working');
    expect(seen.at(-1)!.projectId).toBeUndefined();
    expect(seen.at(-1)!.instructions).not.toContain('prices-are-in-cents');
    // A session on a repository that only one project holds belongs to it.
    const direct = await p.call<Session>('POST', '/sessions', { prompt: 'x', repoId: w.id, runner: 'scripted' });
    expect(direct.projectId).toBe(project.id);
    await until(async () => (await p.call<Session>('GET', `/sessions/${direct.id}`)).status !== 'working');
    await p.kernel.stop();
  });
});

describe('switching projects off', () => {
  it('leaves Bots and sessions working on their own repository', async () => {
    const p = await product(({ session, emit }) => {
      if (session.mode === 'lead') emit({ type: 'text', text: '```json\n{"report":"nothing to do"}\n```' });
    });
    await p.kernel.setEnabled('projects', false);
    expect(p.kernel.list().find(i => i.id === 'bots')!.active).toBe(true);
    const repo = await p.call('POST', '/repos', { path: gitRepo() });
    const bot = await p.call<Bot>('POST', '/bots', { name: 'B', repoId: repo.id, projectId: 'stale', runner: 'scripted', goal: 'g', measure: 'm' });
    await p.call('POST', `/bots/${bot.id}/wake`, {});
    await until(async () => (await p.call<Decision[]>('GET', '/decisions')).some(d => d.title === 'B report'));
    await p.kernel.stop();
  });
});
