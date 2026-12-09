import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { GateHealth, GateRun } from '../integrations/gates/api.ts';
import { unwell } from '../integrations/gates/api.ts';
import { health } from '../integrations/gates/health.ts';
import { gateRows, gatesNeedLook } from '../integrations/overview/gateRows.ts';
import { prompt, shouldAsk, LEAVE_FOR } from '../integrations/gates/flaky.ts';
import { gitRepo, product, until } from './helpers.ts';
import type { Decision, Session } from '@goalkeeper/sdk';

const plan = '```json\n{"delegate":[{"title":"Raise the score","task":"Write the score","expectation":"score goes up"}]}\n```';
const DAY = 86_400_000;

describe('gate health', () => {
  it('lets a change through a gate that fails then passes on the same code, and marks the gate flaky', async () => {
    const repo = gitRepo();
    let builds = 0;
    const p = await product(({ session, emit }) => {
      if (session.mode === 'lead') return void emit({ type: 'text', text: plan });
      writeFileSync(join(session.workdir, 'score'), `${++builds + 1}\n`);
      emit({ type: 'text', text: 'Built.' });
    });
    const { id: repoId } = await p.call('POST', '/repos', { path: repo });
    const flaky = await p.call('POST', '/gates', { repoId, name: 'Flaky', command: 'if [ -f .tried ]; then exit 0; fi; touch .tried; echo timeout; exit 1' });
    await p.call('POST', '/gates', { repoId, name: 'Types', layer: 'static', command: 'true' });
    const bot = await p.call('POST', '/bots', { name: 'B', repoId, runner: 'scripted', goal: 'g', measure: 'm' });
    await p.call('POST', `/bots/${bot.id}/wake`, {});
    const card = await until(async () => (await p.call<Decision[]>('GET', '/decisions')).find(d => d.kind === 'approve' || d.title.startsWith('Held back')));
    expect(card.kind).toBe('approve');
    // Not sent back: the change was fine, the gate was not sure.
    expect(builds).toBe(1);
    const [run] = await p.call<GateRun[]>('GET', `/gates/runs?repoId=${repoId}`);
    expect(run!.results.find(r => r.name === 'Flaky')).toMatchObject({ passed: true, flaky: true });
    const rows = await p.call<GateHealth[]>('GET', `/gates/health?repoId=${repoId}`);
    expect(rows.map(r => r.name)).toEqual(['Flaky', 'Types']);
    expect(rows[0]).toMatchObject({ gateId: flaky.id, runs: 1, passed: 1, flaky: 1 });
    expect(rows[0]!.days).toHaveLength(14);
    expect(rows[0]!.days.at(-1)).toMatchObject({ runs: 1, passed: 1, flaky: 1 });
    expect(rows[1]).toMatchObject({ runs: 1, passed: 1, flaky: 0, slowing: false });
    expect(unwell(rows[0]!)).toBe(true);
    expect(unwell(rows[1]!)).toBe(false);

    // Needs you asks once who is wrong, the gate or the code; skipping it is not offered.
    const ask = await until(async () => (await p.call<Decision[]>('GET', '/decisions')).find(d => d.title === 'Flaky gate: Flaky'));
    expect(ask).toMatchObject({ kind: 'choose', status: 'open' });
    expect(ask.options!.map(o => o.id)).toEqual(['fix-gate', 'fix-code', 'leave']);
    expect(ask.evidence.find(e => e.label === 'First try')?.value).toContain('timeout');
    await p.call('POST', `/decisions/${ask.id}`, { resolution: 'fix-gate' });
    const fixing = await until(async () => (await p.call<Session[]>('GET', '/sessions')).find(s => s.title === 'Fix flaky gate: Flaky'));
    expect(fixing.repoId).toBe(repoId);
    await until(async () => (await p.call<Session>('GET', `/sessions/${fixing.id}`)).status !== 'working');
    // It flakes again: not asked again while the fix is fresh.
    await p.call('POST', `/gates/${flaky.id}/try`, {});
    await new Promise(r => setTimeout(r, 50));
    expect((await p.call<Decision[]>('GET', '/decisions')).filter(d => d.title === 'Flaky gate: Flaky')).toHaveLength(1);
    await p.kernel.stop();
  });

  it('counts every round, and sees a gate getting slower', () => {
    const now = new Date(2026, 11, 9, 12).getTime();
    const gate = { id: 'g', repoId: 'r', name: 'Tests', layer: 'tests' as const, command: 'x', createdAt: 0 };
    const result = (passed: boolean, ms: number) => ({ gateId: 'g', name: 'Tests', passed, exitCode: passed ? 0 : 1, output: '', ms });
    const run = (daysAgo: number, ms: number, earlier = false): GateRun => ({
      id: String(Math.random()),
      sessionId: 's',
      repoId: 'r',
      revisions: earlier ? 1 : 0,
      results: [result(true, ms)],
      ...(earlier && { earlier: [[result(false, ms)]] }),
      passed: true,
      createdAt: now - daysAgo * DAY,
    });
    const [h] = health([gate], [run(10, 20_000), run(9, 20_000), run(1, 60_000, true), run(0, 60_000), run(30, 1)], now);
    expect(h).toMatchObject({ runs: 5, passed: 4, flaky: 0, thisWeekMs: 60_000, lastWeekMs: 20_000, slowing: true });
    expect(h!.days.at(-2)).toMatchObject({ runs: 2, passed: 1 });
    // A little slower is not slower.
    expect(health([gate], [run(9, 20_000), run(0, 25_000)], now)[0]!.slowing).toBe(false);

    const rows = gateRows([{ id: 'r', name: 'api' }], [], [gate], [], now, [h!]);
    expect(rows[0]!.health).toHaveLength(1);
    expect(gatesNeedLook(rows, now)).toBe(true);
    expect(gatesNeedLook(gateRows([{ id: 'r', name: 'api' }], [], [gate], [], now, []), now)).toBe(false);
  });

  it('asks again about a gate only a week after it was answered', () => {
    const open = () => false;
    expect(shouldAsk(undefined, open, 0)).toBe(true);
    expect(shouldAsk({ id: 'g', decisionId: 'd' }, () => true, 0)).toBe(false);
    expect(shouldAsk({ id: 'g', decisionId: 'd', answer: 'leave', answeredAt: 0 }, open, LEAVE_FOR - 1)).toBe(false);
    expect(shouldAsk({ id: 'g', decisionId: 'd', answer: 'leave', answeredAt: 0 }, open, LEAVE_FOR)).toBe(true);
    const gate = { id: 'g', repoId: 'r', name: 'E2E', layer: 'runtime' as const, command: 'pnpm e2e', createdAt: 0 };
    expect(prompt(gate, { words: 'the port is shared with dev' }, 'EADDRINUSE')).toMatch(/own words: the port is shared[\s\S]*Do not skip the gate/);
    expect(prompt(gate, 'fix-code', '')).toContain('Do not change the gate');
  });
});
