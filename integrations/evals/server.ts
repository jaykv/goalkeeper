import { randomUUID } from 'node:crypto';
import { HttpError, requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { GatesService } from '../gates/api.ts';
import { ReposService } from '../repos/api.ts';
import { SessionsService, TurnHook } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';
import { EvalsService, type Arm, type Eval, type EvalRun, type Trial } from './api.ts';
import { sentence, strip, tally, verdict } from './score.ts';

const MAX_TRIALS = 5;
const MAX_CASES = 10;

const setup: ServerSetup = ctx => {
  const store = ctx.use(StoreService);
  const sessions = ctx.use(SessionsService);
  const repos = ctx.use(ReposService);
  const gates = ctx.use(GatesService);
  const evals = store.collection<Eval>('evals');
  /** Which arm each eval session is in, and what it is with or without. */
  const arms = store.collection<{ id: string; arm: Arm; subject: string }>('eval-arms');

  // A run cut off by a restart will never finish: say so instead of showing it running forever.
  for (const e of evals.all()) {
    if (e.runs.some(r => r.verdict === 'running')) {
      evals.put({ ...e, runs: e.runs.map(r => (r.verdict === 'running' ? { ...r, verdict: 'failed' as const, error: 'Stopped by a restart', finishedAt: Date.now() } : r)) });
    }
  }

  // After the principles and taste are given, so "without" can take the subject back out of them.
  ctx.before(
    TurnHook,
    turn => {
      const arm = arms.get(turn.session.id);
      if (!arm) return;
      const without = strip(turn.instructions, arm.subject);
      return { ...turn, instructions: arm.arm === 'with' ? [without, arm.subject].filter(Boolean).join('\n\n') : without };
    },
    { priority: 50 },
  );

  const get = (id: string) => {
    const found = evals.get(id);
    if (!found) throw new HttpError(404, 'No such eval');
    return found;
  };
  const save = (id: string, run: EvalRun) => {
    const now = get(id);
    evals.put({ ...now, runs: [run, ...now.runs.filter(r => r.id !== run.id)].slice(0, 20) });
  };

  async function trial(e: Eval, task: string, arm: Arm): Promise<Trial> {
    const session = sessions.create({
      prompt: task,
      repoId: e.repoId,
      runner: e.runner,
      model: e.model,
      title: `Eval ${e.name}: ${arm} it`,
      shown: task,
      hidden: true,
    });
    arms.put({ id: session.id, arm, subject: e.subject });
    const done = await sessions.settled(session.id);
    const tokens = (done.usage?.inputTokens ?? 0) + (done.usage?.outputTokens ?? 0);
    if (done.status === 'failed') return { case: task, arm, sessionId: session.id, passed: false, tokens, note: `its turn failed: ${done.activity}` };
    const results = e.check ? [await gates.command('Check', e.check, done.workdir)] : await gates.run(e.repoId, done.workdir);
    const failed = results.filter(r => !r.passed);
    return { case: task, arm, sessionId: session.id, passed: !failed.length, tokens, note: failed.length ? `failed ${failed.map(r => r.name).join(', ')}` : undefined };
  }

  async function run(id: string): Promise<EvalRun> {
    const e = get(id);
    if (!e.check && !gates.list(e.repoId).length) throw new HttpError(409, 'Nothing to score it with: give it a check command, or add gates to its repository');
    if (e.runs.some(r => r.verdict === 'running')) throw new HttpError(409, 'It is already running');
    let current: EvalRun = { id: randomUUID(), startedAt: Date.now(), trials: [], with: tally([]), without: tally([]), verdict: 'running' };
    save(id, current);
    const finished = (async () => {
      try {
        for (const task of e.cases) {
          for (let i = 0; i < e.trials; i++) {
            // Side by side, so both arms meet the same moment of the codebase and the same model.
            const pair = await Promise.all((['with', 'without'] as const).map(arm => trial(e, task, arm)));
            const trials = [...current.trials, ...pair];
            current = { ...current, trials, with: tally(trials.filter(t => t.arm === 'with')), without: tally(trials.filter(t => t.arm === 'without')) };
            save(id, current);
          }
        }
        current = { ...current, verdict: verdict(current.with, current.without), finishedAt: Date.now() };
      } catch (error) {
        current = { ...current, verdict: 'failed', error: error instanceof Error ? error.message : String(error), finishedAt: Date.now() };
      }
      save(id, current);
      return current;
    })();
    return finished;
  }

  ctx.provide(EvalsService, { list: () => evals.all(), run });

  ctx.route('GET', '/evals', () =>
    evals
      .all()
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(e => ({ ...e, summary: e.runs[0] && e.runs[0].verdict !== 'running' && e.runs[0].verdict !== 'failed' ? sentence(e.runs[0].with, e.runs[0].without, e.runs[0].verdict) : undefined })),
  );
  ctx.route('POST', '/evals', ({ body }) => {
    const repoId = requireString(body, 'repoId');
    repos.get(repoId);
    const subject = requireString(body, 'subject').trim();
    const cases = String(body.cases ?? '')
      .split('\n')
      .map(c => c.trim())
      .filter(Boolean);
    if (!cases.length) throw new HttpError(400, 'Give it at least one task, one per line');
    if (cases.length > MAX_CASES) throw new HttpError(400, `At most ${MAX_CASES} tasks: each runs at least twice`);
    const trials = Math.min(MAX_TRIALS, Math.max(1, Number(body.trials) || 1));
    return evals.put({
      id: randomUUID(),
      name: String(body.name ?? '').trim() || subject.slice(0, 60),
      repoId,
      subject,
      cases,
      check: String(body.check ?? '').trim() || undefined,
      trials,
      runner: body.runner ? String(body.runner) : undefined,
      model: body.model ? String(body.model) : undefined,
      createdAt: Date.now(),
      runs: [],
    });
  });
  ctx.route('DELETE', '/evals/:id', ({ params }) => {
    get(params.id!);
    evals.delete(params.id!);
  });
  // Answers at once; the run fills in as its sessions finish.
  ctx.route('POST', '/evals/:id/run', ({ params }) => {
    const e = get(params.id!);
    if (!e.check && !gates.list(e.repoId).length) throw new HttpError(409, 'Nothing to score it with: give it a check command, or add gates to its repository');
    if (e.runs.some(r => r.verdict === 'running')) throw new HttpError(409, 'It is already running');
    void run(e.id).catch(error => console.error('Eval run failed:', error));
    return get(e.id).runs[0];
  });
};
export default setup;
