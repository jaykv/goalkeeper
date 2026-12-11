import { defineService } from '@goalkeeper/sdk/server';
import type { Principle } from './rules.ts';

export type { Principle } from './rules.ts';

interface Principles {
  list(projectId?: string): Principle[];
  /** A principle every agent is told, for the whole organization or one project. */
  add(text: string, projectId?: string): Principle;
  remove(id: string): void;
}

export const PrinciplesService = defineService<Principles>('principles');
