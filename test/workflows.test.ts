import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Decision } from '@goalkeeper/sdk';
import type { Run } from '../integrations/workflows/api.ts';
import { checkWorkflow, lastLines, render } from '../integrations/workflows/define.ts';
import { gitRepo, product, until } from './helpers.ts';

const score = (dir: string) => readFileSync(join(dir, 'score'), 'utf8').trim();
const ended = (call: (m: string, p: string) => Promise<any>, id: string, status?: Run['status']) =>
  until(async () => {
    const run: Run = await call('GET', `/workflows/runs/${id}`);
    return (status ? run.status === status : !['running'].includes(run.status)) && run;
  });

describe('workflows', () => {
  it('builds, has a failing check fixed, and merges only when a person approves', async () => {
    const repo = gitRepo();
    const { call, kernel } = await product(({ session, prompt, emit }) => {
      // First it gets it wrong; told the check failed, it puts it right.
      writeFileSync(join(session.workdir, 'score'), prompt.includes('failed') ? '3\n' : '2\n');
      emit({ type: 'text', text: prompt.includes('failed') ? 'Fixed.' : 'Built.' });
    });
    const { id: repoId } = await call('POST', '/repos', { path: repo });
    await call('POST', '/gates', { repoId, name: 'Score is a number', layer: 'tests', command: 'grep -qE "^[0-9]+$" score' });
    const wf = await call('POST', '/workflows', {
      name: 'Ship it',
      repoId,
      steps: [
        { id: 'build', kind: 'agent', title: 'Build', prompt: 'Make the score {{input}}' },
        { id: 'test', kind: 'check', title: 'Score is 3', command: 'test "$(cat score)" = 3', onFail: 'fix' },
        { id: 'ok', kind: 'approval', title: 'Merge', merge: true },
      ],
    });
    const started: Run = await call('POST', `/workflows/${wf.id}/run`, { input: 'three' });
    const waiting = await ended(call, started.id, 'waiting');
    expect(waiting.steps.test).toMatchObject({ status: 'done', note: 'Passed after 1 fix' });
    expect(score(repo)).toBe('1');

    const card = (await call<Decision[]>('GET', '/decisions')).find(d => d.id === waiting.steps.ok!.decisionId)!;
    expect(card).toMatchObject({ kind: 'approve', title: 'Ship it: Merge', action: { type: 'merge' } });
    expect(card.evidence.find(e => e.label === 'Change')?.value).toMatch(/^\+1 −1/);
    // The repository's gates ran on the change before it was offered.
    expect(card.evidence.find(e => e.label === 'Gates')?.value).toBe('passed all 1 (Score is a number)');
    await expect(call('POST', `/workflows/${wf.id}/run`, {})).rejects.toThrow('already running');

    await call('POST', `/decisions/${card.id}`, { resolution: 'approve' });
    const done = await ended(call, started.id, 'done');
    expect(done.steps.ok).toMatchObject({ status: 'done', note: 'Approved and merged' });
    expect(score(repo)).toBe('3');
    // Merged already, so nothing more is asked of anyone.
    expect((await call<Decision[]>('GET', '/decisions')).filter(d => d.status === 'open')).toHaveLength(0);
    await kernel.stop();
  });

  it('hillclimbs: keeps rounds that beat the measure, undoes one that does not, and stops', async () => {
    const repo = gitRepo();
    const { call, kernel } = await product(({ session, prompt, emit }) => {
      const round = Number(prompt.match(/Round (\d+)/)?.[1]);
      const now = Number(score(session.workdir));
      // Rounds 1 and 2 help; round 3 makes it worse.
      writeFileSync(join(session.workdir, 'score'), `${round === 3 ? now - 5 : now + 1}\n`);
      emit({ type: 'text', text: `round ${round}` });
    });
    const { id: repoId } = await call('POST', '/repos', { path: repo });
    const wf = await call('POST', '/workflows', {
      name: 'Climb',
      repoId,
      steps: [
        { id: 'climb', kind: 'repeat', title: 'Raise it', rounds: 5, patience: 1, measure: { command: 'cat score', direction: 'up' }, steps: [{ id: 'try', kind: 'agent', title: 'Try', prompt: 'Raise the score' }] },
      ],
    });
    const run = await ended(call, (await call('POST', `/workflows/${wf.id}/run`, {})).id, 'done');
    expect(run.steps.climb!.baseline).toEqual([1, 1, 1]);
    expect(run.steps.climb!.rounds!.map(r => [r.kept, r.samples[0]])).toEqual([
      [true, 2],
      [true, 3],
      [false, -2],
    ]);
    const session = (await call('GET', '/sessions')).find((s: any) => s.id === run.sessionId);
    expect(score(session.workdir)).toBe('3');
    // The change that held is waiting for a person.
    const card = (await call<Decision[]>('GET', '/decisions')).find(d => d.title === 'Climb: review the change')!;
    expect(card.action?.type).toBe('merge');
    expect(score(repo)).toBe('1');
    await kernel.stop();
  });

  it('runs branches at once, writes them up as an artifact, and stops at a failing check', async () => {
    const repo = gitRepo();
    const { call, kernel } = await product(({ session, emit }) => emit({ type: 'text', text: `${session.title} says hi` }));
    const { id: repoId } = await call('POST', '/repos', { path: repo });
    const wf = await call('POST', '/workflows', {
      name: 'Panel',
      repoId,
      notify: 'always',
      steps: [
        {
          id: 'look', kind: 'parallel', title: 'Look',
          branches: [[{ id: 'a', kind: 'agent', title: 'A', prompt: 'look', readOnly: true }], [{ id: 'b', kind: 'agent', title: 'B', prompt: 'look', readOnly: true }]],
        },
        { id: 'doc', kind: 'report', title: 'Findings', text: '# Findings\n\n{{steps.look}}', to: 'artifact' },
      ],
    });
    const run = await ended(call, (await call('POST', `/workflows/${wf.id}/run`, {})).id, 'done');
    expect(run.sessionIds).toHaveLength(2);
    const artifact = await call('GET', `/artifacts/${run.steps.doc!.artifactId}`);
    expect(artifact.content).toContain('Panel: A says hi');
    expect(artifact.content).toContain('Panel: B says hi');
    expect((await call<Decision[]>('GET', '/decisions')).some(d => d.title === 'Panel finished')).toBe(true);

    const broken = await call('POST', '/workflows', { name: 'Broken', repoId, steps: [{ kind: 'check', title: 'Never', command: 'exit 3' }] });
    const failed = await ended(call, (await call('POST', `/workflows/${broken.id}/run`, {})).id, 'failed');
    expect(failed.error).toContain('exit 3');
    expect((await call<Decision[]>('GET', '/decisions')).find(d => d.title === 'Broken stopped at "Never"')).toBeTruthy();
    await kernel.stop();
  });

  it('starts on events, but never from its own sessions, and checks a webhook token', async () => {
    const repo = gitRepo();
    const { call, kernel } = await product(({ prompt, emit }) => {
      if (prompt === 'break') throw new Error('boom');
      emit({ type: 'text', text: 'looked' });
    });
    const { id: repoId } = await call('POST', '/repos', { path: repo });
    const wf = await call('POST', '/workflows', {
      name: 'Triage',
      repoId,
      trigger: { kind: 'event', event: 'session.failed' },
      steps: [{ id: 'why', kind: 'agent', title: 'Why', prompt: 'break' }],
    });
    await call('POST', '/sessions', { prompt: 'break', repoId, runner: 'scripted' });
    const first = await until(async () => (await call<Run[]>('GET', '/workflows/runs')).find(r => r.workflowId === wf.id && r.status === 'failed'));
    expect(first.input).toContain('failed');
    // Its own failure did not start it again.
    await new Promise(r => setTimeout(r, 300));
    expect((await call<Run[]>('GET', '/workflows/runs')).filter(r => r.workflowId === wf.id)).toHaveLength(1);

    const hook = await call('POST', '/workflows', { name: 'Hook', repoId, trigger: { kind: 'event', event: 'webhook' }, steps: [{ kind: 'agent', title: 'Go', prompt: '{{input}}' }] });
    expect(hook.secret).toBe(true);
    const { secret } = await call('GET', `/workflows/${hook.id}/secret`);
    const inbound = (token: string) => kernel.receive('workflows', { method: 'POST', headers: { authorization: `Bearer ${token}` }, raw: '{"deploy":"done"}' });
    expect((await inbound('wrong')).status).toBe(401);
    expect((await inbound(secret)).status).toBe(202);
    const run = await until(async () => (await call<Run[]>('GET', '/workflows/runs')).find(r => r.workflowId === hook.id && r.status === 'done'));
    expect(run.input).toBe('{"deploy":"done"}');
    await kernel.stop();
  });

  it('names what an event-started report is about', async () => {
    const { call, kernel } = await product(({ prompt, emit }) => {
      if (prompt === 'break') throw new Error('boom');
      emit({ type: 'text', text: 'It ran out of memory.' });
    });
    const { id: repoId } = await call('POST', '/repos', { path: gitRepo() });
    await call('POST', '/workflows', {
      name: 'Look into failures',
      repoId,
      trigger: { kind: 'event', event: 'session.failed' },
      steps: [{ id: 'why', kind: 'agent', title: 'Why', prompt: '{{input}}' }, { id: 'tell', kind: 'report', title: 'Tell me', text: '{{steps.why}}' }],
    });
    await call('POST', '/sessions', { prompt: 'break', repoId, runner: 'scripted' });
    const card = await until(async () => (await call<Decision[]>('GET', '/decisions')).find(d => d.title.startsWith('Look into failures')));
    expect(card.title).toBe('Look into failures: "break" failed');
    await kernel.stop();
  });

  it('asks what to do before a by-hand run whose agent works only from {{input}}', async () => {
    const { call, kernel } = await product(({ emit }) => emit({ type: 'text', text: 'ok' }));
    const { id: repoId } = await call('POST', '/repos', { path: gitRepo() });
    const asks = await call('POST', '/workflows', { name: 'Build it', repoId, steps: [{ id: 'b', kind: 'agent', title: 'Build', prompt: ' {{ input }} ' }] });
    await expect(call('POST', `/workflows/${asks.id}/run`, { input: '  ' })).rejects.toThrow('Say what Build it should do');
    expect(await call('GET', `/workflows/runs?workflow=${asks.id}`)).toHaveLength(0);
    const run: Run = await call('POST', `/workflows/${asks.id}/run`, { input: 'Add a health check' });
    expect((await ended(call, run.id)).status).toBe('done');
    // A prompt that says more than {{input}} can run without it.
    const optional = await call('POST', '/workflows', { name: 'Tidy', repoId, steps: [{ id: 't', kind: 'agent', title: 'Tidy', prompt: 'Tidy up. {{input}}' }] });
    expect((await call<Run>('POST', `/workflows/${optional.id}/run`, {})).status).toBe('running');
    await kernel.stop();
  });

  it('keeps one failure card per workflow, counting the failures you have not looked at', async () => {
    const { call, kernel } = await product(({ emit }) => emit({ type: 'text', text: 'ok' }));
    const { id: repoId } = await call('POST', '/repos', { path: gitRepo() });
    const wf = await call('POST', '/workflows', { name: 'Flaky', repoId, steps: [{ id: 'c', kind: 'check', title: 'Fails', command: 'exit 1' }] });
    const other = await call('POST', '/workflows', { name: 'Other', repoId, steps: [{ id: 'c', kind: 'check', title: 'Fails', command: 'exit 1' }] });
    const cards = async () => (await call<Decision[]>('GET', '/decisions')).filter(d => d.status === 'open');
    for (const w of [wf, wf, other, wf]) await ended(call, (await call<Run>('POST', `/workflows/${w.id}/run`, {})).id, 'failed');
    const open = await until(async () => { const c = await cards(); return c.length === 2 && c; });
    const flaky = open.find(d => d.title.startsWith('Flaky'))!;
    expect(flaky.evidence.find(e => e.label === 'Failures since you looked')?.value).toBe('3');
    expect(open.find(d => d.title.startsWith('Other'))!.evidence.some(e => e.label === 'Failures since you looked')).toBe(false);
    await kernel.stop();
  });

  it('quotes the end of a failing check from a line start, never mid-word', () => {
    const out = `${'x'.repeat(30)}/copies/abc/package.json\nnpm error enoent\nnpm error log`;
    expect(lastLines(out, 40)).toBe('…\nnpm error enoent\nnpm error log');
    expect(lastLines('short\n', 40)).toBe('short');
    expect(lastLines('one long line of words with no breaks at all', 20)).toBe('…\nno breaks at all');
  });

  it('checks what it is given', () => {
    expect(() => checkWorkflow({ name: 'x', repoId: 'r', steps: [] })).toThrow('at least one step');
    expect(() => checkWorkflow({ name: 'x', repoId: 'r', steps: [{ kind: 'parallel', branches: [[{ kind: 'repeat' }], [{ kind: 'agent', prompt: 'p' }]] }] })).toThrow('cannot go inside another step');
    expect(() => checkWorkflow({ name: 'x', repoId: 'r', steps: [{ kind: 'parallel', pick: 'measure', branches: [[{ kind: 'agent', prompt: 'p' }], [{ kind: 'agent', prompt: 'q' }]] }] })).toThrow('measure');
    expect(() => checkWorkflow({ name: 'x', repoId: 'r', trigger: { kind: 'schedule', everyMinutes: 1 }, steps: [{ kind: 'agent', prompt: 'p' }] })).toThrow('5 minutes');
    const ok = checkWorkflow({ name: 'x', repoId: 'r', steps: [{ id: 'a', kind: 'agent', prompt: 'p' }, { id: 'a', kind: 'agent', prompt: 'q' }] });
    expect(new Set(ok.steps.map(s => s.id)).size).toBe(2);
    expect(render('{{input}} then {{steps.a}} then {{steps.zz}}', { input: 'in', last: '', steps: { a: 'A' } })).toBe('in then A then {{steps.zz}}');
  });

  it('picks the branch that measures best and takes its change into its own', async () => {
    const repo = gitRepo();
    const { call, kernel } = await product(({ session, prompt, emit }) => {
      if (prompt === 'start') writeFileSync(join(session.workdir, 'notes'), 'started\n');
      else writeFileSync(join(session.workdir, 'score'), prompt.includes('big') ? '9\n' : '5\n');
      emit({ type: 'text', text: `did ${prompt}` });
    });
    const { id: repoId } = await call('POST', '/repos', { path: repo });
    const wf = await call('POST', '/workflows', {
      name: 'Race',
      repoId,
      steps: [
        { id: 'start', kind: 'agent', title: 'Start', prompt: 'start' },
        {
          id: 'race', kind: 'parallel', title: 'Two ways', pick: 'measure', measure: { command: 'cat score', direction: 'up' },
          branches: [[{ id: 'small', kind: 'agent', title: 'Small', prompt: 'small' }], [{ id: 'big', kind: 'agent', title: 'Big', prompt: 'big' }]],
        },
      ],
    });
    const run = await ended(call, (await call('POST', `/workflows/${wf.id}/run`, {})).id, 'done');
    expect(run.steps.race).toMatchObject({ picked: 1, readings: [5, 9] });
    const own = (await call('GET', '/sessions')).find((s: any) => s.id === run.sessionId);
    expect(score(own.workdir)).toBe('9');
    expect(readFileSync(join(own.workdir, 'notes'), 'utf8')).toBe('started\n');
    // One change to review: the workflow's own, with the winner in it. The loser is dropped.
    expect((await call<Decision[]>('GET', '/decisions')).filter(d => d.status === 'open').map(d => d.title)).toEqual(['Race: review the change']);
    await kernel.stop();
  });

  it('lets you pick a branch, and asks inside a loop, where no undoes the round', async () => {
    const repo = gitRepo();
    const { call, kernel } = await product(({ session, prompt, emit }) => {
      const now = Number(score(session.workdir));
      writeFileSync(join(session.workdir, 'score'), `${prompt.includes('Round') ? now + 1 : prompt === 'one' ? 11 : 22}\n`);
      emit({ type: 'text', text: prompt.slice(0, 40) });
    });
    const { id: repoId } = await call('POST', '/repos', { path: repo });
    const pick = await call('POST', '/workflows', {
      name: 'Choose',
      repoId,
      steps: [{ id: 'race', kind: 'parallel', title: 'Which?', pick: 'you', branches: [[{ kind: 'agent', title: 'One', prompt: 'one' }], [{ kind: 'agent', title: 'Two', prompt: 'two' }]] }],
    });
    const started = await call('POST', `/workflows/${pick.id}/run`, {});
    const waiting = await ended(call, started.id, 'waiting');
    const card = (await call<Decision[]>('GET', '/decisions')).find(d => d.id === waiting.steps.race!.decisionId)!;
    expect(card.options!.map(o => o.label)).toEqual(['1. One', '2. Two']);
    await call('POST', `/decisions/${card.id}`, { resolution: '1. One' });
    const picked = await ended(call, started.id, 'done');
    const own = (await call('GET', '/sessions')).find((s: any) => s.id === picked.sessionId);
    expect(score(own.workdir)).toBe('11');

    const loop = await call('POST', '/workflows', {
      name: 'Careful climb',
      repoId,
      steps: [{
        id: 'climb', kind: 'repeat', title: 'Climb', rounds: 2, patience: 2, measure: { command: 'cat score', direction: 'up' },
        steps: [{ kind: 'agent', title: 'Try', prompt: 'go' }, { id: 'ok', kind: 'approval', title: 'Keep this round?' }],
      }],
    });
    const climbing = await call('POST', `/workflows/${loop.id}/run`, {});
    for (const answer of ['approve', 'dismiss']) {
      const asked = await until(async () => (await call<Decision[]>('GET', '/decisions')).find(d => d.title === 'Careful climb: Keep this round?' && d.status === 'open'));
      await call('POST', `/decisions/${asked.id}`, { resolution: answer });
    }
    const climbed = await ended(call, climbing.id, 'done');
    expect(climbed.steps.climb!.rounds!.map(r => [r.verdict, r.kept])).toEqual([['held', true], ['turned down', false]]);
    const session = (await call('GET', '/sessions')).find((s: any) => s.id === climbed.sessionId);
    expect(score(session.workdir)).toBe('2');
    await kernel.stop();
  });

  it('gives a step its own fallback chain', async () => {
    const repo = gitRepo();
    const { call, kernel } = await product(({ emit }) => emit({ type: 'text', text: 'ok' }));
    const { id: repoId } = await call('POST', '/repos', { path: repo });
    await call('POST', '/fallbacks/careful', { name: 'Careful', when: { mode: 'nothing-uses-this' }, then: [], retries: 3 });
    const wf = await call('POST', '/workflows', { name: 'F', repoId, steps: [{ kind: 'agent', title: 'Go', prompt: 'go', fallback: 'careful' }] });
    const run = await ended(call, (await call('POST', `/workflows/${wf.id}/run`, {})).id, 'done');
    expect((await call('GET', `/fallbacks/for/${run.sessionId}`)).chain).toBe('careful');
    const plain = await call('POST', '/sessions', { prompt: 'go', repoId, runner: 'scripted' });
    expect((await call('GET', `/fallbacks/for/${plain.id}`)).chain).toBe('default');
    await kernel.stop();
  });

  it('starts branches and looks from the change so far', async () => {
    const repo = gitRepo();
    const { call, kernel } = await product(({ session, prompt, emit }) => {
      if (prompt === 'start') {
        writeFileSync(join(session.workdir, 'notes'), 'started\n');
        return emit({ type: 'text', text: 'ok' });
      }
      const seen = readFileSync(join(session.workdir, 'notes'), 'utf8').trim();
      if (prompt === 'build') writeFileSync(join(session.workdir, 'score'), '4\n');
      emit({ type: 'text', text: `${prompt} saw ${seen}` });
    });
    const { id: repoId } = await call('POST', '/repos', { path: repo });
    const wf = await call('POST', '/workflows', {
      name: 'Onward',
      repoId,
      steps: [
        { kind: 'agent', title: 'Start', prompt: 'start' },
        { id: 'look', kind: 'agent', title: 'Look', prompt: 'look', readOnly: true },
        { id: 'both', kind: 'parallel', title: 'Both', pick: 'measure', measure: { command: 'cat score', direction: 'up' }, branches: [[{ kind: 'agent', title: 'Build', prompt: 'build' }], [{ kind: 'agent', title: 'Other', prompt: 'other' }]] },
      ],
    });
    const run = await ended(call, (await call('POST', `/workflows/${wf.id}/run`, {})).id, 'done');
    expect(run.outputs.look).toBe('look saw started');
    expect(run.outputs.both).toContain('build saw started');
    const own = (await call('GET', '/sessions')).find((s: any) => s.id === run.sessionId);
    expect([score(own.workdir), readFileSync(join(own.workdir, 'notes'), 'utf8')]).toEqual(['4', 'started\n']);
    await kernel.stop();
  });

  it('waits on an approval inside a loop across a restart', async () => {
    const repo = gitRepo();
    const script = ({ session, emit }: any) => {
      writeFileSync(join(session.workdir, 'score'), `${Number(score(session.workdir)) + 1}\n`);
      emit({ type: 'text', text: 'raised' });
    };
    const first = await product(script);
    const { id: repoId } = await first.call('POST', '/repos', { path: repo });
    const wf = await first.call('POST', '/workflows', {
      name: 'Steady',
      repoId,
      steps: [{
        id: 'climb', kind: 'repeat', title: 'Climb', rounds: 2, patience: 2, measure: { command: 'cat score', direction: 'up' },
        steps: [{ id: 'try', kind: 'agent', title: 'Try', prompt: 'go' }, { id: 'ok', kind: 'approval', title: 'Keep it?' }],
      }],
    });
    const started = await first.call('POST', `/workflows/${wf.id}/run`, {});
    const open = (call: typeof first.call) => until(async () => (await call<Decision[]>('GET', '/decisions')).find(d => d.title === 'Steady: Keep it?' && d.status === 'open'));
    await first.call('POST', `/decisions/${(await open(first.call)).id}`, { resolution: 'approve' });
    const waiting = await open(first.call);
    await first.kernel.stop();

    const second = await product(script, { data: first.data });
    // The same card, still open, and answering it carries the run on.
    expect((await open(second.call)).id).toBe(waiting.id);
    expect((await second.call<Run>('GET', `/workflows/runs/${started.id}`)).status).toBe('waiting');
    await second.call('POST', `/decisions/${waiting.id}`, { resolution: 'approve' });
    const done = await ended(second.call, started.id, 'done');
    expect(done.steps.climb!.rounds!.map(r => r.kept)).toEqual([true, true]);
    const session = (await second.call('GET', '/sessions')).find((s: any) => s.id === done.sessionId);
    expect(score(session.workdir)).toBe('3');
    await second.kernel.stop();
  });

  it('carries on in the same session when a restart cuts an agent off mid-reply', async () => {
    const repo = gitRepo();
    const first = await product(({ signal }) => new Promise<void>(resolve => signal.addEventListener('abort', () => resolve())));
    const { id: repoId } = await first.call('POST', '/repos', { path: repo });
    const wf = await first.call('POST', '/workflows', {
      name: 'Long',
      repoId,
      steps: [{ id: 'build', kind: 'agent', title: 'Build', prompt: 'make it 5' }, { id: 'test', kind: 'check', title: 'Is 5', command: 'test "$(cat score)" = 5' }],
    });
    const started = await first.call<Run>('POST', `/workflows/${wf.id}/run`, {});
    const cut = await until(async () => (await first.call<Run>('GET', `/workflows/runs/${started.id}`)).sessionId);
    await first.kernel.stop();

    const prompts: string[] = [];
    const second = await product(({ session, prompt, emit }) => {
      prompts.push(prompt);
      writeFileSync(join(session.workdir, 'score'), '5\n');
      emit({ type: 'text', text: 'done' });
    }, { data: first.data });
    const done = await ended(second.call, started.id, 'done');
    expect(done.sessionId).toBe(cut);
    expect(done.steps.test!.status).toBe('done');
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain('The server restarted');
    expect(prompts[0]).toContain('make it 5');
    await second.kernel.stop();
  });
});
