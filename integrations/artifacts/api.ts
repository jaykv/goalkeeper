import { defineService } from '@goalkeeper/sdk/server';
import type { Artifact } from './page.ts';

export interface Artifacts {
  /** Publishes a document, or a new version of the one with this id. */
  publish(input: { id?: string; title: string; kind?: Artifact['kind']; content: string; sessionId: string; projectId?: string }): Artifact;
}

export const ArtifactsService = defineService<Artifacts>('artifacts');
