/**
 * Tools that run in the other app (AG-UI's frontend tools). The agent gets them as tools of its own; when it
 * calls one, the run ends with the call, the app does it, and its next run brings the result back.
 */
import { randomUUID } from 'node:crypto';
import type { Tool } from '@ag-ui/core';
import { fileToolServer, type ToolServer } from '../sessions/api.ts';

const GIVE_UP_MS = 15 * 60_000;
interface ClientCall {
  id: string;
  name: string;
  args: string;
}

export function createClientTools(onCall: (sessionId: string, call: ClientCall) => void) {
  const waiting = new Map<string, Map<string, { call: ClientCall; done: (result: { text?: string; error?: string }) => void }>>();
  return {
    /** Calls the app has not answered yet. */
    pending: (sessionId: string) => [...(waiting.get(sessionId)?.values() ?? [])].map(w => w.call),
    /** The app's result for a call; false when nothing waits for it. */
    settle(sessionId: string, callId: string, result: { text?: string; error?: string }): boolean {
      const entry = waiting.get(sessionId)?.get(callId);
      entry?.done(result);
      return !!entry;
    },
    server(sessionId: string, dir: string, tools: Tool[]): ToolServer {
      const mine = new Map<string, { call: ClientCall; done: (result: { text?: string; error?: string }) => void }>();
      waiting.set(sessionId, mine);
      const server = fileToolServer(dir, {
        tools: tools.map(t => ({ name: t.name, description: t.description, inputSchema: t.parameters && typeof t.parameters === 'object' ? t.parameters : { type: 'object', properties: {} } })),
        maxCalls: 100,
        waitMs: GIVE_UP_MS + 30_000,
        call: (name, args) =>
          new Promise<string>((resolve, reject) => {
            const call: ClientCall = { id: `client-${randomUUID()}`, name, args: JSON.stringify(args ?? {}) };
            const timer = setTimeout(() => done({ error: 'The app did not answer. Go on without it.' }), GIVE_UP_MS);
            const done = (result: { text?: string; error?: string }) => {
              clearTimeout(timer);
              if (!mine.delete(call.id)) return;
              if (result.error !== undefined) reject(new Error(result.error));
              else resolve(result.text ?? '');
            };
            mine.set(call.id, { call, done });
            onCall(sessionId, call);
          }),
      });
      return {
        ...server,
        // They run in the other app, on its user's behalf: nothing here changes.
        harmless: true,
        async close() {
          for (const { done } of [...mine.values()]) done({ error: 'The turn ended' });
          if (waiting.get(sessionId) === mine) waiting.delete(sessionId);
          await server.close?.();
        },
      };
    },
  };
}
