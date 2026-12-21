import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { MessageFile, Session, SessionEvent, Usage } from '@goalkeeper/sdk';
import { HttpError } from '@goalkeeper/sdk/server';
import type { Hooks } from '@goalkeeper/sdk/hooks';
import type { Repos } from '../repos/api.ts';
import type { Store } from '../store/api.ts';
import { progressLabel, CompactionHook, ToolDeniedHook, ToolCallHook, ToolResultHook, ToolServersHook, BranchHook, SessionHook, TurnEventHook, TurnHook, ModelAttemptHook, type AgentCommand, type AgentRunner, type CommandScope, type FailedAttempt, type FeedExtra, type SlashCommand, type ModelAttempt, type RunnerEvent, type NewSession, type SessionMode, type Sessions, type ToolHooks, type ToolServer, type Queued } from './api.ts';
import { commandIn } from './commands.ts';
import { copyFiles, keptFile, saveFiles, withFiles } from './files.ts';
import { createLive } from './live.ts';

const MAX_RUNNING = 3;
/** However many a mod asks for. */
const MAX_ATTEMPTS = 8;

/** How much of a tool call's arguments is kept. */
const MAX_INPUT = 8000;

const describe = (a: { runner: string; model?: string }) => a.model ?? a.runner;

export function createSessions(store: Store, repos: Repos, hooks: Hooks): Sessions & { shutdown(): void } {
  const sessions = store.collection<Session>('sessions');
  const logs = store.collection<{ id: string; events: SessionEvent[] }>('session-events');
  const runners = new Map<string, AgentRunner>();
  /** One that works elsewhere comes after those that work here, so nobody is handed to it unless they pick it. */
  const listed = () => [...runners.values()].sort((a, b) => Number(!!a.elsewhere) - Number(!!b.elsewhere));
  const modes = new Map<string, SessionMode>([['normal', { id: 'normal', label: 'Normal', readOnly: false, instructions: '' }]]);
  const contexts: { provide: (session: Session) => string; label: string }[] = [];
  const envs: ((session: Session) => Record<string, string>)[] = [];
  const openings: ((sessionId: string) => FeedExtra[])[] = [];
  const tools: ((session: Session) => Record<string, ToolServer>)[] = [];
  /** What the mods make of words before a person reads them: a half-written reply gets the same care as a whole one. */
  const cleaned = (id: string, text: string): string | undefined => {
    try {
      const { event } = hooks.filterSync(TurnEventHook, { session: get(id), event: { type: 'text' as const, text } });
      return event.type === 'text' ? event.text : undefined;
    } catch {
      return undefined;
    }
  };
  const live = createLive(cleaned);
  const expanders: ((prompt: string, session: Session) => string)[] = [];
  const commandProviders: ((scope: CommandScope) => SlashCommand[])[] = [];
  /** What each session's agent last said it offers; refreshed every turn, so memory is enough. */
  const agentCommands = new Map<string, AgentCommand[]>();
  function commands(scope: CommandScope): SlashCommand[] {
    const seen = new Set<string>();
    const label = scope.session ? (runners.get(scope.session.runner)?.label ?? scope.session.runner) : '';
    const own = scope.session ? (agentCommands.get(scope.session.id) ?? []).map(c => ({ ...c, from: `${label}’s own` })) : [];
    return [
      ...commandProviders.flatMap(provide => {
        try {
          return provide(scope);
        } catch {
          return [];
        }
      }),
      ...own,
    ].filter(c => !seen.has(c.name) && !!seen.add(c.name));
  }
  /** A message starting with a command that rewrites itself, rewritten. */
  const expandCommand = (prompt: string, session: Session) => {
    const asked = commandIn(prompt);
    const command = asked && commands({ repoId: session.repoId, session }).find(c => c.name === asked.name && c.expand);
    return command ? command.expand!(asked!.rest, session) : prompt;
  };
  const running = new Map<string, AbortController>();
  // A person's messages written while the agent works, oldest first: in memory, as a turn is.
  const queues = new Map<string, Queued[]>();
  const setQueue = (id: string, waiting: Queued[]) => {
    if (waiting.length) queues.set(id, waiting);
    else queues.delete(id);
    live.publish(id, { type: 'custom', name: 'goalkeeper.queued', value: waiting });
  };
  const turns = new Map<string, Promise<Session>>();
  const queue: (() => void)[] = [];
  let slots = MAX_RUNNING;
  let closed = false;

  // A turn cut off by a restart is over; say so instead of spinning forever.
  for (const session of sessions.all()) {
    if (session.status === 'working') sessions.put({ ...session, status: 'failed', activity: 'Interrupted by a restart' });
  }

  const get = (id: string) => {
    const session = sessions.get(id);
    if (!session) throw new HttpError(404, 'No such session');
    return session;
  };
  const events = (id: string) => logs.get(id)?.events ?? [];
  const append = (id: string, event: SessionEvent) => {
    const before = events(id);
    logs.put({ id, events: [...before, event] });
    live.kept(id, before.length, event);
  };
  const update = (id: string, patch: Partial<Session>) => {
    const session = sessions.put({ ...get(id), ...patch, updatedAt: Date.now() });
    live.session(session);
    return session;
  };

  const acquire = () =>
    new Promise<void>(resolve => {
      if (slots > 0) {
        slots--;
        resolve();
      } else queue.push(resolve);
    });
  const release = () => {
    const next = queue.shift();
    if (next) next();
    else slots++;
  };

  /** What the mods say about this session's tool calls, in terms any runner can ask. */
  function toolHooks(id: string): ToolHooks | undefined {
    if (!hooks.has(ToolCallHook) && !hooks.has(ToolResultHook) && !hooks.has(ToolDeniedHook)) return undefined;
    return {
      async before({ tool, input }) {
        try {
          const call = await hooks.filter(ToolCallHook, { session: get(id), tool, input: structuredClone(input) });
          return JSON.stringify(call.input) === JSON.stringify(input) ? {} : { input: call.input };
        } catch (error) {
          const deny = (error as Error).message;
          append(id, { type: 'step', verb: 'Blocked', target: `${tool}: ${deny}`, at: Date.now() });
          await hooks.emit(ToolDeniedHook, { session: get(id), tool, input, reason: deny });
          return { deny };
        }
      },
      async after(call) {
        const session = get(id);
        let feedback: string | undefined;
        try {
          ({ feedback } = await hooks.filter(ToolResultHook, { session, ...call }));
        } catch (error) {
          feedback = (error as Error).message;
        }
        // What the person wrote while it worked reaches it now, before its next step.
        const said = queues.get(id) ?? [];
        if (said.length) {
          setQueue(id, []);
          for (const q of said) append(id, { type: 'user', text: q.text, at: q.at, person: true, ...(q.files && { files: q.files }) });
          feedback = [feedback, `The person wrote while you worked:\n${said.map(q => withFiles(q.text, q.files)).join('\n\n')}`].filter(Boolean).join('\n\n');
        }
        await hooks.emit(ToolCallHook, { session, ...call });
        return { feedback };
      },
    };
  }

  /**
   * Runs one turn, trying again or on another agent or model where a `model.attempt` handler says
   * to. Without one, a single try on the session's own choice.
   */
  async function attempts(
    id: string,
    session: Session,
    abort: AbortController,
    run: (runner: AgentRunner, ranAs: Session, signal: AbortSignal, emitted: () => void, note?: string) => Promise<{ resumeId?: string; usage?: Usage }>,
  ): Promise<{ resumeId?: string; usage?: Usage }> {
    const failed: FailedAttempt[] = [];
    let current = { runner: session.runner, model: session.model };
    let lastError: unknown;
    for (let attempt = 0; ; attempt++) {
      let plan: ModelAttempt = { session: get(id), attempt, ...current, failed: [...failed] };
      if (hooks.has(ModelAttemptHook)) {
        try {
          plan = await hooks.filter(ModelAttemptHook, plan);
        } catch (error) {
          if (attempt === 0) throw error;
          throw lastError;
        }
      }
      if (attempt > 0 && (!plan.retry || attempt >= MAX_ATTEMPTS)) throw lastError;
      const from = describe(current);
      current = { runner: plan.runner, model: plan.model };
      const to = describe(current);
      if (attempt > 0 || from !== to) {
        append(id, { type: 'step', verb: from === to ? 'Retried' : 'Fell back', target: `${from === to ? to : `${from} → ${to}`}${plan.reason ? `: ${plan.reason}` : ''}`, at: Date.now() });
      }
      if (plan.waitMs) {
        update(id, { activity: `Waiting ${Math.round(plan.waitMs / 1000)}s before trying ${to}` });
        await new Promise<void>(resolve => {
          const timer = setTimeout(resolve, plan.waitMs);
          abort.signal.addEventListener('abort', () => (clearTimeout(timer), resolve()), { once: true });
        });
        if (abort.signal.aborted) throw new Error('Stopped');
      }
      const started = Date.now();
      let progressed = false;
      const outcome = (ok: boolean, error?: string) =>
        void hooks.emit(ModelAttemptHook, { session: get(id), attempt, runner: current.runner, model: current.model, failed: [...failed], waitMs: plan.waitMs, firstResponseMs: plan.firstResponseMs, reason: plan.reason, ok, error, ms: Date.now() - started });
      const runner = runners.get(current.runner);
      const unavailable = runner ? runner.unavailable() : `No runner "${current.runner}"`;
      if (!runner || unavailable) {
        lastError = new Error(`${runner?.label ?? current.runner}: ${unavailable}`);
        failed.push({ ...current, error: (lastError as Error).message, at: Date.now(), progressed });
        outcome(false, (lastError as Error).message);
        continue;
      }
      const tried = new AbortController();
      const stop = () => tried.abort();
      abort.signal.addEventListener('abort', stop, { once: true });
      let silent: ReturnType<typeof setTimeout> | undefined;
      let timedOut = false;
      if (plan.firstResponseMs) {
        silent = setTimeout(() => ((timedOut = true), tried.abort()), plan.firstResponseMs);
      }
      // A different runner cannot pick up another's conversation.
      const ranAs = { ...get(id), ...current, resumeId: current.runner === session.runner ? session.resumeId : undefined };
      const previous = failed.at(-1);
      const note = previous?.progressed
        ? `(An earlier try on ${describe(previous)} stopped partway: ${previous.error.slice(0, 300)}. What it changed is already in the files. Check them, then carry on with the request.)`
        : undefined;
      try {
        const result = await run(runner, ranAs, tried.signal, () => {
          progressed = true;
          clearTimeout(silent);
        }, note);
        if (timedOut) throw new Error(`No answer within ${Math.round(plan.firstResponseMs! / 1000)}s: timed out`);
        outcome(true);
        return { ...result, resumeId: current.runner === session.runner ? result.resumeId : undefined };
      } catch (error) {
        if (abort.signal.aborted) throw error;
        live.drop(id);
        lastError = timedOut ? new Error(`No answer within ${Math.round(plan.firstResponseMs! / 1000)}s: timed out`) : error;
        const text = lastError instanceof Error ? lastError.message : String(lastError);
        failed.push({ ...current, error: text, at: Date.now(), progressed });
        outcome(false, text);
      } finally {
        clearTimeout(silent);
        abort.signal.removeEventListener('abort', stop);
      }
    }
  }

  async function turn(id: string, prompt: string, history: SessionEvent[], abort: AbortController, files: MessageFile[]): Promise<Session> {
    await acquire();
    let given: Record<string, ToolServer> = {};
    try {
      if (abort.signal.aborted) throw new Error('Stopped');
      const began = Date.now();
      const session = update(id, { activity: 'Starting' });
      const mode = modes.get(session.mode) ?? modes.get('normal')!;
      const last = history.at(-1);
      if (!last || (last.type === 'step' && last.verb === 'Branched')) {
        update(id, { activity: 'Setting up' });
        const setup = await repos.prepare(session.repoId, session.workdir);
        if (setup) append(id, { type: 'step', verb: 'Set up', target: setup.command, output: setup.output, at: Date.now() });
      }
      const offered: Record<string, ToolServer> = Object.assign({}, ...tools.map(provide => provide(session)));
      given = {};
      for (const [name, server] of Object.entries(offered)) {
        if (!mode.readOnly || server.harmless) given[name] = server;
        else await server.close?.();
      }
      given = (await hooks.filter(ToolServersHook, { session, servers: given })).servers;
      const asked = await hooks.filter(TurnHook, {
        session,
        prompt: [session.notice, expanders.reduce((text, expand) => expand(text, session), expandCommand(prompt, session)), withFiles('', files)].filter(Boolean).join('\n\n'),
        instructions: [mode.instructions, ...contexts.map(c => c.provide(session))].filter(Boolean).join('\n\n'),
        env: Object.assign({}, ...envs.map(provide => provide(session))),
        allowedHosts: repos.get(session.repoId).allowedHosts ?? [],
      });
      const emit = (event: RunnerEvent) => {
        if (event.type === 'delta') return live.say(id, 'text', event.text, event.agent);
        if (event.type === 'thinking') {
          if (!live.writing(id, 'thought', event.agent)) update(id, { activity: 'Thinking' });
          return live.say(id, 'thought', event.text, event.agent);
        }
        if (event.type === 'call') return live.call(id, event);
        if (event.type === 'call-args') return live.add(id, event.id, 'args', event.text);
        if (event.type === 'call-output') return live.add(id, event.id, 'output', event.text);
        if (event.type === 'call-ready') {
          const item = live.find(id, event.id);
          if (item?.kind !== 'call') return;
          const label = progressLabel(item.tool, event.input, session.workdir);
          live.ready(id, event.id, cleaned(id, label) ?? item.tool, cleaned(id, JSON.stringify(event.input ?? {}).slice(0, MAX_INPUT)), event.subagent);
          update(id, { activity: cleaned(id, label) ?? item.tool });
          return;
        }
        if (event.type === 'progress') {
          // Live only: the step that follows is what is kept.
          if (event.label.trim()) update(id, { activity: event.label.trim().slice(0, 120) });
          return;
        }
        if (event.type === 'commands') {
          agentCommands.set(id, event.commands.slice(0, 200));
          return;
        }
        if (event.type === 'compacted') {
          append(id, { type: 'step', verb: 'Compacted', target: 'earlier context was summarised', at: Date.now() });
          void hooks.emit(CompactionHook, get(id));
          return;
        }
        // What was seen being written or run becomes what is kept, under the same id.
        const under = event.type === 'step' ? (event.id ? live.find(id, event.id) : undefined) : live.writing(id, event.type, event.agent);
        const { pictures, ...said } = event.type === 'step' ? event : { ...event, pictures: undefined };
        const whole = { ...said, id: event.id ?? under?.id ?? randomUUID() };
        if (whole.type === 'thought' && under) whole.ms ??= Date.now() - under.at;
        if (whole.type === 'step' && under?.kind === 'call') {
          whole.call = { tool: under.tool, input: under.args || undefined, subagent: under.subagent, ms: Date.now() - under.at, ...whole.call };
          whole.agent ??= under.agent;
        }
        if (whole.type === 'step' && pictures?.length) {
          try {
            whole.files = saveFiles(session.workdir, pictures.slice(0, 4));
          } catch {
            // Too big to keep: the step still says what happened.
          }
        }
        let kept: typeof whole;
        try {
          ({ event: kept } = hooks.filterSync(TurnEventHook, { session: get(id), event: whole }) as { event: typeof whole });
        } catch (error) {
          if (under) live.close(id, under.id);
          // Blocked. This runs inside a stream's callback, so it must not throw.
          append(id, { type: 'step', verb: 'Withheld', target: (error as Error).message, at: Date.now() });
          return;
        }
        append(id, { ...kept, at: Date.now() });
        if (kept.type === 'step' && !kept.agent) update(id, { activity: `${kept.verb} ${kept.target}`.slice(0, 120) });
      };
      const result = await attempts(id, session, abort, async (runner, ranAs, signal, emitted, note) =>
        runner.run({
          session: ranAs,
          prompt: note ? `${asked.prompt}\n\n${note}` : asked.prompt,
          files: files.map(f => ({ ...f, data: () => readFileSync(keptFile(session.workdir, f).path) })),
          instructions: asked.instructions,
          history,
          readOnly: mode.readOnly,
          tools: given,
          network: { allowedHosts: asked.allowedHosts, localServer: Object.values(given).some(t => t.needsLocalServer) },
          env: asked.env,
          signal,
          toolHooks: toolHooks(id),
          emit: event => {
            emitted();
            emit(event);
          },
        }),
      );
      if (abort.signal.aborted) throw new Error('Stopped');
      // Read-only is enforced here too: whatever a command wrote in such a turn is thrown away.
      if (mode.readOnly) repos.discard(session.workdir);
      const changed = !mode.readOnly && repos.commitAll(session.workdir, `${session.title}\n\nGoalkeeper-Session: ${session.id}`, session.branch, session.baseSha);
      append(id, { type: 'turn', ms: Date.now() - began, usage: result.usage, model: get(id).model, at: Date.now() });
      update(id, { status: 'complete', notice: undefined, hasChanges: changed || (mode.readOnly && session.hasChanges), activity: changed ? 'Changes committed' : 'Done', resumeId: result.resumeId ?? session.resumeId, usage: result.usage });
    } catch (error) {
      const text = abort.signal.aborted ? 'Stopped' : error instanceof Error ? error.message : String(error);
      // Stopped partway: what it had already written stays.
      const said = live.text(id);
      const written = said.trim() ? cleaned(id, said) : undefined;
      if (written) append(id, { type: 'text', text: written, id: live.writing(id, 'text')?.id, at: Date.now() });
      live.drop(id);
      append(id, { type: 'error', text, at: Date.now() });
      update(id, { status: 'failed', activity: text.slice(0, 120) });
    } finally {
      for (const tool of Object.values(given)) {
        await tool.close?.().catch(error => console.error('Closing a tool:', error.message));
      }
      running.delete(id);
      live.drop(id);
      release();
    }
    const finished = get(id);
    if (!closed) {
      for (const problem of await hooks.emit(TurnHook, finished)) append(id, { type: 'error', text: problem, at: Date.now() });
      // Messages that never met a tool result become the next turn, unless a hook already started one.
      const left = queues.get(id) ?? [];
      if (left.length && !running.has(id)) {
        setQueue(id, []);
        try {
          start(id, left.map(q => q.text).join('\n\n'), undefined, true, left.flatMap(q => q.files ?? []));
        } catch (error) {
          append(id, { type: 'error', text: `Your waiting message was not sent: ${(error as Error).message}`, at: Date.now() });
        }
      }
    }
    return finished;
  }

  function start(id: string, prompt: string, shown = prompt, person?: boolean, files: MessageFile[] = []): Session {
    if (running.has(id)) throw new HttpError(409, 'The session is still working');
    const history = events(id);
    append(id, { type: 'user', text: shown, at: Date.now(), checkpoint: repos.head(get(id).workdir), person, ...(files.length && { files }) });
    const session = update(id, { status: 'working', activity: slots > 0 ? 'Starting' : 'Queued' });
    const abort = new AbortController();
    running.set(id, abort);
    turns.set(id, turn(id, prompt, history, abort, files));
    return session;
  }

  const runnerFor = (wanted?: string) => {
    const runner = wanted ? runners.get(wanted) : listed().find(r => !r.unavailable());
    if (!runner) throw new HttpError(409, wanted ? `No runner "${wanted}"` : 'No agent runner is available. Check Settings → Integrations.');
    const reason = runner.unavailable();
    if (reason) throw new HttpError(409, `${runner.label}: ${reason}`);
    return runner;
  };

  return {
    list: () => sessions.all().sort((a, b) => b.createdAt - a.createdAt),
    get,
    events,
    create(asked: NewSession) {
      const input = hooks.filterSync(SessionHook, asked);
      const runner = runnerFor(input.runner);
      const offered = runner.models?.() ?? [];
      if (input.model && !offered.some(m => m.id === input.model)) throw new HttpError(400, `${runner.label} has no model "${input.model}"`);
      const mode = input.mode ?? 'normal';
      if (!modes.has(mode)) throw new HttpError(400, `No mode "${mode}"`);
      const id = randomUUID();
      const now = Date.now();
      const source = input.from ? get(input.from) : undefined;
      if (source && source.repoId !== input.repoId) throw new HttpError(400, 'A session can only start from work in the same repository');
      const copy = repos.createCopy(input.repoId, id, input.at);
      if (source) {
        try {
          repos.take(copy.workdir, source.workdir, source.branch);
        } catch (error) {
          repos.removeCopy(copy.workdir);
          throw error;
        }
      }
      sessions.put({
        id,
        title: input.title ?? input.prompt.split('\n')[0]!.slice(0, 80),
        repoId: input.repoId,
        projectId: input.projectId,
        runner: runner.id,
        model: input.model ?? offered[0]?.id,
        purpose: input.purpose,
        chosenBy: input.chosenBy ?? (input.runner || input.model ? (input.botId ? 'Bot' : input.person ? 'You' : 'What started it') : 'Default'),
        mode,
        status: 'waiting',
        activity: '',
        createdAt: now,
        updatedAt: now,
        botId: input.botId,
        parentId: input.parentId,
        hidden: input.hidden,
        ...copy,
      });
      let files: MessageFile[];
      try {
        files = saveFiles(copy.workdir, input.files ?? []);
      } catch (error) {
        repos.removeCopy(copy.workdir);
        sessions.delete(id);
        throw error;
      }
      const session = start(id, input.prompt, input.shown, input.person, files);
      void hooks.emit(SessionHook, session);
      return session;
    },
    send(id, text, person) {
      runnerFor(get(id).runner);
      return start(id, text, text, person);
    },
    follow(id, text, sent = []) {
      if (!running.has(id)) runnerFor(get(id).runner);
      const files = saveFiles(get(id).workdir, sent);
      if (!running.has(id)) return start(id, text, text, true, files);
      setQueue(id, [...(queues.get(id) ?? []), { id: randomUUID(), text, at: Date.now(), ...(files.length && { files }) }]);
      return get(id);
    },
    branch(id, eventIndex) {
      const source = get(id);
      const event = events(id)[eventIndex];
      if (event?.type !== 'user' || !event.checkpoint) throw new HttpError(400, 'It can only branch from one of your messages');
      const own = randomUUID();
      const before = events(id).slice(0, eventIndex);
      const copy = repos.createCopy(source.repoId, own, source.baseSha);
      try {
        repos.startFrom(copy.workdir, copy.branch, source.workdir, event.checkpoint);
        copyFiles(source.workdir, copy.workdir, before.flatMap(e => ('files' in e ? (e.files ?? []) : [])));
      } catch (error) {
        repos.removeCopy(copy.workdir);
        throw error;
      }
      const now = Date.now();
      logs.put({ id: own, events: [...before, { type: 'step', verb: 'Branched', target: `from "${source.title}"`, at: now }] });
      const made = sessions.put({
        ...source,
        ...copy,
        id: own,
        title: `${source.title} (branch)`.slice(0, 120),
        parentId: id,
        // Its agent starts afresh and reads the conversation so far.
        resumeId: undefined,
        notice: undefined,
        usage: undefined,
        status: 'complete',
        activity: 'Branched',
        hasChanges: repos.commitAll(copy.workdir, 'Branch', copy.branch, copy.baseSha),
        createdAt: now,
        updatedAt: now,
      });
      void hooks.emit(BranchHook, { from: source, to: made, before: event.at });
      return made;
    },
    queued: id => queues.get(id) ?? [],
    unqueue(id, queuedId) {
      setQueue(id, (queues.get(id) ?? []).filter(q => q.id !== queuedId));
    },
    stop: id => running.get(id)?.abort(),
    rename: (id, title) => sessions.put({ ...get(id), title: title.trim().slice(0, 120) || get(id).title }),
    settled: async id => turns.get(id) ?? get(id),
    registerRunner: runner => void runners.set(runner.id, runner),
    runners: listed,
    registerMode: mode => void modes.set(mode.id, mode),
    modes: () => [...modes.values()],
    addContext: (provide, label = 'Other') => void contexts.push({ provide, label }),
    briefing: session =>
      contexts.flatMap(({ provide, label }) => {
        try {
          const text = provide(session);
          return text ? [{ label, text }] : [];
        } catch (error) {
          return [{ label, text: `(could not be shown: ${(error as Error).message})` }];
        }
      }),
    addEnv: provider => void envs.push(provider),
    addTools: provider => void tools.push(provider),
    partial(id) {
      const text = live.text(id);
      return text ? (cleaned(id, text) ?? '') : '';
    },
    live: live.items,
    watch: live.watch,
    publish: live.publish,
    addOpening: provide => void openings.push(provide),
    opening: id => openings.flatMap(provide => provide(id)),
    pause: live.pause,
    pauses: live.pauses,
    restore(id, eventIndex) {
      const session = get(id);
      if (running.has(id)) throw new HttpError(409, 'Wait for the session to finish');
      const event = events(id)[eventIndex];
      if (event?.type !== 'user' || !event.checkpoint) throw new HttpError(400, 'There is no checkpoint there');
      repos.restore(session.workdir, session.branch, event.checkpoint);
      append(id, { type: 'step', verb: 'Restored', target: `the files to before "${event.text.slice(0, 60)}"`, at: Date.now() });
      return update(id, {
        hasChanges: repos.commitAll(session.workdir, 'Restore', session.branch, session.baseSha),
        notice: '(The files were just restored to an earlier checkpoint. Read them again before relying on what you remember.)',
        activity: 'Restored',
      });
    },
    recordEdit(id, message) {
      const session = get(id);
      if (running.has(id)) throw new HttpError(409, 'Wait for the session to finish');
      const hasChanges = repos.commitAll(session.workdir, message, session.branch, session.baseSha);
      return update(id, { hasChanges });
    },
    addExpander: expand => void expanders.push(expand),
    addCommands: provide => void commandProviders.push(provide),
    commands,
    shutdown() {
      closed = true;
      for (const abort of running.values()) abort.abort();
      live.shutdown();
    },
  };
}
