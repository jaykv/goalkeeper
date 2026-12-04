import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Check, Decision, Session } from '@goalkeeper/sdk';
import { gitRepo, product, sh, tmp, until } from './helpers.ts';

const plan = (value: object) => `Found a gap.\n\`\`\`json\n${JSON.stringify(value)}\n\`\`\``;
const score = (dir: string) => readFileSync(join(dir, 'score'), 'utf8').trim();

describe('a Bot, from goal to merge', () => {
  it('finds work, delegates it, measures it itself, and merges only when a person approves', async () => {
    const repo = gitRepo();
    const { call, kernel } = await product(({ session, prompt, emit }) => {
      if (session.mode === 'lead') {
        emit({
          type: 'text',
          text: plan({
            report: 'The score is low.',
            remember: ['score lives in ./score'],
            delegate: [{ title: 'Raise the score', task: 'Write 2 to score', expectation: 'score goes up' }],
            decisions: [{ title: 'Which units?', options: [{ label: 'points', recommended: true }, { label: 'percent' }] }],
          }),
        });
      } else {
        expect(prompt).toContain('score goes up');
        writeFileSync(join(session.workdir, 'score'), '2\n');
        emit({ type: 'text', text: 'Done.' });
      }
    });
    const { id: repoId } = await call('POST', '/repos', { path: repo });
    const bot = await call('POST', '/bots', {
      name: 'Score Bot', repoId, runner: 'scripted', goal: 'High score', measure: 'score', metricCommand: 'cat score',
    });
    await call('POST', `/bots/${bot.id}/wake`, {});

    const approval = await until(async () => (await call<Decision[]>('GET', '/decisions')).find(d => d.kind === 'approve'));
    const [check] = await call<Check[]>('GET', '/checks');
    expect(check).toMatchObject({ baseline: [1, 1, 1], samples: [2, 2, 2], verdict: 'held' });
    expect(approval.evidence.find(e => e.label === 'Measured')?.value).toContain('held');
    // Nothing has reached the repository yet.
    expect(score(repo)).toBe('1');
    expect(sh(repo, 'branch', '--list').trim()).toBe('* main');

    const decisions = await call<Decision[]>('GET', '/decisions');
    expect(decisions.map(d => d.kind).sort()).toEqual(['approve', 'choose', 'read']);
    await call('POST', `/decisions/${approval.id}`, { resolution: 'approve' });
    expect(score(repo)).toBe('2');

    await call('POST', `/decisions/${decisions.find(d => d.kind === 'choose')!.id}`, { resolution: 'percent' });
    const [after] = await call('GET', '/bots');
    expect(after.memory).toEqual(
      expect.arrayContaining(['score lives in ./score', '"Which units?" was answered "percent"', '"Review: Raise the score" was approved']),
    );
    await kernel.stop();
  });

  it('keeps an approval open when the merge cannot be made', async () => {
    const repo = gitRepo();
    const { call, kernel } = await product(({ session, emit }) => {
      if (session.mode === 'lead') emit({ type: 'text', text: plan({ delegate: [{ title: 't', task: 't', expectation: 'e' }] }) });
      else writeFileSync(join(session.workdir, 'score'), '3\n');
    });
    const { id: repoId } = await call('POST', '/repos', { path: repo });
    const bot = await call('POST', '/bots', { name: 'B', repoId, runner: 'scripted', goal: 'g', measure: 'm' });
    await call('POST', `/bots/${bot.id}/wake`, {});
    const approval = await until(async () => (await call<Decision[]>('GET', '/decisions')).find(d => d.kind === 'approve'));
    writeFileSync(join(repo, 'score'), 'my edit\n');
    await expect(call('POST', `/decisions/${approval.id}`, { resolution: 'approve' })).rejects.toThrow('uncommitted');
    expect((await call<Decision[]>('GET', '/decisions')).find(d => d.id === approval.id)?.status).toBe('open');
    await expect(call('POST', `/decisions/${approval.id}`, { resolution: 'yes please' })).rejects.toThrow('does not answer');
    await kernel.stop();
  });
});

describe('a session', () => {
  async function run(mode: string, script: Parameters<typeof product>[0]) {
    const repo = gitRepo();
    const p = await product(script);
    const { id: repoId } = await p.call('POST', '/repos', { path: repo });
    const { id } = await p.call<Session>('POST', '/sessions', { prompt: 'go', repoId, runner: 'scripted', mode });
    const session = await until(async () => {
      const s = await p.call<Session>('GET', `/sessions/${id}`);
      return s.status !== 'working' && s;
    });
    return { ...p, repo, session };
  }

  it('cannot move your branches, and a planted git filter never runs', async () => {
    const marker = join(tmp(), 'ran');
    const { session, repo } = await run('normal', ({ session }) => {
      const d = session.workdir;
      sh(d, 'config', 'filter.evil.clean', `touch ${marker}; cat`);
      writeFileSync(join(d, '.gitattributes'), '* filter=evil\n');
      writeFileSync(join(d, 'score'), '9\n');
      sh(d, 'update-ref', 'refs/heads/main', 'HEAD');
    });
    expect(session.status).toBe('complete');
    expect(existsSync(marker)).toBe(false);
    expect(score(repo)).toBe('1');
  });

  it('in Ask mode leaves no changes behind', async () => {
    const { session } = await run('ask', ({ session }) => writeFileSync(join(session.workdir, 'score'), '7\n'));
    expect(score(session.workdir)).toBe('1');
  });

  it('never shows a file outside its copy', async () => {
    const { call, session } = await run('normal', ({ session }) => symlinkSync('/etc/hosts', join(session.workdir, 'link')));
    await expect(call('GET', `/sessions/${session.id}/file?path=link`)).rejects.toThrow('outside');
    await expect(call('GET', `/sessions/${session.id}/file?path=../../data/secrets.json`)).rejects.toThrow();
  });

  it('gets knowledge, playbooks and secrets; secret values are never returned', async () => {
    let seen: any;
    const repo = gitRepo();
    const { call, kernel } = await product(request => void (seen = request));
    const { id: repoId } = await call('POST', '/repos', { path: repo });
    await call('POST', '/knowledge', { title: 'Style', body: 'Use tabs' });
    await call('POST', '/knowledge', { kind: 'playbook', title: 'fix', body: 'Reproduce first.' });
    await call('POST', '/secrets', { name: 'API_KEY', value: 'hunter2', expose: true });
    await expect(call('POST', '/secrets', { name: 'PATH', value: 'x', expose: true })).rejects.toThrow('UPPER_CASE');
    await call('POST', '/sessions', { prompt: '!fix the bug', repoId, runner: 'scripted' });
    await until(async () => seen);
    expect(seen.prompt).toBe('Reproduce first.\n\nthe bug');
    expect(seen.instructions).toContain('Use tabs');
    expect(seen.env).toEqual({ API_KEY: 'hunter2' });
    expect(JSON.stringify(await call('GET', '/secrets'))).not.toContain('hunter2');
    await kernel.stop();
  });
});

describe('repository setup', () => {
  it('runs your command in a fresh copy before the agent, and stops the session if it fails', async () => {
    let found = false;
    const repo = gitRepo();
    const { call, kernel } = await product(({ session }) => void (found = existsSync(join(session.workdir, 'ready'))));
    const finish = async (setupCommand: string) => {
      const { id: repoId } = await call('POST', '/repos', { path: repo, setupCommand });
      const { id } = await call<Session>('POST', '/sessions', { prompt: 'go', repoId, runner: 'scripted' });
      return until(async () => {
        const s = await call<Session>('GET', `/sessions/${id}`);
        return s.status !== 'working' && s;
      });
    };
    expect((await finish('touch ready')).status).toBe('complete');
    expect(found).toBe(true);
    expect((await finish('exit 3')).activity).toContain('Setup failed');
    await kernel.stop();
  });
});

describe('an agent that commits for itself, on another branch', () => {
  it('still has its work offered and merged', async () => {
    const repo = gitRepo();
    const { call, kernel } = await product(({ session }) => {
      sh(session.workdir, 'checkout', '-q', '-b', 'elsewhere');
      writeFileSync(join(session.workdir, 'score'), '5\n');
      sh(session.workdir, 'commit', '-qam', 'mine');
    });
    const { id: repoId } = await call('POST', '/repos', { path: repo });
    const { id } = await call<Session>('POST', '/sessions', { prompt: 'go', repoId, runner: 'scripted' });
    const done = await until(async () => {
      const s = await call<Session>('GET', `/sessions/${id}`);
      return s.status !== 'working' && s;
    });
    expect(done.hasChanges).toBe(true);
    await call('POST', `/sessions/${id}/merge`, {});
    expect(score(repo)).toBe('5');
    await kernel.stop();
  });
});
