import type { Session } from '@goalkeeper/sdk';
import { describe, expect, it } from 'vitest';
import { spendByJob } from '../integrations/overview/byJob.ts';

const s = (purpose: string | undefined, mode: string | undefined, costUsd: number, updatedAt = 10) => ({ purpose, mode, updatedAt, usage: { costUsd, inputTokens: 1, outputTokens: 1 } }) as unknown as Session;

describe('Overview spend by job', () => {
  it('adds up each job this week, its mode deciding when no purpose was named, costliest first', () => {
    const rows = spendByJob([s('code', undefined, 1), s(undefined, 'review', 3), s('review', 'review', 1), s('code', undefined, 9, 1)], 5);
    expect(rows.map(r => [r.id, r.sessions, r.costUsd])).toEqual([
      ['review', 2, 4],
      ['code', 1, 1],
    ]);
  });
});
