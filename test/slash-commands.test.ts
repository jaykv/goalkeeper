import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Session } from '@goalkeeper/sdk';
import { commandIn, filterCommands, grouped, slashQuery } from '../integrations/sessions/commands.ts';
import type { Sessions } from '../integrations/sessions/api.ts';
import { gitRepo, product, sh, until } from './helpers.ts';

describe('slash commands', () => {
  it('reads a command at the start of a message, old ! included', () => {
    expect(commandIn('/deploy the api')).toEqual({ name: 'deploy', rest: 'the api' });
    expect(commandIn('!deploy')).toEqual({ name: 'deploy', rest: '' });
    expect(commandIn('look at /usr/bin')).toBeUndefined();
    expect(slashQuery('/dep')).toBe('dep');
    expect(slashQuery('/deploy now')).toBeUndefined();
    expect(slashQuery('hello')).toBeUndefined();
  });

  it('puts names that start with what you typed first, and groups actions before the agent’s own', () => {
    const all = [
      { name: 'redeploy', description: 'x', from: 'Your skills' },
      { name: 'deploy', description: 'y', from: 'Gemini CLI’s own' },
      { name: 'review', description: 'deploy notes', from: 'Actions' },
    ];
    expect(filterCommands(all, 'dep').map(c => c.name)).toEqual(['deploy', 'redeploy', 'review']);
    expect(grouped(all).map(g => g.heading)).toEqual(['Actions', 'Your skills', 'Gemini CLI’s own']);
  });

  it('lists a repository’s skills and an agent’s own commands, and fills a skill in before the agent reads it', async () => {
    const prompts: string[] = [];
    const p = await product(({ prompt, emit }) => {
      prompts.push(prompt);
      emit({ type: 'commands', commands: [{ name: 'compress', description: 'Shrink the context', hint: 'how much' }] });
      emit({ type: 'text', text: 'ok' });
    });
    const repo = gitRepo();
    mkdirSync(join(repo, '.agents/skills/ship'), { recursive: true });
    writeFileSync(join(repo, '.agents/skills/ship/SKILL.md'), '---\nname: ship\ndescription: How this repository ships a release\n---\nRun the release script.\n');
    sh(repo, 'add', '-A');
    sh(repo, 'commit', '-qm', 'skill');
    const { id: repoId } = await p.call('POST', '/repos', { path: repo });

    const before = await p.call<any[]>('GET', `/commands?repoId=${repoId}`);
    expect(before).toContainEqual(expect.objectContaining({ name: 'ship', from: 'This repository’s skills', asTyped: false }));

    const s = await p.call<Session>('POST', '/sessions', { prompt: '/ship version 2', repoId, runner: 'scripted' });
    const sessions = (p.kernel as any).services.get('sessions') as Sessions;
    await until(async () => sessions.get(s.id).status !== 'working');
    expect(prompts[0]).toMatch(/^Read .*\.agents\/skills\/ship\/SKILL\.md and follow it\.\n\nversion 2$/);
    // What the person typed is what the chat shows.
    expect(sessions.events(s.id)[0]).toMatchObject({ type: 'user', text: '/ship version 2' });

    const after = await p.call<any[]>('GET', `/commands?sessionId=${s.id}`);
    expect(after).toContainEqual({ name: 'compress', description: 'Shrink the context', hint: 'how much', from: 'Scripted’s own', asTyped: true });
    // The agent's own command reaches it as typed.
    sessions.send(s.id, '/compress a lot', true);
    await until(async () => sessions.get(s.id).status !== 'working');
    expect(prompts.at(-1)).toBe('/compress a lot');
  });
});
