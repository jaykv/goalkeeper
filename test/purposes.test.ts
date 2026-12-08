import { describe, expect, it } from 'vitest';
import type { Session } from '@goalkeeper/sdk';
import type { AgentRunner, Sessions } from '../integrations/sessions/api.ts';
import { carried } from '../integrations/sessions/api.ts';
import { jobOf, pick, type RunnerInfo } from '../integrations/purposes/api.ts';
import { claudeArgs, MODELS } from '../integrations/runner-claude-code/server.ts';
import { gitRepo, product, until } from './helpers.ts';

const claude: RunnerInfo = { id: 'claude-code', label: 'Claude Code', models: MODELS };
const codex: RunnerInfo = { id: 'acp-codex', label: 'codex (ACP)', models: [] };
const remote: RunnerInfo = { id: 'standard-agents', label: 'Standard Agents', models: [] };

describe('who does each job', () => {
  it('works out the job from the mode when nobody says', () => {
    expect(jobOf(undefined, 'review')).toBe('review');
    expect(jobOf(undefined, 'helper')).toBe('keeper');
    expect(jobOf(undefined, 'dream')).toBe('summaries');
    expect(jobOf(undefined, 'workflow-look')).toBe('quick');
    expect(jobOf(undefined, 'normal')).toBe('code');
    expect(jobOf('review', 'normal')).toBe('review');
    expect(jobOf('nonsense', 'helper')).toBe('keeper');
  });

  it('leaves writing code to the first agent unless someone chose', () => {
    expect(pick('code', {}, [claude]).runner).toBeUndefined();
    expect(pick('code', { code: { id: 'code', runner: 'acp-codex' } }, [claude, codex])).toMatchObject({ runner: 'acp-codex', why: 'Chosen in Who does what' });
  });

  it('gives quick jobs the fastest model of the writing agent', () => {
    expect(pick('keeper', {}, [claude])).toMatchObject({ runner: 'claude-code', model: 'haiku' });
    expect(pick('summaries', { code: { id: 'code', runner: 'acp-codex' } }, [claude, codex])).toMatchObject({ runner: 'acp-codex', model: undefined });
  });

  it('gets a second opinion from a different agent, or the strongest model of the same one', () => {
    expect(pick('review', {}, [claude, codex], 'claude-code')).toMatchObject({ runner: 'acp-codex' });
    expect(pick('review', {}, [claude, codex], 'acp-codex')).toMatchObject({ runner: 'claude-code' });
    expect(pick('review', {}, [claude, remote], 'claude-code')).toMatchObject({ runner: 'claude-code', model: 'opus' });
  });

  it('says so when the chosen agent cannot run, and uses the default', () => {
    const p = pick('keeper', { keeper: { id: 'keeper', runner: 'gone' } }, [claude]);
    expect(p).toMatchObject({ runner: 'claude-code', model: 'haiku' });
    expect(p.why).toMatch(/^gone cannot run now/);
  });

  it('refuses a model the agent does not have', () => {
    expect(pick('keeper', { keeper: { id: 'keeper', runner: 'claude-code', model: 'gpt' } }, [claude]).why).toMatch(/cannot run now/);
  });

  it('carries over only a choice someone made', () => {
    const s = { runner: 'x', model: 'm' } as Session;
    expect(carried({ ...s, chosenBy: 'You' })).toEqual({ runner: 'x', model: 'm' });
    expect(carried({ ...s, chosenBy: 'Who does what' })).toEqual({});
    expect(carried(s)).toEqual({});
  });

  it('runs Claude Code on the model the session chose', () => {
    const args = (model?: string) => claudeArgs(false, '', undefined, {}, undefined, [], undefined, model);
    expect(args('haiku').join(' ')).toContain('--model haiku');
    expect(args('default')).not.toContain('--model');
  });
});

describe('the table in the product', () => {
  it('picks for sessions nobody chose for, and leaves a person’s choice alone', async () => {
    const p = await product(({ emit }) => emit({ type: 'text', text: 'ok' }));
    const sessions = (p.kernel as any).services.get('sessions') as Sessions;
    const fast: AgentRunner = {
      id: 'fast',
      label: 'Fast',
      unavailable: () => undefined,
      models: () => [{ id: 'big', label: 'Big', tier: 'strongest' }, { id: 'small', label: 'Small', tier: 'fast' }],
      run: async ({ emit }) => (emit({ type: 'text', text: 'ok' }), {}),
    };
    sessions.registerRunner(fast);
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });

    const mine = await p.call<Session>('POST', '/sessions', { prompt: 'hi', repoId, runner: 'scripted' });
    expect(mine).toMatchObject({ runner: 'scripted', purpose: 'code', chosenBy: 'You' });

    await p.call('POST', '/purposes/code', { runner: 'fast', model: 'big' });
    const table = await p.call<Session>('POST', '/sessions', { prompt: 'hi', repoId });
    expect(table).toMatchObject({ runner: 'fast', model: 'big', purpose: 'code', chosenBy: 'Who does what' });
    await until(async () => sessions.get(table.id).status !== 'working');

    // A second opinion on Fast's work goes to the other agent.
    const review = sessions.create({ prompt: 'look', repoId, mode: 'review', parentId: table.id });
    expect(review).toMatchObject({ runner: 'scripted', purpose: 'review', chosenBy: 'Who does what' });

    // A Bot that names its own reviewer gets it.
    const bot = await p.call('POST', '/bots', { name: 'Fixer', repoId, runner: 'scripted', goal: 'Fix bugs', measure: 'Fewer bugs', reviewerRunner: 'fast', reviewerModel: 'small' });
    const botWork = sessions.create({ prompt: 'fix', repoId, runner: 'scripted', botId: bot.id });
    await until(async () => sessions.get(botWork.id).status !== 'working');
    expect(sessions.create({ prompt: 'look', repoId, mode: 'review', parentId: botWork.id })).toMatchObject({ runner: 'fast', model: 'small', chosenBy: 'Bot' });

    const rows = await p.call('GET', '/purposes');
    expect(rows.jobs.find((j: any) => j.id === 'keeper').now).toMatchObject({ runner: 'fast', model: 'small' });
    // What each job ran on this week, for deciding from.
    expect(rows.jobs.find((j: any) => j.id === 'review').lately).toMatchObject({ sessions: 2 });
    expect(rows.jobs.find((j: any) => j.id === 'review').lately.on.map((o: any) => o.label)).toContain('Scripted');
    await expect(p.call('POST', '/purposes/keeper', { runner: 'fast', model: 'huge' })).rejects.toThrow(/no model "huge"/);
    await p.call('POST', '/purposes/code', { runner: '' });
    expect((await p.call('GET', '/purposes')).jobs[0].chosen).toBeNull();
  });
});
