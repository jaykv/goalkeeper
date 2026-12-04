import type { Session } from '@goalkeeper/sdk';
import { defineHook } from '@goalkeeper/sdk/hooks';
import { defineService } from '@goalkeeper/sdk/server';

export interface Secrets {
  values(): { name: string; value: string }[];
}

export interface Secret {
  /** The name, in UPPER_CASE. */
  id: string;
  value: string;
  /** Where goalkeeper may send it for an agent. The agent never holds the value. */
  hosts?: string[];
  methods?: string[];
  /** Hand the value itself to agents, as an environment variable. */
  expose?: boolean;
  projectId?: string;
}

export interface SecretUse {
  session: Session;
  names: string[];
  method: string;
  url: string;
}

/** Before: a brokered request is about to leave; throw to refuse. After: with how it went. */
export const SecretUseHook = defineHook<SecretUse, SecretUse & { status: number }>('secret.use');

export const SecretsService = defineService<Secrets>('secrets');
