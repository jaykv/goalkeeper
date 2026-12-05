import { describe, expect, it } from 'vitest';
import { decode, encode } from '../integrations/universes/share.ts';
import { gitRepo, product } from './helpers.ts';

describe('sharing one Bot or workflow as a code', () => {
  it('shares a Bot without its secrets, memory or local places, and adds it here only as shown', async () => {
    const here = await product(() => {});
    const repo = await here.call('POST', '/repos', { path: gitRepo() });
    await here.call('POST', '/secrets', { name: 'DEPLOY_TOKEN', value: 'tok-abcdefgh12345', hosts: ['api.example.com'] });
    const bot = await here.call('POST', '/bots', {
      name: 'Release Bot',
      repoId: repo.id,
      runner: 'scripted',
      goal: 'Ship weekly; never paste tok-abcdefgh12345 anywhere',
      measure: 'A release every Friday',
      metricCommand: 'echo 1',
      intervalMinutes: 60,
      may: 'investigate',
      askFirst: 'merging',
    });
    const { code, left } = await here.call('POST', '/share/bots/make', { id: bot.id });
    expect(code).toMatch(/^gk1\.bots\.[A-Za-z0-9_-]+$/);
    const { item } = decode(code);
    expect(JSON.stringify(item)).not.toContain('tok-abcdefgh12345');
    expect(item.goal).toContain('[DEPLOY_TOKEN]');
    expect(item).not.toHaveProperty('repoId');
    expect(item).not.toHaveProperty('id');
    expect(item.memory).toEqual([]);
    expect(left).toEqual([]);

    // Somewhere else: pasted as a link, inside a sentence.
    const there = await product(() => {});
    const theirs = await there.call('POST', '/repos', { path: gitRepo() });
    const pasted = `Try my bot: http://localhost:5173/share#${code} !`;
    const review = await there.call('POST', '/share/bots/review', { text: pasted });
    expect(review.item.name).toBe('Release Bot');
    expect(review.asks.map((a: any) => a.id).sort()).toEqual(['arrive', 'runs']);
    await expect(there.call('POST', '/share/workflows/review', { text: code })).rejects.toThrow('not one of Workflows');

    // Nothing ticked: it does not run its command, and wakes only when asked.
    const added = await there.call('POST', '/share/bots/add', { text: pasted, repoId: theirs.id, keep: [] });
    expect(added.repoId).toBe(theirs.id);
    expect(added.metric).toBeUndefined();
    expect(added.intervalMinutes).toBe(0);
    expect(added.id).not.toBe(bot.id);
    // Ticked: kept as shared.
    const kept = await there.call('POST', '/share/bots/add', { text: code, repoId: theirs.id, keep: ['runs', 'arrive'] });
    expect(kept.metric).toEqual({ command: 'echo 1', direction: 'up' });
    expect(kept.intervalMinutes).toBe(60);
    expect((await there.call('GET', '/bots')).length).toBe(2);
  });

  it('shares a workflow with its steps; it arrives off, and a webhook gets a new secret', async () => {
    const here = await product(() => {});
    const repo = await here.call('POST', '/repos', { path: gitRepo() });
    const wf = await here.call('POST', '/workflows', {
      name: 'On push',
      repoId: repo.id,
      enabled: true,
      trigger: { kind: 'event', event: 'webhook' },
      steps: [{ id: 'test', kind: 'run', title: 'Test', command: 'echo ok' }],
    });
    const before = (await here.call('GET', `/workflows/${wf.id}/secret`)).secret;
    expect(before).toBeTruthy();
    const { code, left } = await here.call('POST', '/share/workflows/make', { id: wf.id });
    expect(code).not.toContain(before);
    expect(JSON.stringify(decode(code).item)).not.toContain(before);
    expect(left.join()).toContain('secret');

    const there = await product(() => {});
    const theirs = await there.call('POST', '/repos', { path: gitRepo() });
    const added = await there.call('POST', '/share/workflows/add', { text: code, repoId: theirs.id, keep: [] });
    expect(added.enabled).toBe(false);
    expect(added.steps[0].command).toBe('echo ok');
    expect(added.secret).toBe(true);
    expect((await there.call('GET', `/workflows/${added.id}/secret`)).secret).not.toBe(before);
  });

  it('turns away damaged codes and ones that try to choose their own id', async () => {
    const { call } = await product(() => {});
    const repo = await call('POST', '/repos', { path: gitRepo() });
    await expect(call('POST', '/share/bots/review', { text: 'hello' })).rejects.toThrow('starts gk1.');
    await expect(call('POST', '/share/bots/review', { text: 'gk1.bots.AAAA' })).rejects.toThrow('incomplete');
    const sneaky = encode('bots', { id: 'mine', repoId: 'elsewhere', name: 'X', runner: 'scripted', goal: 'g', measure: 'm', intervalMinutes: 0, may: '', askFirst: '' });
    const added = await call('POST', '/share/bots/add', { text: sneaky, repoId: repo.id });
    expect(added.id).not.toBe('mine');
    expect(added.repoId).toBe(repo.id);
  });
});
