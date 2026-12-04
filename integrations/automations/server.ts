import { randomUUID } from 'node:crypto';
import { HttpError, requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { SessionsService } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';

export interface Automation {
  id: string;
  name: string;
  prompt: string;
  repoId: string;
  everyMinutes: number;
  lastRunAt: number;
  lastError?: string;
}

export const isDue = (a: Automation, now: number) => now - a.lastRunAt >= a.everyMinutes * 60_000;

const setup: ServerSetup = ctx => {
  const automations = ctx.use(StoreService).collection<Automation>('automations');
  const sessions = ctx.use(SessionsService);
  const run = (a: Automation) => {
    try {
      const session = sessions.create({ prompt: a.prompt, repoId: a.repoId, title: a.name });
      automations.put({ ...a, lastRunAt: Date.now(), lastError: undefined });
      return session;
    } catch (error) {
      automations.put({ ...a, lastRunAt: Date.now(), lastError: error instanceof Error ? error.message : String(error) });
      throw error;
    }
  };
  const timer = setInterval(() => {
    for (const automation of automations.all().filter(a => isDue(a, Date.now()))) {
      try {
        run(automation);
      } catch (error) {
        console.error(`Automation "${automation.name}" failed:`, error);
      }
    }
  }, 60_000);
  ctx.onDispose(() => clearInterval(timer));

  ctx.route('GET', '/automations', () => automations.all());
  ctx.route('POST', '/automations', ({ body }) => {
    const everyMinutes = Number(body.everyMinutes);
    if (!(everyMinutes >= 5)) throw new HttpError(400, 'Run every 5 minutes or more');
    return automations.put({
      id: randomUUID(),
      name: requireString(body, 'name'),
      prompt: requireString(body, 'prompt'),
      repoId: requireString(body, 'repoId'),
      everyMinutes,
      lastRunAt: Date.now(),
    });
  });
  ctx.route('POST', '/automations/:id/run', ({ params }) => {
    const automation = automations.get(params.id!);
    if (!automation) throw new HttpError(404, 'No such automation');
    return run(automation);
  });
  ctx.route('DELETE', '/automations/:id', ({ params }) => automations.delete(params.id!));
};
export default setup;
