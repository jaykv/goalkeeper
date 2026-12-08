import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Decision, Session } from '@goalkeeper/sdk';
import { describe, expect, it } from 'vitest';
import { summary } from '../integrations/gates/server.ts';
import { learn, normalize } from '../integrations/gates/learn.ts';
import { suggest } from '../integrations/gates/suggest.ts';
import { gitRepo, product, until } from './helpers.ts';

const plan = '```json\n{"delegate":[{"title":"Raise the score","task":"Write the score","expectation":"score goes up"}]}\n```';

async function run(gate: string | undefined) {
  const repo = gitRepo();
  let builds = 0;
  const prompts: string[] = [];
  const p = await product(({ session, emit, prompt, instructions }) => {
    if (session.mode === 'lead') return void emit({ type: 'text', text: plan });
    prompts.push(`${instructions}\n${prompt}`);
    writeFileSync(join(session.workdir, 'score'), `${++builds + 1}\n`);
    emit({ type: 'text', text: `Build ${builds}.` });
  });
  const { id: repoId } = await p.call('POST', '/repos', { path: repo });
  if (gate) await p.call('POST', '/gates', { repoId, name: 'Score', layer: 'tests', command: gate });
  const bot = await p.call('POST', '/bots', { name: 'B', repoId, runner: 'scripted', goal: 'g', measure: 'm' });
  await p.call('POST', `/bots/${bot.id}/wake`, {});
  const card = await until(async () => (await p.call<Decision[]>('GET', '/decisions')).find(d => d.kind === 'approve' || d.title.startsWith('Held back')));
  const built = await p.call<Session>('GET', `/sessions/${card.sessionId}`);
  const score = readFileSync(join(built.workdir, 'score'), 'utf8').trim();
  const runs = await p.call('GET', `/gates/runs?repoId=${repoId}`);
  await p.kernel.stop();
  return { card, builds, score, prompts, runs, gates: card.evidence.find(e => e.label === 'Gates')?.value };
}

describe('gates', () => {
  it('sends a failing change back with the output, and offers it once it passes', async () => {
    const r = await run('test "$(cat score)" -ge 3 || { echo "score too low: $(cat score)"; exit 1; }');
    expect(r.card.kind).toBe('approve');
    expect(r).toMatchObject({ builds: 2, score: '3', gates: 'passed all 1 (Score), after 1 revision' });
    // The agent was told the gate up front, and then exactly what failed.
    expect(r.prompts[0]).toContain('`test "$(cat score)"');
    expect(r.prompts[1]).toContain('score too low: 2');
    expect(r.runs[0]).toMatchObject({ passed: true, revisions: 1 });
  });

  it('holds back a change that still fails, with nothing to approve', async () => {
    const r = await run('echo nope; exit 3');
    expect(r.card).toMatchObject({ kind: 'read', title: 'Held back: Raise the score' });
    expect(r.card.action).toBeUndefined();
    expect(r.builds).toBe(3);
    expect(r.gates).toBe('failed Score; passed 0 of 1, after 2 revisions');
  });

  it('says so when a repository has none', async () => {
    const r = await run(undefined);
    expect(r).toMatchObject({ builds: 1, gates: 'none set for this repository' });
    expect(r.prompts[0]).not.toContain('This codebase checks itself');
  });

  it('finds the makings of gates in a repository’s own files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'gk-'));
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { typecheck: 'tsc', lint: 'eslint .', test: 'vitest', dev: 'vite' } }));
    writeFileSync(join(dir, 'pnpm-lock.yaml'), '');
    expect(suggest(dir).map(s => s.command)).toEqual(['pnpm typecheck', 'pnpm lint', 'pnpm test']);
    writeFileSync(join(dir, 'go.mod'), 'module x');
    expect(suggest(dir).map(s => s.command)).toContain('go test ./...');
  });

  it('learns guardrails from what agents did: checks they ran themselves, and rule files they changed', () => {
    expect(normalize('cd web && CI=1 pnpm test:e2e 2>&1 | tail -20')).toBe('pnpm test:e2e');
    const step = (verb: string, target: string) => ({ type: 'step' as const, verb, target, at: 0 });
    const trace = (...events: ReturnType<typeof step>[]) => ({ workdir: '/w', events });
    const found = learn(
      [
        trace(step('Ran', 'pnpm test:e2e'), step('Ran', 'pnpm lint'), step('Edited', '/w/eslint.config.js'), step('Ran', 'ls')),
        trace(step('Ran', 'cd app && pnpm test:e2e | tail'), step('Ran', 'pnpm lint'), step('Ran', 'pnpm vitest run src/a.test.ts')),
        trace(step('Ran', 'pnpm lint'), step('Edited', '/w/src/app.ts')),
      ],
      ['pnpm lint'],
    );
    // Already a gate, a one-off test file and a plain command are not suggested.
    expect(found.commands).toEqual([{ command: 'pnpm test:e2e', name: 'End-to-end', layer: 'runtime', sessions: 2 }]);
    expect(found.touched).toEqual([{ file: 'eslint.config.js', sessions: 1 }]);
  });

  it('says in one line what passed', () => {
    const r = (name: string, passed: boolean) => ({ gateId: name, name, passed, exitCode: passed ? 0 : 1, output: '', ms: 1 });
    expect(summary([r('Types', true), r('Lint', false)], 0)).toBe('failed Lint; passed 1 of 2');
  });
});
