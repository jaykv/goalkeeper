/** What agents are told from knowledge, as plain functions: which notes go in whole, which by title. */

export interface Note {
  id: string;
  kind: 'note' | 'playbook';
  title: string;
  body: string;
  repoId?: string;
  projectId?: string;
  /** "always": every agent reads it in full. "lookup": agents see the title and search for it when it matters. */
  reach?: 'always' | 'lookup';
  /** Who wrote it: a person here, or a dream that learned a skill. */
  origin?: 'person' | 'dream';
  createdAt?: number;
  updatedAt?: number;
}

export interface Usage {
  id: string;
  /** Turns that started with this note in full. */
  briefed: number;
  /** Times an agent's search or read turned it up. */
  found: number;
  /** Times a person called the playbook with !name. */
  called: number;
  lastAt?: number;
}

/** Notes in full stop here; the rest are listed by title so the agent can look them up. */
export const BRIEF_LIMIT = 6000;
const LISTED = 40;

/** A note with no project or repository is for everyone. */
export const applies = (note: Note, session: { repoId: string; projectId?: string }) =>
  (!note.repoId || note.repoId === session.repoId) && (!note.projectId || note.projectId === session.projectId);

/** Narrowest first: a project's own notes, then a repository's, then everyone's; newest first within each. */
const narrowness = (n: Note) => (n.projectId ? 2 : 0) + (n.repoId ? 1 : 0);
export const ordered = (notes: Note[]) =>
  [...notes].sort((a, b) => narrowness(b) - narrowness(a) || (b.updatedAt ?? 0) - (a.updatedAt ?? 0));

export interface Briefing {
  text: string;
  /** Given in full. */
  full: Note[];
  /** Named only, because they are kept for lookup or did not fit. */
  named: { note: Note; why: 'lookup' | 'no room' }[];
  limit: number;
}

export function brief(all: Note[], session: { repoId: string; projectId?: string }, limit = BRIEF_LIMIT): Briefing {
  const here = ordered(all.filter(n => n.kind === 'note' && applies(n, session)));
  const full: Note[] = [];
  const named: Briefing['named'] = [];
  let size = 0;
  for (const note of here) {
    const part = `## ${note.title}\n${note.body}`.length + 2;
    if (note.reach === 'lookup') named.push({ note, why: 'lookup' });
    else if (size + part > limit) named.push({ note, why: 'no room' });
    else (full.push(note), (size += part));
  }
  if (!full.length && !named.length) return { text: '', full, named, limit };
  const text = [
    '# Knowledge',
    'What the people here want every agent to know. Follow it unless the task says otherwise.',
    ...full.map(n => `## ${n.title}\n${n.body}`),
    named.length &&
      `More notes are kept for this work. Search them with \`knowledge_search\`, or read one by title with \`knowledge_read\`, when the task touches them:\n${named
        .slice(0, LISTED)
        .map(({ note }) => `- ${note.title}`)
        .join('\n')}${named.length > LISTED ? `\n- …and ${named.length - LISTED} more` : ''}`,
  ]
    .filter(Boolean)
    .join('\n\n');
  return { text, full, named, limit };
}

/** "!name rest" becomes the playbook's text followed by the rest. */
export function expandPlaybook(prompt: string, notes: Note[]): string {
  const match = /^!([\w-]+)\s*([\s\S]*)$/.exec(prompt);
  const playbook = match && notes.find(n => n.kind === 'playbook' && n.title === match[1]);
  return playbook ? `${playbook.body}\n\n${match![2]}`.trim() : prompt;
}

/** Rough tokens for a length of English text, for showing what something costs. */
export const tokens = (chars: number) => Math.ceil(chars / 4);
