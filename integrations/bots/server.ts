import { HttpError, requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { ChecksService } from '../checks/api.ts';
import { InboxService, ResolveHook } from '../needs-you/api.ts';
import { ProjectsService } from '../projects/api.ts';
import { ReposService } from '../repos/api.ts';
import { SessionsService, TurnHook } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';
import { LEAD_INSTRUCTIONS } from './plan.ts';
import { BotsService } from './api.ts';
import { createBots } from './service.ts';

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
  const timer = setInterval(() => bots.tick(), 60_000);
  ctx.onDispose(() => clearInterval(timer));

  ctx.route('GET', '/bots', () => bots.list());
  ctx.route('POST', '/bots', ({ body }) => {
    const interval = Number(body.intervalMinutes ?? 0);
    if (!Number.isFinite(interval) || interval < 0 || (interval > 0 && interval < 5)) {
      throw new HttpError(400, 'Wake every 5 minutes or more, or 0 for only when asked');
    }
    const command = String(body.metricCommand ?? '').trim();
    const repoId = repos.get(requireString(body, 'repoId')).id;
    const projects = ctx.optional(ProjectsService);
    const projectId = projects ? body.projectId || undefined : undefined;
    if (projectId && !projects!.get(projectId).repoIds.includes(repoId)) throw new HttpError(400, 'That repository is not part of this project');
    return bots.create({
      name: requireString(body, 'name'),
      repoId,
      projectId,
      runner: requireString(body, 'runner'),
      goal: requireString(body, 'goal'),
      measure: requireString(body, 'measure'),
      metric: command ? { command, direction: body.metricDirection === 'down' ? 'down' : 'up' } : undefined,
      may: String(body.may ?? ''),
      askFirst: String(body.askFirst ?? ''),
      intervalMinutes: interval,
      investigators: Math.min(3, Math.max(0, Math.trunc(Number(body.investigators) || 0))),
    });
  });
  ctx.route('DELETE', '/bots/:id', ({ params }) => bots.remove(params.id!));
  ctx.route('POST', '/bots/:id/wake', ({ params, body }) => bots.wake(params.id!, String(body.note ?? '').trim() || undefined));
};
export default setup;
