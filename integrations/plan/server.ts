import type { ServerSetup } from '@goalkeeper/sdk/server';
import { HttpError } from '@goalkeeper/sdk/server';
import { InboxService } from '../needs-you/api.ts';
import { carried, lastReply, SessionsService, TurnHook } from '../sessions/api.ts';

const INSTRUCTIONS = `Plan the work; change nothing. Read the code first. Reply with the plan only: what will change and in which files, how it will be verified, what could go wrong, and any question a person must answer. Keep it short enough to read in two minutes.`;

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  const inbox = ctx.use(InboxService);
  sessions.registerMode({ id: 'plan', label: 'Plan', readOnly: true, pickable: true, instructions: INSTRUCTIONS });

  ctx.after(TurnHook, async session => {
    if (session.mode !== 'plan' || session.status !== 'complete') return;
    const plan = lastReply(sessions.events(session.id));
    if (!plan.trim()) return;
    // A newer plan for the same session replaces the one still waiting.
    for (const old of inbox.list().filter(d => d.status === 'open' && d.sessionId === session.id && d.action?.type === 'build-plan')) {
      await inbox.resolve(old.id, 'dismiss');
    }
    inbox.add({
      kind: 'approve',
      title: `Build this plan: ${session.title}`,
      detail: plan.slice(0, 8000),
      sessionId: session.id,
      // What you approve is what is built, whatever the session says later.
      action: { type: 'build-plan', payload: { sessionId: session.id, plan: plan.slice(0, 8000) } },
    });
  });

  inbox.registerAction('build-plan', ({ sessionId, plan }) => {
    const planned = sessions.get(sessionId!);
    if (planned.status === 'working') throw new HttpError(409, 'The plan is still being revised');
    sessions.create({
      prompt: `${planned.title}\n\nA person approved this plan. Carry it out, and say where you had to depart from it.\n\n${plan}`,
      shown: `Build the approved plan: ${planned.title}`,
      title: planned.title,
      repoId: planned.repoId,
      purpose: 'code',
      ...carried(planned),
      parentId: planned.id,
    });
  });
};
export default setup;
