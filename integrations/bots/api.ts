import type { Bot, Session } from '@goalkeeper/sdk';
import { defineService } from '@goalkeeper/sdk/server';

export interface Bots {
  list(): Bot[];
  /** Throws if it is still working. The note is what a person asked of it. */
  wake(id: string, note?: string): Session;
}

export const BotsService = defineService<Bots>('bots');
