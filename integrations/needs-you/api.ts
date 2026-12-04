import type { Decision } from '@goalkeeper/sdk';
import { defineService } from '@goalkeeper/sdk/server';

export type NewDecision = Pick<Decision, 'kind' | 'title' | 'detail'> &
  Partial<Pick<Decision, 'botId' | 'sessionId' | 'options' | 'evidence' | 'action'>>;

export interface Inbox {
  list(): Decision[];
  add(decision: NewDecision): Decision;
  /** `resolution`: "approve", "dismiss", "ack", an option id, or the person's own answer. */
  resolve(id: string, resolution: string): Promise<Decision>;
  registerAction(type: string, run: (payload: Record<string, string>) => void | Promise<void>): void;
  onAdd(listener: (decision: Decision) => void): void;
  onResolve(listener: (decision: Decision) => void | Promise<void>): void;
}

export const InboxService = defineService<Inbox>('needs-you');
