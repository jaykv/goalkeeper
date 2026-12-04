import { defineHook } from '@goalkeeper/sdk/hooks';
import { defineService } from '@goalkeeper/sdk/server';

export interface Message {
  id: string;
  channel: string;
  /** Absent for what everyone should see. */
  projectId?: string;
  /** The thread's first message; absent on that message itself. */
  re?: string;
  author: { name: string; kind: 'person' | 'agent' };
  /** The session an agent wrote from. */
  sessionId?: string;
  text: string;
  at: number;
}

export interface Board {
  messages(): Message[];
  /** A reply goes to the thread's channel whatever `channel` says. */
  post(message: NewMessage): Message;
}

export type NewMessage = Pick<Message, 'author' | 'text'> & { channel?: string; re?: string; sessionId?: string; projectId?: string };

export const BoardPostHook = defineHook<NewMessage, Message>('board.post');

export const BoardService = defineService<Board>('board');

/** `Uptime Bot` → `uptime-bot`: a channel name. */
export const channelName = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
