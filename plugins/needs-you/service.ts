import { randomUUID } from 'node:crypto';
import type { Decision } from '@goalkeeper/sdk';
import { HttpError } from '@goalkeeper/sdk/server';
import type { Store } from '../store/api.ts';
import type { Inbox } from './api.ts';

export function createInbox(store: Store): Inbox {
  const decisions = store.collection<Decision>('decisions');
  const actions = new Map<string, (payload: Record<string, string>) => void | Promise<void>>();
  const listeners: ((decision: Decision) => void | Promise<void>)[] = [];
  const resolving = new Set<string>();
  return {
    list: () => decisions.all().sort((a, b) => b.createdAt - a.createdAt),
    add: input => decisions.put({ evidence: [], ...input, id: randomUUID(), status: 'open', createdAt: Date.now() }),
    async resolve(id, resolution) {
      const decision = decisions.get(id);
      if (!decision) throw new HttpError(404, 'No such decision');
      if (decision.status !== 'open' || resolving.has(id)) throw new HttpError(409, 'Already settled');
      const allowed =
        resolution === 'dismiss' ||
        (decision.kind === 'approve' && resolution === 'approve') ||
        (decision.kind === 'read' && resolution === 'ack') ||
        // A choice takes one of its options or an answer of your own.
        (decision.kind === 'choose' && resolution.trim().length > 0);
      if (!allowed) throw new HttpError(400, `"${resolution}" does not answer a ${decision.kind} decision`);
      resolving.add(id);
      try {
        if (resolution === 'approve' && decision.action) {
          const run = actions.get(decision.action.type);
          if (!run) throw new HttpError(409, `The plugin that handles "${decision.action.type}" is off`);
          // If this throws, the decision stays open so it can be tried again.
          await run(decision.action.payload);
        }
        const resolved = decisions.put({ ...decision, status: 'resolved', resolution, resolvedAt: Date.now() });
        for (const listener of listeners) await listener(resolved);
        return resolved;
      } finally {
        resolving.delete(id);
      }
    },
    registerAction: (type, run) => void actions.set(type, run),
    onResolve: listener => void listeners.push(listener),
  };
}
