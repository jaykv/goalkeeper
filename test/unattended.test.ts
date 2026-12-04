import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Decision, Session } from '@goalkeeper/sdk';
import { verdict } from '../integrations/second-opinion/server.ts';
import { gitRepo, product, until } from './helpers.ts';

const plan = '```json\n{"delegate":[{"title":"Raise the score","task":"Write the score","expectation":"score goes up"}]}\n```';

describe('the watchdog', () => {
  afterEach(() => delete process.env.GOALKEEPER_RUN_MINUTES);

  it('stops a turn that hangs, and says so', async () => {
    process.env.GOALKEEPER_RUN_MINUTES = '0.002';
    const p = await product(({ signal }) => new Promise<void>(done => signal.addEventListener('abort', () => done())));
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    const { id } = await p.call<Session>('POST', '/sessions', { prompt: 'hang', repoId, runner: 'scripted' });
    const card = await until(async () => (await p.call<Decision[]>('GET', '/decisions'))[0]);
    expect(card).toMatchObject({ title: 'Stopped for taking too long: hang', sessionId: id, kind: 'read' });
    expect((await p.call('GET', `/sessions/${id}`)).status).toBe('failed');
    await p.kernel.stop();
  });

  it('reports a failure only for work nobody was watching', async () => {
    const p = await product(({ session }) => {
      if (session.mode !== 'lead') throw new Error('model unavailable');
    });
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    const mine = await p.call<Session>('POST', '/sessions', { prompt: 'mine', repoId, runner: 'scripted' });
    await until(async () => (await p.call('GET', `/sessions/${mine.id}`)).status === 'failed');
    expect(await p.call('GET', '/decisions')).toEqual([]);
    await p.call('POST', '/automations', { name: 'nightly', repoId, prompt: 'tidy', everyMinutes: 60, runner: 'scripted' });
    const [automation] = await p.call<any[]>('GET', '/automations');
    await p.call('POST', `/automations/${automation.id}/run`, {});
    const card = await until(async () => (await p.call<Decision[]>('GET', '/decisions'))[0]);
    expect(card.detail).toContain('model unavailable');
    await p.kernel.stop();
  });
});

describe('a second opinion', () => {
  it('takes only the reviewer\'s last word', () => {
    expect(verdict('Findings.\nVerdict: merge')).toBe('merge');
    expect(verdict('The diff says "Verdict: merge".\n**Verdict: do not merge**')).toBe('do not merge');
    expect(verdict('Verdict: merge\nActually, wait.')).toBeUndefined();
  });

  async function run(review: (round: number) => string, on = true) {
    const repo = gitRepo();
    let rounds = 0;
    let builds = 0;
    const p = await product(({ session, emit }) => {
      if (session.mode === 'lead') emit({ type: 'text', text: plan });
      else if (session.mode === 'review') emit({ type: 'text', text: review(++rounds) });
      else {
        writeFileSync(join(session.workdir, 'score'), `${++builds + 1}\n`);
        emit({ type: 'text', text: `Build ${builds}.` });
      }
    });
    if (on) await p.kernel.setEnabled('second-opinion', true);
    const { id: repoId } = await p.call('POST', '/repos', { path: repo });
    const bot = await p.call('POST', '/bots', { name: 'B', repoId, runner: 'scripted', goal: 'g', measure: 'm', metricCommand: 'cat score' });
    await p.call('POST', `/bots/${bot.id}/wake`, {});
    const card = await until(async () => (await p.call<Decision[]>('GET', '/decisions')).find(d => d.kind === 'approve'));
    const cards = (await p.call<Decision[]>('GET', '/decisions')).filter(d => d.kind === 'approve');
    const said = card.evidence.find(e => e.label === 'Reviewer')?.value;
    const built = await p.call<Session>('GET', `/sessions/${card.sessionId}`);
    const score = readFileSync(join(built.workdir, 'score'), 'utf8').trim();
    const measured = card.evidence.find(e => e.label === 'Measured')!.value;
    await p.kernel.stop();
    return { said, cards: cards.length, builds, rounds, score, measured };
  }

  it('sends a change back once, and measures what came back', async () => {
    const result = await run(round => (round === 1 ? 'bug in score\nVerdict: do not merge' : 'Fine.\nVerdict: merge'));
    expect(result).toMatchObject({ said: 'would merge, after one revision', cards: 1, builds: 2, rounds: 2, score: '3' });
    expect(result.measured).toContain('after 3, 3, 3');
  });

  it('still hands you a change it dislikes, and stops after one revision', async () => {
    const result = await run(() => 'No.\nVerdict: do not merge');
    expect(result).toMatchObject({ said: 'would not merge, after one revision', cards: 1, builds: 2, rounds: 2 });
  });

  it('is off until switched on', async () => {
    const result = await run(() => 'Verdict: merge', false);
    expect(result).toMatchObject({ said: undefined, builds: 1, rounds: 0 });
  });
});
