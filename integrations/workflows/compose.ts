/** An agent that writes a workflow from a description, for the person to look over and save. */
import type { ToolSpec } from '../sessions/file-tools.ts';
import type { Draft } from './define.ts';

export const COMPOSE_MODE = 'workflow-compose';

/** One description being turned into a workflow; `draft` is the agent's latest, already checked. */
export interface Composing {
  id: string;
  sessionId: string;
  description: string;
  repoId?: string;
  projectId?: string;
  /** Changing this workflow rather than writing a new one. */
  workflowId?: string;
  draft?: Draft;
  /** What the agent says about its draft. */
  note?: string;
  /** How many drafts so far, so a page can tell a new one arrived. */
  versions?: number;
  at: number;
}

export const COMPOSE_TOOLS: ToolSpec[] = [
  { name: 'workflow_guide', description: 'How a workflow is written: every step kind, templates, and the actions on offer.', inputSchema: { type: 'object', properties: {} } },
  {
    name: 'workflow_read',
    description: 'Read what there is: repos, workflows, actions, runners or templates.',
    inputSchema: { type: 'object', properties: { what: { type: 'string', enum: ['repos', 'workflows', 'actions', 'runners', 'templates'] } }, required: ['what'] },
  },
  {
    name: 'workflow_draft',
    description: 'Check a whole workflow and show it to the person as the current draft. A problem comes back as an error: fix it and draft again. Each call replaces the last draft.',
    inputSchema: { type: 'object', properties: { workflow: { type: 'object' }, note: { type: 'string', description: 'One or two sentences on what it does' } }, required: ['workflow'] },
  },
];

export function composePrompt(description: string, { repo, editing }: { repo?: string; editing?: object }): string {
  return [
    editing ? `Change this workflow as the person asks:\n${JSON.stringify(editing, null, 2)}` : 'Build a workflow for the person.',
    `What they want:\n${description}`,
    repo ? `It works in the repository "${repo}".` : 'If they did not say which repository, use workflow_read repos and pick the one that fits, or the first.',
    'Call workflow_guide first. Prefer deterministic steps (run, http, set, branch, action, check) for anything mechanical; use agent steps only where judgment is needed. Wire every step to the outputs it needs with templates, so the person connects nothing. Add an approval before anything is merged. Then call workflow_draft, and fix whatever it reports.',
  ].join('\n\n');
}
