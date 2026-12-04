import type { Session, SessionEvent } from '@goalkeeper/sdk';
import { defineService } from '@goalkeeper/sdk/server';

export type RunnerEvent =
  | { type: 'text'; text: string }
  | { type: 'step'; verb: string; target: string; output?: string };

export interface RunRequest {
  session: Session;
  prompt: string;
  instructions: string;
  /** Earlier turns, for runners that keep no conversation of their own. */
  history: SessionEvent[];
  readOnly: boolean;
  env: Record<string, string>;
  signal: AbortSignal;
  emit(event: RunnerEvent): void;
}

/** The extension point for whatever actually does the work. */
export interface AgentRunner {
  id: string;
  label: string;
  /** Why it cannot run right now, or undefined when it can. */
  unavailable(): string | undefined;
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
  /** Resolves when the session's current turn ends. */
  settled(id: string): Promise<Session>;
  registerRunner(runner: AgentRunner): void;
  runners(): AgentRunner[];
  registerMode(mode: SessionMode): void;
  /** Text added to every session's instructions. */
  addContext(provider: (session: Session) => string): void;
  addEnv(provider: () => Record<string, string>): void;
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
