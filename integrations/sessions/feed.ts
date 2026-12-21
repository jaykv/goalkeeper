/** The chat's side of a session's AG-UI stream: events in, what the chat draws out. No server code: the page loads it. */
import type { AGUIEvent } from '@ag-ui/core';
import fastJsonPatch from 'fast-json-patch';
import type { Session, SessionEvent } from '@goalkeeper/sdk';
import type { LiveItem, Queued } from './api.ts';

const { applyPatch } = fastJsonPatch;

export interface Feed {
  events: SessionEvent[];
  live: LiveItem[];
  /** What has changed about the session itself since the page read it. */
  session: Partial<Session>;
  queued?: Queued[];
  /** What its person and agent keep together, as it stands this moment. */
  state?: Record<string, unknown>;
  /** What the agent drew while you watched, by id: an activity of the protocol other than its plan. */
  drawn: Record<string, { type: string; content: Record<string, unknown> }>;
  /** What it is stopped for until a person answers. */
  paused: string[];
  /** The stream skipped something it should have sent: read the session again. */
  lost?: boolean;
}

export const emptyFeed = (events: SessionEvent[]): Feed => ({ events, live: [], session: {}, drawn: {}, paused: [] });

/** What an event carries for goalkeeper's own pages. */
type Marked = { metadata?: { goalkeeper?: { index: number; event: SessionEvent } } };

/** Reads one event into the feed. Returns a new feed when anything a person sees has changed. */
export function read(feed: Feed, raw: AGUIEvent): Feed {
  // EventType is an enum with these very names; the names keep its schema library out of the page.
  const event = raw as { type: string } & Record<string, any> & Marked;
  const patch = (id: string, change: (item: LiveItem) => Partial<LiveItem>): Feed => ({
    ...feed,
    live: feed.live.map(item => (item.id === id ? ({ ...item, ...change(item) } as LiveItem) : item)),
  });
  const begin = (item: LiveItem): Feed => (feed.live.some(i => i.id === item.id) ? feed : { ...feed, live: [...feed.live, item] });
  const agent = event.subagentRunId as string | undefined;
  const at = (event.timestamp as number | undefined) ?? Date.now();

  const kept = event.metadata?.goalkeeper;
  if (kept) {
    if (kept.index < feed.events.length) return feed;
    if (kept.index > feed.events.length) return { ...feed, lost: true };
    const id = 'id' in kept.event ? kept.event.id : undefined;
    return { ...feed, events: [...feed.events, kept.event], live: feed.live.filter(i => i.id !== id) };
  }
  switch (event.type) {
    case 'TEXT_MESSAGE_START':
      return event.role === 'user' ? feed : begin({ kind: 'text', id: event.messageId, text: '', at, agent });
    case 'REASONING_START':
      return begin({ kind: 'thought', id: event.messageId, text: '', at, agent });
    case 'TEXT_MESSAGE_CONTENT':
    case 'REASONING_MESSAGE_CONTENT':
      return patch(event.messageId, i => (i.kind === 'call' ? {} : { text: i.text + event.delta }));
    case 'TOOL_CALL_START':
      return begin({ kind: 'call', id: event.toolCallId, tool: event.toolCallName, args: '', output: '', at, agent });
    case 'TOOL_CALL_ARGS':
      return patch(event.toolCallId, i => (i.kind === 'call' ? { args: i.args + event.delta } : {}));
    case 'STATE_SNAPSHOT':
      return { ...feed, state: event.snapshot };
    case 'STATE_DELTA': {
      try {
        return { ...feed, state: applyPatch(structuredClone(feed.state ?? {}), event.delta).newDocument };
      } catch {
        return { ...feed, lost: true };
      }
    }
    case 'ACTIVITY_SNAPSHOT':
      return event.activityType === 'PLAN' ? feed : { ...feed, drawn: { ...feed.drawn, [event.messageId]: { type: event.activityType, content: event.content } } };
    case 'ACTIVITY_DELTA': {
      const was = feed.drawn[event.messageId];
      if (!was) return feed;
      try {
        return { ...feed, drawn: { ...feed.drawn, [event.messageId]: { ...was, content: applyPatch(structuredClone(was.content), event.patch).newDocument } } };
      } catch {
        return { ...feed, lost: true };
      }
    }
    case 'CUSTOM':
      break;
    default:
      return feed;
  }
  const value = event.value ?? {};
  switch (event.name) {
    case 'goalkeeper.call':
      return patch(value.toolCallId, () => ({ label: value.label, subagent: value.subagent, ...(value.input && { args: value.input }) }));
    case 'goalkeeper.call.output':
      return patch(value.toolCallId, i => (i.kind === 'call' ? { output: i.output + value.delta } : {}));
    case 'goalkeeper.dropped':
      return { ...feed, live: feed.live.filter(i => i.id !== value.id) };
    case 'goalkeeper.session':
      return { ...feed, session: value };
    case 'goalkeeper.paused':
      return { ...feed, paused: [...feed.paused, value.id] };
    case 'goalkeeper.resumed':
      return { ...feed, paused: feed.paused.filter(id => id !== value.id) };
    case 'goalkeeper.queued':
      return { ...feed, queued: value };
    default:
      return feed;
  }
}

/** A string argument of a call whose JSON is still arriving: as much of it as is there. */
export function partOf(args: string, ...names: string[]): string | undefined {
  for (const name of names) {
    const found = new RegExp(`"${name}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)`, 's').exec(args)?.[1];
    if (found === undefined) continue;
    try {
      return JSON.parse(`"${found}"`);
    } catch {
      // Cut in the middle of an escape such as \u00e9.
      return found.replace(/\\u[0-9a-f]{0,3}$/i, '').replace(/\\n/g, '\n').replace(/\\t/g, '  ').replace(/\\(.)/g, '$1');
    }
  }
  return undefined;
}
