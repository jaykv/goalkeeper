import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import { BotsService } from '../bots/api.ts';
import { StoreService } from '../store/api.ts';
import { SessionHook, SessionsService } from '../sessions/api.ts';
import { JOBS, NO_MODEL, PurposesService, jobOf, pick, type Choice, type JobId, type Lately, type RunnerInfo } from './api.ts';

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  const rows = ctx.use(StoreService).collection<Choice>('purposes');

  const ready = (): RunnerInfo[] => sessions.runners().filter(r => !r.unavailable()).map(r => ({ id: r.id, label: r.label, models: r.models?.() ?? [] }));
  const choices = () => Object.fromEntries(rows.all().map(c => [c.id, c])) as Partial<Record<JobId, Choice>>;

  ctx.before(SessionHook, input => {
    const purpose = jobOf(input.purpose, input.mode);
    // Someone named the agent (a person, a Bot, a workflow step): theirs wins.
    if (input.runner || input.model) return { ...input, purpose };
    let writer: string | undefined;
    if (purpose === 'review' && input.parentId) {
      try {
        const parent = sessions.get(input.parentId);
        writer = parent.runner;
        // A Bot that names its own reviewer has it, whatever the table says.
        const reviewer = parent.botId ? ctx.optional(BotsService)?.list().find(b => b.id === parent.botId)?.reviewer : undefined;
        const theirs = reviewer && ready().find(r => r.id === reviewer.runner);
        if (theirs) return { ...input, purpose, runner: theirs.id, model: theirs.models.some(m => m.id === reviewer!.model) ? reviewer!.model : undefined, chosenBy: 'Bot' };
      } catch {}
    }
    const chosen = pick(purpose, choices(), ready(), writer);
    if (!chosen.runner) return { ...input, purpose };
    return { ...input, purpose, runner: chosen.runner, model: chosen.model, chosenBy: 'Who does what' };
  });

  // What each job actually ran on this past week, and what it cost: what a person decides from.
  const lately = () => {
    const since = Date.now() - 7 * 86_400_000;
    const out: Partial<Record<JobId, Lately>> = {};
    for (const s of sessions.list()) {
      if (s.createdAt < since) continue;
      const job = (out[jobOf(s.purpose, s.mode)] ??= { sessions: 0, costUsd: 0, on: [] });
      job.sessions++;
      job.costUsd += s.usage?.costUsd ?? 0;
      const label = [sessions.runners().find(r => r.id === s.runner)?.label ?? s.runner, s.model].filter(Boolean).join(' · ');
      const row = job.on.find(o => o.label === label);
      if (row) row.sessions++;
      else job.on.push({ label, sessions: 1 });
    }
    for (const job of Object.values(out)) job!.on.sort((a, b) => b.sessions - a.sessions);
    return out;
  };

  ctx.route('GET', '/purposes', () => {
    const now = ready();
    const set = choices();
    const week = lately();
    return {
      jobs: JOBS.map(job => ({ ...job, chosen: set[job.id] ?? null, now: pick(job.id, set, now), byDefaultNow: pick(job.id, {}, now), lately: week[job.id] ?? null })),
      noModel: NO_MODEL,
      runners: sessions.runners().map(r => ({ id: r.id, label: r.label, unavailable: r.unavailable() ?? null, models: r.models?.() ?? [] })),
    };
  });

  const choose = (job: JobId, runnerId: string, model?: string) => {
    const runner = sessions.runners().find(r => r.id === runnerId);
    if (!runner) throw new HttpError(400, `No agent "${runnerId}"`);
    if (model && !(runner.models?.() ?? []).some(m => m.id === model)) throw new HttpError(400, `${runner.label} has no model "${model}"`);
    return rows.put({ id: job, runner: runner.id, model });
  };
  ctx.provide(PurposesService, { choose });

  ctx.route('POST', '/purposes/:id', ({ params, body }) => {
    const job = JOBS.find(j => j.id === params.id);
    if (!job) throw new HttpError(404, `No job "${params.id}"`);
    const runnerId = typeof body?.runner === 'string' ? body.runner : '';
    if (!runnerId) {
      rows.delete(job.id);
      return { id: job.id };
    }
    return choose(job.id, runnerId, typeof body?.model === 'string' && body.model ? body.model : undefined);
  });
};
export default setup;
