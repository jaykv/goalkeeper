import { defineService } from '@goalkeeper/sdk/server';

export interface Knowledge {
  /** Adds or replaces the playbook called `!name`. */
  setPlaybook(name: string, body: string, repoId?: string): void;
}

export const KnowledgeService = defineService<Knowledge>('knowledge');
