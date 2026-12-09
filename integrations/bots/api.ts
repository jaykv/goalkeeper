import type { Bot, Session } from '@goalkeeper/sdk';
import { defineHook } from '@goalkeeper/sdk/hooks';
import { defineService } from '@goalkeeper/sdk/server';

/** What a person gives a new Bot; the rest it builds up itself. */
export type NewBot = Omit<Bot, 'id' | 'memory' | 'createdAt' | 'briefAt' | 'leadSessionId' | 'lastWakeAt' | 'trial'>;

export interface Bots {
  list(): Bot[];
  create(input: NewBot): Bot;
  remove(id: string): void;
  /** A person rewrote its brief; its memory and history stay. */
  update(id: string, input: NewBot): Bot;
  /** A person's own call on its schedule: check each run again, or let it run alone now. */
  supervise(id: string, on: boolean): Bot;
  /** Throws if it is still working. The note is what a person asked of it. */
  wake(id: string, note?: string): Session;
  /** Its first session: it says its job back and asks about real cases, and changes nothing. */
  sayBack(id: string): Session;
}

/** Before: a Bot is about to wake. Change the note, or throw to let it sleep. */
export const WakeHook = defineHook<{ bot: Bot; note?: string }, Session>('bot.wake');

/**
 * Before: a Bot's change is finished but not yet measured or shown to anyone. A handler may have it
 * revised, and add evidence for the person who will decide. Setting `held` says why it must not be
 * offered for merging: the person is told, and the branch stays for them to look at.
 */
export const ChangeHook = defineHook<{ bot: Bot; session: Session; evidence: { label: string; value: string }[]; held?: string }>('bot.change');

export const BotsService = defineService<Bots>('bots');
