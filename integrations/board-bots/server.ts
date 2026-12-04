import type { Bot } from '@goalkeeper/sdk';
import type { ServerSetup } from '@goalkeeper/sdk/server';
import { BoardPostHook, BoardService, channelName } from '../board/api.ts';
import { BotsService } from '../bots/api.ts';
import { DecisionHook, ResolveHook } from '../needs-you/api.ts';
import { StoreService } from '../store/api.ts';

/** `@Uptime Bot` or `@uptime-bot`, and not the start of a longer name. */
export const mentions = (text: string, name: string) =>
  [name, channelName(name)].some(form => {
    const at = text.toLowerCase().indexOf(`@${form.toLowerCase()}`);
    return at >= 0 && !/[\w-]/.test(text[at + form.length + 1] ?? '');
  });

const setup: ServerSetup = ctx => {
  const board = ctx.use(BoardService);
  const bots = ctx.use(BotsService);
  const store = ctx.use(StoreService);
  /** Where a Bot was asked something and has not answered yet. */
  const asked = store.collection<{ id: string; messageId: string }>('board-asked');
  /** Which message announced each decision. */
  const announced = store.collection<{ id: string; messageId: string }>('board-announced');
  const say = (bot: Bot, text: string, re?: string) => board.post({ author: { name: bot.name, kind: 'agent' }, channel: bot.name, re, text });

  ctx.after(BoardPostHook, message => {
    // Only a person wakes a Bot: agents mentioning each other would never stop, and each turn costs money.
    if (message.author.kind !== 'person') return;
    for (const bot of bots.list().filter(b => mentions(message.text, b.name))) {
      const root = message.re ?? message.id;
      try {
        bots.wake(bot.id, `On the board, in #${message.channel}: ${message.text}`);
        asked.put({ id: bot.id, messageId: root });
      } catch (error) {
        say(bot, (error as Error).message, root);
      }
    }
  });

  ctx.after(DecisionHook, decision => {
    const bot = bots.list().find(b => b.id === decision.botId);
    if (!bot) return;
    if (decision.kind === 'read') {
      say(bot, decision.detail, asked.get(bot.id)?.messageId);
      asked.delete(bot.id);
      return;
    }
    announced.put({ id: decision.id, messageId: say(bot, `Needs you: ${decision.title}`).id });
  });
  ctx.after(ResolveHook, decision => {
    const bot = bots.list().find(b => b.id === decision.botId);
    const messageId = announced.get(decision.id)?.messageId;
    if (!bot || !messageId) return;
    announced.delete(decision.id);
    say(bot, decision.resolution === 'dismiss' ? 'Turned down.' : decision.kind === 'choose' ? `Answered: ${decision.resolution}` : 'Approved.', messageId);
  });
};
export default setup;
