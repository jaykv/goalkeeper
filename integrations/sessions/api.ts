import type { Session, SessionEvent } from '@goalkeeper/sdk';
import { defineService } from '@goalkeeper/sdk/server';

export type RunnerEvent =
  /** A piece of the reply as it is written; the full 'text' event follows and replaces it. */
  | { type: 'delta'; text: string }
  | { type: 'text'; text: string }
  | { type: 'step'; verb: string; target: string; output?: string };

export interface RunRequest {
  session: Session;
  prompt: string;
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
  /** The tool is no use unless the agent can serve its app on localhost. */
  needsLocalServer?: boolean;
  /** Called when the turn ends, however it ends. */
  close?(): Promise<void>;
}

/** The extension point for whatever actually does the work. */
export interface AgentRunner {
  id: string;
  label: string;
  /** Why it cannot run right now, or undefined when it can. */
  unavailable(): string | undefined;
  /** Models a session may choose from, the default first. */
  models?(): { id: string; label: string }[];
  run(request: RunRequest): Promise<{ resumeId?: string }>;
}

export interface SessionMode {
  id: string;
  label: string;
  readOnly: boolean;
  instructions: string;
}

export interface NewSession {
  prompt: string;
  repoId: string;
  runner?: string;
  model?: string;
  mode?: string;
  title?: string;
  /** What the chat shows in place of the prompt, when the prompt is machinery. */
  shown?: string;
  botId?: string;
  parentId?: string;
}

export interface Sessions {
  list(): Session[];
  get(id: string): Session;
  events(id: string): SessionEvent[];
  create(input: NewSession): Session;
  send(id: string, text: string): Session;
  stop(id: string): void;
  /** Puts the files back to how they were before the message at this position. */
  restore(id: string, eventIndex: number): Session;
  /** Resolves when the session's current turn ends. */
  settled(id: string): Promise<Session>;
  registerRunner(runner: AgentRunner): void;
  runners(): AgentRunner[];
  registerMode(mode: SessionMode): void;
  /** Text added to every session's instructions. */
  addContext(provider: (session: Session) => string): void;
  addEnv(provider: () => Record<string, string>): void;
  addTools(provider: (session: Session) => Record<string, ToolServer>): void;
  /** The reply being written right now. */
  partial(id: string): string;
  /** A person changed files in the session's copy: commit them. */
  recordEdit(id: string, message: string): Session;
  /** Rewrites what a person typed before the agent sees it. */
  addExpander(expand: (prompt: string) => string): void;
  onTurnEnd(listener: (session: Session) => void | Promise<void>): void;
}

export const SessionsService = defineService<Sessions>('sessions');

/** Everything the agent said in the latest turn. */
export const lastReply = (events: SessionEvent[]): string => {
  const start = events.findLastIndex(e => e.type === 'user');
  return events
    .slice(start + 1)
    .flatMap(e => (e.type === 'text' ? [e.text] : []))
    .join('\n\n');
};
