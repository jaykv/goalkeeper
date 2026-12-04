import type { ServerSetup } from '@goalkeeper/sdk/server';
import { InboxService } from '../needs-you/api.ts';
import { SessionsService, TurnHook } from '../sessions/api.ts';

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  const inbox = ctx.use(InboxService);
  const set = ctx.env('GOALKEEPER_RUN_MINUTES');
  const minutes = set === undefined ? 60 : Number(set);
  if (!Number.isFinite(minutes) || minutes < 0) throw new Error('GOALKEEPER_RUN_MINUTES must be a number of minutes, or 0');
  const timers = new Map<string, NodeJS.Timeout>();
  const expired = new Set<string>();

  // An agent that hangs would otherwise hold one of the few running places for good.
  ctx.before(TurnHook, ({ session }) => {
    if (!minutes) return;
    clearTimeout(timers.get(session.id));
    timers.set(
      session.id,
      setTimeout(() => {
        expired.add(session.id);
        sessions.stop(session.id);
      }, minutes * 60_000),
    );
  });

  ctx.after(TurnHook, session => {
    clearTimeout(timers.get(session.id));
    timers.delete(session.id);
    const late = expired.delete(session.id);
    // What you started yourself you can see fail. What ran without you has to tell you.
    const unattended = !sessions.events(session.id).findLast(e => e.type === 'user')?.person;
    const failed = session.status === 'failed' && session.activity !== 'Stopped' && unattended && session.mode !== 'dream';
    if (!late && !failed) return;
    inbox.add({
      kind: 'read',
      title: `${late ? 'Stopped for taking too long' : 'Failed'}: ${session.title}`,
      detail: late ? `It ran for ${minutes} minutes. Send it a message to carry on.` : session.activity,
      botId: session.botId,
      sessionId: session.id,
    });
  });

  ctx.onDispose(() => {
    for (const timer of timers.values()) clearTimeout(timer);
  });
};
export default setup;
