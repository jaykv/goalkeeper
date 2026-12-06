/**
 * The starter gallery, as data: Bots and workflows someone new can start from on day one. Each entry
 * becomes an ordinary share code, so adding one goes through the same preview as anything a person
 * pastes: shown whole, commands and schedules off until ticked, placed in a repository they pick.
 *
 * The role presets' own Bots and workflows are listed here too, each once, tagged with every role that
 * uses it; a few more stand on their own.
 */
import { PRESETS, type BotPlan, type WorkflowPlan, TEST } from '../presets/presets.ts';

export type Kind = 'bots' | 'workflows';

export interface Role {
  id: string;
  name: string;
}

export interface Entry {
  /** Stable, from the name: links and tests can name one. */
  id: string;
  kind: Kind;
  name: string;
  /** One or two sentences: what it does for you. */
  blurb: string;
  roles: string[];
  item: BotPlan | WorkflowPlan;
}

const HOUR = 60;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

export const ROLES: Role[] = PRESETS.map(p => ({ id: p.id, name: p.name }));

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');

/** Only in the gallery: not part of any preset. */
const EXTRA: Omit<Entry, 'id'>[] = [
  {
    kind: 'bots',
    name: 'Dependency security',
    blurb: 'Keeps known vulnerabilities out of your dependencies, upgrading what it safely can and asking about the rest.',
    roles: ['platform', 'maintainer', 'solo'],
    item: {
      name: 'Dependency security',
      goal: 'No dependency has a known vulnerability with a fix available.',
      measure: 'The package manager’s audit reports nothing fixable, and the tests still pass.',
      may: 'Upgrade a vulnerable dependency within its major version, and fix what the upgrade breaks.',
      askFirst: 'A major version upgrade, removing a dependency, or ignoring an advisory.',
      investigators: 0,
      intervalMinutes: DAY,
    },
  },
  {
    kind: 'bots',
    name: 'Docs stay true',
    blurb: 'Reads the README and docs against the code and fixes what has drifted, so newcomers are not misled.',
    roles: ['maintainer', 'product'],
    item: {
      name: 'Docs stay true',
      goal: 'The README and docs describe what the code does today, and every example in them works.',
      measure: 'Each documented command and example runs as written.',
      may: 'Correct docs, examples and comments to match the code.',
      askFirst: 'Changing code to match the docs, or removing a section.',
      investigators: 0,
      intervalMinutes: WEEK,
    },
  },
  {
    kind: 'workflows',
    name: 'Is the site up?',
    blurb: 'Every hour, calls an address and tells you in Needs you when it stops answering. No model, so it costs nothing while all is well.',
    roles: ['platform', 'solo'],
    item: {
      name: 'Is the site up?',
      description: 'Put your own address in its step. Every hour it is called; when it fails to answer, or answers with an error, you hear about it in Needs you.',
      trigger: { kind: 'schedule', everyMinutes: HOUR },
      notify: 'failures',
      steps: [{ id: 'call', kind: 'http', title: 'Call the site', method: 'GET', url: 'https://example.com/' }],
    },
  },
  {
    kind: 'workflows',
    name: 'Weekly status',
    blurb: 'Each week, a short note on what shipped, what is stuck and what is next, read from the code and its history.',
    roles: ['product', 'data', 'maintainer'],
    item: {
      name: 'Weekly status',
      description: 'A plain-words note for your team on the past week, written each week from what merged.',
      trigger: { kind: 'schedule', everyMinutes: WEEK },
      notify: 'failures',
      steps: [
        {
          id: 'read',
          kind: 'agent',
          title: 'Read the week',
          prompt:
            'Read what merged and what changed in the last seven days. Write a short status note: what shipped, what looks stuck or half-done, and what most likely comes next. Plain words, no internal jargon. Change nothing.',
          readOnly: true,
        },
        { id: 'note', kind: 'report', title: 'Weekly status', text: '{{steps.read}}', to: 'artifact' },
      ],
    },
  },
];

const describe = (item: BotPlan | WorkflowPlan, kind: Kind) => (kind === 'bots' ? (item as BotPlan).goal : (item as WorkflowPlan).description ?? '');

/** Every entry once: presets' items tagged with the roles that use them, then the gallery's own. */
export function entries(): Entry[] {
  const found = new Map<string, Entry>();
  for (const preset of PRESETS) {
    const items: [Kind, BotPlan | WorkflowPlan][] = [...preset.bots.map(b => ['bots', b] as [Kind, BotPlan]), ...preset.workflows.map(w => ['workflows', w] as [Kind, WorkflowPlan])];
    for (const [kind, item] of items) {
      const id = slug(item.name);
      const had = found.get(id);
      if (had) had.roles.push(preset.id);
      else found.set(id, { id, kind, name: item.name, blurb: describe(item, kind), roles: [preset.id], item });
    }
  }
  for (const extra of EXTRA) found.set(slug(extra.name), { id: slug(extra.name), ...extra, roles: [...extra.roles] });
  return [...found.values()];
}

export { TEST };
