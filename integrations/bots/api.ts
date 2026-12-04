import type { Bot, Session } from '@goalkeeper/sdk';
import { defineHook } from '@goalkeeper/sdk/hooks';
import { defineService } from '@goalkeeper/sdk/server';

export interface Bots {
  list(): Bot[];
  /** Throws if it is still working. The note is what a person asked of it. */
  wake(id: string, note?: string): Session;
}

/** Before: a Bot is about to wake. Change the note, or throw to let it sleep. */
export const WakeHook = defineHook<{ bot: Bot; note?: string }, Session>('bot.wake');

export const BotsService = defineService<Bots>('bots');
