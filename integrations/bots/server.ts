import { HttpError, requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { ChecksService } from '../checks/api.ts';
import { InboxService, ResolveHook } from '../needs-you/api.ts';
import { ProjectsService } from '../projects/api.ts';
import { ReposService } from '../repos/api.ts';
import { lastReply, SessionsService, TurnHook } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';
import { LEAD_INSTRUCTIONS } from './plan.ts';
import { BotsService, type NewBot } from './api.ts';
import { createBots } from './service.ts';
import { designer } from './design-server.ts';
import { createCheckup } from './checkup.ts';
import { botPages } from './pages-server.ts';
import { shareable } from '../universes/api.ts';

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  const repos = ctx.use(ReposService);
  const bots = createBots({
    hooks: ctx.hooks,
    store: ctx.use(StoreService),
    repos,
    sessions,
    inbox: ctx.use(InboxService),
    checks: ctx.use(ChecksService),
    projects: ctx.optional(ProjectsService),
  });
  ctx.provide(BotsService, bots);
  ctx.after(TurnHook, bots.turnEnded);
  ctx.after(ResolveHook, bots.resolved);
  sessions.addContext(session => (session.mode === 'lead' ? LEAD_INSTRUCTIONS : ''), 'Bot lead');
  const checkup = createCheckup({ store: ctx.use(StoreService), inbox: ctx.use(InboxService), bots, sessions });
  ctx.after(ResolveHook, checkup.resolved);
  // The checkup looks once an hour; each Bot is checked at most once a week.
  let ticks = 0;
  const timer = setInterval(() => {
    bots.tick();
    if (ticks++ % 60 === 0) checkup.run();
  }, 60_000);
  ctx.onDispose(() => clearInterval(timer));

  designer(ctx, { sessions, repos, bots });
  botPages(ctx, { sessions, bots });
  ctx.route('POST', '/bots/checkup', () => checkup.run(Date.now(), true));
  ctx.route('GET', '/bots', () => bots.list());
  /** What a person wrote, checked: the same rules for a new Bot and for a changed brief. */
  const brief = (body: any): NewBot => {
    const interval = Number(body.intervalMinutes ?? 0);
    if (!Number.isFinite(interval) || interval < 0 || (interval > 0 && interval < 5)) {
      throw new HttpError(400, 'Wake every 5 minutes or more, or 0 for only when asked');
    }
    const command = String(body.metricCommand ?? '').trim();
    const repoId = repos.get(requireString(body, 'repoId')).id;
    const projects = ctx.optional(ProjectsService);
    const projectId = projects ? body.projectId || undefined : undefined;
    if (projectId && !projects!.get(projectId).repoIds.includes(repoId)) throw new HttpError(400, 'That repository is not part of this project');
    return {
      name: requireString(body, 'name'),
      repoId,
      projectId,
      runner: requireString(body, 'runner'),
      model: typeof body.model === 'string' && body.model.trim() ? body.model.trim() : undefined,
      reviewer:
        typeof body.reviewerRunner === 'string' && body.reviewerRunner
          ? { runner: body.reviewerRunner, model: typeof body.reviewerModel === 'string' && body.reviewerModel ? body.reviewerModel : undefined }
          : undefined,
      goal: requireString(body, 'goal'),
      process: typeof body.process === 'string' && body.process.trim() ? body.process.trim() : undefined,
      processMode: body.processMode === 'exact' ? 'exact' : undefined,
      measure: requireString(body, 'measure'),
      metric: command ? { command, direction: body.metricDirection === 'down' ? 'down' : 'up' } : undefined,
      may: String(body.may ?? ''),
      askFirst: String(body.askFirst ?? ''),
      never: typeof body.never === 'string' && body.never.trim() ? body.never.trim() : undefined,
      intervalMinutes: interval,
      investigators: Math.min(3, Math.max(0, Math.trunc(Number(body.investigators) || 0))),
      // A new Bot earns its schedule: checked run by run until you let it go on its own.
      supervised: body.supervised !== false,
    };
  };
  const create = (body: any) => bots.create(brief(body));
  ctx.route('POST', '/bots', ({ body }) => {
    const bot = create(body);
    if (body.sayBack === true) bots.sayBack(bot.id);
    return bot;
  });
  ctx.route('POST', '/bots/:id/brief', ({ params, body }) => {
    const was = bots.get(params.id!);
    return bots.update(was.id, brief({ ...body, supervised: body.supervised ?? was.supervised !== false }));
  });
  ctx.route('POST', '/bots/:id/supervise', ({ params, body }) => bots.supervise(params.id!, body.on !== false));
  ctx.route('POST', '/bots/:id/pause', ({ params, body }) => bots.pause(params.id!, body.on !== false));
  ctx.route('POST', '/bots/:id/say-back', ({ params }) => bots.sayBack(params.id!));
  shareable(ctx, {
    collection: 'bots',
    get: id => {
      const bot = bots.list().find(b => b.id === id);
      if (!bot) throw new HttpError(404, 'No such Bot');
      return bot;
    },
    add: (bot, { repoId, projectId, runner }) =>
      create({
        ...bot,
        repoId,
        projectId,
        runner: runner || bot.runner,
        model: !runner || runner === bot.runner ? bot.model : undefined,
        // Another setup's agents may not be here: its own Who does what decides.
        reviewerRunner: undefined,
        metricCommand: bot.metric?.command,
        metricDirection: bot.metric?.direction,
      }),
  });
  ctx.route('DELETE', '/bots/:id', ({ params }) => bots.remove(params.id!));
  ctx.route('POST', '/bots/:id/wake', ({ params, body }) => bots.wake(params.id!, String(body.note ?? '').trim() || undefined));
  // The two lanes meet here: a plan worked out with a person in a session goes to a Bot to carry out.
  ctx.route('POST', '/bots/:id/hand-off', ({ params, body }) => {
    const from = sessions.get(requireString(body, 'sessionId'));
    const plan = lastReply(sessions.events(from.id)).trim();
    if (!plan) throw new HttpError(409, 'That session has no reply to hand off yet');
    return bots.wake(
      params.id!,
      `A person worked this out with an agent in "${from.title}" and handed it to you. Carry it out: split it into tasks, and ask at any choice it leaves open.\n\n${plan.slice(0, 12_000)}`,
    );
  });
};
export default setup;
