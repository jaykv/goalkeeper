import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Decision, Session } from '@goalkeeper/sdk';
import type { Entry } from '../integrations/provenance/chain.ts';
import type { RunRequest } from '../integrations/sessions/api.ts';
import { gitRepo, product, sh, until } from './helpers.ts';

describe('provenance', () => {
  it('follows a change from who asked, through every tool call, to who approved the merge', async () => {
    const value = 'sk-do-not-record-me';
    const p = await product(async ({ session, toolHooks, emit, prompt }: RunRequest) => {
      if (session.mode === 'lead') {
        emit({ type: 'text', text: '```json\n{"delegate":[{"title":"Add a file","task":"add it","expectation":"it exists"}]}\n```' });
        return;
      }
      await toolHooks!.before({ tool: 'Bash', input: { command: `echo ${value} && rm -rf /` } });
      await toolHooks!.before({ tool: 'Write', input: { file: 'new.txt' } });
      writeFileSync(join(session.workdir, 'new.txt'), 'x\n');
      await toolHooks!.after({ tool: 'Write', input: { file: 'new.txt' }, output: 'written' });
      emit({ type: 'text', text: `done: ${prompt.length}` });
    });
    await p.call('POST', '/secrets', { name: 'API_TOKEN', value, expose: true });
    await p.call('POST', '/knowledge', { kind: 'note', title: 'Rule', body: 'always-tell-them-this' });
    // A mod that refuses deletion, so there is a refusal to record.
    await p.kernel.setEnabled('command-hooks', true);
    await p.kernel.configure('command-hooks', {
      GOALKEEPER_COMMAND_HOOKS: JSON.stringify({ PreToolUse: [{ matcher: 'Bash', command: "grep -q 'rm -rf' && { echo no >&2; exit 2; } || true" }] }),
    });
    const repoPath = gitRepo();
    const repo = await p.call('POST', '/repos', { path: repoPath });
    const bot = await p.call('POST', '/bots', { name: 'B', repoId: repo.id, runner: 'scripted', goal: 'g', measure: 'm' });
    await p.call('POST', `/bots/${bot.id}/wake`, {});
    const card = await until(async () => (await p.call<Decision[]>('GET', '/decisions')).find(d => d.kind === 'approve'));
    await p.call('POST', `/decisions/${card.id}`, { resolution: 'approve' });

    const child = (await p.call<Session[]>('GET', '/sessions')).find(s => s.parentId)!;
    const entries = await p.call<Entry[]>('GET', `/provenance?session=${child.id}`);
    const types = entries.map(e => e.type);
    for (const type of ['session.created', 'turn.started', 'tool.denied', 'tool.allowed', 'tool.result', 'turn.ended', 'decision.raised', 'decision.answered', 'repo.merged']) {
      expect(types, type).toContain(type);
    }
    const of = (type: string, match: (e: Entry) => boolean = () => true) => entries.find(e => e.type === type && match(e))!.data as any;
    expect(of('turn.started', e => e.sessionId === child.id).by).toBe('goalkeeper or another agent');
    expect(of('turn.started').instructions).toContain('always-tell-them-this');
    expect(of('tool.denied').reason).toBe('no');
    expect(of('turn.ended', e => e.sessionId === child.id).changed).toEqual(['new.txt']);
    expect(of('decision.answered').by).toBe('a person');
    expect(of('repo.merged').commit).toBe(sh(repoPath, 'rev-parse', `${child.branch}`).trim());
    expect(sh(repoPath, 'log', '--all', '--format=%B')).toContain(`Goalkeeper-Session: ${child.id}`);

    const all = JSON.stringify(await p.call('GET', '/provenance/export'));
    expect(all).not.toContain(value);
    expect(all).toContain('config.changed');
    expect(await p.call('GET', '/provenance/verify')).toMatchObject({ ok: true });

    // Switching it off is itself on the record.
    await p.kernel.setEnabled('provenance', false);
    await p.kernel.setEnabled('provenance', true);
    const after = await p.call<Entry[]>('GET', '/provenance?limit=5');
    expect(after.find(e => e.type === 'integration.changed')!.data).toMatchObject({ id: 'provenance', enabled: false });
    expect(await p.call('GET', '/provenance/verify')).toMatchObject({ ok: true });

    // Tampering with the file in any way is found.
    const log = join(p.data, 'data', 'audit', 'log');
    const original = readFileSync(log, 'utf8');
    const lines = original.trimEnd().split('\n');
    const tamper = async (changed: string[], problem: string) => {
      writeFileSync(log, `${changed.join('\n')}\n`);
      expect(await p.call('GET', '/provenance/verify')).toMatchObject({ ok: false, problem: expect.stringContaining(problem) });
    };
    await tamper([...lines.slice(0, 3), ...lines.slice(4)], 'missing or out of order');
    await tamper(lines.slice(0, -2), 'last 2 entries were removed');
    await tamper([lines[0]!, lines[1]!.slice(0, -6) + 'AAAAAA', ...lines.slice(2)], 'altered');
    writeFileSync(log, original);
    expect(all).toContain('server.started');
    await p.kernel.stop();
  });
});
