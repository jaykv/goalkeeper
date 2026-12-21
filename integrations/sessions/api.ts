import type { MessageFile, Session, SessionEvent, Source, StepCall, Usage } from '@goalkeeper/sdk';
import { defineHook } from '@goalkeeper/sdk/hooks';
import { defineService } from '@goalkeeper/sdk/server';

/** A file as it is sent: `data` is base64. */
export interface SentFile {
  name: string;
  type: string;
  data: string;
}

export type RunnerEvent =
  /** A piece of the reply as it is written; the full 'text' event follows and replaces it. */
  | { type: 'delta'; text: string; agent?: string }
  | { type: 'text'; text: string; id?: string; agent?: string; sources?: Source[] }
  /** A piece of the model's reasoning as it arrives; the full 'thought' follows and replaces it. */
  | { type: 'thinking'; text: string; agent?: string }
  /** The model's reasoning, whole, before what it says or does next. */
  | { type: 'thought'; text: string; id?: string; agent?: string; ms?: number }
  /** A tool call begins. Its 'step', with the same `id`, ends it. All of these are optional for a runner. */
  | { type: 'call'; id: string; tool: string; agent?: string }
  /** A piece of the call's arguments, as JSON text. */
  | { type: 'call-args'; id: string; text: string }
  /** The arguments are whole and it is about to run. `subagent` names the agent it hands work to. */
  | { type: 'call-ready'; id: string; input: unknown; subagent?: string }
  /** What the call has printed so far, a piece at a time. */
  | { type: 'call-output'; id: string; text: string }
  | { type: 'step'; verb: string; target: string; output?: string; id?: string; agent?: string; call?: StepCall; /** Pictures its result held, such as a screenshot. */ pictures?: SentFile[]; files?: MessageFile[] }
  /** The agent's context was compacted: detail now lives only in the session's record. */
  | { type: 'compacted' }
  /**
   * What a tool is about to do, said before it runs (and, where the runner can, before its arguments
   * finish arriving): "Writing Share.tsx". Shown live as the session's activity; not kept.
   */
  | { type: 'progress'; label: string }
  /** The agent's own slash commands, as it last listed them (ACP's available_commands_update). Not kept in the chat. */
  | { type: 'commands'; commands: AgentCommand[] };

/** Something the agent is in the middle of. */
export type LiveItem =
  | { kind: 'text'; id: string; text: string; at: number; agent?: string }
  | { kind: 'thought'; id: string; text: string; at: number; agent?: string }
  /** `label` is set once its arguments are whole: what it is doing, in plain words. */
  | { kind: 'call'; id: string; tool: string; args: string; output: string; label?: string; subagent?: string; at: number; agent?: string };

/** What an integration can tell a session's watchers about: its state, or something it drew that changes in place. */
export type FeedExtra =
  | { type: 'state'; snapshot: unknown }
  | { type: 'state-patch'; patch: JsonPatch }
  | { type: 'activity'; id: string; activity: string; content: Record<string, unknown> }
  | { type: 'activity-patch'; id: string; activity: string; patch: JsonPatch }
  | { type: 'custom'; name: string; value: unknown };

/**
 * The agent is stopped until a person answers: may it run this, or a question it asked. Whatever stops it
 * registers here, so that every place a person can answer from sees the same thing.
 */
export interface Pause {
  id: string;
  /** What kind of answer it takes: "tool_call" to allow a call, "input_required" for a form, as AG-UI names them. */
  reason: 'tool_call' | 'input_required';
  message: string;
  /** The live call it is about, where that is known. */
  callId?: string;
  /** JSON Schema of the answer. */
  schema: Record<string, unknown>;
  metadata?: Record<string, unknown>;
  /** The person's answer; undefined when they would not say. Throws when it does not fit. */
  answer(payload: any): void;
}

export type JsonPatch = { op: 'add' | 'remove' | 'replace' | 'move' | 'copy' | 'test'; path: string; value?: unknown; from?: string }[];

/** A session as it happens. */
export type LiveEvent =
  | { type: 'open'; item: LiveItem }
  | { type: 'append'; id: string; field: 'text' | 'args' | 'output'; text: string }
  | { type: 'ready'; id: string; label: string; input?: string; subagent?: string }
  /** It ended with nothing kept. */
  | { type: 'close'; id: string }
  /** Added to the session's record, at this position. */
  | { type: 'kept'; index: number; event: SessionEvent }
  | { type: 'session'; session: Session }
  /** The agent stopped for a person, or goes on. */
  | { type: 'pause'; pause: Omit<Pause, 'answer'> }
  | { type: 'unpause'; id: string }
  | FeedExtra;

export interface AgentCommand {
  name: string;
  description: string;
  /** What to type after it. */
  hint?: string;
}

/**
 * Something a person can start a message with: "/name what to do". Integrations add their own, so the
 * list grows with what is turned on. With `expand`, goalkeeper rewrites the message before the agent
 * sees it; without, the agent gets it as typed (the agent's own commands).
 */
export interface SlashCommand extends AgentCommand {
  /** Who offers it, in plain words: "Skill", "Playbook", "Gemini CLI". */
  from: string;
  expand?: (rest: string, session: Session) => string;
}

/** Where a command would be typed: a session, or a new one in this repository. */
export interface CommandScope {
  repoId: string;
  session?: Session;
}


interface ToolCall {
  /** The runner's own name for the tool: "Bash" in Claude Code, "mastra_workspace_execute_command" in Mastra. */
  tool: string;
  input: any;
}

/** Present only when a mod hooks tool calls. A runner must ask `before` ahead of each one. */
export interface ToolHooks {
  before(call: ToolCall): Promise<{ deny?: string; input?: unknown }>;
  /** `feedback` is something to tell the agent about the result. */
  after(call: ToolCall & { output: unknown }): Promise<{ feedback?: string }>;
}

export interface RunRequest {
  toolHooks?: ToolHooks;
  session: Session;
  prompt: string;
  /** What came with the message. The prompt names them too; a runner that can hand them to the model does. */
  files: (MessageFile & { data(): Buffer })[];
  instructions: string;
  /** Earlier turns, for runners that keep no conversation of their own. */
  history: SessionEvent[];
  readOnly: boolean;
  network: { allowedHosts: string[]; localServer: boolean };
  /** Extra MCP tool servers other integrations give the agent. */
  tools: Record<string, ToolServer>;
  env: Record<string, string>;
  signal: AbortSignal;
  emit(event: RunnerEvent): void;
}

export interface ToolServer {
  command: string;
  args: string[];
  env?: Record<string, string>;
  /** A server reached over streamable HTTP instead; `command` is then empty. */
  url?: string;
  headers?: Record<string, string>;
  /** The tool is no use unless the agent can serve its app on localhost. */
  needsLocalServer?: boolean;
  /** Someone else's server, rather than one goalkeeper answers for. */
  outside?: boolean;
  /** Touches only what goalkeeper itself shows people, so read-only turns may have it too. */
  harmless?: boolean;
  /** Called when the turn ends, however it ends. */
  close?(): Promise<void>;
}

/** The extension point for whatever actually does the work. */
export interface AgentRunner {
  id: string;
  label: string;
  /** It is someone else's service, so it is never the usual choice while one that runs here can work. */
  elsewhere?: boolean;
  /** Why it cannot run right now, or undefined when it can. */
  unavailable(): string | undefined;
  /** Models a session may choose from, the default first. */
  models?(): RunnerModel[];
  run(request: RunRequest): Promise<{ resumeId?: string; usage?: Usage }>;
}

export interface RunnerModel {
  id: string;
  label: string;
  /** Where it sits among this runner's models, so a job can ask for "the fastest" without naming one. */
  tier?: 'fast' | 'balanced' | 'strongest';
}

export interface SessionMode {
  id: string;
  label: string;
  readOnly: boolean;
  instructions: string;
  /** A person can choose it when starting a session; others are set by integrations. */
  pickable?: boolean;
}

export interface NewSession {
  prompt: string;
  repoId: string;
  projectId?: string;
  runner?: string;
  model?: string;
  /** The job it is for ("code", "plan", "review", "keeper", "summaries", "quick"); left out, its mode decides. */
  purpose?: string;
  /** Who chose `runner` and `model`, in plain words. Left out: worked out from who started it. */
  chosenBy?: string;
  mode?: string;
  title?: string;
  /** A person typed this prompt, rather than another agent or a trigger. */
  person?: boolean;
  /** What the chat shows in place of the prompt, when the prompt is machinery. */
  shown?: string;
  botId?: string;
  parentId?: string;
  hidden?: boolean;
  /** Start from another session's work in the same repository: its branch is brought into the new copy first. */
  from?: string;
  files?: SentFile[];
  /** Start from this commit rather than the repository's latest: a replay of work done back then. */
  at?: string;
}

export interface Queued {
  id: string;
  text: string;
  files?: MessageFile[];
  at: number;
}

export interface Sessions {
  list(): Session[];
  get(id: string): Session;
  events(id: string): SessionEvent[];
  create(input: NewSession): Session;
  send(id: string, text: string, person?: boolean): Session;
  /**
   * A person's message. Idle: it starts the next turn. Working: it waits, reaches the agent with its next
   * tool result where the runner reports tool results, and otherwise starts the next turn when this one ends.
   */
  follow(id: string, text: string, files?: SentFile[]): Session;
  /**
   * A new session that goes on from before the message at this position: the conversation up to there and the
   * files as they were. Nothing runs until it is sent something.
   */
  branch(id: string, eventIndex: number): Session;
  /** A person's messages still waiting to reach a working agent. */
  queued(id: string): Queued[];
  /** Takes back a waiting message before it reaches the agent. */
  unqueue(id: string, queuedId: string): void;
  stop(id: string): void;
  /** A person's own name for it; the list keeps its place, since nothing happened in it. */
  rename(id: string, title: string): Session;
  /** Puts the files back to how they were before the message at this position. */
  restore(id: string, eventIndex: number): Session;
  /** Resolves when the session's current turn ends. */
  settled(id: string): Promise<Session>;
  registerRunner(runner: AgentRunner): void;
  runners(): AgentRunner[];
  modes(): SessionMode[];
  registerMode(mode: SessionMode): void;
  /** Text added to every session's instructions. `label` names it where people see what agents read. */
  addContext(provider: (session: Session) => string, label?: string): void;
  /** What each context provider would add for this session, by label, without starting anything. */
  briefing(session: Session): { label: string; text: string }[];
  addEnv(provider: (session: Session) => Record<string, string>): void;
  addTools(provider: (session: Session) => Record<string, ToolServer>): void;
  /** The reply being written right now. */
  partial(id: string): string;
  /** Everything it is in the middle of, oldest first. */
  live(id: string): LiveItem[];
  /** Tells `see` about everything that happens in a session until the returned function is called; `ended` when the server stops. */
  watch(id: string, see: (event: LiveEvent) => void, ended?: () => void): () => void;
  /** Says the agent is stopped until a person answers; call what it returns once it goes on. */
  pause(id: string, pause: Pause): () => void;
  /** What it is stopped for, oldest first. */
  pauses(id: string): Pause[];
  /** What a new watcher is told first about things an integration keeps for a session: its state, what it drew. */
  addOpening(provide: (sessionId: string) => FeedExtra[]): void;
  opening(id: string): FeedExtra[];
  /** Tells a session's watchers about something an integration keeps for it. */
  publish(id: string, extra: FeedExtra): void;
  /** A person changed files in the session's copy: commit them. */
  recordEdit(id: string, message: string): Session;
  /** Rewrites what a person typed before the agent sees it. */
  addExpander(expand: (prompt: string, session: Session) => string): void;
  /** Slash commands an integration offers. */
  addCommands(provider: (scope: CommandScope) => SlashCommand[]): void;
  /** Every slash command a person could use here: integrations' first, then the agent's own. */
  commands(scope: CommandScope): SlashCommand[];
}

/** What a turn is about to be given. */
interface TurnStart {
  session: Session;
  prompt: string;
  instructions: string;
  env: Record<string, string>;
  /** Hosts the agent's commands may reach. */
  allowedHosts: string[];
}

export const SessionHook = defineHook<NewSession, Session>('session.create');
/** Before: the turn is about to run. After: it has ended, however it ended. */
export const TurnHook = defineHook<TurnStart, Session>('turn');
/** A session was branched off another: copy what you keep for one, as it was before that message. */
export const BranchHook = defineHook<never, { from: Session; to: Session; before: number }>('session.branch');
/** The tool servers a turn gives its agent. Before: put something in a server's place. */
export const ToolServersHook = defineHook<{ session: Session; servers: Record<string, ToolServer> }>('turn.servers');
/** Each thing the agent says or does, before it is kept or shown. */
export const TurnEventHook = defineHook<{ session: Session; event: Extract<RunnerEvent, { type: 'text' | 'thought' | 'step' }> }>('turn.event');
/** Before: the agent is about to use a tool. Change the input, or throw to deny. */
export const ToolCallHook = defineHook<ToolCall & { session: Session }, ToolCall & { session: Session; output: unknown }>('tool.call');
/** Before the agent reads a result: set `feedback` to tell it something, such as what a linter found. */
export const ToolResultHook = defineHook<ToolCall & { session: Session; output: unknown; feedback?: string }>('tool.result');
/** A tool call that something refused. */
export const ToolDeniedHook = defineHook<never, ToolCall & { session: Session; reason: string }>('tool.denied');
/** The agent's context was compacted, while the turn is still running. */
export const CompactionHook = defineHook<never, Session>('turn.compaction');

/** A try the turn made that did not work. */
export interface FailedAttempt {
  runner: string;
  model?: string;
  error: string;
  at: number;
  /** It had already said or done something before it failed. */
  progressed: boolean;
}

/** Which agent and model a turn tries next. Raised before the first try and after each failure. */
export interface ModelAttempt {
  session: Session;
  /** 0 for the first try of the turn. */
  attempt: number;
  runner: string;
  model?: string;
  /** Earlier tries of this turn, oldest first. */
  failed: FailedAttempt[];
  /** After a failure, set this to try again on `runner` and `model` as you leave them. Nothing retries otherwise. */
  retry?: boolean;
  /** Wait this long before the try. */
  waitMs?: number;
  /** Give up on the try if the agent says and does nothing for this long from the start. */
  firstResponseMs?: number;
  /** Why, shown in the chat and kept in the record when the model changes or a try repeats. */
  reason?: string;
}

type AttemptOutcome = Omit<ModelAttempt, 'retry'> & { ok: boolean; error?: string; ms: number };

/** Before: choose the agent and model to try, or retry after a failure. After: how the try went. */
export const ModelAttemptHook = defineHook<ModelAttempt, AttemptOutcome>('model.attempt');

export const SessionsService = defineService<Sessions>('sessions');

const PROGRESS: [RegExp, string, string[]][] = [
  [/(render_a2ui|ui_show)$/, 'Drawing', ['surfaceId', 'panel']],
  [/^(write|create|write_file|mastra_workspace_write_file)$/i, 'Writing', ['file_path', 'path']],
  [/^(edit|multiedit|str_replace|edit_file|mastra_workspace_edit_file)$/i, 'Editing', ['file_path', 'path']],
  [/^(read|view|read_file|mastra_workspace_read_file)$/i, 'Reading', ['file_path', 'path']],
  [/^(bash|shell|execute|execute_command|mastra_workspace_execute_command)$/i, 'Running', ['description', 'command']],
  [/^(grep|glob|search|find|mastra_workspace_grep|mastra_workspace_search)$/i, 'Searching for', ['pattern', 'query']],
];

/**
 * A tool call in a few plain words, for a progress event: the tool's `description` argument when it
 * has one (a progress argument, as the Standard Agents spec calls it), or a verb and its target.
 */
export function progressLabel(tool: string, input: unknown, workdir = ''): string {
  const args = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const strip = (v: string) => (workdir ? v.replace(`${workdir}/`, '') : v);
  const found = PROGRESS.find(([pattern]) => pattern.test(tool));
  const name = tool.replace(/^mastra_workspace_/, '').replace(/^mcp__[^_]+__/, '').replace(/_/g, ' ');
  if (!found) return (typeof args.description === 'string' && args.description.trim() ? args.description.trim() : name).slice(0, 120);
  const [, verb, keys] = found;
  if (verb === 'Running' && typeof args.description === 'string' && args.description.trim()) return args.description.trim().slice(0, 120);
  const target = keys.map(k => args[k]).find(v => typeof v === 'string' && v.trim()) as string | undefined;
  if (!target) return verb === 'Searching for' ? 'Searching' : `${verb}`;
  const shown = verb === 'Writing' || verb === 'Editing' || verb === 'Reading' ? strip(target).split('/').pop()! : strip(target).split('\n')[0]!;
  return `${verb} ${shown}`.slice(0, 120);
}

/**
 * The agent and model to carry over from an earlier session, such as a plan to its build: only what
 * someone chose. A choice the Who does what table made is left for the table to make again.
 */
export const carried = (s: Session): { runner?: string; model?: string } =>
  s.chosenBy && s.chosenBy !== 'Who does what' && s.chosenBy !== 'Default' ? { runner: s.runner, model: s.model } : {};

/** The conversation so far, for a runner that keeps none of its own. */
export const transcript = (history: SessionEvent[]) =>
  history
    .flatMap(e => (e.type === 'user' ? [`Person: ${e.text}`] : e.type === 'text' ? [`You: ${e.text}`] : []))
    .join('\n\n');

/** Everything the agent said in the latest turn. */
export const lastReply = (events: SessionEvent[]): string => {
  const start = events.findLastIndex(e => e.type === 'user');
  return events
    .slice(start + 1)
    .flatMap(e => (e.type === 'text' ? [e.text] : []))
    .join('\n\n');
};

// Shared with other integrations. Server-only: a web page that imports this file uses its types and hooks.
export { fileToolServer, type ToolSpec } from './file-tools.ts';
export { partOf } from './feed.ts';
export { createTranslator, sse, tokenUsage, toMessages } from './agui.ts';
