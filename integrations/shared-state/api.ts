/** What a session's person and agent keep together. AG-UI calls it shared state. */
import type { JsonPatch } from '../sessions/api.ts';
import { defineService } from '@goalkeeper/sdk/server';

export type State = Record<string, unknown>;

interface SharedState {
  get(sessionId: string): State;
  /** Replaces it all. `by` is who the agent is told changed it. */
  put(sessionId: string, state: State, by: 'person' | 'agent'): State;
  patch(sessionId: string, patch: JsonPatch, by: 'person' | 'agent'): State;
}
export const SharedStateService = defineService<SharedState>('shared-state');

/** A top-level name as a JSON Pointer. */
export const pointer = (key: string) => `/${key.replace(/~/g, '~0').replace(/\//g, '~1')}`;

/** The smallest set of top-level changes that turns one state into another. */
export function changes(from: State, to: State): JsonPatch {
  return [
    ...Object.keys(from).filter(k => !(k in to)).map(k => ({ op: 'remove' as const, path: pointer(k) })),
    ...Object.keys(to)
      .filter(k => JSON.stringify(to[k]) !== JSON.stringify(from[k]))
      .map(k => ({ op: (k in from ? 'replace' : 'add') as 'replace' | 'add', path: pointer(k), value: to[k] })),
  ];
}
