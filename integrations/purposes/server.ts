import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import { BotsService } from '../bots/api.ts';
import { StoreService } from '../store/api.ts';
import { SessionHook, SessionsService } from '../sessions/api.ts';
import { JOBS, NO_MODEL, jobOf, pick, type Choice, type JobId, type RunnerInfo } from './api.ts';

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

  ctx.route('GET', '/purposes', () => {
    const now = ready();
    const set = choices();
    return {
      jobs: JOBS.map(job => ({ ...job, chosen: set[job.id] ?? null, now: pick(job.id, set, now), byDefaultNow: pick(job.id, {}, now) })),
      noModel: NO_MODEL,
      runners: sessions.runners().map(r => ({ id: r.id, label: r.label, unavailable: r.unavailable() ?? null, models: r.models?.() ?? [] })),
    };
  });

  ctx.route('POST', '/purposes/:id', ({ params, body }) => {
    const job = JOBS.find(j => j.id === params.id);
    if (!job) throw new HttpError(404, `No job "${params.id}"`);
    const runnerId = typeof body?.runner === 'string' ? body.runner : '';
    if (!runnerId) {
      rows.delete(job.id);
      return { id: job.id };
    }
    const runner = sessions.runners().find(r => r.id === runnerId);
    if (!runner) throw new HttpError(400, `No agent "${runnerId}"`);
    const model = typeof body?.model === 'string' && body.model ? body.model : undefined;
    if (model && !(runner.models?.() ?? []).some(m => m.id === model)) throw new HttpError(400, `${runner.label} has no model "${model}"`);
    return rows.put({ id: job.id, runner: runner.id, model });
  });
};
export default setup;
