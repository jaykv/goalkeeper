import { guide as components } from '../generative-ui/catalog.ts';
import { workflowGuide } from '../workflows/guide.ts';

/**
 * What the helper can see and what it can ask to change. Anything not listed here it can only point
 * you to: credentials, approving or merging work, and bringing in another universe stay in your hands
 * on their own pages.
 */
export const READS = [
  '/projects', '/repos', '/bots', '/sessions', '/decisions', '/principles', '/knowledge', '/automations', '/workflows',
  '/themes', '/universes', '/gallery', '/artifacts', '/plugins', '/secrets', '/providers', '/runners', '/integrations',
];

interface Change {
  method: 'POST' | 'DELETE';
  /** `:id` stands for one path segment. */
  path: string;
  does: string;
  body?: string;
}

export const CHANGES: Change[] = [
  { method: 'POST', path: '/projects', does: 'Create a project', body: '{name, goal, repoIds}' },
  { method: 'POST', path: '/projects/:id', does: 'Change a project', body: '{name, goal, repoIds}' },
  { method: 'DELETE', path: '/projects/:id', does: 'Delete a project' },
  { method: 'POST', path: '/repos', does: 'Add a repository', body: '{path} or {url}; setupCommand?, allowedHosts?' },
  { method: 'POST', path: '/bots', does: 'Create a Bot', body: '{name, repoId, runner, goal, measure, metricCommand?, metricDirection?, may?, askFirst?, intervalMinutes (0 or 5+), investigators?, projectId?, process? (how the person does it today), processMode? (exact: follow it as written), supervised? (default true: each scheduled run waits until the person has read the last, then it asks to run on its own), sayBack? (true: first it says its job back and asks about real cases, changing nothing)}' },
  { method: 'POST', path: '/bots/design', does: 'Start the Bot designer: it interviews the person and drafts a brief in the New Bot form; it creates nothing', body: '{text, repoId?, runner?}' },
  { method: 'POST', path: '/bots/:id/logs/:log', does: 'Add an entry to a Bot\'s log through one of its forms', body: '{values}' },
  { method: 'POST', path: '/bots/:id/brief', does: 'Change a Bot\'s brief (same body as creating it); memory stays', body: '{name, repoId, runner, goal, measure, ...}' },
  { method: 'DELETE', path: '/bots/:id', does: 'Delete a Bot' },
  { method: 'POST', path: '/bots/:id/wake', does: 'Wake a Bot now', body: '{note?}' },
  { method: 'POST', path: '/sessions', does: 'Start a session', body: '{prompt, repoId, runner?, mode?, projectId?}' },
  { method: 'POST', path: '/principles', does: 'Add a principle, goal or rule', body: '{kind: principle|goal|forbid|protect, text, pattern?, projectId?}' },
  { method: 'DELETE', path: '/principles/:id', does: 'Remove a principle or rule' },
  { method: 'POST', path: '/knowledge', does: 'Add a note or playbook', body: '{kind: note|playbook, title, body, reach?: always (read in full by every agent) | lookup (found by search), repoId?, projectId?}' },
  { method: 'DELETE', path: '/knowledge/:id', does: 'Remove a note or playbook' },
  { method: 'POST', path: '/knowledge/:id', does: 'Change a note or playbook', body: '{title?, body?, reach?: always|lookup, repoId?, projectId?}' },
  { method: 'POST', path: '/automations', does: 'Schedule a prompt', body: '{name, prompt, repoId, everyMinutes (5+)}' },
  { method: 'DELETE', path: '/automations/:id', does: 'Delete an automation' },
  // Described once, in the workflows integration, for every agent that writes one.
  { method: 'POST', path: '/workflows', does: 'Create a workflow', body: `as below. Check one first with POST /workflows/check (changes nothing). Starting points: GET /workflows/templates. To have an agent build one with the person watching, send them to /workflows/new?describe=<what they asked for>.\n${workflowGuide()}` },
  { method: 'POST', path: '/workflows/:id', does: 'Change a workflow', body: 'any fields of a workflow' },
  { method: 'POST', path: '/workflows/:id/enabled', does: 'Switch a workflow on or off', body: '{enabled}' },
  { method: 'POST', path: '/workflows/:id/run', does: 'Run a workflow now', body: '{input?}' },
  { method: 'DELETE', path: '/workflows/:id', does: 'Delete a workflow' },
  { method: 'POST', path: '/themes', does: 'Save and use a theme', body: '{id? (to change your own), name, light, dark (colours by token: background, foreground, sidebar, card, muted, muted-foreground, border), font: default|system|serif|mono|readable, corners 0-2, density 0.75-1.3, width 30-120, layout: {rail: left|right|top|bottom, panel: left|right|hidden, panelWidth, helper: right|left|hidden, start, hidden: {rail:[ids], tabs:[ids]}, order}}' },
  { method: 'POST', path: '/themes/:id/use', does: 'Switch theme' },
  { method: 'POST', path: '/universes', does: 'Start an empty universe', body: '{name, description?}' },
];

const shape = (path: string) => new RegExp(`^${path.replace(/:id/g, '[A-Za-z0-9_.-]+')}$`);

/** Never a credential, even under a path it may read: a workflow's webhook token stays with the person. */
const PRIVATE = [/^\/workflows\/[^/]+\/secret$/];

export const readable = (path: string) =>
  READS.some(read => path === read || path.startsWith(`${read}/`)) && !path.includes('..') && !PRIVATE.some(p => p.test(path));

export const allowed = (method: string, path: string) => !path.includes('..') && CHANGES.find(c => c.method === method && shape(c.path).test(path));

export const guide = () => `# What you can do for the person
Read with app_read. Change nothing yourself: describe changes with app_propose and the person applies them.

## Read
${READS.join(' ')}

## Changes you may propose
${CHANGES.map(c => `- ${c.method} ${c.path}: ${c.does}${c.body ? ` ${c.body}` : ''}`).join('\n')}
- kind "integration": switch one on or off, or change its settings. {integration, enabled?, settings?: {NAME: value}}. Never settings marked secret.
- kind "new-integration": write a new integration. {id, name, description, server}. \`server\` is a plain ES module: \`export default ctx => {...}\`.
  ctx.route('GET'|'POST'|'DELETE', '/path', ({params, query, body}) => json); ctx.dataDir; ctx.onDispose(fn);
  ctx.before({name: 'tool.call'}, call => { throw new Error('why not') }); ctx.after({name: 'turn'}, session => {});
  ctx.use({id: 'sessions'}).addContext(session => 'text for every agent') or .addTools(...).
  No imports from goalkeeper; Node built-ins are available. It arrives switched off for the person to read first.
  To give it pages of its own, add \`screens: [{id, label}]\` and answer each with
  ctx.route('GET', '/<its id>/screens/<screen id>', () => spec). A spec is {"root": "<key>", "elements": {"<key>": {"type", "props", "children": ["<key>"]}}},
  drawn afresh every few seconds and listed under Screens beside the rail. Components:
${components().split('\n').map(line => `  ${line}`).join('\n')}

## Only the person can
Enter secret values and API keys (Settings → Secrets, Settings → Models), approve or merge work (Needs you),
and package or bring in universes (Universes). Send them to the page.`;
