import { randomUUID } from 'node:crypto';
import type { Session, SessionEvent } from '@goalkeeper/sdk';
import { HttpError } from '@goalkeeper/sdk/server';
import type { Hooks } from '@goalkeeper/sdk/hooks';
import type { Repos } from '../repos/api.ts';
import type { Store } from '../store/api.ts';
import { CompactionHook, ToolDeniedHook, ToolCallHook, ToolResultHook, SessionHook, TurnEventHook, TurnHook, type AgentRunner, type NewSession, type SessionMode, type Sessions, type ToolHooks, type ToolServer } from './api.ts';

const MAX_RUNNING = 3;

export function createSessions(store: Store, repos: Repos, hooks: Hooks): Sessions & { shutdown(): void } {
  const sessions = store.collection<Session>('sessions');
  const logs = store.collection<{ id: string; events: SessionEvent[] }>('session-events');
  const runners = new Map<string, AgentRunner>();
  const modes = new Map<string, SessionMode>([['normal', { id: 'normal', label: 'Normal', readOnly: false, instructions: '' }]]);
  const contexts: { provide: (session: Session) => string; label: string }[] = [];
  const envs: ((session: Session) => Record<string, string>)[] = [];
  const tools: ((session: Session) => Record<string, ToolServer>)[] = [];
  const partials = new Map<string, string>();
  const expanders: ((prompt: string, session: Session) => string)[] = [];
  const running = new Map<string, AbortController>();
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
  const append = (id: string, event: SessionEvent) => logs.put({ id, events: [...events(id), event] });
  const update = (id: string, patch: Partial<Session>) => sessions.put({ ...get(id), ...patch, updatedAt: Date.now() });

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
        await hooks.emit(ToolCallHook, { session, ...call });
        return { feedback };
      },
    };
  }

  async function turn(id: string, prompt: string, history: SessionEvent[], abort: AbortController): Promise<Session> {
    await acquire();
    let given: Record<string, ToolServer> = {};
    try {
      if (abort.signal.aborted) throw new Error('Stopped');
      const session = update(id, { activity: 'Starting' });
      const runner = runners.get(session.runner)!;
      const mode = modes.get(session.mode) ?? modes.get('normal')!;
      if (history.length === 0) {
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
      const asked = await hooks.filter(TurnHook, {
        session,
        prompt: [session.notice, expanders.reduce((text, expand) => expand(text, session), prompt)].filter(Boolean).join('\n\n'),
        instructions: [mode.instructions, ...contexts.map(c => c.provide(session))].filter(Boolean).join('\n\n'),
        env: Object.assign({}, ...envs.map(provide => provide(session))),
        allowedHosts: repos.get(session.repoId).allowedHosts ?? [],
      });
      const result = await runner.run({
        session,
        prompt: asked.prompt,
        instructions: asked.instructions,
        history,
        readOnly: mode.readOnly,
        tools: given,
        network: { allowedHosts: asked.allowedHosts, localServer: Object.values(given).some(t => t.needsLocalServer) },
        env: asked.env,
        signal: abort.signal,
        toolHooks: toolHooks(id),
        emit: event => {
          if (event.type === 'delta') {
            partials.set(id, (partials.get(id) ?? '') + event.text);
            return;
          }
          partials.delete(id);
          if (event.type === 'compacted') {
            append(id, { type: 'step', verb: 'Compacted', target: 'earlier context was summarised', at: Date.now() });
            void hooks.emit(CompactionHook, get(id));
            return;
          }
          let kept: typeof event;
          try {
            ({ event: kept } = hooks.filterSync(TurnEventHook, { session: get(id), event }));
          } catch (error) {
            // Blocked. This runs inside a stream's callback, so it must not throw.
            append(id, { type: 'step', verb: 'Withheld', target: (error as Error).message, at: Date.now() });
            return;
          }
          append(id, { ...kept, at: Date.now() });
          if (kept.type === 'step') update(id, { activity: `${kept.verb} ${kept.target}`.slice(0, 120) });
        },
      });
      if (abort.signal.aborted) throw new Error('Stopped');
      // Read-only is enforced here too: whatever a command wrote in such a turn is thrown away.
      if (mode.readOnly) repos.discard(session.workdir);
      const changed = !mode.readOnly && repos.commitAll(session.workdir, `${session.title}\n\nGoalkeeper-Session: ${session.id}`, session.branch, session.baseSha);
      update(id, { status: 'complete', notice: undefined, hasChanges: changed || (mode.readOnly && session.hasChanges), activity: changed ? 'Changes committed' : 'Done', resumeId: result.resumeId ?? session.resumeId, usage: result.usage });
    } catch (error) {
      const text = abort.signal.aborted ? 'Stopped' : error instanceof Error ? error.message : String(error);
      append(id, { type: 'error', text, at: Date.now() });
      update(id, { status: 'failed', activity: text.slice(0, 120) });
    } finally {
      for (const tool of Object.values(given)) {
        await tool.close?.().catch(error => console.error('Closing a tool:', error.message));
      }
      running.delete(id);
      partials.delete(id);
      release();
    }
    const finished = get(id);
    if (!closed) {
      for (const problem of await hooks.emit(TurnHook, finished)) append(id, { type: 'error', text: problem, at: Date.now() });
    }
    return finished;
  }

  function start(id: string, prompt: string, shown = prompt, person?: boolean): Session {
    if (running.has(id)) throw new HttpError(409, 'The session is still working');
    const history = events(id);
    append(id, { type: 'user', text: shown, at: Date.now(), checkpoint: repos.head(get(id).workdir), person });
    const session = update(id, { status: 'working', activity: slots > 0 ? 'Starting' : 'Queued' });
    const abort = new AbortController();
    running.set(id, abort);
    turns.set(id, turn(id, prompt, history, abort));
    return session;
  }

  const runnerFor = (wanted?: string) => {
    const runner = wanted ? runners.get(wanted) : [...runners.values()].find(r => !r.unavailable());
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
      sessions.put({
        id,
        title: input.title ?? input.prompt.split('\n')[0]!.slice(0, 80),
        repoId: input.repoId,
        projectId: input.projectId,
        runner: runner.id,
        model: input.model ?? offered[0]?.id,
        mode,
        status: 'waiting',
        activity: '',
        createdAt: now,
        updatedAt: now,
        botId: input.botId,
        parentId: input.parentId,
        hidden: input.hidden,
        ...repos.createCopy(input.repoId, id),
      });
      const session = start(id, input.prompt, input.shown, input.person);
      void hooks.emit(SessionHook, session);
      return session;
    },
    send(id, text, person) {
      runnerFor(get(id).runner);
      return start(id, text, text, person);
    },
    stop: id => running.get(id)?.abort(),
    settled: async id => turns.get(id) ?? get(id),
    registerRunner: runner => void runners.set(runner.id, runner),
    runners: () => [...runners.values()],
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
      const text = partials.get(id);
      if (!text) return '';
      try {
        const { event } = hooks.filterSync(TurnEventHook, { session: get(id), event: { type: 'text' as const, text } });
        return event.type === 'text' ? event.text : '';
      } catch {
        return '';
      }
    },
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
    shutdown() {
      closed = true;
      for (const abort of running.values()) abort.abort();
    },
  };
}
