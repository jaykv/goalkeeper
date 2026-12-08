import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sentence, strip, verdict } from '../integrations/evals/score.ts';
import { gitRepo, product, until } from './helpers.ts';

const RULE = 'Always write the score as five.';

async function evaluate(principle: boolean) {
  const repo = gitRepo();
  const told: string[] = [];
  const p = await product(({ session, emit, instructions }) => {
    told.push(instructions);
    // An agent that follows the rule only when it is told it.
    writeFileSync(join(session.workdir, 'score'), instructions.includes(RULE) ? '5\n' : '1\n');
    emit({ type: 'text', text: 'Done.' });
  });
  const { id: repoId } = await p.call('POST', '/repos', { path: repo });
  // Already a principle: the "without" arm must still go without it.
  if (principle) await p.call('POST', '/principles', { kind: 'principle', text: RULE });
  const e = await p.call('POST', '/evals', { repoId, subject: RULE, cases: 'Raise the score\nFix the score', trials: 1, runner: 'scripted', check: 'test "$(cat score)" -ge 5' });
  await p.call('POST', `/evals/${e.id}/run`, {});
  const [done] = await until(async () => {
    const list = await p.call('GET', '/evals');
    return list[0].runs[0].verdict !== 'running' && list;
  });
  const sessions = await p.call('GET', '/sessions');
  await p.kernel.stop();
  return { done, told, listed: sessions.filter((s: { title: string }) => s.title.startsWith('Eval')).length };
}

describe('evals', () => {
  it('runs each task with and without a rule, scored by a command', async () => {
    const { done, listed } = await evaluate(false);
    expect(done.runs[0]).toMatchObject({ verdict: 'helps', with: { passed: 2, total: 2 }, without: { passed: 0, total: 2 } });
    expect(done.summary).toContain('With it 2 of 2 passed; without it 0 of 2');
    // Its sessions stay out of your lists.
    expect(listed).toBe(0);
  });

  it('takes a rule agents are already told out of the "without" runs', async () => {
    const { done, told } = await evaluate(true);
    expect(done.runs[0]).toMatchObject({ verdict: 'helps', without: { passed: 0 } });
    expect(told.filter(t => t.includes(RULE))).toHaveLength(2);
  });

  it('refuses to run with nothing to score it', async () => {
    const p = await product(() => {});
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    const e = await p.call('POST', '/evals', { repoId, subject: 'Be careful', cases: 'Do a thing' });
    await expect(p.call('POST', `/evals/${e.id}/run`, {})).rejects.toThrow('Nothing to score it with');
    await p.kernel.stop();
  });

  it('reads plainly', () => {
    expect(strip('a\n- Always write the score as five. (locked)\nb', RULE)).toBe('a\nb');
    const t = (passed: number, tokens = 0) => ({ passed, total: 2, tokens });
    expect(verdict(t(1), t(1))).toBe('no difference');
    expect(sentence(t(2, 150), t(1, 100), 'helps')).toBe('With it 2 of 2 passed; without it 1 of 2. It used 50% more tokens. Keep it. Few runs: read it as a hint, and add cases before you rely on it.');
  });
});
