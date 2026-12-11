import { randomUUID } from 'node:crypto';
import type { Session } from '@goalkeeper/sdk';
import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import { BotsService } from '../bots/api.ts';
import { strip } from '../evals/api.ts';
import { GatesService } from '../gates/api.ts';
import { InboxService, ResolveHook } from '../needs-you/api.ts';
import { PrinciplesService } from '../principles/api.ts';
import { PurposesService } from '../purposes/api.ts';
import { ReposService } from '../repos/api.ts';
import { SessionsService, TurnHook } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';
import type { Attempt, Replay, ReplayRun, ReplayTask, Setup } from './api.ts';
import { best, card, changes, dropped, scores, sentence } from './score.ts';

const MAX_TASKS = 10;
const MAX_SETUPS = 4;
const MAX_TRIALS = 3;

/** What the person first asked, which is the task to give again. */
const firstAsk = (events: { type: string; text?: string }[]) => events.find(e => e.type === 'user')?.text ?? '';

const setup: ServerSetup = ctx => {
  const store = ctx.use(StoreService);
  const sessions = ctx.use(SessionsService);
  const repos = ctx.use(ReposService);
  const gates = ctx.use(GatesService);
  const inbox = ctx.optional(InboxService);
  const bots = ctx.optional(BotsService);
  const purposes = ctx.optional(PurposesService);
  const principles = ctx.optional(PrinciplesService);
  const replays = store.collection<Replay>('replays');
  /** Which setup each replay session runs under. */
  const under = store.collection<{ id: string; add?: string; drop?: string }>('replay-setups');

  for (const r of replays.all()) {
    if (r.runs.some(run => run.status === 'running')) {
      replays.put({ ...r, runs: r.runs.map(run => (run.status === 'running' ? { ...run, status: 'failed' as const, error: 'Stopped by a restart', finishedAt: Date.now() } : run)) });
    }
  }

  // After principles and taste are given, so a setup can take today's lines back out.
  ctx.before(
    TurnHook,
    turn => {
      const s = under.get(turn.session.id);
      if (!s) return;
      let instructions = turn.instructions;
      for (const line of dropped(s.drop)) instructions = strip(instructions, line);
      return { ...turn, instructions: [instructions, s.add?.trim()].filter(Boolean).join('\n\n') };
    },
    { priority: 50 },
  );

  const get = (id: string) => {
    const found = replays.get(id);
    if (!found) throw new HttpError(404, 'No such replay');
    return found;
  };
  const save = (id: string, run: ReplayRun) => {
    const now = get(id);
    replays.put({ ...now, runs: [run, ...now.runs.filter(r => r.id !== run.id)].slice(0, 10) });
  };
  const where = (r: Replay) => ({ bot: r.botId ? bots?.list().find(b => b.id === r.botId)?.name : undefined, purposes: !!purposes, principles: !!principles });

  async function attempt(r: Replay, task: ReplayTask, n: number): Promise<Attempt> {
    const s = r.setups[n]!;
    const started = Date.now();
    let session: Session;
    try {
      session = sessions.create({ prompt: task.prompt, repoId: r.repoId, projectId: r.projectId, at: task.at, runner: s.runner, model: s.model, chosenBy: 'Replay', title: `Replay ${r.name}: ${s.label}`, shown: task.prompt, hidden: true });
    } catch (error) {
      return { task: task.sessionId, setup: n, sessionId: '', passed: false, note: error instanceof Error ? error.message : String(error) };
    }
    under.put({ id: session.id, add: s.add, drop: s.drop });
    const done = await sessions.settled(session.id);
    const base = { task: task.sessionId, setup: n, sessionId: session.id, tokens: (done.usage?.inputTokens ?? 0) + (done.usage?.outputTokens ?? 0), costUsd: done.usage?.costUsd, ms: Date.now() - started };
    if (done.status === 'failed') return { ...base, passed: false, note: `its turn failed: ${done.activity}` };
    const results = r.check ? [await gates.command('Check', r.check, done.workdir)] : await gates.run(r.repoId, done.workdir);
    const failed = results.filter(x => !x.passed);
    return { ...base, passed: !failed.length, note: failed.length ? `failed ${failed.map(x => x.name).join(', ')}` : undefined };
  }

  /** Asks once per replay whether to roll out a setup that beat what you use now. */
  function ask(r: Replay, run: ReplayRun) {
    if (!inbox || run.best === undefined || run.best === 0) return;
    const change = changes(r.setups[run.best]!, where(r));
    if (!change.length) return;
    const open = r.rollout && !r.rollout.answer && inbox.list().some(d => d.id === r.rollout!.decisionId && d.status === 'open');
    if (open) void inbox.resolve(r.rollout!.decisionId, 'dismiss').catch(() => {});
    const decision = inbox.add(card(r, run, change));
    replays.put({ ...get(r.id), rollout: { decisionId: decision.id, runId: run.id, setup: run.best } });
  }

  function run(id: string): Promise<ReplayRun> {
    const r = get(id);
    if (!r.check && !gates.list(r.repoId).length) throw new HttpError(409, 'Nothing to score it with: give it a check command, or add gates to its repository');
    if (r.runs.some(x => x.status === 'running')) throw new HttpError(409, 'It is already running');
    let current: ReplayRun = { id: randomUUID(), startedAt: Date.now(), attempts: [], scores: scores([], r.setups.length), status: 'running' };
    save(id, current);
    return (async () => {
      try {
        for (const task of r.tasks) {
          for (let i = 0; i < r.trials; i++) {
            // Every setup at once on the same task and commit, so they meet the same moment.
            const round = await Promise.all(r.setups.map((_, n) => attempt(r, task, n)));
            const attempts = [...current.attempts, ...round];
            current = { ...current, attempts, scores: scores(attempts, r.setups.length) };
            save(id, current);
          }
        }
        current = { ...current, status: 'done', best: best(current.scores), finishedAt: Date.now() };
      } catch (error) {
        current = { ...current, status: 'failed', error: error instanceof Error ? error.message : String(error), finishedAt: Date.now() };
      }
      save(id, current);
      if (current.status === 'done') ask(get(id), current);
      return current;
    })();
  }

  // Runs only from a card a person approved: the setup that won becomes how work is done.
  inbox?.registerAction('replay-rollout', ({ replayId, setup: index }) => {
    const r = get(replayId!);
    const s = r.setups[Number(index)];
    if (!s) throw new HttpError(404, 'That setup is gone');
    if (s.runner) {
      const bot = r.botId ? bots?.list().find(b => b.id === r.botId) : undefined;
      if (bot) {
        const { id, memory, createdAt, briefAt, leadSessionId, lastWakeAt, trial, ...brief } = bot;
        bots!.update(id, { ...brief, runner: s.runner, model: s.model });
      } else purposes?.choose('code', s.runner, s.model);
    }
    if (principles) {
      if (s.add?.trim()) principles.add(s.add.trim(), r.projectId);
      const lines = dropped(s.drop).map(l => l.toLowerCase());
      for (const p of principles.list(r.projectId)) if (p.kind === 'principle' && lines.some(l => p.text.toLowerCase().includes(l))) principles.remove(p.id);
    }
  });
  ctx.after(ResolveHook, decision => {
    const r = replays.all().find(x => x.rollout?.decisionId === decision.id);
    if (r) replays.put({ ...r, rollout: { ...r.rollout!, answer: decision.resolution === 'approve' ? 'rolled out' : 'kept' } });
  });

  // Finished work you could replay: what was asked, and the commit it started from.
  ctx.route('GET', '/replays/tasks', ({ query }) =>
    sessions
      .list()
      .filter(s => !s.hidden && s.status === 'complete' && s.mode === 'normal' && (!query.repoId || s.repoId === query.repoId) && (!query.botId || s.botId === query.botId))
      .slice(0, 30)
      .map(s => ({ sessionId: s.id, title: s.title, at: s.baseSha, repoId: s.repoId, botId: s.botId, createdAt: s.createdAt, hasChanges: !!s.hasChanges })),
  );

  ctx.route('GET', '/replays', () =>
    replays
      .all()
      .sort((a, b) => b.createdAt - a.createdAt)
      .map(r => ({ ...r, summary: r.runs[0]?.status === 'done' ? sentence(r, r.runs[0]) : undefined, rollsOut: r.setups.map(s => changes(s, where(r))) })),
  );

  ctx.route('POST', '/replays', ({ body }) => {
    const ids: string[] = Array.isArray(body.tasks) ? body.tasks.map(String) : [];
    if (!ids.length) throw new HttpError(400, 'Pick at least one finished session to replay');
    if (ids.length > MAX_TASKS) throw new HttpError(400, `At most ${MAX_TASKS} tasks: each runs once per setup`);
    const picked = ids.map(id => sessions.get(id));
    const repoId = picked[0]!.repoId;
    if (picked.some(s => s.repoId !== repoId)) throw new HttpError(400, 'Replay work from one repository at a time');
    repos.get(repoId);
    const tasks: ReplayTask[] = picked.map(s => ({ sessionId: s.id, title: s.title, prompt: firstAsk(sessions.events(s.id)) || s.title, at: s.baseSha }));
    const given: Setup[] = Array.isArray(body.setups) ? body.setups : [];
    const setups = given.map((s, i): Setup => ({
      label: String(s.label ?? '').trim() || (i === 0 ? 'As now' : `Setup ${String.fromCharCode(65 + i)}`),
      runner: s.runner ? String(s.runner) : undefined,
      model: s.model ? String(s.model) : undefined,
      add: String(s.add ?? '').trim() || undefined,
      drop: String(s.drop ?? '').trim() || undefined,
    }));
    if (setups.length < 2) throw new HttpError(400, 'Compare at least two setups: what you use now, and what you might switch to');
    if (setups.length > MAX_SETUPS) throw new HttpError(400, `At most ${MAX_SETUPS} setups`);
    const runners = sessions.runners();
    for (const s of setups) if (s.runner && !runners.some(x => x.id === s.runner)) throw new HttpError(400, `No agent "${s.runner}"`);
    const botId = body.botId ? String(body.botId) : undefined;
    if (botId && !bots?.list().some(b => b.id === botId)) throw new HttpError(400, 'No such Bot');
    return replays.put({
      id: randomUUID(),
      name: String(body.name ?? '').trim() || `${setups[1]!.label} against ${setups[0]!.label}`,
      repoId,
      projectId: picked[0]!.projectId,
      botId,
      tasks,
      setups,
      trials: Math.min(MAX_TRIALS, Math.max(1, Number(body.trials) || 1)),
      check: String(body.check ?? '').trim() || undefined,
      createdAt: Date.now(),
      runs: [],
    });
  });
  ctx.route('DELETE', '/replays/:id', ({ params }) => {
    get(params.id!);
    replays.delete(params.id!);
  });
  // Answers at once; the run fills in as its sessions finish.
  ctx.route('POST', '/replays/:id/run', ({ params }) => {
    const r = get(params.id!);
    void run(r.id).catch(error => console.error('Replay failed:', error));
    return get(r.id).runs[0];
  });
};
export default setup;
