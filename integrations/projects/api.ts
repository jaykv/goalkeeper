import type { Project } from '@goalkeeper/sdk';
import type { Repo } from '../repos/api.ts';
import { defineService } from '@goalkeeper/sdk/server';

export interface Projects {
  list(): Project[];
  /** Throws if there is none. */
  get(id: string): Project;
  repos(id: string): Repo[];
}

export const ProjectsService = defineService<Projects>('projects');
