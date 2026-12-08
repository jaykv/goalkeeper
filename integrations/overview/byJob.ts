/** What each job (writing code, planning, second opinions...) cost this week. Kept apart from the page so a test can hold it. */
import type { Session } from '@goalkeeper/sdk';
import { JOBS, jobOf } from '../purposes/api.ts';

export interface JobSpend {
  id: string;
  label: string;
  sessions: number;
  costUsd: number;
  tokens: number;
}

export function spendByJob(sessions: Session[], since: number): JobSpend[] {
  const rows = new Map<string, JobSpend>(JOBS.map(j => [j.id, { id: j.id, label: j.label, sessions: 0, costUsd: 0, tokens: 0 }]));
  for (const s of sessions) {
    if (s.updatedAt < since) continue;
    const row = rows.get(jobOf(s.purpose, s.mode))!;
    row.sessions++;
    row.costUsd += s.usage?.costUsd ?? 0;
    row.tokens += (s.usage?.inputTokens ?? 0) + (s.usage?.outputTokens ?? 0);
  }
  return [...rows.values()].filter(r => r.sessions).sort((a, b) => b.costUsd - a.costUsd || b.tokens - a.tokens);
}
