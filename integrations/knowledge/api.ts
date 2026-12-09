import type { Session } from '@goalkeeper/sdk';
import { defineHook } from '@goalkeeper/sdk/hooks';
import { defineService } from '@goalkeeper/sdk/server';
import type { Note } from './brief.ts';

export type { Note } from './brief.ts';

export interface Knowledge {
  /** Adds or replaces the playbook called `/name`. */
  setPlaybook(name: string, body: string, repoId?: string): void;
  /** Every note and playbook, for anyone indexing them. Hear changes on `store.write` to the `knowledge` collection. */
  notes(): Note[];
}

export const KnowledgeService = defineService<Knowledge>('knowledge');

/** Something found for an agent's question. */
export interface Hit {
  title: string;
  text: string;
  /** Where it came from, as people should see it: "Knowledge", "Docs site", "Qdrant". */
  source: string;
  url?: string;
  /** Higher is better; hits from different sources are merged by it. Built-in scores run about 0 to 10. */
  score: number;
  /** A note's id, when the hit is one. */
  noteId?: string;
  /** How it was found, when a search source knows: by its words, by what it means, or both. */
  match?: 'words' | 'meaning' | 'both';
}

/**
 * An agent searched knowledge. A `before` handler adds its own hits: a vector index, a docs site,
 * a team wiki. Keep it quick: the agent is waiting.
 */
export const KnowledgeSearchHook = defineHook<{ query: string; session: Pick<Session, 'id' | 'repoId' | 'projectId'>; hits: Hit[] }>('knowledge.search');

// Shared with search sources such as Knowledge vectors.
export { applies } from './brief.ts';
export { excerpt, words } from './search.ts';
