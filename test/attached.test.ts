/** What comes with a message, where an answer comes from, and going back to a message in a new session. */
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Session, SessionEvent } from '@goalkeeper/sdk';
import { afterEach, describe, expect, it } from 'vitest';
import type { RunRequest, Sessions } from '../integrations/sessions/api.ts';
import { aguiAgent } from './agui-agent.ts';
import { gitRepo, product, sh, tmp } from './helpers.ts';

const closing: (() => unknown)[] = [];
afterEach(async () => {
  for (const close of closing.splice(0)) await close();
});

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const picture = { name: '../../my shot.png', type: 'image/png', data: PNG };

async function start(script: (request: RunRequest) => void, options: { remote?: boolean } = {}) {
  const p = await product(script, options);
  closing.push(() => p.kernel.stop());
  const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
  if (options.remote) await p.kernel.setEnabled('runner-ag-ui', true);
  const sessions = (p.kernel as any).services.get('sessions') as Sessions;
  return { ...p, repoId, sessions };
}
const users = (events: SessionEvent[]) => events.filter((e): e is Extract<SessionEvent, { type: 'user' }> => e.type === 'user');

describe('files on a message', () => {
  it('reach the agent in its folder, show in the chat, and stay out of the commit', async () => {
    const seen: { prompt: string; files: string[] }[] = [];
    const { call, sessions, repoId } = await start(({ prompt, files, session, emit }) => {
      seen.push({ prompt, files: files.map(f => f.data().toString('base64')) });
      writeFileSync(join(session.workdir, 'done'), 'x');
      emit({ type: 'step', verb: 'Looked at', target: 'the page', pictures: [{ name: '', type: 'image/png', data: PNG }] });
      emit({ type: 'text', text: 'Seen.' });
    });
    const { id } = await call<Session>('POST', '/sessions', { prompt: '', repoId, files: [picture, { name: 'log.txt', type: 'text/plain', data: Buffer.from('hello').toString('base64') }] });
    await sessions.settled(id);
    const { workdir, baseSha } = sessions.get(id);
    const [shot, log] = users(sessions.events(id))[0]!.files!;
    expect(shot).toMatchObject({ name: 'my shot.png', type: 'image/png', size: 70 });
    expect(shot!.path).toMatch(/^\.goalkeeper\/attached\/\w{8}-my-shot\.png$/);
    expect(readFileSync(join(workdir, log!.path), 'utf8')).toBe('hello');
    expect(seen[0]!.prompt).toContain(shot!.path);
    expect(seen[0]!.files[0]).toBe(PNG);
    expect(sh(workdir, 'diff', '--name-only', baseSha).trim()).toBe('done');
    // A picture is served as one; anything else only as a download, whatever it says it is.
    expect(await call('GET', `/sessions/${id}/attached?path=${shot!.path}`)).toMatchObject({ type: 'image/png' });
    expect(await call('GET', `/sessions/${id}/attached?path=${log!.path}`)).toMatchObject({ type: 'application/octet-stream' });
    const step = sessions.events(id).find(e => e.type === 'step' && e.verb === 'Looked at') as { files?: { path: string }[] };
    expect(await call('GET', `/sessions/${id}/attached?path=${step.files![0]!.path}`)).toMatchObject({ type: 'image/png' });
  });

  it('are never read or written through a link the agent left there', async () => {
    const { call, sessions, repoId } = await start(({ emit }) => emit({ type: 'text', text: 'ok' }));
    const { id } = await call<Session>('POST', '/sessions', { prompt: 'Look', repoId, files: [picture] });
    await sessions.settled(id);
    const { workdir } = sessions.get(id);
    const { path } = users(sessions.events(id))[0]!.files![0]!;
    await expect(call('GET', `/sessions/${id}/attached?path=score`)).rejects.toThrow('No such file');
    rmSync(join(workdir, path));
    symlinkSync('/etc/hostname', join(workdir, path));
    await expect(call('GET', `/sessions/${id}/attached?path=${path}`)).rejects.toThrow('gone');
    const outside = tmp();
    rmSync(join(workdir, '.goalkeeper'), { recursive: true });
    mkdirSync(join(outside, 'attached'));
    symlinkSync(outside, join(workdir, '.goalkeeper'));
    await expect(call('POST', `/sessions/${id}/messages`, { text: 'Again', files: [picture] })).rejects.toThrow('not a folder');
  });

  it('go to an AG-UI agent as parts, and its sources come back under the answer', async () => {
    const there = await aguiAgent((_input, say) => {
      say({ type: 'TEXT_MESSAGE_START', messageId: 'm', role: 'assistant' });
      say({ type: 'TEXT_MESSAGE_CONTENT', messageId: 'm', delta: 'It rains.' });
      say({ type: 'TEXT_MESSAGE_END', messageId: 'm', metadata: { citations: [{ title: 'Met', source: 'met', sourceContent: [{ text: 'Rain at noon' }], location: { type: 'web', url: 'https://met.example/oslo' } }, { title: 'Bad', url: 'javascript:alert(1)' }] } });
    });
    closing.push(there.close);
    const { call, sessions, repoId } = await start(() => {}, { remote: true });
    const agent = await call('POST', '/ag-ui-agents', { name: 'Away', url: there.url });
    const { id } = await call<Session>('POST', '/sessions', { prompt: 'What is this?', repoId, runner: 'ag-ui', model: agent.id, files: [picture] });
    await sessions.settled(id);
    const sent = there.inputs[0]!.messages.at(-1)!.content as any[];
    expect(sent[1]).toMatchObject({ type: 'image', source: { type: 'data', value: PNG, mimeType: 'image/png' } });
    const answer = sessions.events(id).find(e => e.type === 'text') as Extract<SessionEvent, { type: 'text' }>;
    expect(answer.sources).toEqual([{ title: 'Met', url: 'https://met.example/oslo', quote: 'Rain at noon' }, { title: 'Bad' }]);
  });
});

describe('branching from a message', () => {
  it('starts a new session from before it, and leaves the first alone', async () => {
    const histories: SessionEvent[][] = [];
    const { call, sessions, repoId } = await start(({ prompt, history, session, emit }) => {
      histories.push(history);
      writeFileSync(join(session.workdir, prompt.split('\n')[0]!.trim()), 'x');
      emit({ type: 'text', text: 'ok' });
    });
    const { id } = await call<Session>('POST', '/sessions', { prompt: 'one', repoId, files: [picture] });
    await sessions.settled(id);
    sessions.follow(id, 'two');
    await sessions.settled(id);
    const at = sessions.events(id).findLastIndex(e => e.type === 'user');
    const branch = await call<Session>('POST', `/sessions/${id}/branch`, { eventIndex: at });
    expect(branch).toMatchObject({ parentId: id, status: 'complete', hasChanges: true });
    const has = (sessionId: string, file: string) => existsSync(join(sessions.get(sessionId).workdir, file));
    expect([has(branch.id, 'one'), has(branch.id, 'two'), has(id, 'two')]).toEqual([true, false, true]);
    // Its files came along, so the conversation still shows them.
    expect(has(branch.id, users(sessions.events(branch.id))[0]!.files![0]!.path)).toBe(true);
    sessions.follow(branch.id, 'three');
    await sessions.settled(branch.id);
    expect(users(histories.at(-1)!).map(e => e.text)).toEqual(['one']);
    expect([has(branch.id, 'three'), has(id, 'three')]).toEqual([true, false]);
    // What was agreed for the one holds for the other.
    await call('POST', `/ask-first/sessions/${id}`, { level: 'commands' });
    await call('POST', `/shared-state/${id}`, { state: { Notes: 'ours' } });
    const kept = sessions.branch(id, at);
    await new Promise(r => setTimeout(r, 20));
    expect(await call('GET', `/ask-first/sessions/${kept.id}`)).toMatchObject({ level: 'commands' });
    expect(JSON.stringify(await call('GET', `/shared-state/${kept.id}`))).toContain('ours');
    // Also from a message whose files the session has since gone back from.
    sessions.follow(id, 'four');
    await sessions.settled(id);
    const four = sessions.events(id).findLastIndex(e => e.type === 'user');
    sessions.restore(id, at);
    expect(has(sessions.branch(id, four).id, 'two')).toBe(true);
    await expect(call('POST', `/sessions/${id}/branch`, { eventIndex: at + 1 })).rejects.toThrow('one of your messages');
  });
});
