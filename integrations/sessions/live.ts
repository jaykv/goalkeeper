/**
 * What each session is in the middle of, and a feed of it for whoever is watching: words as they are
 * written, a tool call as its arguments arrive and its output prints, then the finished event that is kept.
 * In memory only. A restart ends every turn anyway.
 */
import { randomUUID } from 'node:crypto';
import type { Session, SessionEvent } from '@goalkeeper/sdk';
import type { FeedExtra, LiveEvent, LiveItem, Pause } from './api.ts';

/** Pieces are gathered this long, so a fast model does not become a thousand messages. */
const GATHER_MS = 40;
/** An unfinished word is held back up to this long, in case it is the start of a secret. */
const HOLD = 2000;

interface Piece {
  /** Everything received, before cleaning. */
  raw: string;
  /** What watchers have been given, after it. */
  sent: string;
}

interface Now {
  items: LiveItem[];
  pieces: Map<string, Piece & { item: LiveItem; field: 'text' | 'args' | 'output' }>;
  timer?: ReturnType<typeof setTimeout>;
}

/** `clean` is what the mods make of text before a person may read it; undefined withholds it. */
export function createLive(clean: (sessionId: string, text: string) => string | undefined) {
  const sessions = new Map<string, Now>();
  const pauses = new Map<string, Pause[]>();
  const watchers = new Map<string, Set<{ see: (event: LiveEvent) => void; ended?: () => void }>>();

  const now = (id: string) => {
    let found = sessions.get(id);
    if (!found) sessions.set(id, (found = { items: [], pieces: new Map() }));
    return found;
  };
  const tell = (id: string, event: LiveEvent) => {
    for (const w of [...(watchers.get(id) ?? [])]) {
      try {
        w.see(event);
      } catch (error) {
        console.error('A session watcher failed:', error);
      }
    }
  };

  /** Hands on what is new. A word still being written stays back unless `whole`. */
  function flush(id: string, whole = false) {
    const state = sessions.get(id);
    if (!state) return;
    clearTimeout(state.timer);
    state.timer = undefined;
    for (const piece of state.pieces.values()) {
      const tail = whole ? 0 : (/[\x21-\x7e]*$/.exec(piece.raw)?.[0].length ?? 0);
      const text = clean(id, tail && tail < HOLD ? piece.raw.slice(0, -tail) : piece.raw);
      if (text === undefined || text === piece.sent) continue;
      const more = text.startsWith(piece.sent) ? text.slice(piece.sent.length) : '';
      piece.sent = text;
      (piece.item as unknown as Record<string, string>)[piece.field] = text;
      if (more) tell(id, { type: 'append', id: piece.item.id, field: piece.field, text: more });
    }
  }

  function write(id: string, item: LiveItem, field: 'text' | 'args' | 'output', text: string) {
    const state = now(id);
    const key = `${item.id}:${field}`;
    const piece = state.pieces.get(key) ?? { raw: '', sent: '', item, field };
    piece.raw += text;
    state.pieces.set(key, piece);
    state.timer ??= setTimeout(() => flush(id), GATHER_MS);
  }

  function open(id: string, item: LiveItem) {
    flush(id, true);
    now(id).items.push(item);
    tell(id, { type: 'open', item: { ...item } });
  }

  const find = (id: string, itemId: string) => sessions.get(id)?.items.find(i => i.id === itemId);

  function close(id: string, itemId: string) {
    const state = sessions.get(id);
    if (!state) return;
    state.items = state.items.filter(i => i.id !== itemId);
    for (const [key, piece] of state.pieces) if (piece.item.id === itemId) state.pieces.delete(key);
  }

  return {
    find,
    close(id: string, itemId: string) {
      close(id, itemId);
      tell(id, { type: 'close', id: itemId });
    },
    /** Adds to the words or thoughts an agent is writing, starting them if need be. */
    say(id: string, kind: 'text' | 'thought', text: string, agent?: string) {
      const begun = sessions.get(id)?.items.find(i => i.kind === kind && i.agent === agent);
      const item: LiveItem = begun ?? { kind, id: randomUUID(), text: '', at: Date.now(), agent };
      if (!begun) open(id, item);
      write(id, item, 'text', text);
    },
    /** The words or thoughts being written that a finished event completes. */
    writing: (id: string, kind: 'text' | 'thought', agent?: string) => sessions.get(id)?.items.find(i => i.kind === kind && i.agent === agent),
    call(id: string, call: { id: string; tool: string; agent?: string }) {
      if (!find(id, call.id)) open(id, { kind: 'call', id: call.id, tool: call.tool, args: '', output: '', at: Date.now(), agent: call.agent });
    },
    add(id: string, itemId: string, field: 'args' | 'output', text: string) {
      const item = find(id, itemId);
      if (item?.kind === 'call') write(id, item, field, text);
    },
    /** A call's arguments are whole: it is about to run. */
    ready(id: string, itemId: string, label: string, input: string | undefined, subagent?: string) {
      const item = find(id, itemId);
      if (item?.kind !== 'call' || item.label) return;
      flush(id, true);
      Object.assign(item, { label, subagent, args: input ?? item.args });
      sessions.get(id)!.pieces.delete(`${itemId}:args`);
      tell(id, { type: 'ready', id: itemId, label, subagent, input });
    },
    /** Everything said so far by the main agent in the reply it is writing. */
    text(id: string) {
      const state = sessions.get(id);
      const item = state?.items.find(i => i.kind === 'text' && !i.agent);
      return (item && state!.pieces.get(`${item.id}:text`)?.raw) ?? '';
    },
    kept(id: string, index: number, event: SessionEvent) {
      flush(id, true);
      if ('id' in event && event.id) close(id, event.id);
      tell(id, { type: 'kept', index, event });
    },
    /** What was under way will not finish: the try failed, or the turn ended. */
    drop(id: string) {
      const items = sessions.get(id)?.items ?? [];
      clearTimeout(sessions.get(id)?.timer);
      sessions.delete(id);
      for (const item of items) tell(id, { type: 'close', id: item.id });
    },
    session: (session: Session) => tell(session.id, { type: 'session', session }),
    publish: (id: string, extra: FeedExtra) => {
      flush(id);
      tell(id, extra);
    },
    pause(id: string, pause: Pause) {
      flush(id);
      pauses.set(id, [...(pauses.get(id) ?? []), pause]);
      const { answer: _, ...shown } = pause;
      tell(id, { type: 'pause', pause: shown });
      return () => {
        const left = (pauses.get(id) ?? []).filter(p => p !== pause);
        if (left.length) pauses.set(id, left);
        else pauses.delete(id);
        tell(id, { type: 'unpause', id: pause.id });
      };
    },
    pauses: (id: string) => pauses.get(id) ?? [],
    items: (id: string): LiveItem[] => (sessions.get(id)?.items ?? []).map(i => ({ ...i })),
    watch(id: string, see: (event: LiveEvent) => void, ended?: () => void) {
      const entry = { see, ended };
      const all = watchers.get(id) ?? new Set();
      watchers.set(id, all.add(entry));
      return () => {
        all.delete(entry);
        if (!all.size && watchers.get(id) === all) watchers.delete(id);
      };
    },
    shutdown() {
      for (const all of watchers.values()) for (const w of [...all]) w.ended?.();
      watchers.clear();
      for (const state of sessions.values()) clearTimeout(state.timer);
    },
  };
}
