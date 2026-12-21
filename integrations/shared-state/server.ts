import { join } from 'node:path';
import fastJsonPatch from 'fast-json-patch';
import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import type { Session } from '@goalkeeper/sdk';
import { BranchHook, fileToolServer, partOf, SessionsService, TurnHook } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';
import { changes, pointer, SharedStateService, type State } from './api.ts';

const MAX_SIZE = 200_000;
/** Told to the agent whole up to this size; past it, it reads what it needs. */
const TOLD = 6000;

const TOOLS = [
  { name: 'draft_read', description: 'Read what you and the person keep together in this session: named values either of you may have changed. Leave key out for all of it.', inputSchema: { type: 'object', properties: { key: { type: 'string' } } } },
  {
    name: 'draft_write',
    description:
      'Write one named value you and the person keep together: a document (markdown text), a number, yes/no, a list or an object. They see it as you write and can edit it. Use it for something you are making together, not for files of the repository. Read it again before you replace what they may have edited.',
    inputSchema: { type: 'object', properties: { key: { type: 'string', description: 'A short name, such as "release notes"' }, value: {} }, required: ['key', 'value'] },
  },
  { name: 'draft_remove', description: 'Remove one named value.', inputSchema: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'] } },
];

const setup: ServerSetup = ctx => {
  const store = ctx.use(StoreService).collection<{ id: string; state: State; /** Keys the person changed since the agent last looked. */ edited: string[]; at: number }>('shared-state');
  const sessions = ctx.use(SessionsService);
  const get = (id: string) => store.get(id)?.state ?? {};

  function put(id: string, state: State, by: 'person' | 'agent'): State {
    sessions.get(id);
    if (!state || typeof state !== 'object' || Array.isArray(state)) throw new HttpError(400, 'It holds named values: send an object');
    if (JSON.stringify(state).length > MAX_SIZE) throw new HttpError(413, `Keep it under ${MAX_SIZE} characters`);
    const was = store.get(id);
    const patch = changes(was?.state ?? {}, state);
    if (!patch.length) return state;
    const keys = patch.map(p => p.path.slice(1).replace(/~1/g, '/').replace(/~0/g, '~'));
    const edited = by === 'person' ? [...new Set([...(was?.edited ?? []), ...keys])] : (was?.edited ?? []).filter(k => !keys.includes(k));
    store.put({ id, state, edited, at: Date.now() });
    sessions.publish(id, { type: 'state-patch', patch });
    return state;
  }

  function patch(id: string, operations: unknown, by: 'person' | 'agent'): State {
    if (!Array.isArray(operations)) throw new HttpError(400, 'patch is a list of JSON Patch operations');
    try {
      return put(id, fastJsonPatch.applyPatch(structuredClone(get(id)), operations as never, true).newDocument, by);
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(400, `That change does not fit: ${(error as Error).message.split('\n')[0]}`);
    }
  }
  sessions.addOpening(id => (store.get(id) ? [{ type: 'state', snapshot: get(id) }] : []));
  ctx.after(BranchHook, ({ from, to }) => void (store.get(from.id) && !store.get(to.id) && store.put({ ...structuredClone(store.get(from.id)!), id: to.id })));
  ctx.provide(SharedStateService, { get, put, patch });

  function call(session: Session, name: string, args: any): string {
    const { id } = session;
    const key = String(args.key ?? '').trim().slice(0, 80);
    const state = get(id);
    if (name === 'draft_read') {
      const was = store.get(id);
      if (was?.edited.length) store.put({ ...was, edited: key ? was.edited.filter(k => k !== key) : [] });
      return JSON.stringify(key ? (state[key] ?? null) : state, null, 2);
    }
    if (!key || ['__proto__', 'constructor', 'prototype'].includes(key)) throw new Error('Name it with key');
    const { [key]: old, ...rest } = state;
    if (name === 'draft_remove') return put(id, rest, 'agent'), 'Removed.';
    if (args.value === undefined) throw new Error('Give a value');
    // Their edit is not lost to a rewrite that never saw it.
    if (store.get(id)?.edited.includes(key)) {
      store.put({ ...store.get(id)!, edited: store.get(id)!.edited.filter(k => k !== key) });
      throw new Error(`The person changed "${key}" since you last read it. It now is:\n${typeof old === 'string' ? old : JSON.stringify(old)}\nWork from that, then write again.`);
    }
    put(id, { ...state, [key]: args.value }, 'agent');
    return 'Written. The person sees it.';
  }

  /**
   * Text the agent is still writing shows as it is written, before the call that saves it runs (AG-UI's
   * predictive state). Only watchers see it; once the call has ended they get what is really kept.
   */
  function preview(id: string): () => void {
    const writing = new Map<string, string>();
    return sessions.watch(id, event => {
      if (event.type === 'open' && event.item.kind === 'call' && event.item.tool.endsWith('draft_write')) writing.set(event.item.id, event.item.args);
      const over = event.type === 'close' ? event.id : event.type === 'kept' && event.event.type === 'step' ? event.event.id : undefined;
      if (over && writing.delete(over)) sessions.publish(id, { type: 'state', snapshot: get(id) });
      if (event.type !== 'append' || event.field !== 'args' || !writing.has(event.id)) return;
      const args = writing.get(event.id)! + event.text;
      writing.set(event.id, args);
      const key = partOf(args, 'key');
      const value = partOf(args, 'value');
      // The name may still be arriving; it is whole once the value has begun.
      if (key && value) sessions.publish(id, { type: 'state-patch', patch: [{ op: 'add', path: pointer(key), value }] });
    });
  }

  sessions.addTools(session => {
    const stop = preview(session.id);
    const server = fileToolServer(join(ctx.dataDir, 'shared-state', session.id), { tools: TOOLS, call: (name, args) => call(session, name, args) });
    return { draft: { ...server, harmless: true, close: async () => (stop(), server.close?.()) } };
  });
  sessions.addContext(session => {
    const state = get(session.id);
    if (!Object.keys(state).length) return '';
    const was = store.get(session.id)!;
    const text = JSON.stringify(state, null, 2);
    return `You and the person keep these named values together (draft_read, draft_write).${was.edited.length ? ` They changed: ${was.edited.join(', ')}.` : ''}\n${text.length <= TOLD ? text : `Names: ${Object.keys(state).join(', ')}. Read them with draft_read.`}`;
  }, 'Shared draft');

  // Told whole at the start of a turn, so their edits are no longer news to it.
  ctx.before(
    TurnHook,
    turn => {
      const was = store.get(turn.session.id);
      if (was?.edited.length && JSON.stringify(was.state, null, 2).length <= TOLD) store.put({ ...was, edited: [] });
      return turn;
    },
    { priority: 100 },
  );

  ctx.route('GET', '/shared-state/:id', ({ params }) => get(sessions.get(params.id!).id));
  ctx.route('POST', '/shared-state/:id', ({ params, body }) => (body.patch ? patch(params.id!, body.patch, 'person') : put(params.id!, body.state, 'person')));
};
export default setup;
