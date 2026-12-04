/**
 * Runs workflows. A run walks its top-level steps in order and is written down after each, so a
 * run waiting on a person survives a restart. Agent steps build one change in the run's own
 * session; nothing leaves that session except through an approval a person gives in Needs you.
 */
import { randomUUID } from 'node:crypto';
import type { Session } from '@goalkeeper/sdk';
import type { Hooks } from '@goalkeeper/sdk/hooks';
import { HttpError } from '@goalkeeper/sdk/server';
import type { Artifacts } from '../artifacts/api.ts';
import type { Board } from '../board/api.ts';
import { verdict } from '../checks/measure.ts';
import type { Inbox } from '../needs-you/api.ts';
import type { Repos } from '../repos/api.ts';
import { lastReply, type Sessions } from '../sessions/api.ts';
import type { Store } from '../store/api.ts';
import { WorkflowRunHook, type Run, type RunStatus, type Step, type StepState, type Workflow, type Workflows } from './api.ts';
import type { CommandResult } from './command.ts';
import { render } from './define.ts';

export const LOOK_MODE = 'workflow-look';
const OUTPUT_LIMIT = 8000;

export interface Deps {
  store: Store;
  hooks: Hooks;
  repos: Repos;
  sessions: Sessions;
  inbox: Inbox;
  /** Runs a check's command in a folder. */
  runCommand(command: string, workdir: string): Promise<CommandResult>;
  /** Runs a measure three times. */
  measure(command: string, workdir: string): Promise<number[]>;
  /** Absent while those integrations are off. */
  artifacts?: () => Artifacts | undefined;
  board?: () => Board | undefined;
}

/** What a stretch of steps works in: the run's own session, or a parallel branch's. */
interface Line {
  main: boolean;
  sessionId?: string;
  last: string;
}

interface Round {
  round: number;
  best: string;
  hint: string;
}

class Stopped extends Error {
  constructor() {
    super('Stopped');
  }
}

/** Three readings as one: "3" when they agree, "2.9–3.1" when they do not. */
const reading = (xs: number[]) => (Math.min(...xs) === Math.max(...xs) ? String(xs[0]) : `${Math.min(...xs)}–${Math.max(...xs)}`);
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const clip = (text: string, max = OUTPUT_LIMIT) => (text.length > max ? `${text.slice(0, max)}…` : text);

export function createWorkflows(d: Deps): Workflows & {
  get(id: string): Workflow;
  save(workflow: Workflow): Workflow;
  remove(id: string): void;
  resolved(decision: { id: string; resolution?: string; action?: unknown }): void;
  /** Sessions any run started: events from them do not start other runs. */
  owns(sessionId: string | undefined): boolean;
  recover(): void;
} {
  const workflows = d.store.collection<Workflow>('workflows', { sealed: true });
  const runs = d.store.collection<Run>('workflow-runs');
  const active = new Map<string, AbortController>();

  d.sessions.registerMode({
    id: LOOK_MODE,
    label: 'Workflow look',
    readOnly: true,
    instructions: 'You are one step of a workflow. Look, and answer what is asked plainly. Change nothing.',
  });

  const get = (id: string) => {
    const found = workflows.get(id);
    if (!found) throw new HttpError(404, 'No such workflow');
    return found;
  };
  const run = (id: string) => {
    const found = runs.get(id);
    if (!found) throw new HttpError(404, 'No such run');
    return found;
  };
  const patch = (id: string, change: (r: Run) => Run) => runs.put(change(run(id)));
  const announce = (r: Run, step?: string) => void d.hooks.emit(WorkflowRunHook, { run: r, step, status: step ? r.steps[step]!.status : r.status });
  const mark = (runId: string, step: string, state: Partial<StepState>) => {
    const r = patch(runId, r => ({ ...r, steps: { ...r.steps, [step]: { ...{ startedAt: Date.now() }, ...r.steps[step], ...state } as StepState } }));
    if (state.status) announce(r, step);
    return r;
  };
  const track = (runId: string, sessionId: string) => patch(runId, r => ({ ...r, sessionIds: [...r.sessionIds, sessionId] }));
  const guard = (runId: string) => {
    if (active.get(runId)?.signal.aborted) throw new Stopped();
  };

  /** Waits for a session's turn, stopping it if the run is stopped. */
  async function settle(runId: string, sessionId: string): Promise<Session> {
    const signal = active.get(runId)?.signal;
    const onAbort = () => d.sessions.stop(sessionId);
    signal?.addEventListener('abort', onAbort);
    try {
      const done = await d.sessions.settled(sessionId);
      guard(runId);
      if (done.status === 'failed') throw new Error(`The agent failed: ${done.activity || 'no reason given'}`);
      return done;
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  const values = (runId: string, line: Line, round?: Round) => {
    const r = run(runId);
    return { input: r.input, last: line.last, steps: r.outputs, round: round?.round, best: round?.best };
  };

  /** A folder holding the line's work so far, or a fresh copy of the repository. */
  async function inWorkdir<T>(runId: string, line: Line, use: (dir: string) => Promise<T>): Promise<T> {
    if (line.sessionId) return use(d.sessions.get(line.sessionId).workdir);
    const r = run(runId);
    const copy = d.repos.createCopy(r.workflow.repoId, randomUUID());
    try {
      await d.repos.prepare(r.workflow.repoId, copy.workdir);
      return await use(copy.workdir);
    } finally {
      d.repos.removeCopy(copy.workdir);
    }
  }

  async function agent(runId: string, step: Extract<Step, { kind: 'agent' }>, line: Line, round?: Round): Promise<string> {
    const r = run(runId);
    const wf = r.workflow;
    const prompt = [round?.hint, render(step.prompt, values(runId, line, round))].filter(Boolean).join('\n\n');
    let session: Session;
    if (step.readOnly || !line.sessionId) {
      session = d.sessions.create({
        prompt,
        repoId: wf.repoId,
        projectId: wf.projectId,
        runner: wf.runner,
        mode: step.readOnly ? LOOK_MODE : undefined,
        title: `${wf.name}: ${step.title}`,
        parentId: r.sessionId,
      });
      track(runId, session.id);
      if (!step.readOnly) {
        line.sessionId = session.id;
        if (line.main) patch(runId, r => ({ ...r, sessionId: session.id }));
      }
    } else {
      session = d.sessions.send(line.sessionId, prompt);
    }
    mark(runId, step.id, { sessionId: session.id });
    await settle(runId, session.id);
    return lastReply(d.sessions.events(session.id)) || '(no reply)';
  }

  async function check(runId: string, step: Extract<Step, { kind: 'check' }>, line: Line): Promise<string> {
    for (let tries = 0; ; tries++) {
      guard(runId);
      const result = await inWorkdir(runId, line, dir => d.runCommand(step.command, dir));
      if (result.ok) return tries ? `Passed after ${tries} ${tries === 1 ? 'fix' : 'fixes'}` : 'Passed';
      const tail = result.output.slice(-1500);
      if (step.onFail === 'fix' && line.sessionId && tries < (step.attempts ?? 2)) {
        mark(runId, step.id, { note: `Failed; the agent is fixing it (${tries + 1} of ${step.attempts ?? 2})` });
        d.sessions.send(line.sessionId, `The check \`${step.command}\` failed:\n\n\`\`\`\n${tail}\n\`\`\`\n\nFix the cause. Do not change the check.`);
        await settle(runId, line.sessionId);
        continue;
      }
      if (step.onFail === 'continue') return `Failed, and the workflow carried on:\n${tail}`;
      throw new Error(`\`${step.command}\` failed${tries ? ` after ${tries} ${tries === 1 ? 'fix' : 'fixes'}` : ''}: ${tail.slice(-400)}`);
    }
  }

  async function repeat(runId: string, step: Extract<Step, { kind: 'repeat' }>, line: Line): Promise<string> {
    const { command, direction } = step.measure;
    const better = direction === 'up' ? 'higher' : 'lower';
    let best = await inWorkdir(runId, line, dir => d.measure(command, dir));
    const start = best;
    const rounds: NonNullable<StepState['rounds']> = [];
    mark(runId, step.id, { baseline: best, rounds });
    let misses = 0;
    let lastNote = '';
    for (let round = 1; round <= step.rounds && misses < (step.patience ?? 1); round++) {
      guard(runId);
      const from = line.sessionId ? d.sessions.events(line.sessionId).length : 0;
      const hint = `Round ${round} of at most ${step.rounds}. The measure \`${command}\` reads ${reading(best)} (${better} is better).${lastNote} Only a change that beats every earlier reading is kept; anything else is undone.`;
      await sequence(runId, step.steps, line, { round, best: reading(best), hint });
      if (!line.sessionId) throw new Error('The loop has no agent step that changes anything, so there is nothing to measure');
      const samples = await d.measure(command, d.sessions.get(line.sessionId).workdir);
      const result = verdict(best, samples, direction);
      const kept = result === 'held';
      if (kept) {
        best = samples;
        misses = 0;
        lastNote = ` The last round helped and was kept.`;
      } else {
        misses++;
        const at = d.sessions.events(line.sessionId).findIndex((e, i) => i >= from && e.type === 'user' && !!e.checkpoint);
        if (at >= 0) d.sessions.restore(line.sessionId, at);
        lastNote = ` The last round (${reading(samples)}) did not help and was undone; try something different.`;
      }
      rounds.push({ samples, verdict: result, kept });
      mark(runId, step.id, { rounds: [...rounds], note: `Round ${round}: ${kept ? 'kept' : 'undone'} (${reading(samples)})` });
    }
    const keptCount = rounds.filter(r => r.kept).length;
    return `Started at ${reading(start)}; ${rounds.length} rounds, ${keptCount} kept; now ${reading(best)} (${better} is better).`;
  }

  async function report(runId: string, step: Extract<Step, { kind: 'report' }>, line: Line): Promise<string> {
    const r = run(runId);
    const wf = r.workflow;
    const body = render(step.text, values(runId, line));
    const title = `${wf.name}: ${step.title}`;
    if (step.to === 'artifact') {
      const artifacts = d.artifacts?.();
      if (!artifacts) throw new Error('Artifacts is switched off');
      const saved = artifacts.publish({ title, content: body, sessionId: line.sessionId ?? r.sessionId ?? '', projectId: wf.projectId });
      mark(runId, step.id, { artifactId: saved.id });
      return body;
    }
    if (step.to === 'board') {
      const board = d.board?.();
      if (!board) throw new Error('The board is switched off');
      board.post({ author: { name: wf.name, kind: 'agent' }, channel: 'workflows', text: clip(`**${step.title}**\n\n${body}`, 4000), projectId: wf.projectId, sessionId: line.sessionId ?? r.sessionId });
      return body;
    }
    const decision = d.inbox.add({ kind: 'read', title, detail: clip(body, 4000), sessionId: line.sessionId ?? r.sessionId, evidence: [{ label: 'Workflow', value: wf.name }] });
    mark(runId, step.id, { decisionId: decision.id });
    return body;
  }

  async function parallel(runId: string, step: Extract<Step, { kind: 'parallel' }>, line: Line): Promise<string> {
    const settled = await Promise.allSettled(step.branches.map(branch => sequence(runId, branch, { main: false, last: line.last })));
    guard(runId);
    const failed = settled.flatMap((s, i) => (s.status === 'rejected' ? [`${step.branches[i]![0]!.title}: ${message(s.reason)}`] : []));
    if (failed.length) throw new Error(`${failed.length} of ${step.branches.length} branches failed. ${failed.join('; ')}`);
    return settled.map((s, i) => `## ${step.branches[i]![0]!.title}\n\n${(s as PromiseFulfilledResult<string>).value}`).join('\n\n');
  }

  async function runStep(runId: string, step: Step, line: Line, round?: Round): Promise<string> {
    guard(runId);
    mark(runId, step.id, { status: 'running', startedAt: Date.now(), endedAt: undefined, note: undefined });
    try {
      const output =
        step.kind === 'agent' ? await agent(runId, step, line, round)
        : step.kind === 'check' ? await check(runId, step, line)
        : step.kind === 'repeat' ? await repeat(runId, step, line)
        : step.kind === 'parallel' ? await parallel(runId, step, line)
        : step.kind === 'report' ? await report(runId, step, line)
        : '';
      const kept = clip(output);
      patch(runId, r => ({ ...r, outputs: { ...r.outputs, [step.id]: kept }, last: line.main ? kept : r.last }));
      line.last = kept;
      mark(runId, step.id, { status: 'done', endedAt: Date.now(), note: step.kind === 'repeat' ? output : output.split('\n')[0]!.slice(0, 160) });
      return kept;
    } catch (error) {
      mark(runId, step.id, { status: error instanceof Stopped ? 'skipped' : 'failed', endedAt: Date.now(), note: message(error).slice(0, 400) });
      throw error;
    }
  }

  /** Steps one after another; the hint goes to the first agent of a round. */
  async function sequence(runId: string, steps: Step[], line: Line, round?: Round): Promise<string> {
    let hinted = false;
    for (const step of steps) {
      const give = round && !hinted && step.kind === 'agent' ? round : round && { ...round, hint: '' };
      if (step.kind === 'agent') hinted = true;
      await runStep(runId, step, line, give || undefined);
    }
    return line.last;
  }

  const diffstat = (session: Session) => {
    const lines = d.repos.diff(session.workdir, session.baseSha).split('\n');
    const added = lines.filter(l => l.startsWith('+') && !l.startsWith('+++')).length;
    const removed = lines.filter(l => l.startsWith('-') && !l.startsWith('---')).length;
    return `+${added} −${removed} on ${session.branch}`;
  };
  const mergeAction = (session: Session) => ({
    type: d.repos.get(session.repoId).url ? 'push' : 'merge',
    payload: { repoId: session.repoId, workdir: session.workdir, branch: session.branch },
  });
  const unmerged = (r: Run) => {
    const session = r.sessionId ? d.sessions.list().find(s => s.id === r.sessionId) : undefined;
    return session && d.repos.diff(session.workdir, session.baseSha).trim() && d.repos.head(session.workdir) !== r.mergedHead ? session : undefined;
  };

  function ask(runId: string, step: Extract<Step, { kind: 'approval' }>) {
    const r = run(runId);
    const session = step.merge ? unmerged(r) : undefined;
    const evidence = [
      { label: 'Workflow', value: r.workflow.name },
      { label: 'Started', value: r.cause },
      ...(session ? [{ label: 'Change', value: diffstat(session) }] : []),
      ...Object.entries(r.steps)
        .filter(([, s]) => s.status === 'done' && s.note)
        .slice(-4)
        .map(([id, s]) => ({ label: flatTitle(r, id), value: s.note!.slice(0, 200) })),
    ];
    const decision = d.inbox.add({
      kind: 'approve',
      title: `${r.workflow.name}: ${step.title}`,
      detail: clip([step.detail, r.last].filter(Boolean).join('\n\n'), 1200),
      sessionId: r.sessionId,
      evidence,
      action: session ? mergeAction(session) : undefined,
    });
    mark(runId, step.id, { status: 'waiting', startedAt: Date.now(), decisionId: decision.id, note: 'Waiting for you in Needs you' });
    announce(patch(runId, r => ({ ...r, status: 'waiting' })));
  }

  const flatTitle = (r: Run, id: string) => {
    const find = (steps: Step[]): Step | undefined => {
      for (const s of steps) {
        if (s.id === id) return s;
        const inner = s.kind === 'parallel' ? find(s.branches.flat()) : s.kind === 'repeat' ? find(s.steps) : undefined;
        if (inner) return inner;
      }
    };
    return find(r.workflow.steps)?.title ?? id;
  };

  function finish(runId: string, status: RunStatus, error?: string) {
    const r = patch(runId, r => ({ ...r, status, error, endedAt: Date.now() }));
    announce(r);
    const wf = r.workflow;
    const failedAt = Object.entries(r.steps).find(([, s]) => s.status === 'failed')?.[0];
    if (status === 'failed' || status === 'interrupted') {
      d.inbox.add({
        kind: 'read',
        title: `${wf.name} stopped${failedAt ? ` at "${flatTitle(r, failedAt)}"` : ''}`,
        detail: error ?? 'It stopped.',
        sessionId: r.sessionId,
        evidence: [
          { label: 'Workflow', value: wf.name },
          { label: 'Started', value: r.cause },
        ],
      });
      return;
    }
    if (status !== 'done') return;
    // Work a person has not yet approved is never dropped, and never merged without them.
    const session = unmerged(r);
    if (session) {
      d.inbox.add({
        kind: 'approve',
        title: `${wf.name}: review the change`,
        detail: clip(r.last, 1200),
        sessionId: session.id,
        evidence: [
          { label: 'Workflow', value: wf.name },
          { label: 'Change', value: diffstat(session) },
        ],
        action: mergeAction(session),
      });
    } else if (wf.notify === 'always') {
      d.inbox.add({ kind: 'read', title: `${wf.name} finished`, detail: clip(r.last || 'Done.', 4000), sessionId: r.sessionId, evidence: [{ label: 'Started', value: r.cause }] });
    }
  }

  async function drive(runId: string) {
    active.set(runId, new AbortController());
    try {
      let r = run(runId);
      const line: Line = { main: true, sessionId: r.sessionId, last: r.last };
      while (r.cursor < r.workflow.steps.length) {
        const step = r.workflow.steps[r.cursor]!;
        if (step.kind === 'approval') return ask(runId, step);
        await runStep(runId, step, line);
        r = patch(runId, r => ({ ...r, cursor: r.cursor + 1 }));
      }
      finish(runId, 'done');
    } catch (error) {
      if (error instanceof Stopped || active.get(runId)?.signal.aborted) {
        if (run(runId).status === 'running') finish(runId, 'stopped');
      } else finish(runId, 'failed', message(error));
    } finally {
      active.delete(runId);
    }
  }

  const busy = (workflowId: string) => runs.all().some(r => r.workflowId === workflowId && (r.status === 'running' || r.status === 'waiting'));

  return {
    list: () => workflows.all().sort((a, b) => a.name.localeCompare(b.name)),
    get,
    save: workflow => workflows.put(workflow),
    remove(id) {
      for (const r of runs.all().filter(r => r.workflowId === id && (r.status === 'running' || r.status === 'waiting'))) this.stop(r.id);
      workflows.delete(id);
    },
    runs: workflowId => runs.all().filter(r => !workflowId || r.workflowId === workflowId).sort((a, b) => b.startedAt - a.startedAt),
    start(workflowId, cause, input = '') {
      const wf = get(workflowId);
      if (busy(workflowId)) throw new HttpError(409, `${wf.name} is already running`);
      d.repos.get(wf.repoId);
      const created = runs.put({
        id: randomUUID(),
        workflowId,
        workflow: wf,
        cause,
        input: clip(input, 20_000),
        status: 'running',
        startedAt: Date.now(),
        sessionIds: [],
        cursor: 0,
        steps: {},
        outputs: {},
        last: '',
      });
      workflows.put({ ...wf, lastRunAt: created.startedAt });
      announce(created);
      void drive(created.id);
      return created;
    },
    stop(runId) {
      const r = run(runId);
      if (r.status !== 'running' && r.status !== 'waiting') throw new HttpError(409, 'It is not running');
      const waiting = Object.values(r.steps).find(s => s.status === 'waiting');
      finish(runId, 'stopped');
      active.get(runId)?.abort();
      for (const id of r.sessionIds) d.sessions.stop(id);
      if (waiting?.decisionId && d.inbox.list().some(x => x.id === waiting.decisionId && x.status === 'open')) {
        void d.inbox.resolve(waiting.decisionId, 'dismiss').catch(() => {});
      }
      return run(runId);
    },
    resolved(decision) {
      const r = runs.all().find(r => r.status === 'waiting' && Object.values(r.steps).some(s => s.decisionId === decision.id && s.status === 'waiting'));
      if (!r) return;
      const [stepId] = Object.entries(r.steps).find(([, s]) => s.decisionId === decision.id)!;
      if (decision.resolution !== 'approve') {
        mark(r.id, stepId, { status: 'failed', endedAt: Date.now(), note: 'You turned it down' });
        finish(r.id, 'turned-down');
        return;
      }
      const merged = decision.action && r.sessionId ? d.repos.head(d.sessions.get(r.sessionId).workdir) : r.mergedHead;
      mark(r.id, stepId, { status: 'done', endedAt: Date.now(), note: merged !== r.mergedHead ? 'Approved and merged' : 'Approved' });
      patch(r.id, r => ({ ...r, status: 'running', cursor: r.cursor + 1, mergedHead: merged }));
      void drive(r.id);
    },
    owns: sessionId => !!sessionId && runs.all().some(r => r.sessionIds.includes(sessionId)),
    recover() {
      for (const r of runs.all().filter(r => r.status === 'running')) {
        for (const [id, s] of Object.entries(r.steps)) if (s.status === 'running') mark(r.id, id, { status: 'failed', endedAt: Date.now(), note: 'The server restarted' });
        finish(r.id, 'interrupted', 'The server restarted while it was running. Run it again when you are ready.');
      }
    },
  };
}
