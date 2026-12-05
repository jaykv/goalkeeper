import type { Decision } from '@goalkeeper/sdk';
import { defineHook } from '@goalkeeper/sdk/hooks';
import { defineService } from '@goalkeeper/sdk/server';

export type NewDecision = Pick<Decision, 'kind' | 'title' | 'detail'> &
  Partial<Pick<Decision, 'botId' | 'sessionId' | 'options' | 'evidence' | 'action'>>;

export interface Inbox {
  list(): Decision[];
  add(decision: NewDecision): Decision;
  /** `resolution`: "approve", "dismiss", "ack", an option id, or the person's own answer. */
  resolve(id: string, resolution: string): Promise<Decision>;
  /** Out of the queue until `until` (ms since epoch); 0 brings it back now. */
  snooze(id: string, until: number): Decision;
  /** Brings back every decision whose snooze has run out. */
  wakeDue(now?: number): Decision[];
  registerAction(type: string, run: (payload: Record<string, string>) => void | Promise<void>): void;
}

export const DecisionHook = defineHook<NewDecision, Decision>('decision.add');
/** Before: a person has answered and nothing has happened yet. Throw to refuse. */
export const ResolveHook = defineHook<{ decision: Decision; resolution: string }, Decision>('decision.resolve');

/** After: a snoozed decision is back in the queue, so whoever told the person can tell them again. */
export const WakeHook = defineHook<Decision, Decision>('decision.wake');

export const InboxService = defineService<Inbox>('needs-you');
