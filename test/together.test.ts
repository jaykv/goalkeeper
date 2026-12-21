/** What a person and an agent do together while it works: answer its questions, change a command, share a draft. */
import type { Session } from '@goalkeeper/sdk';
import { describe, expect, it } from 'vitest';
import { fitting } from '../integrations/questions/api.ts';
import type { LiveEvent, Sessions } from '../integrations/sessions/api.ts';
import { changes } from '../integrations/shared-state/api.ts';
import { gitRepo, product, until, useTool } from './helpers.ts';

type Script = Parameters<typeof product>[0];
async function session(script: Script) {
  const p = await product(script);
  const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
  const start = async () => (await p.call<Session>('POST', '/sessions', { prompt: 'go', repoId })).id;
  const sessions = (p.kernel as any).services.get('sessions') as Sessions;
  return { ...p, start, sessions };
}

describe('a question while it works', () => {
  it('waits for the form, checks the answer fits, and hands it back in the same turn', async () => {
    let heard = '';
    const { start, call, sessions } = await session(async ({ tools }) => {
      heard = (await useTool(tools.questions!, 'ask_question', { title: 'Which database?', fields: [{ id: 'db', label: 'Which database?', kind: 'choice', options: ['Postgres', 'SQLite'] }, { id: 'n', label: 'How many users?', kind: 'number' }] })).text;
    });
    const id = await start();
    const [question] = await until(async () => {
      const open = await call('GET', `/questions/sessions/${id}`);
      return open.length && open;
    });
    expect(sessions.pauses(id)[0]).toMatchObject({ reason: 'input_required', schema: { required: ['db', 'n'] } });
    await expect(call('POST', `/questions/${question.id}`, { answers: { db: 'Postgres', n: 'many' } })).rejects.toThrow('needs a number');
    await call('POST', `/questions/${question.id}`, { answers: { db: 'Our own', n: 20 } });
    await sessions.settled(id);
    expect(heard).toContain('Which database?: Our own\nHow many users?: 20');
    expect(sessions.pauses(id)).toEqual([]);
  });

  it('refuses to ask for a secret, and says so when nobody answers', async () => {
    const heard: string[] = [];
    const { start, call, sessions } = await session(async ({ tools }) => {
      heard.push((await useTool(tools.questions!, 'ask_question', { title: 'What is your API key?', fields: [{ label: 'Key', kind: 'text' }] })).text);
      heard.push((await useTool(tools.questions!, 'ask_question', { title: 'Tabs?', fields: [{ label: 'Tabs?', kind: 'yes-no' }] })).text);
    });
    const id = await start();
    const [question] = await until(async () => {
      const open = await call('GET', `/questions/sessions/${id}`);
      return open.length && open;
    });
    await call('POST', `/questions/${question.id}`, { skip: true });
    await sessions.settled(id);
    expect(heard[0]).toContain('Never ask for a password');
    expect(heard[1]).toContain('best judgment');
  });

  it('takes several options only from those offered', () => {
    const fields = [{ id: 'a', label: 'Which?', kind: 'choices' as const, options: ['x', 'y'] }];
    expect(fitting(fields, { a: ['x'] })).toEqual({ a: ['x'] });
    expect(() => fitting(fields, { a: ['z'] })).toThrow('one or more');
  });
});

describe('a command you change before it runs', () => {
  it('runs as you wrote it, with its other arguments as they were', async () => {
    let ran: unknown;
    const { start, call, sessions } = await session(async ({ toolHooks }) => {
      ran = (await toolHooks!.before({ tool: 'Bash', input: { command: 'rm -rf build', timeout: 5 } })).input;
    });
    await call('POST', '/ask-first', { level: 'commands' });
    const id = await start();
    const pause = await until(async () => sessions.pauses(id)[0]);
    expect(pause).toMatchObject({ reason: 'tool_call', message: 'Run rm -rf build?' });
    expect(() => pause.answer({ approved: true, editedArgs: { other: 1 } })).toThrow('Only a command');
    pause.answer({ approved: true, editedArgs: { command: 'rm -rf build/cache', timeout: 9 } });
    await sessions.settled(id);
    expect(ran).toEqual({ command: 'rm -rf build/cache', timeout: 5 });
  });
});

describe('a shared draft', () => {
  it('shows text as it is written, keeps it when the call runs, and does not overwrite an edit the agent never saw', async () => {
    const heard: string[] = [];
    let wrote!: () => void;
    const edited = new Promise<void>(r => (wrote = r));
    let watching!: () => void;
    const ready = new Promise<void>(r => (watching = r));
    const { start, call, sessions } = await session(async ({ tools, emit }) => {
      const write = (value: unknown) => useTool(tools.draft!, 'draft_write', { key: 'notes', value });
      await ready;
      emit({ type: 'call', id: 'd', tool: 'mcp__draft__draft_write' });
      emit({ type: 'call-args', id: 'd', text: '{"key":"notes","value":"One two ' });
      await new Promise(r => setTimeout(r, 80));
      heard.push((await write('One two three')).text);
      emit({ type: 'step', id: 'd', verb: 'Drafted', target: 'notes' });
      await edited;
      heard.push((await write('Mine')).text);
      heard.push((await write('Theirs, and mine')).text);
    });
    const id = await start();
    const seen: LiveEvent[] = [];
    sessions.watch(id, e => seen.push(e));
    watching();
    await until(async () => (await call('GET', `/shared-state/${id}`)).notes);
    expect(seen).toContainEqual({ type: 'state-patch', patch: [{ op: 'add', path: '/notes', value: 'One two ' }] });
    await call('POST', `/shared-state/${id}`, { patch: [{ op: 'replace', path: '/notes', value: 'Theirs' }] });
    await expect(call('POST', `/shared-state/${id}`, { patch: [{ op: 'remove', path: '/nothing' }] })).rejects.toThrow('does not fit');
    wrote();
    await sessions.settled(id);
    expect(heard[0]).toContain('Written');
    expect(heard[1]).toContain('The person changed "notes"');
    expect(heard[1]).toContain('Theirs');
    expect(await call('GET', `/shared-state/${id}`)).toEqual({ notes: 'Theirs, and mine' });
    expect(sessions.briefing(sessions.get(id)).find(b => b.label === 'Shared draft')?.text).toContain('Theirs, and mine');
  });

  it('turns one state into another with the fewest changes', () => {
    expect(changes({ a: 1, 'b/c': 2, d: 3 }, { a: 1, 'b/c': 4, e: 5 })).toEqual([{ op: 'remove', path: '/d' }, { op: 'replace', path: '/b~1c', value: 4 }, { op: 'add', path: '/e', value: 5 }]);
  });
});
