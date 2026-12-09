import type { Bot, Check, Decision } from '@goalkeeper/sdk';
import type { ServerSetup } from '@goalkeeper/sdk/server';
import { BotsService } from '../bots/api.ts';
import { ChecksService } from '../checks/api.ts';
import { GatesService } from '../gates/api.ts';
import { InboxService } from '../needs-you/api.ts';
import type { Principle } from '../principles/api.ts';
import { SessionsService } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';
import type { Fork, Taste } from '../taste/api.ts';
import { outcomes } from './tally.ts';

const setup: ServerSetup = ctx => {
  const store = ctx.use(StoreService);
  const sessions = ctx.use(SessionsService);
  const principles = store.collection<Principle>('principles');
  const tastes = store.collection<Taste>('taste');
  const forks = store.collection<Fork>('forks');

  // Read at each request, so an integration turned on or off since start is seen as it is now.
  ctx.route('GET', '/outcomes', () => {
    const on = new Set(ctx.app.integrations().filter(i => i.active).map(i => i.id));
    return outcomes({
      sessions: sessions.list(),
      gateRuns: ctx.optional(GatesService)?.runs() ?? [],
      checks: ctx.optional(ChecksService)?.list() ?? ([] as Check[]),
      decisions: ctx.optional(InboxService)?.list() ?? ([] as Decision[]),
      // Only what agents are told now: a rule whose integration is off tells nobody anything.
      principles: on.has('principles') ? principles.all() : [],
      tastes: on.has('taste') ? tastes.all() : [],
      forks: on.has('taste') ? forks.all() : [],
      bots: ctx.optional(BotsService)?.list() ?? ([] as Bot[]),
    });
  });
};
export default setup;
