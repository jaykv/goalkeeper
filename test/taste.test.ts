import { describe, expect, it } from 'vitest';
import type { Decision, Session } from '@goalkeeper/sdk';
import type { RunRequest } from '../integrations/sessions/api.ts';
import { fingerprint, tasteBrief, type Fork } from '../integrations/taste/forks.ts';
import { gitRepo, product, until, useTool } from './helpers.ts';

describe('forks and taste', () => {
  it('lets an agent ask at a fork, tells it the answer, and counts where the person chose differently', async () => {
    const prompts: string[] = [];
    const told: string[] = [];
    const asked: string[] = [];
    const p = await product(async (request: RunRequest) => {
      prompts.push(request.prompt);
      told.push(request.instructions);
      if (prompts.length > 1) return;
      const forks = request.tools.forks!;
      const ask = (args: object) => useTool(forks, 'fork_ask', args);
      asked.push((await ask({ question: 'Where do drafts live?', why: 'Decides offline support.', options: [{ label: 'Database', tradeoff: 'Synced, needs a migration' }, { label: 'Local storage', tradeoff: 'Instant, one device' }], lean: 0, because: 'drafts should follow the person' })).text);
      asked.push((await ask({ question: 'One option only', options: [{ label: 'a' }], lean: 0 })).text);
      asked.push((await ask({ question: 'Bad lean', options: [{ label: 'a' }, { label: 'b' }], lean: 5 })).text);
      asked.push((await useTool(forks, 'fork_check', {})).text);
    });
    const repo = await p.call('POST', '/repos', { path: gitRepo() });
    await p.call('POST', '/taste', { text: 'Prefer boring, well-known libraries' });
    const { id } = await p.call<Session>('POST', '/sessions', { prompt: 'add drafts', repoId: repo.id, runner: 'scripted' });
    await until(async () => (await p.call<Session>('GET', `/sessions/${id}`)).status !== 'working');

    expect(told[0]).toContain('Prefer boring, well-known libraries');
    expect(told[0]).toContain('fork_ask');
    expect(asked[0]).toContain('Asked');
    expect(asked[1]).toContain('2 to 4 options');
    expect(asked[2]).toContain('lean is the number');
    expect(asked[3]).toContain('1 still waiting');

    const card = (await p.call<Decision[]>('GET', '/decisions')).find(d => d.title.startsWith('Fork:'))!;
    expect(card.options!.find(o => o.recommended)!.label).toBe('Database');
    expect(card.detail).toContain('Instant, one device');
    await p.call('POST', `/decisions/${card.id}`, { resolution: 'o1' });

    // The session was idle, so the answer arrives as the person's next message.
    await until(async () => prompts.length > 1 && (await p.call<Session>('GET', `/sessions/${id}`)).status !== 'working');
    expect(prompts[1]).toContain('they chose “Local storage”, not your lean “Database”');

    const shown = await p.call<any>('GET', '/taste');
    expect(shown.fingerprint).toMatchObject({ asked: 1, answered: 1, differed: 1, share: 1, open: 0 });
    const [fork] = shown.forks;
    expect(fork.picked).toBe('Local storage');

    const kept = await p.call<any>('POST', '/taste', { text: 'Drafts: local storage', fromFork: fork.id });
    expect((await p.call<any>('GET', '/taste')).fingerprint.kept).toBe(1);
    await p.call('DELETE', `/taste/${kept.id}`);
    expect((await p.call<any>('GET', '/taste')).fingerprint.kept).toBe(0);
    await p.kernel.stop();
  });

  it('leans away from an organization default, never from a locked principle', async () => {
    const p = await product(() => {});
    const open = await p.call('POST', '/principles', { kind: 'principle', text: 'Use classes for services' });
    const locked = await p.call('POST', '/principles', { kind: 'principle', text: 'Never log personal data', locked: true });
    await expect(p.call('POST', '/taste', { text: 'Log everything', leansAway: locked.id })).rejects.toThrow('locked');
    await p.call('POST', '/taste', { text: 'Plain functions over classes', leansAway: open.id });
    const shown = await p.call<any>('GET', '/taste');
    expect(shown.tastes[0].leansAwayText).toBe('Use classes for services');
    expect(shown.defaults.map((d: any) => d.text)).toEqual(['Use classes for services']);
    // Locking it later keeps the taste but takes the principle off the list one may lean away from.
    await p.call('POST', `/principles/${open.id}/lock`, { locked: true });
    expect((await p.call<any>('GET', '/taste')).defaults).toEqual([]);
    await expect(p.call('POST', '/taste/settings', { asks: 'never' })).rejects.toThrow('asks is one of');
    await p.call('POST', '/taste/settings', { asks: 'rarely' });
    expect((await p.call<any>('GET', '/taste')).asks).toBe('rarely');
    await p.kernel.stop();
  });

  it('says what the person likes and when to ask', () => {
    const text = tasteBrief([{ id: 't', text: 'Small files', leansAway: 'p', createdAt: 0 }], 'rarely', () => 'One module per feature', true);
    expect(text).toContain('Small files (they lean away from the organization default "One module per feature")');
    expect(text).toContain('ask only when a choice is hard to undo');
    expect(tasteBrief([], 'often', () => undefined, false)).toBe('');
    const base = { sessionId: 's', repoId: 'r', question: 'q', options: [], lean: 'o0', createdAt: 0 };
    const forks: Fork[] = [
      { ...base, id: 'a', answer: { optionId: 'o0', differed: false, at: 0 } },
      { ...base, id: 'b', answer: { optionId: 'o1', differed: true, at: 0 } },
      { ...base, id: 'c', answer: { passed: true, differed: false, at: 0 } },
      { ...base, id: 'd' },
    ];
    expect(fingerprint(forks)).toMatchObject({ asked: 4, open: 1, answered: 2, passed: 1, differed: 1, share: 0.5 });
  });
});
