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
import { summary, type Gates } from '../gates/api.ts';
import type { Board } from '../board/api.ts';
import { verdict } from '../checks/measure.ts';
import type { Inbox } from '../needs-you/api.ts';
import type { Repos } from '../repos/api.ts';
import { lastReply, type Sessions } from '../sessions/api.ts';
import type { Store } from '../store/api.ts';
import { WorkflowRunHook, type Run, type RunStatus, type Step, type StepState, type Workflow, type Workflows } from './api.ts';
import type { CommandResult } from './command.ts';
import { decidePrompt, readAnswers, said } from './decide.ts';
import { holds, lastLines, render } from './define.ts';
import type { HttpReply, HttpRequest } from './http.ts';

export const LOOK_MODE = 'workflow-look';
const OUTPUT_LIMIT = 8000;

export interface Deps {
  store: Store;
  hooks: Hooks;
  repos: Repos;
  sessions: Sessions;
  inbox: Inbox;
  /** Runs a check's command in a folder, with these variables set. */
  runCommand(command: string, workdir: string, env?: Record<string, string>): Promise<CommandResult>;
  /** An `http` step's call. */
  fetch(request: HttpRequest): Promise<HttpReply>;
  /** An `action` step: whichever integration offers it does it. */
  act(action: string, values: Record<string, string>, workflow: Workflow): Promise<string>;
  /** Runs a measure three times. */
  measure(command: string, workdir: string): Promise<number[]>;
  /** Absent while those integrations are off. */
  artifacts?: () => Artifacts | undefined;
  board?: () => Board | undefined;
  /** The repository's gates, run on a change before an approval offers to merge it. */
  gates?: () => Gates | undefined;
}

/** What a stretch of steps works in: the run's own session, or a parallel branch's. */
interface Line {
  main: boolean;
  sessionId?: string;
  last: string;
  /** For a branch: the work it starts from, the run's own change at the time. */
  from?: string;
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

/** A person said no to an approval inside a loop or branch. */
class TurnedDown extends Error {
  constructor(what: string) {
    super(`You turned down "${what}"`);
  }
}

type Answer = { resolution?: string; action?: unknown };

/** Three readings as one: "3" when they agree, "2.9–3.1" when they do not. */
const reading = (xs: number[]) => (Math.min(...xs) === Math.max(...xs) ? String(xs[0]) : `${Math.min(...xs)}–${Math.max(...xs)}`);
const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const clip = (text: string, max = OUTPUT_LIMIT) => (text.length > max ? `${text.slice(0, max)}…` : text);

export function createWorkflows(d: Deps): Workflows & {
  get(id: string): Workflow;
  resolved(decision: { id: string } & Answer): void;
  /** Sessions any run started: events from them do not start other runs. */
  owns(sessionId: string | undefined): boolean;
  /** The agent step a workflow session is on right now. */
  stepFor(sessionId: string): Extract<Step, { kind: 'agent' }> | undefined;
  /** Picks up runs a restart cut off. Returns what to do when the server stops. */
  recover(): () => void;
} {
  const workflows = d.store.collection<Workflow>('workflows', { sealed: true });
  const runs = d.store.collection<Run>('workflow-runs');
  const active = new Map<string, AbortController>();
  /** Decisions inside a loop or branch, and the step awaiting each answer. Gone on restart. */
  const waiters = new Map<string, (answer: Answer) => void>();
  const onStep = new Map<string, Extract<Step, { kind: 'agent' }>>();
  /** The server is stopping: what breaks now is left as it was, to be picked up after. */
  let closing = false;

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
  const remember = (runId: string, key: string, memo: NonNullable<Run['progress']>[string]) =>
    patch(runId, r => ({ ...r, progress: { ...r.progress, [key]: { ...r.progress?.[key], ...memo } } }));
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
    return { input: r.input, last: line.last, steps: r.outputs, vars: r.vars ?? {}, round: round?.round, best: round?.best };
  };

  /**
   * What a `run` step's command reads, as variables rather than text spliced into it, so data from
   * a web reply or an agent can never turn into a command: INPUT, LAST, STEP_<ID> and VAR_<NAME>.
   */
  const environment = (runId: string, line: Line) => {
    const r = run(runId);
    const name = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '_');
    return {
      INPUT: r.input,
      LAST: line.last,
      ...Object.fromEntries(Object.entries(r.outputs).map(([k, v]) => [`STEP_${name(k)}`, v])),
      ...Object.fromEntries(Object.entries(r.vars ?? {}).map(([k, v]) => [`VAR_${name(k)}`, v])),
    };
  };

  async function runIt(runId: string, step: Extract<Step, { kind: 'run' }>, line: Line): Promise<string> {
    const env = environment(runId, line);
    const result = await inWorkdir(runId, line, dir => d.runCommand(step.command, dir, env));
    if (result.ok) return result.output;
    if (step.onFail === 'continue') {
      mark(runId, step.id, { note: `Failed, and the workflow carried on` });
      return result.output;
    }
    throw new Error(`\`${step.command}\` failed:\n${lastLines(result.output, 400)}`);
  }

  async function http(runId: string, step: Extract<Step, { kind: 'http' }>, line: Line, round?: Round): Promise<string> {
    const fill = (t: string) => render(t, values(runId, line, round));
    const reply = await d.fetch({
      method: step.method,
      url: fill(step.url),
      headers: Object.fromEntries(Object.entries(step.headers ?? {}).map(([k, v]) => [k, fill(v)])),
      body: step.body === undefined ? undefined : fill(step.body),
    });
    if (!reply.ok && step.onFail !== 'continue') throw new Error(`${step.method} ${reply.url} answered ${reply.status}: ${lastLines(reply.body, 300)}`);
    mark(runId, step.id, { note: `${reply.status} from ${reply.url}` });
    return reply.body;
  }

  function set(runId: string, step: Extract<Step, { kind: 'set' }>, line: Line, round?: Round): string {
    const at = values(runId, line, round);
    const named = Object.fromEntries(Object.entries(step.values).map(([k, v]) => [k, clip(render(v, at))]));
    patch(runId, r => ({ ...r, vars: { ...r.vars, ...named } }));
    return JSON.stringify(named);
  }

  async function branch(runId: string, step: Extract<Step, { kind: 'branch' }>, line: Line, round?: Round): Promise<string> {
    const at = values(runId, line, round);
    const value = render(step.when.value, at);
    const yes = holds(step.when, value, step.when.to === undefined ? undefined : render(step.when.to, at));
    const taken = yes ? step.then : step.else ?? [];
    const other = yes ? step.else ?? [] : step.then;
    // The path not taken shows as skipped, so a run's picture says which way it went.
    for (const s of other) mark(runId, s.id, { status: 'skipped', note: 'Not taken', startedAt: 0, endedAt: undefined });
    const said = `${value.length > 60 ? `${value.slice(0, 60)}…` : value || '(empty)'}`;
    mark(runId, step.id, { note: `${yes ? 'Yes' : 'No'}: ${said}` });
    if (!taken.length) return line.last;
    await sequence(runId, taken, line, round);
    return line.last;
  }

  async function action(runId: string, step: Extract<Step, { kind: 'action' }>, line: Line, round?: Round): Promise<string> {
    const at = values(runId, line, round);
    const filled = Object.fromEntries(Object.entries(step.with).map(([k, v]) => [k, render(v, at)]));
    return d.act(step.action, filled, run(runId).workflow);
  }

  /**
   * Typed questions answered by a look-only agent: it changes nothing, and the run's own session
   * never sees the question. A reply that is not usable is asked about once more.
   */
  async function decide(runId: string, step: Extract<Step, { kind: 'decide' }>, line: Line, round: Round | undefined, key: string): Promise<string> {
    const r = run(runId);
    const wf = r.workflow;
    const context = render(step.context, values(runId, line, round));
    const session = d.sessions.create({
      prompt: decidePrompt(context, step.questions),
      repoId: wf.repoId,
      projectId: wf.projectId,
      runner: step.runner ?? wf.runner,
      model: step.model,
      chosenBy: step.runner || step.model ? 'Workflow step' : wf.runner ? 'Workflow' : undefined,
      purpose: 'quick',
      mode: LOOK_MODE,
      title: `${wf.name}: ${step.title}`,
      parentId: r.sessionId,
      from: line.sessionId ?? line.from,
    });
    track(runId, session.id);
    remember(runId, key, { sessionId: session.id });
    mark(runId, step.id, { sessionId: session.id });
    await settle(runId, session.id);
    let answers;
    try {
      answers = readAnswers(lastReply(d.sessions.events(session.id)), step.questions);
    } catch (error) {
      d.sessions.send(session.id, `That could not be read: ${message(error)}. Reply again with only the JSON object, every question answered.`);
      await settle(runId, session.id);
      answers = readAnswers(lastReply(d.sessions.events(session.id)), step.questions);
    }
    mark(runId, step.id, { note: said(answers) });
    return JSON.stringify({ answers });
  }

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

  async function agent(runId: string, step: Extract<Step, { kind: 'agent' }>, line: Line, round: Round | undefined, key: string): Promise<string> {
    const r = run(runId);
    const wf = r.workflow;
    const prompt = [round?.hint, render(step.prompt, values(runId, line, round))].filter(Boolean).join('\n\n');
    // Cut off by a restart: the same session carries on, told what happened.
    const cut = r.progress?.[key]?.sessionId;
    let session: Session;
    if (cut && d.sessions.list().some(s => s.id === cut)) {
      if (!step.readOnly && !line.sessionId) {
        line.sessionId = cut;
        if (line.main) patch(runId, r => ({ ...r, sessionId: cut }));
      }
      session = d.sessions.send(cut, `The server restarted while you were working on this, so your last reply was cut off. Look at the files as they are now, then carry on with:\n\n${prompt}`);
    } else if (step.readOnly || !line.sessionId) {
      session = d.sessions.create({
        prompt,
        repoId: wf.repoId,
        projectId: wf.projectId,
        runner: step.runner ?? wf.runner,
        model: step.model,
        chosenBy: step.runner || step.model ? 'Workflow step' : wf.runner ? 'Workflow' : undefined,
        mode: step.readOnly ? LOOK_MODE : undefined,
        title: `${wf.name}: ${step.title}`,
        parentId: r.sessionId,
        // A look sees the change so far; a branch starts from it.
        from: line.sessionId ?? line.from,
      });
      track(runId, session.id);
      if (!step.readOnly) {
        line.sessionId = session.id;
        if (line.main) patch(runId, r => ({ ...r, sessionId: session.id }));
      }
    } else {
      session = d.sessions.send(line.sessionId, prompt);
    }
    // Set before the turn reaches its first model, which is never in this same tick.
    onStep.set(session.id, step);
    remember(runId, key, { sessionId: session.id });
    mark(runId, step.id, { sessionId: session.id });
    await settle(runId, session.id);
    return lastReply(d.sessions.events(session.id)) || '(no reply)';
  }

  async function check(runId: string, step: Extract<Step, { kind: 'check' }>, line: Line): Promise<string> {
    for (let tries = 0; ; tries++) {
      guard(runId);
      const result = await inWorkdir(runId, line, dir => d.runCommand(step.command, dir));
      if (result.ok) return tries ? `Passed after ${tries} ${tries === 1 ? 'fix' : 'fixes'}` : 'Passed';
      const tail = lastLines(result.output, 1500);
      if (step.onFail === 'fix' && line.sessionId && tries < (step.attempts ?? 2)) {
        mark(runId, step.id, { note: `Failed; the agent is fixing it (${tries + 1} of ${step.attempts ?? 2})` });
        d.sessions.send(line.sessionId, `The check \`${step.command}\` failed:\n\n\`\`\`\n${tail}\n\`\`\`\n\nFix the cause. Do not change the check.`);
        await settle(runId, line.sessionId);
        continue;
      }
      if (step.onFail === 'continue') return `Failed, and the workflow carried on:\n${tail}`;
      throw new Error(`\`${step.command}\` failed${tries ? ` after ${tries} ${tries === 1 ? 'fix' : 'fixes'}` : ''}:\n${lastLines(tail, 400)}`);
    }
  }

  async function repeat(runId: string, step: Extract<Step, { kind: 'repeat' }>, line: Line): Promise<string> {
    const { command, direction } = step.measure;
    const better = direction === 'up' ? 'higher' : 'lower';
    // After a restart the loop picks up from the rounds it has written down.
    const prior = run(runId).steps[step.id];
    const start = prior?.baseline ?? (await inWorkdir(runId, line, dir => d.measure(command, dir)));
    const rounds: NonNullable<StepState['rounds']> = [...(prior?.rounds ?? [])];
    if (!prior?.baseline) mark(runId, step.id, { baseline: start, rounds });
    let best = start;
    let misses = 0;
    let lastNote = '';
    for (const r of rounds) {
      if (r.kept) best = r.samples;
      misses = r.kept ? 0 : misses + 1;
      lastNote = r.kept ? ' The last round helped and was kept.' : ' The last round did not help and was undone; try something different.';
    }
    for (let round = rounds.length + 1; round <= step.rounds && misses < (step.patience ?? 1); round++) {
      guard(runId);
      const saved = run(runId).steps[step.id]?.roundFrom;
      const from = saved?.round === round ? saved.from : line.sessionId ? d.sessions.events(line.sessionId).length : 0;
      mark(runId, step.id, { roundFrom: { round, from } });
      const hint = `Round ${round} of at most ${step.rounds}. The measure \`${command}\` reads ${reading(best)} (${better} is better).${lastNote} Only a change that beats every earlier reading is kept; anything else is undone.`;
      let refused = false;
      try {
        await sequence(runId, step.steps, line, { round, best: reading(best), hint });
      } catch (error) {
        if (!(error instanceof TurnedDown)) throw error;
        refused = true;
      }
      if (!line.sessionId) throw new Error('The loop has no agent step that changes anything, so there is nothing to measure');
      // A round you turned down is undone like one that did not help, without measuring it.
      const samples = refused ? [] : await d.measure(command, d.sessions.get(line.sessionId).workdir);
      const result = refused ? 'turned down' : verdict(best, samples, direction);
      const kept = result === 'held';
      if (kept) {
        best = samples;
        misses = 0;
        lastNote = ` The last round helped and was kept.`;
      } else {
        misses++;
        const at = d.sessions.events(line.sessionId).findIndex((e, i) => i >= from && e.type === 'user' && !!e.checkpoint);
        if (at >= 0) d.sessions.restore(line.sessionId, at);
        lastNote = refused ? ' The person turned the last round down and it was undone; try something different.' : ` The last round (${reading(samples)}) did not help and was undone; try something different.`;
      }
      rounds.push({ samples, verdict: result, kept });
      mark(runId, step.id, { rounds: [...rounds], note: `Round ${round}: ${kept ? 'kept' : 'undone'} (${refused ? 'turned down' : reading(samples)})` });
    }
    const keptCount = rounds.filter(r => r.kept).length;
    return `Started at ${reading(start)}; ${rounds.length} rounds, ${keptCount} kept; now ${reading(best)} (${better} is better).`;
  }

  async function report(runId: string, step: Extract<Step, { kind: 'report' }>, line: Line): Promise<string> {
    const r = run(runId);
    const wf = r.workflow;
    const body = render(step.text, values(runId, line));
    // Started by an event, the card names what it is about; by hand, the step says it.
    const title = r.subject ? `${wf.name}: ${r.subject}` : `${wf.name}: ${step.title}`;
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
    const lines: Line[] = step.branches.map(() => ({ main: false, last: line.last, from: line.sessionId ?? line.from }));
    const settled = await Promise.allSettled(step.branches.map((branch, i) => sequence(runId, branch, lines[i]!)));
    guard(runId);
    const name = (i: number) => step.branches[i]![0]!.title;
    const failed = settled.flatMap((s, i) => (s.status === 'rejected' ? [`${name(i)}: ${message(s.reason)}`] : []));
    if (!step.pick) {
      if (failed.length) throw new Error(`${failed.length} of ${step.branches.length} branches failed. ${failed.join('; ')}`);
      return settled.map((s, i) => `## ${name(i)}\n\n${(s as PromiseFulfilledResult<string>).value}`).join('\n\n');
    }
    // Only a branch that finished and changed something can win.
    const candidates = settled.flatMap((s, i) => {
      const id = lines[i]!.sessionId;
      return s.status === 'fulfilled' && id && hasChange(id) ? [i] : [];
    });
    if (!candidates.length) throw new Error(`No branch has a change to pick${failed.length ? `. ${failed.join('; ')}` : ''}`);
    let winner: number;
    if (step.pick === 'measure') {
      const { command, direction } = step.measure!;
      const readings: (number | null)[] = step.branches.map(() => null);
      for (const i of candidates) {
        const samples = await d.measure(command, d.sessions.get(lines[i]!.sessionId!).workdir);
        readings[i] = samples.reduce((a, b) => a + b, 0) / samples.length;
      }
      mark(runId, step.id, { readings });
      const sign = direction === 'up' ? 1 : -1;
      winner = candidates.reduce((best, i) => (readings[i]! * sign > readings[best]! * sign ? i : best));
    } else {
      const r = run(runId);
      const option = (i: number) => `${i + 1}. ${name(i)}`;
      const answer = await answerFor(runId, step.id, `${step.id}:pick`, () => d.inbox.add({
        kind: 'choose',
        title: `${r.workflow.name}: ${step.title}`,
        detail: clip(candidates.map(i => `**${option(i)}** (${diffstat(d.sessions.get(lines[i]!.sessionId!))})\n${lines[i]!.last.slice(0, 600)}`).join('\n\n'), 4000),
        sessionId: r.sessionId,
        options: candidates.map(i => ({ id: option(i), label: option(i) })),
        evidence: [{ label: 'Workflow', value: r.workflow.name }],
      }));
      const chosen = candidates.find(i => answer.resolution === option(i));
      if (chosen === undefined) throw new TurnedDown(step.title);
      winner = chosen;
    }
    const won = lines[winner]!.sessionId!;
    const dropped = candidates.filter(i => i !== winner).map(i => lines[i]!.sessionId!);
    // The winner's change becomes the workflow's own: as its session, or merged into it.
    if (!line.sessionId) {
      line.sessionId = won;
      if (line.main) patch(runId, r => ({ ...r, sessionId: won }));
    } else {
      const into = d.sessions.get(line.sessionId);
      const from = d.sessions.get(won);
      d.repos.take(into.workdir, from.workdir, from.branch);
      d.sessions.recordEdit(into.id, `Took "${name(winner)}"`);
      dropped.push(won);
    }
    patch(runId, r => ({ ...r, settled: [...(r.settled ?? []), ...dropped] }));
    mark(runId, step.id, { picked: winner });
    return `Picked ${name(winner)}.\n\n${lines[winner]!.last}`;
  }

  async function runStep(runId: string, step: Step, line: Line, round?: Round, key = step.id): Promise<string> {
    guard(runId);
    // Replaying after a restart: what is done stays done.
    const memo = run(runId).progress?.[key];
    if (memo?.done) {
      line.last = memo.output ?? line.last;
      if (memo.sessionId) line.sessionId = memo.sessionId;
      return line.last;
    }
    mark(runId, step.id, { status: 'running', startedAt: Date.now(), endedAt: undefined, note: undefined });
    try {
      const output =
        step.kind === 'agent' ? await agent(runId, step, line, round, key)
        : step.kind === 'check' ? await check(runId, step, line)
        : step.kind === 'repeat' ? await repeat(runId, step, line)
        : step.kind === 'parallel' ? await parallel(runId, step, line)
        : step.kind === 'report' ? await report(runId, step, line)
        : step.kind === 'approval' ? await approve(runId, step, line, key)
        : step.kind === 'run' ? await runIt(runId, step, line)
        : step.kind === 'http' ? await http(runId, step, line, round)
        : step.kind === 'set' ? set(runId, step, line, round)
        : step.kind === 'branch' ? await branch(runId, step, line, round)
        : step.kind === 'action' ? await action(runId, step, line, round)
        : step.kind === 'decide' ? await decide(runId, step, line, round, key)
        : '';
      const kept = clip(output);
      patch(runId, r => ({ ...r, outputs: { ...r.outputs, [step.id]: kept }, last: line.main ? kept : r.last }));
      line.last = kept;
      remember(runId, key, { done: true, output: kept, sessionId: line.sessionId });
      const said = run(runId).steps[step.id]?.note;
      const keepNote = (step.kind === 'http' || step.kind === 'branch' || step.kind === 'run' || step.kind === 'decide') && said;
      mark(runId, step.id, { status: 'done', endedAt: Date.now(), note: keepNote ? said : step.kind === 'repeat' || step.kind === 'approval' ? output : output.split('\n')[0]!.slice(0, 160) });
      return kept;
    } catch (error) {
      if (closing) throw error;
      mark(runId, step.id, { status: error instanceof Stopped ? 'skipped' : 'failed', endedAt: Date.now(), note: error instanceof TurnedDown ? 'You turned it down' : message(error).slice(0, 400) });
      throw error;
    }
  }

  /** Steps one after another; the hint goes to the first agent of a round. */
  async function sequence(runId: string, steps: Step[], line: Line, round?: Round): Promise<string> {
    let hinted = false;
    for (const step of steps) {
      const give = round && !hinted && step.kind === 'agent' ? round : round && { ...round, hint: '' };
      if (step.kind === 'agent') hinted = true;
      await runStep(runId, step, line, give || undefined, round ? `${step.id}@${round.round}` : step.id);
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
  const hasChange = (sessionId: string) => {
    const session = d.sessions.get(sessionId);
    return !!d.repos.diff(session.workdir, session.baseSha).trim();
  };
  /** The session if it holds a change no approval has merged yet. */
  const unmerged = (r: Run, sessionId = r.sessionId) => {
    const session = sessionId ? d.sessions.list().find(s => s.id === sessionId) : undefined;
    return session && session.mode !== LOOK_MODE && hasChange(session.id) && d.repos.head(session.workdir) !== r.merged?.[session.id] ? session : undefined;
  };

  /** What the repository's gates say about a change, or nothing when it has none. */
  const gated = async (session: Session) => {
    const gates = d.gates?.();
    if (!gates?.list(session.repoId).length) return [];
    try {
      return [{ label: 'Gates', value: summary(await gates.run(session.repoId, session.workdir), 0) }];
    } catch (error) {
      return [{ label: 'Gates', value: `could not run: ${error instanceof Error ? error.message : String(error)}` }];
    }
  };

  /** Puts an approval in Needs you, for the change on this line so far. */
  async function ask(runId: string, step: Extract<Step, { kind: 'approval' }>, line: Line) {
    const session = step.merge ? unmerged(run(runId), line.sessionId) : undefined;
    const checked = session ? await gated(session) : [];
    const r = run(runId);
    const evidence = [
      { label: 'Workflow', value: r.workflow.name },
      { label: 'Started', value: r.cause },
      ...(session ? [{ label: 'Change', value: diffstat(session) }] : []),
      ...checked,
      ...Object.entries(r.steps)
        .filter(([, s]) => s.status === 'done' && s.note)
        .slice(-4)
        .map(([id, s]) => ({ label: flatTitle(r, id), value: s.note!.slice(0, 200) })),
    ];
    return d.inbox.add({
      kind: 'approve',
      title: `${r.workflow.name}: ${step.title}`,
      detail: clip([step.detail, line.last].filter(Boolean).join('\n\n'), 1200),
      sessionId: line.sessionId ?? r.sessionId,
      evidence,
      action: session ? mergeAction(session) : undefined,
    });
  }

  /** What an approval did, once answered; a merge is remembered so it is not offered again. */
  function approved(runId: string, sessionId: string | undefined, answer: Answer) {
    if (!answer.action || !sessionId) return 'Approved';
    const head = d.repos.head(d.sessions.get(sessionId).workdir);
    patch(runId, r => ({ ...r, merged: { ...r.merged, [sessionId]: head } }));
    return 'Approved and merged';
  }

  /**
   * Asks once and waits. The card's id is written down first, so after a restart the same card is
   * waited on, or its answer used if it was given meanwhile.
   */
  async function answerFor(runId: string, stepId: string, key: string, raise: () => { id: string } | Promise<{ id: string }>): Promise<Answer> {
    const known = run(runId).progress?.[key]?.decisionId;
    const existing = known ? d.inbox.list().find(x => x.id === known) : undefined;
    if (existing?.status === 'resolved') return existing;
    const id = existing?.id ?? (await raise()).id;
    remember(runId, key, { decisionId: id });
    mark(runId, stepId, { status: 'waiting' });
    const answer = await wait(runId, stepId, id);
    mark(runId, stepId, { status: 'running' });
    return answer;
  }

  /** Waits for an answer in Needs you, inside a loop or branch. */
  async function wait(runId: string, stepId: string, decisionId: string): Promise<Answer> {
    mark(runId, stepId, { decisionId, note: 'Waiting for you in Needs you' });
    patch(runId, r => (r.status === 'running' ? { ...r, status: 'waiting' } : r));
    const answer = await new Promise<Answer>(resolve => waiters.set(decisionId, resolve));
    waiters.delete(decisionId);
    // Still waiting if another branch is.
    const others = [...waiters.keys()].some(id => Object.values(run(runId).steps).some(s => s.decisionId === id));
    patch(runId, r => (r.status === 'waiting' && !others ? { ...r, status: 'running' } : r));
    guard(runId);
    return answer;
  }

  async function approve(runId: string, step: Extract<Step, { kind: 'approval' }>, line: Line, key: string): Promise<string> {
    const answer = await answerFor(runId, step.id, key, () => ask(runId, step, line));
    if (answer.resolution !== 'approve') throw new TurnedDown(step.title);
    return approved(runId, line.sessionId, answer);
  }

  const flatTitle = (r: Run, id: string) => {
    const find = (steps: Step[]): Step | undefined => {
      for (const s of steps) {
        if (s.id === id) return s;
        const inner = s.kind === 'parallel' ? find(s.branches.flat()) : s.kind === 'repeat' ? find(s.steps) : s.kind === 'branch' ? find([...s.then, ...(s.else ?? [])]) : undefined;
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
      // One card per workflow: a failure you have not read yet is replaced, and the new one counts it.
      const unread = d.inbox
        .list()
        .filter(x => x.status === 'open' && x.kind === 'read' && x.title.startsWith(`${wf.name} stopped`) && x.evidence.some(e => e.label === 'Workflow' && e.value === wf.name));
      const before = unread.reduce((n, x) => n + Number(x.evidence.find(e => e.label === 'Failures since you looked')?.value ?? 1), 0);
      for (const x of unread) void d.inbox.resolve(x.id, 'ack').catch(() => {});
      d.inbox.add({
        kind: 'read',
        title: `${wf.name} stopped${failedAt ? ` at "${flatTitle(r, failedAt)}"` : ''}`,
        detail: error ?? 'It stopped.',
        sessionId: r.sessionId,
        evidence: [
          { label: 'Workflow', value: wf.name },
          { label: 'Started', value: r.cause },
          ...(before ? [{ label: 'Failures since you looked', value: String(before + 1) }] : []),
        ],
      });
      return;
    }
    if (status !== 'done') return;
    // Work a person has not yet approved is never dropped, and never merged without them: the
    // workflow's own change, and any branch's that no pick took or dropped.
    const loose = [...new Set([r.sessionId, ...r.sessionIds])].flatMap(id => (id && !r.settled?.includes(id) && unmerged(r, id) ? [unmerged(r, id)!] : []));
    // Gates first, then the card; with no gates this adds the cards at once.
    for (const session of loose) void raiseLoose(session);
    async function raiseLoose(session: Session) {
      const checked = d.gates?.()?.list(session.repoId).length ? await gated(session) : [];
      d.inbox.add({
        kind: 'approve',
        title: session.id === r.sessionId ? `${wf.name}: review the change` : `${wf.name}: review ${session.title.replace(`${wf.name}: `, '')}`,
        detail: clip(session.id === r.sessionId ? r.last : lastReply(d.sessions.events(session.id)), 1200),
        sessionId: session.id,
        evidence: [
          { label: 'Workflow', value: wf.name },
          { label: 'Change', value: diffstat(session) },
          ...checked,
        ],
        action: mergeAction(session),
      });
    }
    if (!loose.length && wf.notify === 'always') {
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
        if (step.kind === 'approval') {
          // At the top level a run waits on disk, so it carries on even after a restart.
          const decision = await ask(runId, step, line);
          mark(runId, step.id, { status: 'waiting', startedAt: Date.now(), decisionId: decision.id, note: 'Waiting for you in Needs you' });
          announce(patch(runId, r => ({ ...r, status: 'waiting' })));
          return;
        }
        await runStep(runId, step, line);
        r = patch(runId, r => ({ ...r, cursor: r.cursor + 1 }));
      }
      finish(runId, 'done');
    } catch (error) {
      if (closing) return;
      const now = run(runId).status;
      if (error instanceof Stopped || active.get(runId)?.signal.aborted) {
        if (now === 'running' || now === 'waiting') finish(runId, 'stopped');
      } else if (error instanceof TurnedDown) finish(runId, 'turned-down');
      else finish(runId, 'failed', message(error));
    } finally {
      active.delete(runId);
    }
  }

  /** Takes back the cards a run is waiting on, once nothing would act on the answer. */
  function withdraw(r: Run) {
    for (const s of Object.values(r.steps)) {
      if (s.status !== 'waiting' || !s.decisionId) continue;
      if (d.inbox.list().some(x => x.id === s.decisionId && x.status === 'open')) void d.inbox.resolve(s.decisionId, 'dismiss').catch(() => {});
    }
  }

  const busy = (workflowId: string) => runs.all().some(r => r.workflowId === workflowId && (r.status === 'running' || r.status === 'waiting'));

  return {
    list: () => workflows.all().sort((a, b) => a.name.localeCompare(b.name)),
    get,
    save: workflow => workflows.put(workflow),
    remove(id) {
      for (const r of runs.all().filter(r => r.workflowId === id && (r.status === 'running' || r.status === 'waiting'))) this.stop(r.id);
      const wf = workflows.get(id);
      workflows.delete(id);
      // Its unread reports and failures go with it; anything asking you to approve stays.
      if (wf && !workflows.all().some(w => w.name === wf.name)) {
        for (const x of d.inbox.list()) {
          if (x.status === 'open' && x.kind === 'read' && x.evidence.some(e => e.label === 'Workflow' && e.value === wf.name)) void d.inbox.resolve(x.id, 'ack').catch(() => {});
        }
      }
    },
    runs: workflowId => runs.all().filter(r => !workflowId || r.workflowId === workflowId).sort((a, b) => b.startedAt - a.startedAt),
    start(workflowId, cause, input = '', subject) {
      const wf = get(workflowId);
      if (busy(workflowId)) throw new HttpError(409, `${wf.name} is already running`);
      d.repos.get(wf.repoId);
      const created = runs.put({
        id: randomUUID(),
        workflowId,
        workflow: wf,
        cause,
        ...(subject && { subject: subject.slice(0, 120) }),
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
      finish(runId, 'stopped');
      active.get(runId)?.abort();
      for (const id of r.sessionIds) d.sessions.stop(id);
      withdraw(r);
      return run(runId);
    },
    resolved(decision) {
      const waiter = waiters.get(decision.id);
      if (waiter) return waiter(decision);
      // Only a top-level approval is carried on from here; one inside a loop or branch is picked up
      // by its own step, now or when the run replays after a restart.
      const r = runs.all().find(r => {
        const top = r.workflow.steps[r.cursor];
        return r.status === 'waiting' && top?.kind === 'approval' && r.steps[top.id]?.decisionId === decision.id && r.steps[top.id]?.status === 'waiting';
      });
      if (!r) return;
      const [stepId] = Object.entries(r.steps).find(([, s]) => s.decisionId === decision.id)!;
      if (decision.resolution !== 'approve') {
        mark(r.id, stepId, { status: 'failed', endedAt: Date.now(), note: 'You turned it down' });
        finish(r.id, 'turned-down');
        return;
      }
      mark(r.id, stepId, { status: 'done', endedAt: Date.now(), note: approved(r.id, r.sessionId, decision) });
      patch(r.id, r => ({ ...r, status: 'running', cursor: r.cursor + 1 }));
      void drive(r.id);
    },
    owns: sessionId => !!sessionId && runs.all().some(r => r.sessionIds.includes(sessionId)),
    stepFor: sessionId => onStep.get(sessionId),
    recover() {
      // Only a top-level approval waits on disk; anything else was in the middle of something.
      const resumable = (r: Run) => {
        const top = r.workflow.steps[r.cursor];
        return r.status === 'waiting' && top?.kind === 'approval' && r.steps[top.id]?.status === 'waiting';
      };
      // Everything else replays to where it was: a card it waits on is waited on again, and an agent
      // cut off mid-reply carries on in its own session.
      let timer: ReturnType<typeof setTimeout> | undefined;
      const resume = runs.all().filter(r => r.status === 'running' || (r.status === 'waiting' && !resumable(r)));
      for (const r of resume) {
        for (const [id, s] of Object.entries(r.steps)) if (s.status === 'running') mark(r.id, id, { note: 'Carrying on after a restart' });
      }
      const close = () => {
        closing = true;
        clearTimeout(timer);
      };
      if (!resume.length) return close;
      // The agents register as the other integrations start; wait for one (at most a minute).
      let tries = 0;
      const go = () => {
        if (!d.sessions.runners().some(r => !r.unavailable()) && tries++ < 120) {
          timer = setTimeout(go, 500);
          return;
        }
        for (const r of resume) if (runs.get(r.id)?.status === 'running' || runs.get(r.id)?.status === 'waiting') void drive(r.id);
      };
      timer = setTimeout(go, 200);
      return close;
    },
  };
}
