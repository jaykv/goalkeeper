import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Session, SessionEvent } from '@goalkeeper/sdk';
import { HARNESSES, readSignIn } from '../integrations/harnesses/api.ts';
import { onPath } from '../integrations/harnesses/server.ts';
import { gitRepo, product, until } from './helpers.ts';

describe('reading what an agent says about its sign-in', () => {
  it('reads Claude Code’s JSON and a plain exit code', () => {
    expect(readSignIn('claude-json', 0, '{"loggedIn":true,"email":"a@b.c","subscriptionType":"max"}')).toEqual({ signedIn: true, as: 'a@b.c · max' });
    expect(readSignIn('claude-json', 1, '{"loggedIn":false}')).toEqual({ signedIn: false, as: undefined });
    expect(readSignIn('claude-json', 0, 'not json')).toEqual({});
    expect(readSignIn('exit-code', 0, '\nLogged in using ChatGPT\n')).toEqual({ signedIn: true, as: 'Logged in using ChatGPT' });
    expect(readSignIn('exit-code', 1, 'Not logged in')).toEqual({ signedIn: false, as: undefined });
  });

  it('knows every agent Jay asked for, each with a way to sign in', () => {
    expect(HARNESSES.map(h => h.id)).toEqual(expect.arrayContaining(['claude-code', 'codex', 'gemini', 'opencode', 'cursor', 'copilot', 'antigravity', 'pi', 'omp', 'hermes', 'goose']));
    for (const h of HARNESSES) expect(h.signIn).toBeTruthy();
  });
});

describe('your agents in the product', () => {
  const bin = mkdtempSync(join(tmpdir(), 'gk-bin-'));
  const fixture = resolve(import.meta.dirname, 'fixtures/acp-agent.mjs');
  // A stand-in Gemini CLI: answers --version, and otherwise speaks ACP.
  writeFileSync(join(bin, 'gemini'), `#!/bin/sh\nif [ "$1" = "--version" ]; then echo 9.9.9; exit 0; fi\nexec "${process.execPath}" "${fixture}"\n`);
  chmodSync(join(bin, 'gemini'), 0o755);
  const path = process.env.PATH;
  process.env.PATH = `${bin}${delimiter}${path}`;
  afterAll(() => void (process.env.PATH = path));

  it('finds an installed agent, turns it on when asked, and runs a session on it', async () => {
    expect(onPath('gemini')).toBe(join(bin, 'gemini'));
    const p = await product(() => {});
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    const found = await p.call<any[]>('GET', '/harnesses');
    const gemini = found.find(h => h.id === 'gemini');
    expect(gemini).toMatchObject({ installed: true, version: '9.9.9', on: false, runner: 'harness-gemini', signIn: {} });
    expect((await p.call<any[]>('GET', '/runners')).some(r => r.id === 'harness-gemini')).toBe(false);

    await expect(p.call('POST', '/harnesses/claude-code', { on: true })).rejects.toThrow(/Integrations/);
    if (!onPath('omp')) await expect(p.call('POST', '/harnesses/omp', { on: true })).rejects.toThrow(/not installed/);

    expect(await p.call('POST', '/harnesses/gemini', { on: true })).toMatchObject({ on: true });
    const runner = (await p.call<any[]>('GET', '/runners')).find(r => r.id === 'harness-gemini');
    expect(runner).toMatchObject({ label: 'Gemini CLI', unavailable: null });

    const s = await p.call<Session>('POST', '/sessions', { prompt: 'Add a file', repoId, runner: 'harness-gemini' });
    const events = await until(async () => {
      const got = await p.call<Session & { events: SessionEvent[] }>('GET', `/sessions/${s.id}`);
      return got.status !== 'working' && got.events;
    });
    expect(events.some(e => e.type === 'text' && e.text.includes('I was told'))).toBe(true);

    await p.call('POST', '/harnesses/gemini', { on: false });
    expect((await p.call<any[]>('GET', '/runners')).find(r => r.id === 'harness-gemini').unavailable).toMatch(/turned off/);
  }, 30_000);
});
