import { describe, expect, it } from 'vitest';
import { decode, discloses, encode } from '../integrations/universes/share.ts';
import { gitRepo, product } from './helpers.ts';

describe('what a share code says about itself', () => {
  it('lists everything a workflow will do outside goalkeeper, and what it needs', () => {
    const { disclosures, requires } = discloses({
      runner: 'standard-agents',
      steps: [
        { kind: 'check', command: 'npm test' },
        { kind: 'http', method: 'POST', url: 'https://hooks.example.com/x?token=abc' },
        { kind: 'branch', then: [{ kind: 'action', action: 'slack.post', with: {} }], else: [{ kind: 'check', command: 'npm test' }] },
        { kind: 'repeat', measure: { command: 'node score.js' }, steps: [] },
      ],
    });
    expect(disclosures).toEqual([
      { what: 'uses', detail: 'standard-agents' },
      { what: 'runs', detail: 'npm test' },
      { what: 'calls', detail: 'POST hooks.example.com' },
      { what: 'does', detail: 'slack.post' },
      { what: 'runs', detail: 'node score.js' },
    ]);
    expect(requires).toEqual(['runner:standard-agents', 'slack']);
  });

  it('carries the whole setup: each agent and model, fallback chains, where it waits for you and when it stops', () => {
    const { disclosures, requires } = discloses({
      askFirst: 'merging',
      steps: [
        { kind: 'agent', title: 'Build', runner: 'claude-code', model: 'claude-opus-5-5', fallback: 'cheap' },
        { kind: 'check', title: 'Tests', command: 'npm test', onFail: 'fix', attempts: 3 },
        { kind: 'repeat', title: 'Faster', rounds: 5, patience: 2, measure: { command: 'node bench.js' }, steps: [] },
        { kind: 'parallel', title: 'Designs', pick: 'you', branches: [] },
        { kind: 'approval', title: 'Ship it', merge: true },
      ],
    });
    expect(disclosures).toEqual(expect.arrayContaining([
      { what: 'asks', detail: 'Before merging' },
      { what: 'uses', detail: 'claude-code · claude-opus-5-5' },
      { what: 'uses', detail: 'fallback chain cheap' },
      { what: 'stops', detail: '"Tests": the agent tries to fix a failure up to 3 times' },
      { what: 'stops', detail: '"Faster": at most 5 rounds, or after 2 in a row that did not help' },
      { what: 'asks', detail: '"Designs": you pick the branch that wins' },
      { what: 'asks', detail: '"Ship it": waits for your yes, then merges or pushes' },
    ]));
    expect(requires).toEqual(['fallback:cheap', 'runner:claude-code']);
  });

  it("keeps a Bot's model when it arrives on the same agent, and drops it for another agent", async () => {
    const here = await product(() => {});
    const repo = await here.call('POST', '/repos', { path: gitRepo() });
    const bot = await here.call('POST', '/bots', { name: 'B', repoId: repo.id, runner: 'scripted', model: 'big', goal: 'g', measure: 'm', intervalMinutes: 0, may: '', askFirst: '' });
    expect(bot.model).toBe('big');
    const { code } = await here.call('POST', '/share/bots/make', { id: bot.id });
    const review = await here.call('POST', '/share/bots/review', { text: code });
    expect(review.item.model).toBe('big');
    expect(review.disclosures).toContainEqual({ what: 'uses', detail: 'scripted · big' });
    const same = await here.call('POST', '/share/bots/add', { text: code, repoId: repo.id, runner: 'scripted' });
    const other = await here.call('POST', '/share/bots/add', { text: code, repoId: repo.id, runner: 'another' });
    const list = await here.call('GET', '/bots');
    expect(list.find((b: any) => b.id === same.id).model).toBe('big');
    expect(list.find((b: any) => b.id === other.id).model).toBeUndefined();
  });

  it('carries a version that rises only when the thing changed, a name, and what it needs; old codes still open', async () => {
    const here = await product(() => {});
    const repo = await here.call('POST', '/repos', { path: gitRepo() });
    const bot = await here.call('POST', '/bots', { name: 'B', repoId: repo.id, runner: 'scripted', goal: 'g', measure: 'm', metricCommand: 'echo 1', intervalMinutes: 0, may: 'x', askFirst: 'y' });
    const first = await here.call('POST', '/share/bots/make', { id: bot.id, author: '  Jay  ' });
    expect(first.version).toBe(1);
    expect(decode(first.code).about).toMatchObject({ version: 1, author: 'Jay', requires: ['bots', 'runner:scripted'] });
    expect((await here.call('POST', '/share/bots/make', { id: bot.id })).version).toBe(1);
    const wf = await here.call('POST', '/workflows', { name: 'W', repoId: repo.id, trigger: { kind: 'manual' }, steps: [{ id: 'a', kind: 'run', title: 'A', command: 'echo a' }] });
    expect((await here.call('POST', '/share/workflows/make', { id: wf.id })).version).toBe(1);
    await here.call('POST', `/workflows/${wf.id}`, { ...wf, steps: [{ id: 'a', kind: 'run', title: 'A', command: 'echo b' }] });
    expect((await here.call('POST', '/share/workflows/make', { id: wf.id })).version).toBe(2);
    const review = await here.call('POST', '/share/bots/review', { text: first.code });
    expect(review.about.author).toBe('Jay');
    expect(review.disclosures).toHaveLength(3);
    expect(review.disclosures).toEqual(expect.arrayContaining([{ what: 'runs', detail: 'echo 1' }, { what: 'uses', detail: 'scripted' }, { what: 'asks', detail: 'Before y' }]));
    // Made before codes said anything about themselves.
    const old = encode('bots', { name: 'Old', goal: 'g' });
    expect(decode(old).about).toBeUndefined();
    expect((await here.call('POST', '/share/bots/review', { text: old })).item.name).toBe('Old');
  });
});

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
