import { describe, expect, it } from 'vitest';
import type { Session } from '@goalkeeper/sdk';
import { brief, type Note } from '../integrations/knowledge/brief.ts';
import { rank, words } from '../integrations/knowledge/search.ts';
import type { RunRequest } from '../integrations/sessions/api.ts';
import { gitRepo, product, until, useTool } from './helpers.ts';

const note = (title: string, body: string, more: Partial<Note> = {}): Note => ({ id: title, kind: 'note', title, body, ...more });

describe('knowledge', () => {
  it('ranks the note that is about the question first', () => {
    const docs = [
      note('Releases', 'Tag the commit, then the pipeline publishes to npm.'),
      note('Testing', 'Run pnpm test. Tests that need a browser are tagged slow.'),
      note('Style', 'Two spaces, single quotes, no semicolons in tests is fine too.'),
    ];
    expect(words('Testing the tested tests')).toEqual(['test', 'test', 'test']);
    const found = rank(docs, 'how do I run the tests?');
    expect(found[0]!.doc.title).toBe('Testing');
    expect(rank(docs, 'kubernetes')).toEqual([]);
  });

  it('gives narrow notes in full first, and names what is kept for lookup or does not fit', () => {
    const notes = [
      note('Everyone', 'x'.repeat(50)),
      note('Repo', 'y'.repeat(50), { repoId: 'r' }),
      note('Other repo', 'never', { repoId: 'other' }),
      note('Deep', 'z', { reach: 'lookup' }),
      note('Big', 'w'.repeat(500)),
    ];
    const b = brief(notes, { repoId: 'r' }, 200);
    expect(b.full.map(n => n.title)).toEqual(['Repo', 'Everyone']);
    expect(b.named.map(n => [n.note.title, n.why])).toEqual([
      ['Deep', 'lookup'],
      ['Big', 'no room'],
    ]);
    expect(b.text).toContain('knowledge_search');
    expect(b.text).not.toContain('never');
    expect(brief([], { repoId: 'r' }).text).toBe('');
  });

  it('lets agents search and read, counts what is used, and shows what an agent would read', async () => {
    const replies: string[] = [];
    let seen: RunRequest | undefined;
    const p = await product(async request => {
      seen = request;
      replies.push((await useTool(request.tools.knowledge!, 'knowledge_search', { query: 'deploy to staging' })).text);
      replies.push((await useTool(request.tools.knowledge!, 'knowledge_read', { title: 'deploys' })).text);
    });
    const repo = await p.call('POST', '/repos', { path: gitRepo() });
    const always = await p.call<Note>('POST', '/knowledge', { title: 'Style', body: 'Use tabs' });
    const lookup = await p.call<Note>('POST', '/knowledge', { title: 'Deploys', body: 'Staging deploys go through make stage.', reach: 'lookup' });
    await expect(p.call('POST', '/knowledge', { kind: 'playbook', title: 'two words', body: 'x' })).rejects.toThrow('letters');

    const { id } = await p.call<Session>('POST', '/sessions', { prompt: 'ship it', repoId: repo.id, runner: 'scripted' });
    await until(async () => (await p.call<Session>('GET', `/sessions/${id}`)).status !== 'working');
    expect(seen!.instructions).toContain('Use tabs');
    expect(seen!.instructions).not.toContain('make stage');
    expect(seen!.instructions).toContain('- Deploys');
    expect(replies[0]).toContain('Deploys (Knowledge)');
    expect(replies[1]).toBe('Staging deploys go through make stage.');

    const listed = await p.call<(Note & { usage?: { briefed: number; found: number } })[]>('GET', '/knowledge');
    expect(listed.find(n => n.id === always.id)!.usage).toMatchObject({ briefed: 1, found: 0 });
    expect(listed.find(n => n.id === lookup.id)!.usage).toMatchObject({ briefed: 0, found: 2 });

    await p.call('POST', `/knowledge/${lookup.id}`, { reach: 'always' });
    const briefing = await p.call('GET', `/knowledge/briefing?repoId=${repo.id}`);
    expect(briefing.parts.find((part: any) => part.label === 'Knowledge').text).toContain('make stage');
    expect(briefing.knowledge.full).toHaveLength(2);
    expect(briefing.tokens).toBeGreaterThan(0);
    expect((await p.call('GET', `/knowledge/search?q=staging&repoId=${repo.id}`))[0].title).toBe('Deploys');
    await p.kernel.stop();
  });

  it('asks a person, once, what agents keep searching for and not finding, and keeps the answer', async () => {
    const p = await product(async request => {
      await useTool(request.tools.knowledge!, 'knowledge_search', { query: request.prompt });
    });
    const repo = await p.call('POST', '/repos', { path: gitRepo() });
    const ask = async (prompt: string) => {
      const { id } = await p.call<Session>('POST', '/sessions', { prompt, repoId: repo.id, runner: 'scripted' });
      await until(async () => (await p.call<Session>('GET', `/sessions/${id}`)).status !== 'working');
    };
    await ask('Where are feature flags kept?');
    expect(await p.call('GET', '/decisions')).toEqual([]);
    await ask('feature flags: where kept');
    await ask('where are the feature flags kept');
    const [gap, ...more] = await p.call<any[]>('GET', '/decisions');
    expect(more).toEqual([]);
    expect(gap.title).toContain('Agents keep asking');
    await p.call('POST', `/decisions/${gap.id}`, { resolution: 'In config/flags.yaml, one file per service.' });
    const [note] = await p.call<Note[]>('GET', '/knowledge');
    expect(note).toMatchObject({ body: 'In config/flags.yaml, one file per service.', reach: 'lookup', repoId: repo.id });
    expect((await p.call('GET', `/knowledge/search?q=feature+flags&repoId=${repo.id}`))[0].noteId).toBe(note!.id);
    await p.kernel.stop();
  });
});
