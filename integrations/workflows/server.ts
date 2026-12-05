import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Decision, Session } from '@goalkeeper/sdk';
import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import { ArtifactsService } from '../artifacts/api.ts';
import { BoardPostHook, BoardService } from '../board/api.ts';
import { ChecksService } from '../checks/api.ts';
import { ChainHook } from '../fallbacks/api.ts';
import { InboxService, ResolveHook } from '../needs-you/api.ts';
import { ProjectsService } from '../projects/api.ts';
import { hiddenFrom } from '../repos/sandbox.ts';
import { MergeHook, ReposService } from '../repos/api.ts';
import { SessionsService, TurnHook } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';
import { EVENTS, WorkflowsService, type Workflow, type WorkflowEvent } from './api.ts';
import { runCommand } from './command.ts';
import { checkWorkflow, TEMPLATES } from './define.ts';
import { createWorkflows } from './engine.ts';
import { needsInput } from './input.ts';

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  const repos = ctx.use(ReposService);
  const inbox = ctx.use(InboxService);
  const checks = ctx.use(ChecksService);
  const hidden = hiddenFrom(ctx.privatePaths);
  const workflows = createWorkflows({
    store: ctx.use(StoreService),
    hooks: ctx.hooks,
    repos,
    sessions,
    inbox,
    runCommand: (command, workdir) => runCommand(command, workdir, hidden),
    measure: (command, workdir) => checks.baseline(command, workdir),
    artifacts: () => ctx.optional(ArtifactsService),
    board: () => ctx.optional(BoardService),
  });
  ctx.provide(WorkflowsService, workflows);
  ctx.onDispose(workflows.recover());

  // Approving merges through the same path as a Bot's change, so principles' Protect rules apply.
  for (const type of ['merge', 'push']) inbox.registerAction(type, ({ repoId, workdir, branch }) => repos.merge(repoId!, workdir!, branch!));
  ctx.after(ResolveHook, (decision: Decision) => workflows.resolved(decision));
  // A step may name its own fallback chain; with fallbacks off, nothing asks.
  ctx.before(ChainHook, ({ session, chain }) => {
    const step = workflows.stepFor(session.id);
    return step?.fallback ? { session, chain: step.fallback } : { session, chain };
  });

  const valid = (body: unknown) => {
    try {
      const draft = checkWorkflow(body);
      repos.get(draft.repoId);
      const projects = ctx.optional(ProjectsService);
      if (draft.projectId && projects && !projects.get(draft.projectId).repoIds.includes(draft.repoId)) throw new Error('That repository is not part of this project');
      if (draft.runner && !sessions.runners().some(r => r.id === draft.runner)) throw new Error(`No agent "${draft.runner}"`);
      return draft;
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(400, (error as Error).message);
    }
  };
  /** A webhook trigger needs a secret; it is shown in full only to the person, on the page. */
  const withSecret = (wf: Workflow): Workflow =>
    wf.trigger.kind === 'event' && wf.trigger.event === 'webhook' && !wf.secret ? { ...wf, secret: randomBytes(24).toString('base64url') } : wf;

  // Schedules.
  const timer = setInterval(() => {
    const now = Date.now();
    for (const wf of workflows.list()) {
      if (!wf.enabled || wf.trigger.kind !== 'schedule') continue;
      if (now - (wf.lastRunAt ?? wf.createdAt) < wf.trigger.everyMinutes * 60_000) continue;
      try {
        workflows.start(wf.id, `Every ${every(wf.trigger.everyMinutes)}`);
      } catch (error) {
        workflows.save({ ...wf, lastRunAt: now });
        console.error(`Workflow "${wf.name}" did not start:`, (error as Error).message);
      }
    }
  }, 60_000);
  ctx.onDispose(() => clearInterval(timer));

  // Events. Nothing a workflow's own sessions do starts another run, so they cannot chase each other.
  function fire(event: WorkflowEvent, input: string, projectId?: string, subject?: string) {
    for (const wf of workflows.list()) {
      if (!wf.enabled || wf.trigger.kind !== 'event' || wf.trigger.event !== event) continue;
      if (wf.projectId && projectId && wf.projectId !== projectId) continue;
      if (wf.trigger.match && !input.toLowerCase().includes(wf.trigger.match.toLowerCase())) continue;
      try {
        workflows.start(wf.id, EVENTS[event], input, subject);
      } catch (error) {
        console.error(`Workflow "${wf.name}" did not start:`, (error as Error).message);
      }
    }
  }
  const describe = (s: Session) => `Session "${s.title}" (${s.id}) ${s.status === 'failed' ? 'failed' : 'finished'}: ${s.activity}`;
  ctx.after(TurnHook, (s: Session) => {
    if (s.hidden || workflows.owns(s.id)) return;
    if (s.status === 'failed') fire('session.failed', describe(s), s.projectId, `"${s.title}" failed`);
    else if (s.status === 'complete') fire('session.finished', describe(s), s.projectId, `"${s.title}" finished`);
  });
  ctx.after(MergeHook, ({ repoId, workdir, branch }) => {
    const session = sessions.list().find(s => s.workdir === workdir);
    if (workflows.owns(session?.id)) return;
    fire('change.merged', `${branch} reached ${repos.get(repoId).name}${session ? ` from "${session.title}"` : ''}`, session?.projectId);
  });
  ctx.after(ResolveHook, (decision: Decision) => {
    if (workflows.owns(decision.sessionId) || decision.evidence.some(e => e.label === 'Workflow')) return;
    fire('decision.answered', `"${decision.title}" was answered: ${decision.resolution}`);
  });
  ctx.after(BoardPostHook, message => {
    if (message.author.kind !== 'person') return;
    fire('board.post', `#${message.channel}: ${message.text}`, message.projectId);
  });
  ctx.inbound('workflows', ({ method, headers, raw }) => {
    if (method !== 'POST') return { status: 405, body: { error: 'POST only' } };
    const given = Buffer.from((headers.authorization ?? '').replace(/^Bearer\s+/i, ''));
    const wf = workflows.list().find(w => {
      if (!w.secret || w.trigger.kind !== 'event' || w.trigger.event !== 'webhook') return false;
      const secret = Buffer.from(w.secret);
      return secret.length === given.length && timingSafeEqual(secret, given);
    });
    if (!wf) return { status: 401, body: { error: 'Unknown token' } };
    if (!wf.enabled) return { status: 409, body: { error: 'This workflow is switched off' } };
    if (wf.trigger.kind === 'event' && wf.trigger.match && !raw.toLowerCase().includes(wf.trigger.match.toLowerCase())) return { status: 202, body: { started: false } };
    try {
      const run = workflows.start(wf.id, EVENTS.webhook, raw.slice(0, 20_000));
      return { status: 202, body: { started: true, run: run.id } };
    } catch (error) {
      return { status: 409, body: { error: (error as Error).message } };
    }
  });

  const shown = (wf: Workflow) => ({ ...wf, secret: wf.secret ? true : undefined });
  ctx.route('GET', '/workflows', () => {
    const runs = workflows.runs();
    return workflows.list().map(wf => ({ ...shown(wf), recent: runs.filter(r => r.workflowId === wf.id).slice(0, 12).map(({ id, status, startedAt, endedAt, cause }) => ({ id, status, startedAt, endedAt, cause })) }));
  });
  ctx.route('GET', '/workflows/templates', () => TEMPLATES);
  ctx.route('GET', '/workflows/events', () => EVENTS);
  ctx.route('GET', '/workflows/runs', ({ query }) => workflows.runs(query.workflow || undefined).slice(0, Math.min(Number(query.limit) || 50, 200)));
  ctx.route('GET', '/workflows/runs/:id', ({ params }) => {
    const run = workflows.runs().find(r => r.id === params.id);
    if (!run) throw new HttpError(404, 'No such run');
    return run;
  });
  ctx.route('POST', '/workflows/runs/:id/stop', ({ params }) => workflows.stop(params.id!));
  ctx.route('GET', '/workflows/:id', ({ params }) => shown(workflows.get(params.id!)));
  ctx.route('GET', '/workflows/:id/secret', ({ params }) => ({ secret: workflows.get(params.id!).secret ?? null }));
  ctx.route('POST', '/workflows', ({ body }) => shown(workflows.save(withSecret({ ...valid(body), id: randomUUID().slice(0, 8), createdAt: Date.now() }))));
  ctx.route('POST', '/workflows/:id', ({ params, body }) => {
    const existing = workflows.get(params.id!);
    return shown(workflows.save(withSecret({ ...existing, ...valid({ ...existing, ...body }) })));
  });
  ctx.route('POST', '/workflows/:id/enabled', ({ params, body }) => shown(workflows.save({ ...workflows.get(params.id!), enabled: body.enabled === true })));
  ctx.route('POST', '/workflows/:id/run', ({ params, body }) => {
    const input = typeof body?.input === 'string' ? body.input : '';
    const wf = workflows.get(params.id!);
    // A step whose whole prompt is {{input}} would start an agent with nothing to do.
    if (!input.trim() && needsInput(wf.steps)) throw new HttpError(400, `Say what ${wf.name} should do: its first step works from what you write`);
    return workflows.start(params.id!, 'By hand', input);
  });
  ctx.route('DELETE', '/workflows/:id', ({ params }) => workflows.remove(params.id!));
};

const every = (minutes: number) => (minutes % 1440 === 0 ? `${minutes / 1440} d` : minutes % 60 === 0 ? `${minutes / 60} h` : `${minutes} min`);

export default setup;
