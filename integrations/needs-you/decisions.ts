import type { Decision, Session } from '@goalkeeper/sdk';
import { useApi, useProject } from '@goalkeeper/sdk/web';

/** The chosen project's, and whatever belongs to no session, so nothing is lost from sight. */
export function useDecisions() {
  const decisions = useApi<Decision[]>('/decisions');
  const sessions = useApi<Session[]>('/sessions');
  const project = useProject();
  if (!project) return decisions;
  const mine = new Set(sessions.data?.filter(s => s.projectId === project).map(s => s.id));
  return { ...decisions, data: decisions.data?.filter(d => !d.sessionId || mine.has(d.sessionId)) };
}
