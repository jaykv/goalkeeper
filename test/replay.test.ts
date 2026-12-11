import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Decision } from '@goalkeeper/sdk';
import { describe, expect, it } from 'vitest';
import { best, sentence } from '../integrations/replay/score.ts';
import { gitRepo, product, sh, until } from './helpers.ts';

const RULE = 'Raise the score to five, never less.';

/**
 * A stand-in agent: it follows the rule only when told it, and notes which code it found, so the
 * test can see each replay started from the task's own commit and not from today's.
 */
async function replayed() {
  const repo = gitRepo();
  const seen: string[] = [];
  const p = await product(({ session, emit, instructions }) => {
    if (session.title.startsWith('Replay')) seen.push(readFileSync(join(session.workdir, 'score'), 'utf8').trim());
    writeFileSync(join(session.workdir, 'score'), instructions.includes(RULE) ? '5\n' : '2\n');
    emit({ type: 'text', text: 'Done.' });
  });
  const { id: repoId } = await p.call('POST', '/repos', { path: repo });
  // Finished work from back then.
  const past = await p.call('POST', '/sessions', { repoId, prompt: 'Raise the score', runner: 'scripted' });
  await until(async () => (await p.call('GET', `/sessions/${past.id}`)).status === 'complete');
  // The repository has moved on since.
  writeFileSync(join(repo, 'score'), '9\n');
  sh(repo, 'commit', '-qam', 'later');

  const tasks = await p.call('GET', `/replays/tasks?repoId=${repoId}`);
  expect(tasks.map((t: { sessionId: string }) => t.sessionId)).toEqual([past.id]);
  const r = await p.call('POST', '/replays', {
    tasks: [past.id],
    setups: [{ label: 'As now' }, { label: 'Rule first', runner: 'scripted', add: RULE }],
    trials: 2,
    check: 'test "$(cat score)" -ge 5',
  });
  seen.length = 0;
  await p.call('POST', `/replays/${r.id}/run`, {});
  const [done] = await until(async () => {
    const list = await p.call('GET', '/replays');
    return list[0].runs[0].status !== 'running' && list;
  });
  return { p, done, seen };
}

describe('replays', () => {
  it('runs past work again from its own commit under each setup, scores it by command, and asks once to roll out the winner', async () => {
    const { p, done, seen } = await replayed();
    // Four replays (one task, two setups, two runs), each starting from the code as it was.
    expect(seen).toEqual(['1', '1', '1', '1']);
    expect(done.runs[0]).toMatchObject({ status: 'done', best: 1, scores: [{ passed: 0, total: 2 }, { passed: 2, total: 2 }] });
    expect(done.summary).toBe('As now passed 0 of 2; Rule first passed 2 of 2. Rule first did best. Few runs: read it as a hint, and replay more tasks before you rely on it.');
    // Its sessions stay out of your lists.
    expect((await p.call('GET', '/sessions')).filter((s: { title: string }) => s.title.startsWith('Replay'))).toHaveLength(0);

    const cards = (await p.call<Decision[]>('GET', '/decisions')).filter(d => d.action?.type === 'replay-rollout');
    expect(cards).toHaveLength(1);
    expect(cards[0]!.title).toBe('Roll out “Rule first”?');
    expect(cards[0]!.detail).toContain('Writing code (Who does what) runs on scripted');
    expect(cards[0]!.detail).toContain(`Every agent is told: “${RULE}”`);

    // Nothing changes until a person approves.
    expect((await p.call('GET', '/principles')).some((x: { text: string }) => x.text === RULE)).toBe(false);
    await p.call('POST', `/decisions/${cards[0]!.id}`, { resolution: 'approve' });
    expect((await p.call('GET', '/principles')).some((x: { text: string }) => x.text === RULE)).toBe(true);
    const code = (await p.call('GET', '/purposes')).jobs.find((j: { id: string }) => j.id === 'code');
    expect(code.chosen).toMatchObject({ runner: 'scripted' });
    expect((await p.call('GET', '/replays'))[0].rollout).toMatchObject({ setup: 1, answer: 'rolled out' });
    await p.kernel.stop();
  });

  it('refuses a replay with one setup or nothing to score it', async () => {
    const p = await product(({ emit }) => emit({ type: 'text', text: 'Done.' }));
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    const past = await p.call('POST', '/sessions', { repoId, prompt: 'Do a thing', runner: 'scripted' });
    await until(async () => (await p.call('GET', `/sessions/${past.id}`)).status === 'complete');
    await expect(p.call('POST', '/replays', { tasks: [past.id], setups: [{ label: 'As now' }] })).rejects.toThrow('at least two setups');
    const r = await p.call('POST', '/replays', { tasks: [past.id], setups: [{}, {}] });
    expect(r.setups.map((s: { label: string }) => s.label)).toEqual(['As now', 'Setup B']);
    await expect(p.call('POST', `/replays/${r.id}/run`, {})).rejects.toThrow('Nothing to score it with');
    await p.kernel.stop();
  });

  it('names a winner only when one setup passed more than every other', () => {
    const s = (passed: number) => ({ passed, total: 3, tokens: 0, costUsd: 0, ms: 0 });
    expect(best([s(1), s(3), s(2)])).toBe(1);
    expect(best([s(2), s(2)])).toBeUndefined();
    expect(best([s(0), s(0)])).toBeUndefined();
    const run = { id: 'r', startedAt: 0, attempts: [], status: 'done' as const, scores: [s(3), s(1)], best: 0 };
    expect(sentence({ setups: [{ label: 'As now' }, { label: 'B' }] }, run)).toBe('As now passed 3 of 3; B passed 1 of 3. What you use now did best: keep it. Few runs: read it as a hint, and replay more tasks before you rely on it.');
  });
});
