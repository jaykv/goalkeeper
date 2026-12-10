import type { Session } from '@goalkeeper/sdk';
import { describe, expect, it } from 'vitest';
import type { Sessions } from '../integrations/sessions/api.ts';
import { isTest, resultOf, testsOf, uiChanges, type Watch } from '../integrations/watch-tests/api.ts';
import { gitRepo, product, until } from './helpers.ts';

describe('Watch it being tested', () => {
  it('finds the checks in what any agent ran, and reads how they went from their output', () => {
    expect(['pnpm test', 'npx vitest run src', 'cargo test', 'go test ./...', 'pytest -q', 'pnpm typecheck', 'npm run lint', 'tsc --noEmit'].every(c => isTest(c))).toBe(true);
    expect(['ls test', 'cat src/test.ts', 'git log -- tests', 'pnpm install', 'grep -rn test src'].some(c => isTest(c))).toBe(false);
    expect(isTest('./check.sh', ['./check.sh'])).toBe(true);
    expect(resultOf('Ran', 'Test Files  1 failed | 3 passed')).toBe('failed');
    expect(resultOf('Ran', ' Tests  12 passed (12)')).toBe('passed');
    expect(resultOf('Failed execute', '')).toBe('failed');
    expect(resultOf('Ran', 'Error: Exit code 2')).toBe('failed');
    expect(resultOf('Ran', 'done')).toBe('ran');
    const events = [
      { type: 'step' as const, verb: 'Read', target: 'test/a.test.ts', at: 1 },
      { type: 'step' as const, verb: 'Ran', target: './check.sh', output: 'ok', at: 2 },
      { type: 'step' as const, verb: 'Edited', target: 'src/App.tsx', at: 3 },
      { type: 'step' as const, verb: 'Edited', target: 'src/util.ts', at: 4 },
    ];
    expect(testsOf(events, { './check.sh': 'Checks' })).toEqual([{ index: 1, at: 2, command: './check.sh', output: 'ok', result: 'passed', gate: 'Checks' }]);
    expect(uiChanges(events)).toEqual(['src/App.tsx']);
  });

  it('shows a working agent’s test runs and gates live, and a note reaches it at its next step, or as a message once it is done', async () => {
    let release!: () => void;
    const gate = new Promise<void>(r => (release = r));
    const feedback: (string | undefined)[] = [];
    const prompts: string[] = [];
    const p = await product(async ({ emit, toolHooks, prompt }) => {
      prompts.push(prompt);
      if (prompts.length > 1) return;
      emit({ type: 'step', verb: 'Edited', target: 'src/Button.tsx' });
      emit({ type: 'step', verb: 'Ran', target: 'pnpm test', output: 'FAIL src/button.test.ts\nTests  1 failed | 4 passed' });
      await gate;
      feedback.push((await toolHooks!.after({ tool: 'Bash', input: { command: 'pnpm test' }, output: 'Tests  5 passed' })).feedback);
      emit({ type: 'step', verb: 'Ran', target: 'pnpm test', output: 'Tests  5 passed' });
    });
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    const s = await p.call<Session>('POST', '/sessions', { prompt: 'Make the button blue', repoId, runner: 'scripted' });
    const sessions = (p.kernel as any).services.get('sessions') as Sessions;

    const live = await until(async () => {
      const w = await p.call<Watch>('GET', `/sessions/${s.id}/tests`);
      return w.tests.length ? w : undefined;
    });
    expect(live).toMatchObject({ working: true, ui: ['src/Button.tsx'], tests: [{ command: 'pnpm test', result: 'failed' }] });

    const note = await p.call('POST', `/sessions/${s.id}/tests/notes`, { text: 'The snapshot is stale, update it', about: 'pnpm test' });
    expect(note.deliveredAt).toBeUndefined();
    release();
    await until(async () => sessions.get(s.id).status === 'complete');
    expect(feedback).toEqual(['A person watching your tests says about `pnpm test`: The snapshot is stale, update it']);
    const after = await p.call<Watch>('GET', `/sessions/${s.id}/tests`);
    expect(after.tests.map(t => t.result)).toEqual(['failed', 'passed']);
    expect(after.notes).toMatchObject([{ how: 'step' }]);

    // Done: the next note is the person's message, and starts a turn.
    await p.call('POST', `/sessions/${s.id}/tests/notes`, { text: 'Also check dark mode' });
    await until(async () => prompts.length === 2);
    expect(prompts[1]).toContain('Also check dark mode');
    await until(async () => sessions.get(s.id).status === 'complete');

    // A gate round on the session shows as it goes, then as its last result.
    await p.call('POST', '/gates', { repoId, name: 'Slow', command: 'sleep 1' });
    const round = p.call('POST', `/gates/session/${s.id}`);
    const going = await until(async () => (await p.call<Watch>('GET', `/sessions/${s.id}/tests`)).gates?.live);
    expect(going).toMatchObject({ running: 'Slow', total: 1, done: [] });
    await round;
    expect((await p.call<Watch>('GET', `/sessions/${s.id}/tests`)).gates).toMatchObject({ last: { passed: true, revisions: 0 } });
  });
});
