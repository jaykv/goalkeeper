import { describe, expect, it } from 'vitest';
import type { Bot } from '@goalkeeper/sdk';
import { gateRows, gatesNeedLook } from '../integrations/overview/gateRows.ts';
import type { Gate, GateRun } from '../integrations/gates/api.ts';

const now = 100 * 86_400_000;
const bot = (repoId: string) => ({ id: repoId, name: repoId, repoId }) as Bot;
const gate = (repoId: string) => ({ id: repoId, repoId, name: 'Types', layer: 'static', command: 'tsc', createdAt: 0 }) as Gate;
const run = (repoId: string, passed: boolean, revisions: number, daysAgo = 1) =>
  ({ id: String(Math.random()), sessionId: 's', repoId, revisions, results: [], passed, createdAt: now - daysAgo * 86_400_000 }) as GateRun;

describe('Overview gates', () => {
  it('counts what gates did with Bot changes, and puts unchecked repositories first', () => {
    const repos = [
      { id: 'a', name: 'api' },
      { id: 'b', name: 'web' },
      { id: 'c', name: 'idle' },
    ];
    const rows = gateRows(repos, [bot('a'), bot('b')], [gate('a')], [run('a', true, 0), run('a', true, 2), run('a', false, 2), run('a', false, 0, 30)], now);
    expect(rows.map(r => r.id)).toEqual(['b', 'a']);
    expect(rows[1]).toMatchObject({ gates: 1, first: 1, fixed: 1, held: 1 });
    expect(gatesNeedLook(rows)).toBe(true);
  });

  it('stays below the fold when every Bot is checked and nothing was held', () => {
    const rows = gateRows([{ id: 'a', name: 'api' }], [bot('a')], [gate('a')], [run('a', true, 0)], now);
    expect(gatesNeedLook(rows)).toBe(false);
  });
});
