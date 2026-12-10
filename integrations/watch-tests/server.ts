import { randomUUID } from 'node:crypto';
import { HttpError, requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { GatesService } from '../gates/api.ts';
import { SessionsService, ToolResultHook, TurnHook } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';
import { testsOf, told, uiChanges, type Note, type Watch } from './api.ts';

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  const gates = ctx.optional(GatesService);
  const notes = ctx.use(StoreService).collection<Note>('watch-tests.notes');
  const waiting = (sessionId: string) => notes.all().filter(n => n.sessionId === sessionId && !n.deliveredAt).sort((a, b) => a.at - b.at);
  const deliver = (list: Note[], how: Note['how']) => list.forEach(n => notes.put({ ...n, how, deliveredAt: Date.now() }));

  // While the agent works, a note rides back with its next tool result: it reads it before its next step.
  ctx.before(ToolResultHook, result => {
    const list = waiting(result.session.id);
    if (!list.length) return result;
    deliver(list, 'step');
    return { ...result, feedback: [result.feedback, told(list)].filter(Boolean).join('\n\n') };
  });

  // The turn ended before another step: the notes go as a message. A Bot's change may be in its
  // gates now, which send their own messages, so there they wait for the next turn's steps instead.
  ctx.after(TurnHook, session => {
    setTimeout(() => {
      const now = sessions.get(session.id);
      const list = waiting(session.id);
      if (!list.length || now.status === 'working' || now.botId) return;
      try {
        sessions.send(session.id, told(list), true);
        deliver(list, 'message');
      } catch {}
    }, 0);
  });

  const commands = (repoId: string) => Object.fromEntries((gates?.list(repoId) ?? []).map(g => [g.command.trim(), g.name]));

  ctx.route('GET', '/sessions/:id/tests', ({ params }): Watch => {
    const session = sessions.get(params.id!);
    const events = sessions.events(session.id);
    const last = gates?.runs().find(r => r.sessionId === session.id);
    const live = gates?.live(session.id);
    return {
      working: session.status === 'working',
      tests: testsOf(events, commands(session.repoId)),
      ...((live || last) && { gates: { ...(live && { live }), ...(last && { last: { passed: last.passed, revisions: last.revisions, results: last.results, at: last.createdAt } }) } }),
      ui: uiChanges(events),
      notes: notes.all().filter(n => n.sessionId === session.id).sort((a, b) => a.at - b.at),
    };
  });

  // A person's note on what they are watching. Working: it reaches the agent at its next step.
  // Idle: it goes now, as their message.
  ctx.route('POST', '/sessions/:id/tests/notes', ({ params, body }) => {
    const session = sessions.get(params.id!);
    const text = requireString(body, 'text').trim().slice(0, 4000);
    if (!text) throw new HttpError(400, 'Write what the agent should hear');
    const note: Note = { id: randomUUID(), sessionId: session.id, text, at: Date.now(), ...(typeof body.about === 'string' && body.about.trim() && { about: body.about.trim().slice(0, 300) }) };
    if (session.status === 'working') return notes.put(note);
    sessions.send(session.id, told([note]), true);
    return notes.put({ ...note, how: 'message', deliveredAt: Date.now() });
  });
};
export default setup;
