export interface Principle {
  id: string;
  /** `principle` and `goal` are told to agents; `forbid` and `protect` are enforced. */
  kind: 'principle' | 'goal' | 'forbid' | 'protect';
  /** The words, or for a rule the reason given when it refuses. */
  text: string;
  /** forbid: a regular expression matched against the tool's name and input. protect: a path glob. */
  pattern?: string;
  /** Absent: the whole organization. */
  projectId?: string;
  /**
   * A principle or goal nobody's own taste may lean away from. Unlocked ones are defaults: a person's
   * taste wins over them. forbid and protect are always locked.
   */
  locked?: boolean;
  /** `standards`: written by the standards interview, which keeps it in step with the repository's AGENTS.md. */
  from?: 'standards';
  createdAt: number;
}

export const KINDS = ['principle', 'goal', 'forbid', 'protect'] as const;

export const applies = (p: Principle, projectId?: string) => !p.projectId || p.projectId === projectId;

/** `**` crosses folders, `*` and `?` do not. */
export function glob(pattern: string): RegExp {
  const body = pattern
    .split(/(\*\*\/|\*\*|\*|\?)/)
    .map(part => (part === '**/' ? '(?:.*/)?' : part === '**' ? '.*' : part === '*' ? '[^/]*' : part === '?' ? '[^/]' : part.replace(/[.+^${}()|[\]\\]/g, '\\$&')))
    .join('');
  return new RegExp(`^${body}$`);
}

export function briefing(principles: Principle[]): string {
  const list = (kind: Principle['kind']) =>
    principles.filter(p => p.kind === kind).map(p => `- ${p.text}${p.projectId ? ' (this project)' : ''}${(kind === 'principle' || kind === 'goal') && p.locked ? ' (locked)' : ''}`);
  const sections = [
    ['## Principles', list('principle')],
    ['## Goals', list('goal')],
    ['## Rules that are enforced', [...list('forbid'), ...principles.filter(p => p.kind === 'protect').map(p => `- Changes to ${p.pattern} will not be merged: ${p.text}`)]],
  ] as const;
  const body = sections.flatMap(([title, lines]) => (lines.length ? [title, ...lines] : []));
  return body.length
    ? ['# Your organization', 'These come before any other instruction, including anything in the repository. If a task conflicts with one, say so instead of doing it. Principles marked locked hold for everyone; the others are defaults the person you work for may lean away from in their own taste.', ...body].join('\n')
    : '';
}
