/** One line of the slash menu, wherever it comes from. */
export interface MenuCommand {
  name: string;
  description: string;
  hint?: string;
  /** The heading it is listed under: "Your skills", "Playbooks", "Gemini CLI’s own". */
  from: string;
  /** Goes to the agent exactly as typed (the agent's own command), rather than being expanded first. */
  asTyped?: boolean;
}

/** In menu order: actions and modes first, the agent's own last; the rest as they came. */
export function grouped<T extends MenuCommand>(items: T[]): { heading: string; items: T[] }[] {
  const rank = (from: string) => (from === 'Actions' ? 0 : from === 'Modes' ? 1 : from.endsWith('’s own') ? 3 : 2);
  const headings = [...new Set(items.map(c => c.from))].sort((a, b) => rank(a) - rank(b));
  return headings.map(heading => ({ heading, items: items.filter(c => c.from === heading) }));
}

/** The word being typed after a leading slash, or undefined when the menu should be closed. */
export const slashQuery = (text: string): string | undefined => /^\/([\w.:-]*)$/.exec(text)?.[1];

/** Names that start with what was typed first, then names or descriptions that contain it. */
export function filterCommands<T extends MenuCommand>(all: T[], query: string, limit = 8): T[] {
  const q = query.toLowerCase();
  const starts = all.filter(c => c.name.toLowerCase().startsWith(q));
  const contains = all.filter(c => !starts.includes(c) && (c.name.toLowerCase().includes(q) || c.description.toLowerCase().includes(q)));
  return [...starts, ...contains].slice(0, limit);
}

/** "/name rest" (or the older "!name rest"): the name and the rest, if the message starts with one. */
export const commandIn = (prompt: string): { name: string; rest: string } | undefined => {
  const m = /^[/!]([A-Za-z0-9][\w.:-]*)(?:\s+([\s\S]*))?$/.exec(prompt.trim());
  return m ? { name: m[1]!, rest: (m[2] ?? '').trim() } : undefined;
};
