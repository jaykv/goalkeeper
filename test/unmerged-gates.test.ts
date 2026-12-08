import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Decision } from '@goalkeeper/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { gitRepo, product, until } from './helpers.ts';

describe('unmerged work and gates', () => {
  afterEach(() => {
    vi.useRealTimers();
    delete process.env.GOALKEEPER_UNMERGED_AFTER_MINUTES;
  });

  it("runs the repository's gates on your own session's change and says what they found on its review card", async () => {
    process.env.GOALKEEPER_UNMERGED_AFTER_MINUTES = '0';
    vi.useFakeTimers({ toFake: ['setInterval'] });
    const p = await product(({ session, emit }) => {
      writeFileSync(join(session.workdir, 'score'), 'high\n');
      emit({ type: 'text', text: 'Wrote the score.' });
    });
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    await p.call('POST', '/gates', { repoId, name: 'Score is a number', layer: 'tests', command: 'grep -qE "^[0-9]+$" score' });
    const s = await p.call('POST', '/sessions', { prompt: 'write a score', repoId, runner: 'scripted' });
    await until(async () => (await p.call('GET', `/sessions/${s.id}`)).status === 'complete');
    vi.advanceTimersByTime(60_000);
    const card = await until(async () => (await p.call<Decision[]>('GET', '/decisions')).find(d => d.sessionId === s.id && d.kind === 'approve'));
    expect(card.evidence.find(e => e.label === 'Gates')?.value).toBe('failed Score is a number; passed 0 of 1');
    // Your call, not held back: it still offers the merge.
    expect(card.action?.type).toBe('merge');
    // The session page's Merge asks the same gates first.
    expect(await p.call('POST', `/gates/session/${s.id}`)).toMatchObject({ gates: 1, passed: false, summary: 'failed Score is a number; passed 0 of 1' });
    await p.kernel.stop();
  });
});
