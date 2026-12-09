import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import { JOBS, jobOf } from '../purposes/api.ts';
import { git, ReposService } from '../repos/api.ts';
import { SessionsService, TurnHook } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';
import { lastTurn, parseNumstat, totals, type AgentRun, type LiveRun } from './api.ts';

const KEEP = 500;
const DIFF_LIMIT = 400_000;

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  const repos = ctx.use(ReposService);
  const runs = ctx.use(StoreService).collection<AgentRun>('agent-runs');

  const headOf = (workdir: string) => {
    try {
      return repos.head(workdir);
    } catch {
      return undefined;
    }
  };

  // A turn ended, however it ended: keep what it was, what it cost and which lines it touched.
  ctx.after(TurnHook, session => {
    if (session.hidden) return;
    const turn = lastTurn(sessions.events(session.id));
    if (!turn) return;
    const to = headOf(session.workdir);
    const from = turn.user.checkpoint;
    let files: AgentRun['files'] = [];
    if (from && to && from !== to) {
      try {
        files = parseNumstat(git(session.workdir, 'diff', '--numstat', from, to));
      } catch {}
    }
    const stopped = session.status === 'failed' && turn.error === 'Stopped';
    const done = session.status === 'complete';
    runs.put({
      id: `${session.id}:${turn.turn}`,
      sessionId: session.id,
      turn: turn.turn,
      title: session.title,
      repoId: session.repoId,
      runner: session.runner,
      model: session.model,
      purpose: jobOf(session.purpose, session.mode),
      chosenBy: session.chosenBy,
      botId: session.botId,
      prompt: turn.user.text.slice(0, 2000),
      person: !!turn.user.person,
      startedAt: turn.user.at,
      endedAt: Date.now(),
      status: done ? 'complete' : stopped ? 'stopped' : 'failed',
      error: done || stopped ? undefined : turn.error?.slice(0, 500),
      // A failed turn leaves the previous turn's usage on the session, so only a finished turn has a cost.
      costUsd: done ? session.usage?.costUsd : undefined,
      tokens: done && session.usage ? (session.usage.inputTokens ?? 0) + (session.usage.outputTokens ?? 0) || undefined : undefined,
      from,
      to,
      files: files.slice(0, 300),
      said: turn.said?.slice(-600),
    });
    const all = runs.all();
    if (all.length > KEEP) for (const old of all.sort((a, b) => a.endedAt - b.endedAt).slice(0, all.length - KEEP)) runs.delete(old.id);
  });

  const live = (): LiveRun[] =>
    sessions
      .list()
      .filter(s => s.status === 'working' && !s.hidden)
      .flatMap(s => {
        const turn = lastTurn(sessions.events(s.id));
        if (!turn) return [];
        return [
          {
            id: `${s.id}:${turn.turn}`,
            sessionId: s.id,
            title: s.title,
            runner: s.runner,
            model: s.model,
            purpose: jobOf(s.purpose, s.mode),
            prompt: turn.user.text.slice(0, 2000),
            startedAt: turn.user.at,
            activity: s.activity,
            writing: sessions.partial(s.id).slice(-800),
            steps: turn.steps.slice(-12),
          },
        ];
      });

  ctx.route('GET', '/agent-runs', () => {
    const done = runs.all().sort((a, b) => b.endedAt - a.endedAt);
    const labels = Object.fromEntries(sessions.runners().map(r => [r.id, r.label]));
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    return { live: live(), done: done.slice(0, 300), labels, jobs: Object.fromEntries(JOBS.map(j => [j.id, j.label])), today: totals(done, midnight.getTime()) };
  });

  // Exactly what one turn changed, not the whole branch.
  ctx.route('GET', '/agent-runs/:id/diff', ({ params }) => {
    const run = runs.get(params.id!);
    if (!run) throw new HttpError(404, 'No such run');
    if (!run.from || !run.to || run.from === run.to) return { diff: '' };
    const workdir = sessions.get(run.sessionId).workdir;
    try {
      const diff = git(workdir, 'diff', run.from, run.to);
      return { diff: diff.length > DIFF_LIMIT ? `${diff.slice(0, DIFF_LIMIT)}\n… cut short` : diff };
    } catch {
      throw new HttpError(410, 'This turn’s commits are gone from its copy');
    }
  });

  // The same words again, in the same session: for a turn a person started that failed or was stopped.
  ctx.route('POST', '/agent-runs/:id/retry', ({ params }) => {
    const run = runs.get(params.id!);
    if (!run) throw new HttpError(404, 'No such run');
    if (!run.person) throw new HttpError(409, 'Only a message a person typed can be sent again');
    if (run.status === 'complete') throw new HttpError(409, 'It finished; send a new message instead');
    return sessions.send(run.sessionId, run.prompt, true);
  });
};
export default setup;
