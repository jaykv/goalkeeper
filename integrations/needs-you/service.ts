import { randomUUID } from 'node:crypto';
import type { Decision } from '@goalkeeper/sdk';
import { HttpError } from '@goalkeeper/sdk/server';
import type { Store } from '../store/api.ts';
import type { Hooks } from '@goalkeeper/sdk/hooks';
import { DecisionHook, ResolveHook, WakeHook, type Inbox } from './api.ts';

export function createInbox(store: Store, hooks: Hooks): Inbox {
  const decisions = store.collection<Decision>('decisions');
  const actions = new Map<string, (payload: Record<string, string>) => void | Promise<void>>();
  const resolving = new Set<string>();
  return {
    list: () => decisions.all().sort((a, b) => b.createdAt - a.createdAt),
    add(proposed) {
      const input = hooks.filterSync(DecisionHook, proposed);
      const decision = decisions.put({ evidence: [], ...input, id: randomUUID(), status: 'open', createdAt: Date.now() });
      void hooks.emit(DecisionHook, decision);
      return decision;
    },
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
        // A handler may refuse, or hold things up; it cannot change what the person answered.
        await hooks.filter(ResolveHook, { decision, resolution });
        if (resolution === 'approve' && decision.action) {
          const run = actions.get(decision.action.type);
          if (!run) throw new HttpError(409, `The integration that handles "${decision.action.type}" is off`);
          // If this throws, the decision stays open so it can be tried again.
          await run(decision.action.payload);
        }
        const resolved = decisions.put({ ...decision, status: 'resolved', resolution, resolvedAt: Date.now() });
        await hooks.emit(ResolveHook, resolved);
        return resolved;
      } finally {
        resolving.delete(id);
      }
    },
    snooze(id, until) {
      const decision = decisions.get(id);
      if (!decision) throw new HttpError(404, 'No such decision');
      if (decision.status !== 'open') throw new HttpError(409, 'Already settled');
      if (!Number.isFinite(until) || until < 0 || until > Date.now() + 31 * 86_400_000) throw new HttpError(400, 'Snooze for at most a month');
      const { snoozedUntil: _, ...rest } = decision;
      return decisions.put(until > Date.now() ? { ...rest, snoozedUntil: Math.floor(until) } : rest);
    },
    wakeDue(now = Date.now()) {
      const due = decisions.all().filter(d => d.status === 'open' && d.snoozedUntil && d.snoozedUntil <= now);
      return due.map(d => {
        const { snoozedUntil: _, ...rest } = d;
        const back = decisions.put(rest);
        void hooks.emit(WakeHook, back);
        return back;
      });
    },
    registerAction: (type, run) => void actions.set(type, run),
  };
}
