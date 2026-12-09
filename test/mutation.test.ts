import { join } from 'node:path';
import type { Decision, Session } from '@goalkeeper/sdk';
import { describe, expect, it } from 'vitest';
import type { MutationGate, MutationRun } from '../integrations/gates/api.ts';
import { detectMutation, due, key, mutationCard, mutationPrompt, parseMutation, score, shouldAskMutation } from '../integrations/gates/mutation.ts';
import { gateRows, gatesNeedLook, mutationDropped, mutationRows } from '../integrations/overview/gateRows.ts';
import { readFileSync } from 'node:fs';
import { gitRepo, product, root, tmp, until } from './helpers.ts';

const fixture = (name: string) => join(root, 'test/fixtures/mutation', name);
const DAY = 86_400_000;

describe('mutation gate: which tool', () => {
  it('finds Stryker for JavaScript and TypeScript, ready when it is a dependency', () => {
    expect(detectMutation(fixture('node'))).toEqual([
      { tool: 'stryker', stack: 'TypeScript', command: 'npx stryker run --reporters json,clear-text', from: 'package.json @stryker-mutator/core', ready: true },
    ]);
  });
  it('finds mutmut for Python, and says what to install when it is not there', () => {
    expect(detectMutation(fixture('python'))).toEqual([{ tool: 'mutmut', stack: 'Python', command: 'mutmut run; mutmut results', from: 'pyproject.toml mutmut', ready: true }]);
    expect(detectMutation(fixture('bare-python'))).toEqual([
      { tool: 'mutmut', stack: 'Python', command: 'mutmut run; mutmut results', from: 'requirements.txt', ready: false, install: 'pip install mutmut' },
    ]);
  });
  it('finds cargo-mutants for Rust', () => {
    expect(detectMutation(fixture('rust'))).toEqual([
      { tool: 'cargo-mutants', stack: 'Rust', command: 'cargo mutants --no-shuffle', from: 'Cargo.toml', ready: false, install: 'cargo install --locked cargo-mutants' },
    ]);
  });
  it('finds go-mutesting for Go', () => {
    expect(detectMutation(fixture('go'))).toEqual([{ tool: 'go-mutesting', stack: 'Go', command: 'go-mutesting ./...', from: 'go.mod go-mutesting', ready: true }]);
  });
  it('finds nothing where there is no stack it knows', () => {
    expect(detectMutation(tmp())).toEqual([]);
  });
});

describe('mutation gate: what the tests missed', () => {
  it('reads Stryker’s JSON report: timeouts are caught, no coverage is missed, compile errors do not count', () => {
    const t = parseMutation('stryker', '', fixture('node'));
    expect(t).toMatchObject({ killed: 2, survived: 2, total: 4 });
    expect(t.survivors).toEqual([
      { file: 'src/price.ts', line: 1, what: 'EqualityOperator: qty >= 0' },
      { file: 'src/price.ts', line: 1, what: 'ArrowFunction: () => undefined (no test runs this line)' },
    ]);
    expect(score(t)).toBe(50);
    expect(() => parseMutation('stryker', '', tmp())).toThrow(/reports\/mutation\/mutation.json/);
  });
  it('reads mutmut’s counts and finds the line of each function it names', () => {
    const t = parseMutation('mutmut', readFileSync(join(fixture('python'), 'mutmut-output.txt'), 'utf8'), fixture('python'));
    expect(t).toMatchObject({ killed: 3, survived: 3, total: 6 });
    expect(t.survivors).toEqual([
      { file: 'src/calc/ops.py', line: 4, what: 'add mutant 1' },
      { file: 'src/calc/ops.py', line: 9, what: 'Till.change mutant 2' },
      { file: 'src/calc/ops.py', line: 4, what: 'add mutant 3 (no test runs it)' },
    ]);
  });
  it('reads cargo-mutants’ mutants.out', () => {
    const t = parseMutation('cargo-mutants', '', fixture('rust'));
    expect(t).toMatchObject({ killed: 4, survived: 2, total: 6 });
    expect(t.survivors).toEqual([
      { file: 'src/lib.rs', line: 2, what: 'replace add -> i32 with 1' },
      { file: 'src/lib.rs', line: 6, what: 'replace == with != in is_even' },
    ]);
  });
  it('reads go-mutesting’s diffs and score line', () => {
    const t = parseMutation('go-mutesting', readFileSync(join(fixture('go'), 'go-mutesting-output.txt'), 'utf8'), fixture('go'));
    expect(t).toMatchObject({ killed: 2, survived: 2, total: 4 });
    expect(t.survivors).toEqual([
      { file: 'mathx/add.go', line: 8, what: 'changed: if a > b {' },
      // No diff printed for this one: the file is worked out from go-mutesting's copy's name.
      { file: 'mathx/add.go', line: 0, what: 'mutant' },
    ]);
  });
});

describe('mutation gate: when it runs and asks', () => {
  it('is due once its interval has passed, and at once when it never ran', () => {
    const now = 100 * DAY;
    expect(due({ everyDays: 7 }, now)).toBe(true);
    expect(due({ everyDays: 7, lastRunAt: now - 6 * DAY }, now)).toBe(false);
    expect(due({ everyDays: 7, lastRunAt: now - 7 * DAY }, now)).toBe(true);
  });
  it('asks once per set of survivors: again only for new ones, or a week after tests were asked for', () => {
    const a = { file: 'a.ts', line: 1, what: 'x' };
    const b = { file: 'b.ts', line: 2, what: 'y' };
    const now = 100 * DAY;
    const open = () => true;
    expect(shouldAskMutation(undefined, [], open, now)).toBe(false);
    expect(shouldAskMutation(undefined, [a], open, now)).toBe(true);
    expect(shouldAskMutation({ id: 'g', decisionId: 'd', seen: [key(a)] }, [a, b], open, now)).toBe(false);
    expect(shouldAskMutation({ id: 'g', decisionId: 'd', seen: [key(a)] }, [a], () => false, now)).toBe(true);
    const left = { id: 'g', decisionId: 'd', seen: [key(a)], answer: 'leave' as const, answeredAt: now - 30 * DAY };
    expect(shouldAskMutation(left, [a], open, now)).toBe(false);
    expect(shouldAskMutation(left, [a, b], open, now)).toBe(true);
    const writing = { ...left, answer: 'write-tests' as const, answeredAt: now - DAY };
    expect(shouldAskMutation(writing, [a], open, now)).toBe(false);
    expect(shouldAskMutation({ ...writing, answeredAt: now - 8 * DAY }, [a], open, now)).toBe(true);
  });
  it('shows file and line on one card, and asks the agent for tests without touching the code', () => {
    const run: MutationRun = {
      id: 'r', gateId: 'g', repoId: 'x', tool: 'cargo-mutants', createdAt: 0, ms: 1, killed: 4, survived: 2, total: 6,
      survivors: [{ file: 'src/lib.rs', line: 2, what: 'replace add -> i32 with 1' }, { file: 'src/lib.rs', line: 0, what: 'm' }],
    };
    const card = mutationCard(run, 'calc');
    expect(card).toMatchObject({ kind: 'choose', title: 'Tests would miss 2 bugs in calc' });
    expect(card.options!.map(o => o.id)).toEqual(['write-tests', 'leave']);
    expect(card.evidence).toEqual([
      { label: 'Caught', value: '67% (4 of 6)' },
      { label: 'src/lib.rs:2', value: 'replace add -> i32 with 1' },
      { label: 'src/lib.rs', value: 'm' },
    ]);
    const p = mutationPrompt(run, 'cargo mutants', 'write-tests');
    expect(p).toContain('- src/lib.rs:2: replace add -> i32 with 1');
    expect(p).toContain('Do not change the code under test');
    expect(mutationPrompt(run, 'cargo mutants', { words: 'only add' })).toContain('in their own words: only add');
  });
  it('gives each repository its score over time for the Overview', () => {
    const gate: MutationGate = { id: 'g', repoId: 'x', tool: 'stryker', command: 'c', everyDays: 7, createdAt: 0 };
    const run = (at: number, killed: number, total: number, error?: string): MutationRun => ({ id: String(at), gateId: 'g', repoId: 'x', tool: 'stryker', createdAt: at, ms: 1, killed, survived: total - killed, total, survivors: [], ...(error && { error }) });
    const rows = mutationRows([gate], [run(1, 5, 10), run(2, 0, 0, 'broke'), run(3, 8, 10)]);
    expect(rows).toEqual([{ gateId: 'g', repoId: 'x', tool: 'stryker', everyDays: 7, scores: [{ at: 1, score: 50, total: 10 }, { at: 3, score: 80, total: 10 }], error: undefined }]);
    expect(mutationDropped(rows[0]!)).toBe(false);
    const dropped = mutationRows([gate], [run(1, 9, 10), run(2, 8, 10)]);
    expect(mutationDropped(dropped[0]!)).toBe(true);
    // A repository with only a mutation gate still gets a row, lifted when its tests catch less.
    const repoRows = gateRows([{ id: 'x', name: 'calc' }], [], [], [], 10, [], dropped);
    expect(repoRows.map(r => r.mutation.length)).toEqual([1]);
    expect(gatesNeedLook(repoRows, 10)).toBe(true);
    expect(gatesNeedLook(gateRows([{ id: 'x', name: 'calc' }], [], [], [], 10, [], rows), 10)).toBe(false);
  });
});

describe('mutation gate: in the product', () => {
  it('runs on demand in a copy, records the score, and raises one card that starts a session for tests', async () => {
    const repo = gitRepo();
    const p = await product(({ emit }) => void emit({ type: 'text', text: 'Wrote tests.' }));
    const { id: repoId } = await p.call('POST', '/repos', { path: repo });
    // Stands in for cargo-mutants: leaves the files it leaves.
    const command = "mkdir -p mutants.out && printf 'src/lib.rs:2:5: replace add -> i32 with 1\\n' > mutants.out/missed.txt && printf 'a\\nb\\nc\\n' > mutants.out/caught.txt; exit 2";
    const gate = await p.call<MutationGate>('POST', '/gates/mutation', { repoId, tool: 'cargo-mutants', command, everyDays: 7 });
    // A mutation gate is not a change gate: Bot changes never wait on it.
    expect((await p.call<{ gates: unknown[] }>('GET', `/gates?repoId=${repoId}`)).gates).toEqual([]);
    await p.call('POST', `/gates/mutation/${gate.id}/run`, {});
    const { runs } = await until(async () => {
      const r = await p.call<{ runs: MutationRun[] }>('GET', `/gates/mutation?repoId=${repoId}`);
      return r.runs.length ? r : undefined;
    });
    expect(runs[0]).toMatchObject({ killed: 3, survived: 1, total: 4, survivors: [{ file: 'src/lib.rs', line: 2, what: 'replace add -> i32 with 1' }] });
    expect(runs[0]!.error).toBeUndefined();
    const card = await until(async () => (await p.call<Decision[]>('GET', '/decisions')).find(d => d.title.startsWith('Tests would miss')));
    expect(card.evidence.find(e => e.label === 'src/lib.rs:2')?.value).toBe('replace add -> i32 with 1');

    // The same survivor on the next run: still one card.
    await p.call('POST', `/gates/mutation/${gate.id}/run`, {});
    await until(async () => ((await p.call<{ runs: MutationRun[] }>('GET', `/gates/mutation?repoId=${repoId}`)).runs.length === 2 ? true : undefined));
    expect((await p.call<Decision[]>('GET', '/decisions')).filter(d => d.title.startsWith('Tests would miss'))).toHaveLength(1);

    await p.call('POST', `/decisions/${card.id}`, { resolution: 'write-tests' });
    const writing = await until(async () => (await p.call<Session[]>('GET', '/sessions')).find(s => s.title.startsWith('Tests for missed bugs')));
    expect(writing.repoId).toBe(repoId);
    await p.call('DELETE', `/gates/mutation/${gate.id}`);
    expect((await p.call<{ gates: unknown[] }>('GET', `/gates/mutation?repoId=${repoId}`)).gates).toEqual([]);
    await p.kernel.stop();
  });

  it('records why when the tool did not run', async () => {
    const p = await product(() => {});
    const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
    const gate = await p.call<MutationGate>('POST', '/gates/mutation', { repoId, tool: 'stryker', command: 'echo stryker: not found; exit 127' });
    await p.call('POST', `/gates/mutation/${gate.id}/run`, {});
    const { runs } = await until(async () => {
      const r = await p.call<{ runs: MutationRun[] }>('GET', `/gates/mutation?repoId=${repoId}`);
      return r.runs.length ? r : undefined;
    });
    expect(runs[0]!.error).toContain('stryker: not found');
    expect((await p.call<Decision[]>('GET', '/decisions')).filter(d => d.title.startsWith('Tests would miss'))).toHaveLength(0);
    await p.kernel.stop();
  });
});
