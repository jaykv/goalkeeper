import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Session } from '@goalkeeper/sdk';
// @ts-expect-error plain JavaScript
import { callTool } from '../integrations/board/mcp.mjs';
import { mentions } from '../integrations/board-bots/server.ts';
import type { Message } from '../integrations/board/api.ts';
import { gitRepo, product, until } from './helpers.ts';

describe('the board', () => {
  it('gives an agent two tools over files, and names its posts itself', async () => {
    let seen = '';
    const p = await product(({ tools }) => {
      const dir = tools.board!.args[1]!;
      seen = callTool(dir, 'board_read', {});
      callTool(dir, 'board_post', { channel: 'Dev Ops', text: 'Taking it', author: { name: 'you', kind: 'person' } });
    });
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    await p.call('POST', '/board/messages', { channel: 'dev-ops', text: 'The build is red' });
    const { id } = await p.call<Session>('POST', '/sessions', { prompt: 'Fix the build', repoId, runner: 'scripted' });
    const posted = await until(async () => (await p.call<Message[]>('GET', '/board'))[1]);
    expect(seen).toContain('The build is red');
    expect(posted).toMatchObject({ channel: 'dev-ops', text: 'Taking it', sessionId: id, author: { name: 'Fix the build', kind: 'agent' } });
    await p.kernel.stop();
  });

  it('wakes a Bot when a person mentions it, answers in the thread, and ignores agents', async () => {
    const prompts: string[] = [];
    const p = await product(({ prompt, emit }) => {
      prompts.push(prompt);
      emit({ type: 'text', text: '```json\n{"report":"All quiet."}\n```' });
    });
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    await p.call('POST', '/bots', { name: 'Uptime Bot', repoId, runner: 'scripted', goal: 'g', measure: 'm' });
    const asked = await p.call<Message>('POST', '/board/messages', { text: '@uptime-bot what broke?' });
    const answer = await until(async () => (await p.call<Message[]>('GET', '/board')).find(m => m.re === asked.id));
    expect(answer).toMatchObject({ channel: 'general', text: 'All quiet.', author: { name: 'Uptime Bot' } });
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('what broke?');
    // Its own report mentions nobody, and an agent's mention would wake nobody.
    expect(mentions('ping @Uptime Bot', 'Uptime Bot')).toBe(true);
    expect(mentions('ping @uptime-botany', 'Uptime Bot')).toBe(false);
    await p.kernel.stop();
  });
});
