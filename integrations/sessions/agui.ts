/**
 * Sessions in AG-UI (https://docs.ag-ui.com), the protocol agents and interfaces share: the feed of a
 * session as its events, and the record of one as its messages. The app's own chat reads the same events
 * another AG-UI client would; what only goalkeeper knows travels in `metadata.goalkeeper`.
 */
import { EventType, type AGUIEvent, type Message, type TokenUsage } from '@ag-ui/core';
import type { SessionEvent, Source, Usage } from '@goalkeeper/sdk';
import type { JsonPatch, LiveEvent, LiveItem } from './api.ts';

type Step = Extract<SessionEvent, { type: 'step' }>;

/** Steps goalkeeper itself takes around the agent, which are phases of the run rather than tool calls. */
const PHASES = /^(Set up|Retried|Fell back|Compacted|Restored|Started|Branched)$/;
const isPhase = (step: Step) => !step.call && PHASES.test(step.verb);

/** An event's lasting id: the one it had while it was written, or its place in the record. */
const idOf = (event: SessionEvent, index: number) => ('id' in event && event.id) || `e${index}`;

/** Where an answer comes from, under the key other AG-UI agents use for it. */
const cited = (sources?: Source[]) => (sources ? { metadata: { citations: sources.map(s => ({ title: s.title, ...(s.url && { source: s.url, location: { type: 'web', url: s.url } }), ...(s.quote && { sourceContent: [{ text: s.quote }] }) })) } } : {});

/** What a step's call was given: its arguments as JSON, or what the step says of it. */
const argsOf = (step: Step) => step.call?.input ?? JSON.stringify(step.target ? { target: step.target } : {});
const toolOf = (step: Step) => step.call?.tool ?? step.verb;
const resultOf = (step: Step) => step.output ?? (step.call?.failed ? 'Failed' : 'Done');

/** A plan's lines (✓ done, → doing, ○ to do) as the steps of an AG-UI activity. */
const planOf = (output: string) => ({
  steps: output.split('\n').map(line => ({ title: line.slice(2), status: line[0] === '✓' ? 'completed' : line[0] === '→' ? 'in_progress' : 'pending' })),
});

export const tokenUsage = (usage: Usage | undefined, model?: string): TokenUsage[] | undefined =>
  usage && (usage.inputTokens !== undefined || usage.outputTokens !== undefined)
    ? [{ ...(model && { model }), ...(usage.inputTokens !== undefined && { inputTokens: usage.inputTokens }), ...(usage.outputTokens !== undefined && { outputTokens: usage.outputTokens }) }]
    : undefined;

/** The conversation so far as AG-UI messages. Failed tries and phases are part of runs, not of it. */
export function toMessages(events: SessionEvent[]): Message[] {
  const messages: Message[] = [];
  let planAt = -1;
  events.forEach((event, index) => {
    const id = idOf(event, index);
    const by = 'agent' in event && event.agent ? { subagentRunId: event.agent } : {};
    if (event.type === 'user') messages.push({ id, role: 'user', content: event.files ? `${event.text}\n(Attached: ${event.files.map(f => f.name).join(', ')})` : event.text });
    if (event.type === 'text') messages.push({ id, role: 'assistant', content: event.text, ...cited(event.sources), ...by });
    if (event.type === 'thought') messages.push({ id, role: 'reasoning', content: event.text, ...by });
    if (event.type !== 'step' || isPhase(event)) return;
    messages.push({ id: `${id}:call`, role: 'assistant', toolCalls: [{ id, type: 'function', function: { name: toolOf(event), arguments: argsOf(event) } }], ...by });
    messages.push({ id: `${id}:result`, role: 'tool', toolCallId: id, content: resultOf(event), ...(event.call?.failed && { error: resultOf(event) }), ...by });
    if (event.verb === 'Planned' && event.output) {
      // One plan, in its latest state, where it was last changed.
      if (planAt >= 0) messages.splice(planAt, 1);
      planAt = messages.push({ id: 'plan', role: 'activity', activityType: 'PLAN', content: planOf(event.output) }) - 1;
    }
  });
  return messages;
}

/**
 * Translates one watcher's feed. AG-UI wants every opened message, call and phase closed before a run ends,
 * so `finish` closes what is left; `mark` adds goalkeeper's own record of each event for the app.
 */
export function createTranslator({ mark = false }: { mark?: boolean } = {}) {
  const open = new Map<string, LiveItem>();
  const agents = new Set<string>();
  let plan: { title: string; status: string }[] | undefined;
  const by = (agent?: string) => (agent && agents.has(agent) ? { subagentRunId: agent } : {});
  const at = (timestamp: number) => ({ timestamp });

  function starts(item: LiveItem): AGUIEvent[] {
    const who = by(item.agent);
    if (item.kind === 'text') return [{ type: EventType.TEXT_MESSAGE_START, messageId: item.id, role: 'assistant', ...at(item.at), ...who }];
    if (item.kind === 'thought')
      return [
        { type: EventType.REASONING_START, messageId: item.id, ...at(item.at), ...who },
        { type: EventType.REASONING_MESSAGE_START, messageId: item.id, role: 'reasoning', ...who },
      ];
    return [{ type: EventType.TOOL_CALL_START, toolCallId: item.id, toolCallName: item.tool, ...at(item.at), ...who }];
  }
  const says = (item: LiveItem, delta: string): AGUIEvent[] => {
    if (!delta) return [];
    const who = by(item.agent);
    if (item.kind === 'text') return [{ type: EventType.TEXT_MESSAGE_CONTENT, messageId: item.id, delta, ...who }];
    if (item.kind === 'thought') return [{ type: EventType.REASONING_MESSAGE_CONTENT, messageId: item.id, delta, ...who }];
    return [{ type: EventType.TOOL_CALL_ARGS, toolCallId: item.id, delta, ...who }];
  };
  const ends = (item: LiveItem, sources?: Source[]): AGUIEvent[] => {
    const who = by(item.agent);
    if (item.kind === 'text') return [{ type: EventType.TEXT_MESSAGE_END, messageId: item.id, ...cited(sources), ...who }];
    if (item.kind === 'thought') return [{ type: EventType.REASONING_MESSAGE_END, messageId: item.id, ...who }, { type: EventType.REASONING_END, messageId: item.id, ...who }];
    return item.label ? [] : [{ type: EventType.TOOL_CALL_END, toolCallId: item.id, ...who }];
  };

  function ready(item: LiveItem & { kind: 'call' }, label: string, input: string | undefined, subagent?: string): AGUIEvent[] {
    // Arguments that streamed are already with the reader; ones that came whole are not.
    const out = [...(item.args ? [] : says(item, input ?? '{}')), ...ends(item)];
    Object.assign(item, { label, subagent });
    const events: AGUIEvent[] = [...out, { type: EventType.CUSTOM, name: 'goalkeeper.call', value: { toolCallId: item.id, label, ...(subagent && { subagent }), ...(input && { input }) }, ...by(item.agent) }];
    if (subagent) {
      agents.add(item.id);
      events.push({ type: EventType.SUBAGENT_STARTED, subagentRunId: item.id, name: subagent, description: label, parentToolCallId: item.id, ...(item.agent && agents.has(item.agent) && { parentSubagentRunId: item.agent }) });
    }
    return events;
  }

  function planned(output: string): AGUIEvent[] {
    const { steps } = planOf(output);
    const before = plan;
    plan = steps;
    // The same steps further along: only what moved.
    if (before && before.length === steps.length && before.every((s, i) => s.title === steps[i]!.title)) {
      const patch: JsonPatch = steps.flatMap((s, i) => (s.status === before[i]!.status ? [] : [{ op: 'replace' as const, path: `/steps/${i}/status`, value: s.status }]));
      return patch.length ? [{ type: EventType.ACTIVITY_DELTA, messageId: 'plan', activityType: 'PLAN', patch: patch as never }] : [];
    }
    return [{ type: EventType.ACTIVITY_SNAPSHOT, messageId: 'plan', activityType: 'PLAN', content: { steps }, replace: true }];
  }

  function kept(event: SessionEvent, index: number): AGUIEvent[] {
    const id = idOf(event, index);
    if (event.type === 'user')
      return [
        { type: EventType.TEXT_MESSAGE_START, messageId: id, role: 'user', ...at(event.at) },
        { type: EventType.TEXT_MESSAGE_CONTENT, messageId: id, delta: event.text },
        { type: EventType.TEXT_MESSAGE_END, messageId: id },
      ];
    if (event.type === 'error') return [{ type: EventType.CUSTOM, name: 'goalkeeper.error', value: { message: event.text } }];
    if (event.type === 'turn') return [{ type: EventType.CUSTOM, name: 'goalkeeper.turn', value: { ms: event.ms, ...(event.usage && { usage: event.usage }), ...(event.model && { model: event.model }) } }];
    if (event.type === 'step' && isPhase(event)) {
      const stepName = `${event.verb} ${event.target}`.trim();
      return [{ type: EventType.STEP_STARTED, stepName, ...at(event.at) }, { type: EventType.STEP_FINISHED, stepName }];
    }
    const seen = open.get(id);
    open.delete(id);
    const agent = event.agent ?? seen?.agent;
    if (event.type !== 'step') {
      const item: LiveItem = seen ?? { kind: event.type, id, text: event.text, at: event.at, agent };
      // A runner may finish with more than it streamed.
      const rest = seen && seen.kind !== 'call' && event.text.startsWith(seen.text) ? event.text.slice(seen.text.length) : '';
      const closed = ends(item, event.type === 'text' ? event.sources : undefined);
      return seen ? [...says(item, rest), ...closed] : [...starts(item), ...says(item, event.text), ...closed];
    }
    const item = (seen ?? { kind: 'call', id, tool: toolOf(event), args: '', output: '', at: event.at, agent }) as LiveItem & { kind: 'call' };
    const failed = event.call?.failed;
    return [
      ...(seen ? [] : starts(item)),
      ...(item.label ? [] : ready(item, `${event.verb} ${event.target}`.trim(), argsOf(event), event.call?.subagent)),
      ...(agents.has(id)
        ? [failed ? { type: EventType.SUBAGENT_ERROR as const, subagentRunId: id, message: resultOf(event) } : { type: EventType.SUBAGENT_FINISHED as const, subagentRunId: id, result: resultOf(event), outcome: { type: 'success' as const } }]
        : []),
      { type: EventType.TOOL_CALL_RESULT, messageId: `${id}:result`, toolCallId: id, role: 'tool', content: resultOf(event), ...by(agent) },
      ...(event.verb === 'Planned' && event.output ? planned(event.output) : []),
    ];
  }

  function translate(event: LiveEvent): AGUIEvent[] {
    switch (event.type) {
      case 'open':
        open.set(event.item.id, { ...event.item });
        return starts(event.item);
      case 'append': {
        const item = open.get(event.id);
        if (!item) return [];
        if (event.field === 'output') return [{ type: EventType.CUSTOM, name: 'goalkeeper.call.output', value: { toolCallId: item.id, delta: event.text }, ...by(item.agent) }];
        if (item.kind === 'call') item.args += event.text;
        else item.text += event.text;
        return says(item, event.text);
      }
      case 'ready': {
        const item = open.get(event.id);
        return item?.kind === 'call' ? ready(item, event.label, event.input, event.subagent) : [];
      }
      case 'close': {
        const item = open.get(event.id);
        open.delete(event.id);
        if (!item) return [];
        return [...ends(item), ...(agents.has(item.id) ? [{ type: EventType.SUBAGENT_ERROR as const, subagentRunId: item.id, message: 'Stopped' }] : []), { type: EventType.CUSTOM, name: 'goalkeeper.dropped', value: { id: item.id } }];
      }
      case 'kept': {
        const out = kept(event.event, event.index);
        // The last of the events it became says that the record now holds it.
        if (mark) {
          const last = out.at(-1);
          const metadata = { goalkeeper: { index: event.index, event: event.event } };
          if (last) out[out.length - 1] = { ...last, metadata: { ...last.metadata, ...metadata } } as AGUIEvent;
          else out.push({ type: EventType.CUSTOM, name: 'goalkeeper.kept', value: null, metadata });
        }
        return out;
      }
      case 'session': {
        const { id, title, status, activity, usage, hasChanges, updatedAt } = event.session;
        return [{ type: EventType.CUSTOM, name: 'goalkeeper.session', value: { id, title, status, activity, updatedAt, ...(usage && { usage }), ...(hasChanges !== undefined && { hasChanges }) } }];
      }
      case 'pause':
        return [{ type: EventType.CUSTOM, name: 'goalkeeper.paused', value: event.pause }];
      case 'unpause':
        return [{ type: EventType.CUSTOM, name: 'goalkeeper.resumed', value: { id: event.id } }];
      case 'state':
        return [{ type: EventType.STATE_SNAPSHOT, snapshot: event.snapshot }];
      case 'state-patch':
        return [{ type: EventType.STATE_DELTA, delta: event.patch as never }];
      case 'activity':
        return [{ type: EventType.ACTIVITY_SNAPSHOT, messageId: event.id, activityType: event.activity, content: event.content, replace: true }];
      case 'activity-patch':
        return [{ type: EventType.ACTIVITY_DELTA, messageId: event.id, activityType: event.activity, patch: event.patch as never }];
      case 'custom':
        return [{ type: EventType.CUSTOM, name: event.name, value: event.value }];
    }
  }

  return {
    translate,
    /** For a watcher who arrives partway: what is under way, as if they had seen it begin. */
    catchUp: (items: LiveItem[]): AGUIEvent[] =>
      items.flatMap(item => {
        const fresh: LiveItem = item.kind === 'call' ? { ...item, label: undefined } : { ...item };
        open.set(item.id, fresh);
        const said = says(fresh, fresh.kind === 'call' ? fresh.args : fresh.text);
        const out = [...starts(fresh), ...said];
        if (item.kind === 'call') {
          if (item.label) out.push(...ready(fresh as LiveItem & { kind: 'call' }, item.label, item.args || undefined, item.subagent));
          if (item.output) out.push({ type: EventType.CUSTOM, name: 'goalkeeper.call.output', value: { toolCallId: item.id, delta: item.output }, ...by(item.agent) });
        }
        return out;
      }),
    finish: (): AGUIEvent[] => {
      // A helper cut off by the end of the run is waiting, and goes on under the same id in the next.
      const left = [...open.values()].reverse().flatMap(item => [...ends(item), ...(agents.has(item.id) ? [{ type: EventType.SUBAGENT_FINISHED as const, subagentRunId: item.id, outcome: { type: 'suspended' as const } }] : [])]);
      open.clear();
      return left;
    },
  };
}

/** One event as server-sent events carry it. */
export const sse = (event: AGUIEvent, id?: string) => `${id ? `id: ${id}\n` : ''}data: ${JSON.stringify(event)}\n\n`;
