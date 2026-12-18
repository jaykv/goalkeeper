import type { Session } from '@goalkeeper/sdk';
import { describe, expect, it } from 'vitest';
import type { SessionDetail } from '../integrations/sessions/ui.tsx';
import { gitRepo, product, until } from './helpers.ts';

describe('Writing while the agent works', () => {
  it('waits, reaches the agent with its next tool result, can be taken back, and is the next turn when no step comes', async () => {
    let release!: () => void;
    const gate = new Promise<void>(r => (release = r));
    const heard: string[] = [];
    const prompts: string[] = [];
    const p = await product(async ({ prompt, toolHooks, emit }) => {
      prompts.push(prompt);
      if (prompts.length === 1) {
        await gate;
        const said = await toolHooks!.after({ tool: 'Read', input: { file_path: 'a' }, output: 'a' });
        heard.push(said.feedback ?? '');
        await new Promise(r => setTimeout(r, 300));
      }
      emit({ type: 'text', text: 'done' });
    });
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    const s = await p.call<Session>('POST', '/sessions', { prompt: 'Start', repoId, runner: 'scripted' });
    await until(async () => (await p.call<Session>('GET', `/sessions/${s.id}`)).status === 'working');

    // Written while it works: it waits instead of being refused.
    await p.call('POST', `/sessions/${s.id}/messages`, { text: 'Use the staging config' });
    const dropped = await p.call<SessionDetail>('POST', `/sessions/${s.id}/messages`, { text: 'Never mind this one' }).then(() => p.call<SessionDetail>('GET', `/sessions/${s.id}`));
    expect(dropped.queued?.map(q => q.text)).toEqual(['Use the staging config', 'Never mind this one']);
    await p.call('DELETE', `/sessions/${s.id}/queued/${dropped.queued![1]!.id}`);

    // Its next step carries it, and the chat shows it where it was read.
    release();
    await until(async () => heard.length === 1);
    expect(heard[0]).toContain('Use the staging config');
    expect(heard[0]).not.toContain('Never mind');
    // Written after its last step: it becomes the next turn.
    await p.call('POST', `/sessions/${s.id}/messages`, { text: 'Now tidy up' });
    await until(async () => prompts.length === 2);
    expect(prompts[1]).toBe('Now tidy up');
    const done = await until(async () => {
      const d = await p.call<SessionDetail>('GET', `/sessions/${s.id}`);
      return d.status === 'complete' && d;
    });
    expect(done.events.filter(e => e.type === 'user').map(e => (e as { text: string }).text)).toEqual(['Start', 'Use the staging config', 'Now tidy up']);
    expect(done.queued).toEqual([]);
  });
});

describe('Naming a session', () => {
  it('takes a person’s own name without moving it in the list, and refuses an empty one', async () => {
    const p = await product(({ emit }) => emit({ type: 'text', text: 'done' }));
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    const s = await p.call<Session>('POST', '/sessions', { prompt: 'Add a health check endpoint', repoId, runner: 'scripted' });
    const done = await until(async () => {
      const now = await p.call<Session>('GET', `/sessions/${s.id}`);
      return now.status === 'complete' ? now : undefined;
    });
    const named = await p.call<Session>('POST', `/sessions/${s.id}/title`, { title: '  Health check  ' });
    expect(named.title).toBe('Health check');
    expect(named.updatedAt).toBe(done.updatedAt);
    await expect(p.call('POST', `/sessions/${s.id}/title`, { title: '' })).rejects.toThrow();
    // Archived: out of the list, nothing deleted, and back with one call.
    await p.call('POST', `/sessions/${s.id}/archive`, {});
    expect(await p.call<string[]>('GET', '/sessions-archived')).toEqual([s.id]);
    expect((await p.call<Session>('GET', `/sessions/${s.id}`)).title).toBe('Health check');
    await p.call('POST', `/sessions/${s.id}/archive`, { on: false });
    expect(await p.call<string[]>('GET', '/sessions-archived')).toEqual([]);
    await p.kernel.stop();
  });

  it('lists the files @ can name, from the repository or the session’s own copy', async () => {
    const p = await product(({ emit }) => emit({ type: 'text', text: 'done' }));
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    const tracked = await p.call<string[]>('GET', `/mentions?repoId=${repoId}`);
    expect(tracked.length).toBeGreaterThan(0);
    const s = await p.call<Session>('POST', '/sessions', { prompt: 'Look around', repoId, runner: 'scripted' });
    await until(async () => ((await p.call<Session>('GET', `/sessions/${s.id}`)).status === 'complete' ? true : undefined));
    expect(await p.call<string[]>('GET', `/mentions?sessionId=${s.id}`)).toEqual(tracked);
    expect(await p.call<string[]>('GET', '/mentions')).toEqual([]);
    await p.kernel.stop();
  });

  it('will not archive a session that is still working', async () => {
    let release!: () => void;
    const gate = new Promise<void>(r => (release = r));
    const p = await product(async ({ emit }) => (await gate, emit({ type: 'text', text: 'done' })));
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    const s = await p.call<Session>('POST', '/sessions', { prompt: 'Long one', repoId, runner: 'scripted' });
    await until(async () => (await p.call<Session>('GET', `/sessions/${s.id}`)).status === 'working' || undefined);
    await expect(p.call('POST', `/sessions/${s.id}/archive`, {})).rejects.toThrow('still working');
    release();
    await until(async () => (await p.call<Session>('GET', `/sessions/${s.id}`)).status === 'complete' || undefined);
    await p.kernel.stop();
  });
});
