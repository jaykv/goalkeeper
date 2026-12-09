import type { Decision, Session } from '@goalkeeper/sdk';
import { describe, expect, it } from 'vitest';
import { asks, described, kindOf } from '../integrations/ask-first/api.ts';
import type { Sessions } from '../integrations/sessions/api.ts';
import { gitRepo, product, until } from './helpers.ts';

describe('Ask me first', () => {
  it('knows a command or a file change from any agent', () => {
    expect(['Bash', 'acp:execute', 'mastra_workspace_execute_command'].map(kindOf)).toEqual(['command', 'command', 'command']);
    expect(['Write', 'acp:edit', 'mastra_workspace_write_file', 'MultiEdit'].map(kindOf)).toEqual(['edit', 'edit', 'edit', 'edit']);
    expect(['Read', 'acp:read', 'Grep'].map(kindOf)).toEqual(['other', 'other', 'other']);
    expect([asks('never', 'command'), asks('commands', 'command'), asks('commands', 'edit'), asks('changes', 'edit'), asks('changes', 'other')]).toEqual([false, true, false, true, false]);
    expect(described('edit', { file_path: '/w/src/a.ts' }, '/w')).toBe('src/a.ts');
  });

  it('stops a person’s session before a command until they answer; no keeps the reason; always stops asking; a minute unanswered comes to Needs you', async () => {
    process.env.GOALKEEPER_ASK_TO_NEEDS_YOU_SECONDS = '0';
    const said: string[] = [];
    const p = await product(async ({ toolHooks, emit }) => {
      for (const command of ['rm -rf build', 'npm test', 'npm run lint']) {
        const r = await toolHooks!.before({ tool: 'Bash', input: { command, description: `Wants ${command}` } });
        said.push(r.deny ?? `ran ${command}`);
      }
      await toolHooks!.before({ tool: 'Read', input: { file_path: 'a' } });
      emit({ type: 'text', text: 'done' });
    });
    delete process.env.GOALKEEPER_ASK_TO_NEEDS_YOU_SECONDS;
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    await p.call('POST', '/ask-first', { level: 'commands' });
    const s = await p.call<Session>('POST', '/sessions', { prompt: 'Clean up', repoId, runner: 'scripted' });

    const first = await until(async () => (await p.call('GET', `/ask-first/sessions/${s.id}`)).waiting[0]);
    expect(first).toMatchObject({ kind: 'command', what: 'rm -rf build', why: 'Wants rm -rf build' });
    // Nobody in the session: the same ask waits in Needs you too.
    const card = await until(async () => (await p.call<Decision[]>('GET', '/decisions')).find(d => d.sessionId === s.id && d.status === 'open'));
    expect(card.options?.map(o => o.id)).toEqual(['allow', 'always', 'deny']);
    await p.call('POST', `/ask-first/asks/${first.id}`, { answer: 'deny', reason: 'Keep the build folder' });
    // Answered in the session, the card goes.
    await until(async () => (await p.call<Decision[]>('GET', '/decisions')).find(d => d.id === card.id)?.status === 'resolved');

    const second = await until(async () => (await p.call('GET', `/ask-first/sessions/${s.id}`)).waiting[0]);
    expect(second.what).toBe('npm test');
    await p.call('POST', `/ask-first/asks/${second.id}`, { answer: 'always' });

    const sessions = (p.kernel as any).services.get('sessions') as Sessions;
    await until(async () => sessions.get(s.id).status === 'complete');
    expect(said).toEqual(['The person said no: Keep the build folder', 'ran npm test', 'ran npm run lint']);
    expect((await p.call('GET', `/ask-first/sessions/${s.id}`)).always).toEqual(['command']);
  });

  it('answers from the Needs you card, and never asks in a Bot’s session', async () => {
    process.env.GOALKEEPER_ASK_TO_NEEDS_YOU_SECONDS = '0';
    const said: string[] = [];
    const p = await product(async ({ toolHooks }) => {
      const r = await toolHooks!.before({ tool: 'Write', input: { file_path: 'x.ts' } });
      said.push(r.deny ?? 'wrote');
    });
    delete process.env.GOALKEEPER_ASK_TO_NEEDS_YOU_SECONDS;
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    await p.call('POST', '/ask-first', { level: 'changes' });
    const sessions = (p.kernel as any).services.get('sessions') as Sessions;

    const s = await p.call<Session>('POST', '/sessions', { prompt: 'Write it', repoId, runner: 'scripted' });
    const card = await until(async () => (await p.call<Decision[]>('GET', '/decisions')).find(d => d.sessionId === s.id && d.status === 'open'));
    await p.call('POST', `/decisions/${card.id}`, { resolution: 'allow' });
    await until(async () => sessions.get(s.id).status === 'complete');

    const bot = await p.call('POST', '/bots', { name: 'Fixer', repoId, runner: 'scripted', goal: 'Fix bugs', measure: 'Fewer bugs' });
    const work = sessions.create({ prompt: 'fix', repoId, runner: 'scripted', botId: bot.id });
    await until(async () => sessions.get(work.id).status !== 'working');
    expect(said).toEqual(['wrote', 'wrote']);
  });
});
