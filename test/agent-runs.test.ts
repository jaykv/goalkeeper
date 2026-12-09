import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Session } from '@goalkeeper/sdk';
import { describe, expect, it } from 'vitest';
import { lastTurn, parseNumstat, totals, type AgentRun } from '../integrations/agent-runs/api.ts';
import { gitRepo, product, until } from './helpers.ts';

describe('Runs', () => {
  it('reads numstat, the latest turn and today’s totals', () => {
    expect(parseNumstat('3\t1\tsrc/a.ts\n-\t-\tlogo.png\n')).toEqual([
      { path: 'src/a.ts', added: 3, removed: 1 },
      { path: 'logo.png', added: 1, removed: 1 },
    ]);
    const turn = lastTurn([
      { type: 'user', text: 'one', at: 1 },
      { type: 'text', text: 'done', at: 2 },
      { type: 'user', text: 'two', at: 3, person: true },
      { type: 'step', verb: 'Ran', target: 'npm test', at: 4 },
      { type: 'error', text: 'Stopped', at: 5 },
    ]);
    expect(turn).toMatchObject({ turn: 1, user: { text: 'two' }, steps: [{ verb: 'Ran' }], error: 'Stopped', said: undefined });
    const run = (endedAt: number, ms: number, over: Partial<AgentRun> = {}) => ({ startedAt: endedAt - ms, endedAt, status: 'complete', files: [], ...over }) as AgentRun;
    expect(totals([run(100, 10, { costUsd: 0.5, files: [{ path: 'a', added: 2, removed: 1 }] }), run(100, 30, { status: 'failed' }), run(100, 20), run(1, 1, { costUsd: 9 })], 50)).toEqual({
      runs: 3,
      costUsd: 0.5,
      failed: 1,
      medianMs: 20,
      lines: 3,
    });
  });

  it('keeps each turn with its agent, cost and the lines it changed; shows the turn running; sends a failed turn again', async () => {
    let fail = false;
    let release = () => {};
    const p = await product(async ({ session, emit }) => {
      if (fail) throw new Error('The agent fell over');
      emit({ type: 'delta', text: 'Writing the health check' });
      await new Promise<void>(r => (release = r));
      writeFileSync(join(session.workdir, 'health.ts'), 'export const ok = true;\n');
      emit({ type: 'text', text: 'Added it.' });
      return { costUsd: 0.12, inputTokens: 100, outputTokens: 20 };
    });
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    const s = await p.call<Session>('POST', '/sessions', { prompt: 'Add a health check', repoId, runner: 'scripted' });

    const live = await until(async () => (await p.call('GET', '/agent-runs')).live.find((r: any) => r.writing));
    expect(live).toMatchObject({ sessionId: s.id, prompt: 'Add a health check', writing: 'Writing the health check' });
    release();

    const done = await until(async () => (await p.call('GET', '/agent-runs')).done[0]);
    expect(done).toMatchObject({ id: `${s.id}:0`, runner: 'scripted', status: 'complete', costUsd: 0.12, tokens: 120, person: true, said: 'Added it.', files: [{ path: 'health.ts', added: 1, removed: 0 }] });
    expect((await p.call('GET', `/agent-runs/${s.id}:0/diff`)).diff).toContain('+export const ok = true;');
    expect((await p.call('GET', '/agent-runs')).labels.scripted).toBe('Scripted');
    await expect(p.call('POST', `/agent-runs/${s.id}:0/retry`)).rejects.toThrow(/finished/);

    fail = true;
    await p.call('POST', `/sessions/${s.id}/messages`, { text: 'Now add a test' });
    const failed = await until(async () => (await p.call('GET', '/agent-runs')).done.find((r: any) => r.turn === 1));
    expect(failed).toMatchObject({ status: 'failed', error: 'The agent fell over', files: [] });
    expect(failed.costUsd).toBeUndefined();

    fail = false;
    await p.call('POST', `/agent-runs/${s.id}:1/retry`);
    await until(async () => (await p.call('GET', '/agent-runs')).live.find((r: any) => r.writing));
    release();
    const again = await until(async () => (await p.call('GET', '/agent-runs')).done.find((r: any) => r.turn === 2));
    expect(again).toMatchObject({ prompt: 'Now add a test', status: 'complete' });
  });
});
