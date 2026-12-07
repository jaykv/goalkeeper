import type { Decision } from '@goalkeeper/sdk';
import type { NewRule } from './api.ts';

const fromWorkflow = (evidence: { label: string }[]) => evidence.some(e => e.label === 'Workflow' || e.label === 'Started');

/** Whether a rule files this decision away: only reports, from its source, holding its words. */
export function ruleMatches(rule: Pick<NewRule, 'from' | 'includes'>, decision: Pick<Decision, 'kind' | 'title' | 'detail' | 'botId' | 'evidence'>): boolean {
  if (decision.kind !== 'read') return false;
  if (rule.from === 'bot' && !decision.botId) return false;
  if (rule.from === 'workflow' && !fromWorkflow(decision.evidence ?? [])) return false;
  const text = [decision.title, decision.detail ?? '', ...(decision.evidence ?? []).map(e => e.value)].join('\n').toLowerCase();
  return !rule.includes || text.includes(rule.includes.toLowerCase());
}
