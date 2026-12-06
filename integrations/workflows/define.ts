/** Checking a workflow a person (or Keeper) wrote, and the starting points offered for one. */
import { EVENTS, HTTP_METHODS, TESTS, type Condition, type HttpMethod, type Step, type Trigger, type Workflow } from './api.ts';
import { checkQuestions } from './decide.ts';

export const MAX_STEPS = 40;
export const MAX_ROUNDS = 20;
/** What may go inside a branch, loop or path: everything but another parallel or repeat. */
export const NESTED: Step['kind'][] = ['agent', 'check', 'approval', 'report', 'run', 'http', 'set', 'branch', 'action', 'decide'];
/** Steps that never start a model. */
export const DETERMINISTIC: Step['kind'][] = ['check', 'run', 'http', 'set', 'branch', 'action'];
const NAME = /^[a-z_][a-z0-9_]{0,39}$/i;

const text = (value: unknown, name: string, max = 20_000) => {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${name} is required`);
  if (value.length > max) throw new Error(`${name} is longer than ${max} characters`);
  return value.trim();
};

const word = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 120) : undefined);

/** Every step, nested ones included. */
export function flatten(steps: Step[]): Step[] {
  return steps.flatMap(step =>
    step.kind === 'parallel' ? [step, ...step.branches.flatMap(flatten)]
    : step.kind === 'repeat' ? [step, ...flatten(step.steps)]
    : step.kind === 'branch' ? [step, ...flatten(step.then), ...flatten(step.else ?? [])]
    : [step],
  );
}

/** A step id from its title, so whoever writes a workflow need not invent one: "Fetch issues" → fetch-issues. */
export const slug = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32).replace(/-+$/, '');

const fields = (value: unknown, where: string, max = 20): Record<string, string> => {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error(`${where}: name each value, as {"name": "text"}`);
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > max) throw new Error(`${where}: at most ${max} values`);
  return Object.fromEntries(entries.map(([k, v]) => {
    if (!/^[A-Za-z_][A-Za-z0-9_.-]{0,59}$/.test(k)) throw new Error(`${where}: "${k}" is not a name`);
    if (v !== null && typeof v === 'object') v = JSON.stringify(v);
    return [k, String(v ?? '').slice(0, 20_000)];
  }));
};

export function checkCondition(raw: any, where: string): Condition {
  if (!raw || typeof raw !== 'object') throw new Error(`${where}: say when, as {value, is, to}`);
  const value = typeof raw.value === 'string' ? raw.value : '';
  if (!value.trim()) throw new Error(`${where}: what to test is required, such as "{{last}}"`);
  if (!(raw.is in TESTS)) throw new Error(`${where}: "is" must be one of ${Object.keys(TESTS).join(', ')}`);
  const needsTo = raw.is !== 'empty' && raw.is !== 'not-empty';
  const to = raw.to === undefined || raw.to === null ? undefined : String(raw.to);
  if (needsTo && to === undefined) throw new Error(`${where}: what to compare with ("to") is required`);
  if (raw.is === 'matches') {
    try {
      new RegExp(to!);
    } catch {
      throw new Error(`${where}: "${to}" is not a pattern`);
    }
  }
  if ((raw.is === 'above' || raw.is === 'below') && !Number.isFinite(Number(to))) throw new Error(`${where}: compare a number with a number`);
  return { value: value.slice(0, 2000), is: raw.is, ...(needsTo && { to: to!.slice(0, 2000) }) };
}

/** Whether a branch's condition holds, on values already filled in. */
export function holds(c: Condition, value: string, to = c.to ?? ''): boolean {
  const v = value.trim();
  switch (c.is) {
    case 'equals': return v === to.trim();
    case 'not-equals': return v !== to.trim();
    case 'contains': return v.toLowerCase().includes(to.toLowerCase());
    case 'matches': return new RegExp(to).test(value.slice(0, 20_000));
    case 'above': return v !== '' && Number(v) > Number(to);
    case 'below': return v !== '' && Number(v) < Number(to);
    case 'empty': return v === '' || v === '[]' || v === '{}' || v === 'null';
    case 'not-empty': return !(v === '' || v === '[]' || v === '{}' || v === 'null');
  }
}

/** Raises a plain error with the step's name in it; the route turns it into a 400. */
export function checkSteps(raw: unknown, nested = false, used = new Set<string>()): Step[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new Error(nested ? 'A branch or loop needs at least one step' : 'Add at least one step');
  return raw.map((input: any, i): Step => {
    const kind = input?.kind;
    const title = typeof input?.title === 'string' && input.title.trim() ? input.title.trim().slice(0, 80) : `Step ${i + 1}`;
    const where = `"${title}"`;
    let id = typeof input?.id === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/i.test(input.id) ? input.id : slug(String(input?.title ?? '')) || `${kind ?? 'step'}-${used.size + 1}`;
    while (used.has(id)) id = `${id}-2`;
    used.add(id);
    if (nested && !NESTED.includes(kind)) throw new Error(`${where}: a parallel or repeat step cannot go inside another step`);
    switch (kind) {
      case 'agent':
        return {
          id,
          kind,
          title,
          prompt: text(input.prompt, `${where} prompt`),
          readOnly: input.readOnly === true || undefined,
          runner: word(input.runner),
          model: word(input.model),
          fallback: word(input.fallback),
        };
      case 'check': {
        const onFail = ['stop', 'fix', 'continue'].includes(input.onFail) ? input.onFail : 'stop';
        const attempts = Math.min(5, Math.max(1, Math.trunc(Number(input.attempts) || 2)));
        return { id, kind, title, command: text(input.command, `${where} command`, 2000), onFail, ...(onFail === 'fix' ? { attempts } : {}) };
      }
      case 'approval':
        return { id, kind, title, detail: typeof input.detail === 'string' ? input.detail.slice(0, 2000) : undefined, merge: input.merge === true || undefined };
      case 'parallel': {
        if (!Array.isArray(input.branches) || input.branches.length < 2 || input.branches.length > 6) throw new Error(`${where}: 2 to 6 branches`);
        const pick = input.pick === 'measure' || input.pick === 'you' ? input.pick : undefined;
        const measure = pick === 'measure' ? { command: text(input.measure?.command, `${where} measure`, 2000), direction: input.measure?.direction === 'down' ? 'down' as const : 'up' as const } : undefined;
        return { id, kind, title, branches: input.branches.map((b: unknown) => checkSteps(b, true, used)), ...(pick && { pick }), ...(measure && { measure }) };
      }
      case 'repeat': {
        const rounds = Math.trunc(Number(input.rounds));
        if (!(rounds >= 1 && rounds <= MAX_ROUNDS)) throw new Error(`${where}: 1 to ${MAX_ROUNDS} rounds`);
        const patience = Math.min(rounds, Math.max(1, Math.trunc(Number(input.patience) || 1)));
        const command = text(input.measure?.command, `${where} measure`, 2000);
        return { id, kind, title, steps: checkSteps(input.steps, true, used), measure: { command, direction: input.measure?.direction === 'down' ? 'down' : 'up' }, rounds, patience };
      }
      case 'report':
        return { id, kind, title, text: text(input.text, `${where} text`), to: ['artifact', 'needs-you', 'board'].includes(input.to) ? input.to : 'needs-you' };
      case 'run':
        return { id, kind, title, command: text(input.command, `${where} command`, 2000), onFail: input.onFail === 'continue' ? 'continue' : 'stop' };
      case 'http': {
        const method = String(input.method ?? 'GET').toUpperCase();
        if (!(HTTP_METHODS as readonly string[]).includes(method)) throw new Error(`${where}: method is one of ${HTTP_METHODS.join(', ')}`);
        const url = text(input.url, `${where} address`, 2000);
        if (!/^https?:\/\//i.test(url) && !/^\{\{/.test(url)) throw new Error(`${where}: the address starts with http:// or https://`);
        const headers = fields(input.headers, `${where} headers`);
        const body = input.body === undefined || input.body === null ? undefined : typeof input.body === 'string' ? input.body : JSON.stringify(input.body);
        return { id, kind, title, method: method as HttpMethod, url, ...(Object.keys(headers).length && { headers }), ...(body !== undefined && { body: body.slice(0, 20_000) }), onFail: input.onFail === 'continue' ? 'continue' : 'stop' };
      }
      case 'set': {
        const values = fields(input.values, where);
        if (!Object.keys(values).length) throw new Error(`${where}: name at least one value`);
        for (const k of Object.keys(values)) if (!NAME.test(k)) throw new Error(`${where}: "${k}": a name is letters, digits and _`);
        return { id, kind, title, values };
      }
      case 'branch': {
        const when = checkCondition(input.when, where);
        const then = checkSteps(input.then, true, used);
        const otherwise = input.else === undefined || (Array.isArray(input.else) && !input.else.length) ? undefined : checkSteps(input.else, true, used);
        return { id, kind, title, when, then, ...(otherwise && { else: otherwise }) };
      }
      case 'action': {
        const action = text(input.action, `${where} action`, 80);
        if (!/^[a-z0-9-]+\.[a-z0-9-]+$/.test(action)) throw new Error(`${where}: an action is named <integration>.<verb>, such as slack.post`);
        return { id, kind, title, action, with: fields(input.with, where) };
      }
      case 'decide':
        return {
          id,
          kind,
          title,
          context: text(input.context, `${where} context`),
          questions: checkQuestions(input.questions, where),
          ...(word(input.runner) && { runner: word(input.runner) }),
          ...(word(input.model) && { model: word(input.model) }),
        };
      default:
        throw new Error(`${where}: no step kind "${kind}"`);
    }
  });
}

export function checkTrigger(raw: any): Trigger {
  if (raw?.kind === 'schedule') {
    const everyMinutes = Math.trunc(Number(raw.everyMinutes));
    if (!(everyMinutes >= 5)) throw new Error('Run every 5 minutes or more');
    return { kind: 'schedule', everyMinutes };
  }
  if (raw?.kind === 'event') {
    if (!(raw.event in EVENTS)) throw new Error(`No event "${raw.event}"`);
    const match = typeof raw.match === 'string' && raw.match.trim() ? raw.match.trim().slice(0, 200) : undefined;
    return { kind: 'event', event: raw.event, match };
  }
  return { kind: 'manual' };
}

export type Draft = Omit<Workflow, 'id' | 'createdAt' | 'lastRunAt' | 'secret'>;

export function checkWorkflow(body: any): Draft {
  const steps = checkSteps(body?.steps);
  if (flatten(steps).length > MAX_STEPS) throw new Error(`Keep it to ${MAX_STEPS} steps`);
  return {
    name: text(body?.name, 'Name', 80),
    description: typeof body?.description === 'string' ? body.description.slice(0, 500) : '',
    projectId: typeof body?.projectId === 'string' && body.projectId ? body.projectId : undefined,
    repoId: text(body?.repoId, 'Repository'),
    runner: typeof body?.runner === 'string' && body.runner ? body.runner : undefined,
    trigger: checkTrigger(body?.trigger),
    steps,
    enabled: body?.enabled !== false,
    notify: body?.notify === 'always' ? 'always' : 'failures',
  };
}

/** The end of a command's output, cut at a line start so it never opens mid-word. */
export function lastLines(text: string, max: number): string {
  const trimmed = text.trimEnd();
  if (trimmed.length <= max) return trimmed;
  const tail = trimmed.slice(-max);
  const start = tail.indexOf('\n');
  // One long line: cut at a word instead.
  const cut = start >= 0 && start < tail.length - 1 ? tail.slice(start + 1) : tail.slice(Math.max(0, tail.indexOf(' ') + 1));
  return `…\n${cut}`;
}

export interface Values {
  input: string;
  last: string;
  steps: Record<string, string>;
  vars?: Record<string, string>;
  round?: number;
  best?: string;
}

/** Into JSON text by a dotted path (`items.0.title`); '' when there is nothing there. */
export function pick(text: string, path: string[]): string {
  if (!path.length) return text;
  let at: unknown;
  try {
    at = JSON.parse(text);
  } catch {
    return '';
  }
  for (const key of path) {
    if (at === null || typeof at !== 'object') return '';
    at = Array.isArray(at) && key === 'length' ? at.length : (at as Record<string, unknown>)[key];
  }
  return at === undefined || at === null ? '' : typeof at === 'object' ? JSON.stringify(at) : String(at);
}

/**
 * `{{input}}`, `{{last}}`, `{{steps.<id>}}`, `{{vars.<name>}}`, `{{round}}`, `{{best}}`. Any of the
 * first four may go on into JSON: `{{steps.fetch.items.0.title}}`. Unknown names are left as written.
 */
export function render(template: string, values: Values): string {
  return template.replace(/\{\{\s*([a-z]+)((?:\.[A-Za-z0-9_-]+)*)\s*\}\}/gi, (whole, name: string, rest: string) => {
    const path = rest ? rest.slice(1).split('.') : [];
    if (name === 'steps' || name === 'vars') {
      const [key, ...more] = path;
      const from = name === 'steps' ? values.steps : values.vars ?? {};
      return key && key in from ? pick(from[key]!, more) : whole;
    }
    if (name === 'input') return pick(values.input, path);
    if (name === 'last') return pick(values.last, path);
    if (path.length) return whole;
    if (name === 'round' && values.round !== undefined) return String(values.round);
    if (name === 'best' && values.best !== undefined) return values.best;
    return whole;
  });
}

/** Starting points: each a common shape, ready to adjust. */
export const TEMPLATES: { id: string; name: string; description: string; workflow: Omit<Draft, 'repoId' | 'enabled' | 'notify' | 'projectId' | 'runner'> }[] = [
  {
    id: 'build-check-approve',
    name: 'Build, check, approve',
    description: 'An agent makes a change, your tests must pass (it fixes them if not), then you approve the merge.',
    workflow: {
      name: 'Build, check, approve',
      description: '',
      trigger: { kind: 'manual' },
      steps: [
        { id: 'build', kind: 'agent', title: 'Build it', prompt: '{{input}}' },
        { id: 'tests', kind: 'check', title: 'Tests pass', command: 'npm test', onFail: 'fix', attempts: 2 },
        { id: 'approve', kind: 'approval', title: 'Merge the change', merge: true },
      ],
    },
  },
  {
    id: 'hillclimb',
    name: 'Hillclimb a measure',
    description: 'Round after round an agent tries to improve a number you measure. Rounds that do not help are undone; it stops when progress does.',
    workflow: {
      name: 'Hillclimb',
      description: '',
      trigger: { kind: 'schedule', everyMinutes: 1440 },
      steps: [
        {
          id: 'climb',
          kind: 'repeat',
          title: 'Improve the measure',
          rounds: 5,
          patience: 2,
          measure: { command: 'echo 0', direction: 'up' },
          steps: [{ id: 'try', kind: 'agent', title: 'Try one improvement', prompt: 'Make one focused change that should improve the measure. {{input}}' }],
        },
        { id: 'approve', kind: 'approval', title: 'Merge what held', merge: true },
      ],
    },
  },
  {
    id: 'watch-status',
    name: 'Watch a status page',
    description: 'No model at all: every 15 minutes it reads a status page and tells you only when something is wrong.',
    workflow: {
      name: 'Watch GitHub status',
      description: '',
      trigger: { kind: 'schedule', everyMinutes: 15 },
      steps: [
        { id: 'status', kind: 'http', title: 'Read the status', method: 'GET', url: 'https://www.githubstatus.com/api/v2/status.json', onFail: 'stop' },
        {
          id: 'trouble',
          kind: 'branch',
          title: 'Anything wrong?',
          when: { value: '{{steps.status.status.indicator}}', is: 'not-equals', to: 'none' },
          then: [{ id: 'tell', kind: 'report', title: 'Tell me', text: 'GitHub: {{steps.status.status.description}}', to: 'needs-you' }],
        },
      ],
    },
  },
  {
    id: 'triage-failures',
    name: 'Look into failures',
    description: 'When a session fails, an agent works out why and you get a short report, without anything changing.',
    workflow: {
      name: 'Look into failures',
      description: '',
      trigger: { kind: 'event', event: 'session.failed' },
      steps: [
        { id: 'why', kind: 'agent', title: 'Find the cause', prompt: 'This failed:\n{{input}}\n\nFind out why. Change nothing; say what you found and what would fix it.', readOnly: true },
        { id: 'tell', kind: 'report', title: 'Tell me', text: '{{steps.why}}', to: 'needs-you' },
      ],
    },
  },
  {
    id: 'review-panel',
    name: 'Review from three angles',
    description: 'Three agents read the code at once, each for something different, and their findings become one document.',
    workflow: {
      name: 'Weekly review',
      description: '',
      trigger: { kind: 'schedule', everyMinutes: 10080 },
      steps: [
        {
          id: 'look',
          kind: 'parallel',
          title: 'Look from three angles',
          branches: [
            [{ id: 'security', kind: 'agent', title: 'Security', prompt: 'Find the most serious security weakness in this code. Change nothing.', readOnly: true }],
            [{ id: 'speed', kind: 'agent', title: 'Speed', prompt: 'Find the slowest path that matters to people. Change nothing.', readOnly: true }],
            [{ id: 'clarity', kind: 'agent', title: 'Clarity', prompt: 'Find the code hardest to change safely. Change nothing.', readOnly: true }],
          ],
        },
        { id: 'doc', kind: 'report', title: 'Write it up', text: '# Review\n\n{{steps.look}}', to: 'artifact' },
      ],
    },
  },
];
