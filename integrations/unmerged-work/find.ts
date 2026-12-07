import type { Decision, Session } from '@goalkeeper/sdk';

/**
 * Sessions a person started by hand that have sat idle long enough with changes still on their
 * branch, and have no review card yet for their latest work. Bots, delegated work and workflow runs
 * raise their own reviews, so they are left out.
 */
export function unreviewed(
  sessions: Session[],
  decisions: Decision[],
  { now, afterMs, ownedElsewhere, mergedHead, head }: { now: number; afterMs: number; ownedElsewhere: (id: string) => boolean; mergedHead: (workdir: string) => string | undefined; head: (workdir: string) => string },
): Session[] {
  return sessions.filter(s => {
    if (s.hidden || s.botId || s.parentId || s.status !== 'complete' || !s.hasChanges) return false;
    // Older than three days is history, not work left behind: no flood of cards for old sessions.
    if (now - s.updatedAt < afterMs || now - s.updatedAt > 3 * 24 * 60 * 60_000 || ownedElsewhere(s.id)) return false;
    if (mergedHead(s.workdir) === head(s.workdir)) return false;
    // One card for the work as it stands: a newer turn after the last card may raise another.
    return !decisions.some(d => d.sessionId === s.id && d.kind === 'approve' && (d.status === 'open' || (d.resolvedAt ?? 0) >= s.updatedAt));
  });
}
