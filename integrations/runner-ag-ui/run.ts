/**
 * One turn of a session on an AG-UI agent. A turn can take several runs: a run ends when the agent wants a
 * tool of ours or an answer from the person, and the next one carries what came of it.
 */
import { HttpAgent } from '@ag-ui/client';
import type { AGUIEvent, ContentPart, Interrupt, Message, ResumeEntry } from '@ag-ui/core';
import type { Source, Usage } from '@goalkeeper/sdk';
import type { Hidden } from '../repos/api.ts';
import { fieldsOf, type Answers, type Field } from '../questions/api.ts';
import { partOf, toMessages, type RunRequest, type SentFile } from '../sessions/api.ts';
import type { RemoteAgent } from './api.ts';
import { toolbox, type Toolbox } from './tools.ts';

type Ending = Extract<AGUIEvent, { type: 'RUN_FINISHED' }>;
const MAX_RUNS = 100;
const OUTPUT = 4000;

/** What a thread needs to go on next turn: the protocol has the caller keep the conversation. */
export interface Kept {
  messages: Message[];
  state: unknown;
}

interface Deps {
  kept?: Kept;
  keep(kept: Kept): void;
  /** Asks the person; undefined when they would not say. */
  ask(title: string, fields: Field[], callId?: string): Promise<Answers | undefined>;
  /** What the person and agent share, where that is on. */
  state?: { get(): Record<string, unknown>; put(state: Record<string, unknown>): void };
  /** Draws what the agent described; false when nothing here can. */
  draw(id: string, type: string, content: Record<string, unknown>): boolean;
  hidden?: Hidden;
}

const VERBS: Record<string, string> = { read_file: 'Read', write_file: 'Wrote', edit_file: 'Edited', list_files: 'Listed', delete: 'Deleted', grep: 'Searched', execute_command: 'Ran' };

const parsed = (args: string): unknown => {
  try {
    return JSON.parse(args || '{}');
  } catch {
    return args;
  }
};
/** A call's arguments in a few words. */
const brief = (input: unknown) => {
  const args = (input && typeof input === 'object' ? input : { input }) as Record<string, unknown>;
  const said = args.path ?? args.command ?? args.pattern ?? Object.values(args).find(v => typeof v === 'string') ?? '';
  return String(said).split('\n')[0]!.slice(0, 120);
};
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** The sources an agent put beside a message, under the key adapters use for them. */
function sourcesIn(metadata: unknown): { sources?: Source[] } {
  const cited = isRecord(metadata) && Array.isArray(metadata.citations) ? metadata.citations.filter(isRecord) : [];
  const sources = cited.slice(0, 30).map((c): Source => {
    const location = isRecord(c.location) ? c.location : {};
    const url = [location.url, c.url, c.source].find(u => typeof u === 'string' && /^https?:\/\//.test(u)) as string | undefined;
    const quote = Array.isArray(c.sourceContent) && isRecord(c.sourceContent[0]) ? String(c.sourceContent[0].text ?? '').slice(0, 500) : '';
    return { title: String(c.title || url || c.source || 'Source').slice(0, 200), ...(url && { url }), ...(quote && { quote }) };
  });
  return sources.length ? { sources } : {};
}

/** A plan as agents send it: `steps` or `todos`, each with a title and how far it is. */
function planOf(content: Record<string, unknown>) {
  const steps = [content.steps, content.todos, content.items].find(Array.isArray) as Record<string, unknown>[] | undefined;
  if (!steps?.length) return undefined;
  const marks = steps.map(s => (/^(completed|done)$/.test(String(s.status)) ? '✓' : /progress|active|running/.test(String(s.status)) ? '→' : '○'));
  return {
    target: `${marks.filter(m => m === '✓').length} of ${steps.length} done`,
    output: steps.map((s, i) => `${marks[i]} ${s.title ?? s.content ?? s.description ?? s.text ?? `Step ${i + 1}`}`).join('\n'),
  };
}

/** The agent at its address, with its token. */
const connect = (remote: RemoteAgent, threadId: string, more: { initialMessages?: Message[]; initialState?: unknown } = {}) =>
  new HttpAgent({
    url: remote.url,
    headers: remote.token ? { Authorization: `Bearer ${remote.token}` } : {},
    // A redirect would carry the token somewhere else.
    fetch: (url, init) => fetch(url, { ...init, redirect: 'error' }),
    threadId,
    ...more,
  });

/** One request to an MCP server behind the agent, which AG-UI's MCP Apps adapters answer as a run of its own. */
export async function askMcp(remote: RemoteAgent, threadId: string, request: { serverId: string; serverHash: string; method: string; params: Record<string, unknown> }): Promise<Record<string, unknown>> {
  const { result } = await connect(remote, threadId).runAgent({ forwardedProps: { __proxiedMCPRequest: request } });
  if (!isRecord(result)) throw new Error('The agent did not pass it on');
  if (typeof result.error === 'string') throw new Error(result.error);
  return result;
}

export async function runAgui(remote: RemoteAgent, request: RunRequest, deps: Deps): Promise<{ usage?: Usage }> {
  const { session, emit, signal } = request;
  const box: Toolbox = await toolbox(request, remote.files, deps.hidden);
  const agent = connect(remote, session.id, {
    initialMessages: deps.kept?.messages ?? toMessages(request.history).filter(m => m.role !== 'reasoning' && m.role !== 'activity'),
    initialState: deps.state?.get() ?? deps.kept?.state ?? {},
  });
  const parts = request.files.map(f => ({ type: (/^(image|audio|video)\//.exec(f.type)?.[1] ?? 'document') as 'image' | 'audio' | 'video' | 'document', source: { type: 'data' as const, value: f.data().toString('base64'), mimeType: f.type } }));
  agent.addMessage({ id: crypto.randomUUID(), role: 'user', content: parts.length ? [{ type: 'text', text: request.prompt }, ...parts] : request.prompt });

  const total: Usage = {};
  const said = new Set<string>();
  const writing = new Map<string, string>();
  const helpers = new Map<string, { name: string; what: string }>();
  const calls = new Map<string, { name: string; args: string; agent?: string; done?: boolean }>();
  const waiting = new Set<string>();
  const shown = new Map<string, string>();
  let ending: Ending | undefined;
  let failure: string | undefined;
  let asked: { value: unknown } | undefined;
  let saving: ReturnType<typeof setTimeout> | undefined;

  const by = (event: AGUIEvent) => {
    const id = (event as { subagentRunId?: string }).subagentRunId;
    return id && helpers.has(id) ? { agent: `helper-${id}` } : {};
  };
  const ended = (id: string, output: string, failed?: boolean, pictures?: SentFile[]) => {
    const call = calls.get(id);
    if (!call || call.done) return;
    call.done = true;
    emit({
      type: 'step',
      id,
      verb: VERBS[call.name] ?? call.name,
      target: brief(parsed(call.args)),
      output: output.slice(0, OUTPUT),
      ...(call.agent && { agent: call.agent }),
      ...(pictures?.length && { pictures }),
      call: { tool: call.name, input: call.args, ...(failed && { failed }) },
    });
  };
  const saveState = () => {
    clearTimeout(saving);
    saving = undefined;
    if (deps.state && isRecord(agent.state)) deps.state.put(agent.state);
  };
  /** Whether it was drawn; what is wrong with it is said rather than ending the turn. */
  const drawAs = (id: string, type: string, content: Record<string, unknown>) => {
    try {
      return deps.draw(id, type, content);
    } catch (error) {
      emit({ type: 'step', verb: 'Showed', target: 'something that could not be drawn', output: (error as Error).message.slice(0, OUTPUT), call: { tool: type, failed: true } });
      return true;
    }
  };
  function activity(id: string) {
    const message = agent.messages.find(m => m.id === id);
    if (message?.role !== 'activity') return;
    const { activityType, content } = message;
    const plan = /plan|todo|task/i.test(activityType) ? planOf(content) : undefined;
    const now = JSON.stringify(plan ?? content);
    if (shown.get(id) === now) return;
    shown.set(id, now);
    if (/background-?task/i.test(activityType)) return outOfSight(id, content);
    if (/observational-?memory/i.test(activityType)) return remembered(content);
    if (plan) emit({ type: 'step', verb: 'Planned', ...plan });
    // Said once the run is over, and as it is: better than leaving out what the agent meant to show.
    else if (!drawAs(id, activityType, content)) unknown.set(id, { type: activityType, content });
  }
  const unknown = new Map<string, { type: string; content: unknown }>();

  /** Work the agent set going and does not wait for: that it began, and how it ended if that is heard of. */
  function outOfSight(id: string, content: Record<string, unknown>) {
    const what = [content.toolName, isRecord(content.args) && brief(content.args)].filter(Boolean).join(': ') || 'a task';
    const over = /^(completed|failed|cancelled|suspended)$/.exec(String(content.status))?.[0];
    if (!over && background.has(id)) return;
    background.add(id);
    const output = content.error ?? content.result;
    emit({
      type: 'step',
      verb: !over ? 'Left running' : over === 'completed' ? 'Finished' : over === 'failed' ? 'Failed' : over === 'cancelled' ? 'Cancelled' : 'Paused',
      target: `${what} in the background`,
      ...(output !== undefined && { output: (typeof output === 'string' ? output : JSON.stringify(output, null, 2)).slice(0, OUTPUT) }),
      call: { tool: 'background', input: JSON.stringify(content.args ?? {}), ...(over === 'failed' && { failed: true }) },
    });
  }
  const background = new Set<string>();

  /** What the agent said its tools' arguments become in the state it shares: shown while they are written. */
  let foreseen: { key: string; tool: string; argument?: string }[] = [];
  let saw = 0;
  function foresee(call?: { name: string; args: string }, whole = false) {
    if (!call || !deps.state || (!whole && Date.now() - saw < 150)) return;
    for (const { key, tool, argument } of foreseen) {
      if (tool !== call.name) continue;
      const args = whole ? parsed(call.args) : undefined;
      const value = whole ? (argument ? isRecord(args) && args[argument] : args) : argument && partOf(call.args, argument);
      if (value === undefined || value === false) continue;
      saw = Date.now();
      deps.state.put({ ...deps.state.get(), [key]: value });
    }
  }

  /** What it chose to remember of a long conversation. */
  function remembered(content: Record<string, unknown>) {
    if (!/^(completed|activated)$/.test(String(content.status))) return emit({ type: 'progress', label: 'Going over what it remembers' });
    if (content.observations) emit({ type: 'step', verb: 'Remembered', target: String(content.currentTask ?? 'the conversation so far').slice(0, 120), output: String(content.observations).slice(0, OUTPUT) });
  }

  function see(event: AGUIEvent) {
    switch (event.type) {
      case 'TEXT_MESSAGE_START':
        if (event.role === 'user') said.add(event.messageId);
        else writing.set(event.messageId, '');
        return;
      case 'REASONING_MESSAGE_START':
        return void writing.set(event.messageId, '');
      case 'TEXT_MESSAGE_CONTENT':
      case 'REASONING_MESSAGE_CONTENT':
        if (!writing.has(event.messageId)) return;
        writing.set(event.messageId, writing.get(event.messageId)! + event.delta);
        return emit({ type: event.type === 'TEXT_MESSAGE_CONTENT' ? 'delta' : 'thinking', text: event.delta, ...by(event) });
      case 'TEXT_MESSAGE_END':
      case 'REASONING_MESSAGE_END': {
        const text = writing.get(event.messageId);
        writing.delete(event.messageId);
        said.add(event.messageId);
        if (text?.trim()) emit({ type: event.type === 'TEXT_MESSAGE_END' ? 'text' : 'thought', text, ...by(event), ...(event.type === 'TEXT_MESSAGE_END' && sourcesIn(event.metadata)) });
        return;
      }
      case 'TOOL_CALL_START':
        calls.set(event.toolCallId, { name: event.toolCallName, args: '', ...by(event) });
        return emit({ type: 'call', id: event.toolCallId, tool: event.toolCallName, ...by(event) });
      case 'TOOL_CALL_ARGS': {
        const call = calls.get(event.toolCallId);
        if (call) {
          call.args += event.delta;
          foresee(call);
        }
        return emit({ type: 'call-args', id: event.toolCallId, text: event.delta });
      }
      case 'TOOL_CALL_END':
        foresee(calls.get(event.toolCallId), true);
        return emit({ type: 'call-ready', id: event.toolCallId, input: parsed(calls.get(event.toolCallId)?.args ?? '') });
      case 'TOOL_CALL_RESULT': {
        const parts: ContentPart[] = typeof event.content === 'string' ? [{ type: 'text', text: event.content }] : event.content;
        const content = parts.map(p => (p.type === 'text' ? p.text : `(${p.type})`)).join('\n');
        const pictures = parts.flatMap(p => (p.type === 'image' && p.source.type === 'data' ? [{ name: '', type: p.source.mimeType, data: p.source.value }] : []));
        // An agent's own drawing tool answers with the surface it made.
        const drawing = content.includes('a2ui_operations') ? parsed(content) : undefined;
        if (isRecord(drawing) && drawAs(event.toolCallId, 'a2ui-surface', drawing)) return ended(event.toolCallId, 'Shown in the chat');
        return ended(event.toolCallId, content, false, pictures);
      }
      case 'SUBAGENT_STARTED': {
        // One that stopped to ask goes on under the same id.
        if (waiting.delete(event.subagentRunId)) return;
        const helper = { name: event.name, what: event.description ?? event.name };
        const parent = event.parentSubagentRunId && helpers.has(event.parentSubagentRunId) ? { agent: `helper-${event.parentSubagentRunId}` } : {};
        helpers.set(event.subagentRunId, helper);
        emit({ type: 'call', id: `helper-${event.subagentRunId}`, tool: 'Agent', ...parent });
        return emit({ type: 'call-ready', id: `helper-${event.subagentRunId}`, input: { description: helper.what }, subagent: helper.name });
      }
      case 'SUBAGENT_FINISHED':
      case 'SUBAGENT_ERROR': {
        const helper = helpers.get(event.subagentRunId);
        if (!helper) return;
        const failed = event.type === 'SUBAGENT_ERROR';
        if (event.type === 'SUBAGENT_FINISHED' && event.outcome?.type === 'suspended') return void waiting.add(event.subagentRunId);
        const result = event.type === 'SUBAGENT_ERROR' ? event.message : event.result;
        return emit({ type: 'step', id: `helper-${event.subagentRunId}`, verb: 'Delegated', target: helper.what, output: (typeof result === 'string' ? result : (JSON.stringify(result) ?? 'Done')).slice(0, OUTPUT), call: { tool: 'Agent', subagent: helper.name, ...(failed && { failed }) } });
      }
      case 'STEP_STARTED':
        return emit({ type: 'progress', label: event.stepName.slice(0, 120) });
      case 'CUSTOM':
        // How LangGraph stopped for a person before the protocol had interrupts of its own.
        if (event.name === 'PredictState' && Array.isArray(event.value)) foreseen = event.value.filter(isRecord).map(p => ({ key: String(p.state_key), tool: String(p.tool), argument: p.tool_argument ? String(p.tool_argument) : undefined }));
        if (event.name === 'on_interrupt') asked = { value: typeof event.value === 'string' ? parsed(event.value) : event.value };
        return;
      case 'RUN_ERROR':
        failure = event.message || 'The agent failed';
        return;
      case 'RUN_FINISHED':
        ending = event;
        for (const u of event.usage ?? []) {
          if (u.inputTokens !== undefined) total.inputTokens = (total.inputTokens ?? 0) + u.inputTokens;
          if (u.outputTokens !== undefined) total.outputTokens = (total.outputTokens ?? 0) + u.outputTokens;
        }
    }
  }

  async function answered(interrupt: Interrupt): Promise<ResumeEntry> {
    const title = interrupt.message || 'The agent needs an answer to go on';
    const known = fieldsOf(interrupt.responseSchema);
    const fields: Field[] = known.length ? known : [interrupt.reason === 'tool_call' ? { id: 'approved', label: title, kind: 'yes-no' } : { id: 'answer', label: title, kind: 'text' }];
    const answers = await deps.ask(title, fields, interrupt.toolCallId);
    emit({ type: 'step', verb: 'Asked', target: title.slice(0, 120), output: answers ? fields.map(f => `${f.label}: ${String(answers[f.id])}`).join('\n') : 'No answer' });
    return answers ? { interruptId: interrupt.id, status: 'resolved', payload: answers } : { interruptId: interrupt.id, status: 'cancelled' };
  }

  const stop = () => agent.abortRun();
  signal.addEventListener('abort', stop, { once: true });
  try {
    let resume: ResumeEntry[] | undefined;
    let forwardedProps: Record<string, unknown> | undefined;
    for (let run = 0; ; run++) {
      if (signal.aborted) throw new Error('Stopped');
      if (run === MAX_RUNS) throw new Error(`The agent kept going after ${MAX_RUNS} runs`);
      ending = undefined;
      await agent
        .runAgent(
          { tools: box.tools, context: [{ description: 'How to work here', value: request.instructions }], ...(resume && { resume }), ...(forwardedProps && { forwardedProps }) },
          {
            onEvent: ({ event }) => see(event as AGUIEvent),
            onStateChanged: () => void (saving ??= setTimeout(saveState, 200)),
            onMessagesChanged: () => {
              for (const m of agent.messages) if (m.role === 'activity') activity(m.id);
            },
          },
        )
        .catch((error: Error) => (failure ??= error.message));
      resume = forwardedProps = undefined;
      if (signal.aborted) throw new Error('Stopped');
      if (failure) throw new Error(failure);
      const outcome = (ending as Ending | undefined)?.outcome;
      if (outcome?.type === 'cancelled') throw new Error('The agent was stopped where it runs');

      // An agent may hand over its whole conversation rather than stream it.
      for (const m of agent.messages.slice(agent.messages.findLastIndex(m => m.role === 'user') + 1)) {
        if (m.role === 'assistant' && typeof m.content === 'string' && m.content.trim() && !said.has(m.id)) emit({ type: 'text', text: m.content });
        said.add(m.id);
      }
      if (outcome?.type === 'interrupt') {
        resume = [];
        for (const interrupt of outcome.interrupts) resume.push(await answered(interrupt));
        continue;
      }
      if (asked) {
        const { value } = asked;
        asked = undefined;
        const title = typeof value === 'string' ? value : String((isRecord(value) && (value.message ?? value.question ?? value.title)) || 'The agent needs an answer to go on');
        const options = isRecord(value) && Array.isArray(value.options) ? value.options.map(String) : undefined;
        const answers = await deps.ask(title, [options ? { id: 'answer', label: title, kind: 'choice', options } : { id: 'answer', label: title, kind: 'text' }]);
        forwardedProps = { command: { resume: answers?.answer ?? 'The person did not answer.' } };
        continue;
      }
      const left = [...calls].filter(([id, c]) => !c.done && !agent.messages.some(m => m.role === 'tool' && m.toolCallId === id));
      if (!left.length) break;
      for (const [id, call] of left) {
        if (signal.aborted) throw new Error('Stopped');
        const result = box.has(call.name) ? await box.run({ id, name: call.name, input: parsed(call.args) }, text => emit({ type: 'call-output', id, text })) : { text: `There is no tool "${call.name}" here`, failed: true };
        ended(id, result.text, result.failed);
        agent.addMessage({ id: crypto.randomUUID(), role: 'tool', toolCallId: id, content: result.text, ...(result.failed && { error: result.text }) });
      }
    }
    for (const { type, content } of unknown.values()) emit({ type: 'step', verb: 'Showed', target: type, output: JSON.stringify(content, null, 2).slice(0, OUTPUT) });
    // Its agent gave the work that followed the answer another name.
    for (const id of waiting) emit({ type: 'step', id: `helper-${id}`, verb: 'Delegated', target: helpers.get(id)?.what ?? 'A helper', output: 'It stopped for your answer.', call: { tool: 'Agent', subagent: helpers.get(id)?.name } });
    return Object.keys(total).length ? { usage: total } : {};
  } finally {
    signal.removeEventListener('abort', stop);
    if (saving) saveState();
    deps.keep({ messages: agent.messages.filter(m => m.role !== 'activity'), state: agent.state });
    await box.close();
  }
}
