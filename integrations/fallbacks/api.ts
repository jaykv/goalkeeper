import type { Session } from '@goalkeeper/sdk';
import { defineHook } from '@goalkeeper/sdk/hooks';

/** Why a try failed, as far as its message tells. */
export type FailureKind = 'rate-limit' | 'timeout' | 'server' | 'auth' | 'context' | 'content' | 'other';

export const KINDS: { id: FailureKind; label: string; transient: boolean }[] = [
  { id: 'rate-limit', label: 'Rate limited or overloaded', transient: true },
  { id: 'timeout', label: 'Timed out', transient: true },
  { id: 'server', label: 'Server or network error', transient: true },
  { id: 'auth', label: 'Key, billing or access refused', transient: false },
  { id: 'context', label: 'Conversation too long for the model', transient: false },
  { id: 'content', label: 'Refused by a content filter', transient: false },
  { id: 'other', label: 'Anything else', transient: false },
];

/** An agent and model to try. No model: that agent's default. */
export interface Step {
  runner: string;
  model?: string;
}

export interface Chain {
  /** `default` covers every turn no other chain matches. */
  id: string;
  name: string;
  /** Which turns it covers. Each field set must match; the chain matching the most fields wins. */
  when: { runner?: string; model?: string; bot?: string; project?: string; mode?: string; purpose?: string };
  /** Tried in order after the session's own choice. */
  then: Step[];
  /** Failures that move on to the next step. */
  on: FailureKind[];
  /** Tries again on the same model, after a short wait, for passing failures. */
  retries: number;
  /** Give up on a try that says and does nothing for this long. 0: wait as long as it takes. */
  firstResponseSec: number;
  enabled: boolean;
}

/** How a model has been doing lately, kept in memory only. */
export interface Health {
  key: string;
  runner: string;
  model?: string;
  ok: number;
  failed: number;
  lastError?: string;
  lastKind?: FailureKind;
  lastAt?: number;
  /** Skipped for new turns until then. */
  coolUntil?: number;
}

/** A turn that did not run on what it asked for, or needed more than one try. */
export interface Fallback {
  at: number;
  sessionId: string;
  title: string;
  from: string;
  to: string;
  kind?: FailureKind;
  reason?: string;
  ok?: boolean;
}

export const DEFAULT_CHAIN: Chain = {
  id: 'default',
  name: 'All other turns',
  when: {},
  // Nothing else is tried unless you say: another provider would be sent your code.
  then: [],
  on: ['rate-limit', 'timeout', 'server'],
  retries: 2,
  firstResponseSec: 0,
  enabled: true,
};

/** Before: which chain a turn uses. Set `chain` to a chain's id to choose it over the one that would match. */
export const ChainHook = defineHook<{ session: Session; chain?: string }>('fallback.chain');
