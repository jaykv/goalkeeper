import { FileReply, requireString, HttpError, StreamReply, type ServerSetup } from '@goalkeeper/sdk/server';
import { ReposService } from '../repos/api.ts';
import { StoreService } from '../store/api.ts';
import { createTranslator, sse } from './agui.ts';
import { SessionsService, type SentFile } from './api.ts';
import { keptFile } from './files.ts';
import { createSessions } from './service.ts';

const setup: ServerSetup = ctx => {
  const repos = ctx.use(ReposService);
  const sessions = createSessions(ctx.use(StoreService), repos, ctx.hooks);
  ctx.provide(SessionsService, sessions);
  ctx.onDispose(() => sessions.shutdown());
  ctx.holdReload(() => (sessions.list().some(s => s.status === 'working') ? 'Wait for the running sessions to finish' : undefined));

  ctx.route('GET', '/sessions', () => sessions.list().filter(s => !s.hidden));
  // Put away from the list by a person: nothing is deleted, and it comes back with one press.
  const archived = ctx.use(StoreService).collection<{ id: string; at: number }>('sessions-archived');
  ctx.route('GET', '/sessions-archived', () => archived.all().map(a => a.id));
  ctx.route('POST', '/sessions/:id/archive', ({ params, body }) => {
    const session = sessions.get(params.id!);
    if (body?.on === false) return void archived.delete(session.id);
    if (session.status === 'working') throw new HttpError(409, 'It is still working; stop it first');
    archived.put({ id: session.id, at: Date.now() });
  });
  ctx.route('GET', '/sessions/:id', ({ params }) => ({
    ...sessions.get(params.id!),
    events: sessions.events(params.id!),
    partial: sessions.partial(params.id!),
    live: sessions.live(params.id!),
    queued: sessions.queued(params.id!),
  }));
  // The same session as it happens, in AG-UI events: first what was kept from `from` on and what is under
  // way, then each thing as it comes. Nothing falls between, since all of it is set up in one step.
  ctx.route('GET', '/sessions/:id/stream', ({ params, query }) => {
    const id = sessions.get(params.id!).id;
    const from = Number(query.from ?? 0);
    return new StreamReply((send, end) => {
      const translator = createTranslator({ mark: true });
      const see = (event: Parameters<typeof translator.translate>[0]) => translator.translate(event).forEach(e => send(sse(e)));
      sessions.events(id).slice(from).forEach((event, i) => see({ type: 'kept', index: from + i, event }));
      translator.catchUp(sessions.live(id)).forEach(e => send(sse(e)));
      sessions.opening(id).forEach(see);
      sessions.pauses(id).forEach(({ answer: _, ...pause }) => see({ type: 'pause', pause }));
      see({ type: 'session', session: sessions.get(id) });
      return sessions.watch(id, see, end);
    });
  });
  // A picture in the chat. Only what the record names: not any file an agent put beside it.
  ctx.route('GET', '/sessions/:id/attached', ({ params, query }) => {
    const file = [...sessions.events(params.id!), ...sessions.queued(params.id!)].flatMap(e => ('files' in e ? (e.files ?? []) : [])).find(f => f.path === query.path);
    if (!file) throw new HttpError(404, 'No such file');
    const { path, type } = keptFile(sessions.get(params.id!).workdir, file);
    return new FileReply(path, type);
  });
  const sent = (body: any): SentFile[] => (Array.isArray(body.files) ? body.files : []);
  const textOf = (body: any, name: string) => (sent(body).length && !String(body[name] ?? '').trim() ? 'See what is attached.' : requireString(body, name));
  ctx.route('GET', '/commands', ({ query }) => {
    const session = query.sessionId ? sessions.get(String(query.sessionId)) : undefined;
    const repoId = session?.repoId ?? String(query.repoId ?? '');
    if (!repoId) return [];
    return sessions.commands({ repoId, session }).map(({ name, description, hint, from, expand }) => ({ name, description, hint, from, asTyped: !expand }));
  });
  // Files to name with @ in the box: the session's own copy, or the repository a new session starts in.
  ctx.route('GET', '/mentions', ({ query }) => {
    const all = query.sessionId ? repos.files(sessions.get(String(query.sessionId)).workdir) : query.repoId ? repos.tracked(String(query.repoId)) : [];
    return all.slice(0, 20000);
  });
  ctx.route('GET', '/runners', () => sessions.runners().map(r => ({ id: r.id, label: r.label, unavailable: r.unavailable() ?? null, models: r.models?.() })));
  ctx.route('POST', '/sessions', ({ body }) =>
    sessions.create({
      prompt: textOf(body, 'prompt'),
      files: sent(body),
      repoId: requireString(body, 'repoId'),
      projectId: body.projectId || undefined,
      runner: body.runner || undefined,
      model: body.model || undefined,
      person: true,
      // Only the modes a person can pick; bots and reviews set their own.
      mode: sessions.modes().find(m => m.id === body.mode && m.pickable)?.id,
    }),
  );
  // While it works, a person's message waits for the agent's next step instead of being refused.
  ctx.route('POST', '/sessions/:id/messages', ({ params, body }) => sessions.follow(params.id!, textOf(body, 'text'), sent(body)));
  ctx.route('POST', '/sessions/:id/branch', ({ params, body }) => sessions.branch(params.id!, Number(body.eventIndex)));
  ctx.route('DELETE', '/sessions/:id/queued/:queuedId', ({ params }) => sessions.unqueue(params.id!, params.queuedId!));
  ctx.route('POST', '/sessions/:id/title', ({ params, body }) => sessions.rename(params.id!, requireString(body, 'title')));
  ctx.route('POST', '/sessions/:id/restore', ({ params, body }) => sessions.restore(params.id!, Number(body.eventIndex)));
  ctx.route('POST', '/sessions/:id/stop', ({ params }) => {
    if (sessions.get(params.id!).status !== 'working') throw new HttpError(409, 'The session is not working');
    sessions.stop(params.id!);
  });
};
export default setup;
