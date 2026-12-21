import type { SessionEvent, Usage } from '@goalkeeper/sdk';
import type { RunnerEvent } from '../sessions/api.ts';

const VERBS: Record<string, [string, string]> = {
  Bash: ['Ran', 'command'],
  Read: ['Read', 'file_path'],
  Edit: ['Edited', 'file_path'],
  Write: ['Wrote', 'file_path'],
  Glob: ['Searched', 'pattern'],
  Grep: ['Searched', 'pattern'],
  WebFetch: ['Fetched', 'url'],
  WebSearch: ['Searched the web for', 'query'],
  // A subagent: what it was handed, so its own steps that follow read as its work.
  Task: ['Delegated', 'description'],
  Agent: ['Delegated', 'description'],
};
const isDelegation = (tool: string) => tool === 'Task' || tool === 'Agent';

/** What an edit or a new file changed, as -/+ lines the chat tints. Long ones are cut. */
function changeOf(tool: string, input: any): string | undefined {
  const lines = (text: unknown, mark: string) => String(text ?? '').split('\n').slice(0, 40).map(l => `${mark} ${l}`);
  if (tool === 'Edit' && typeof input?.new_string === 'string') return [...lines(input.old_string, '-'), ...lines(input.new_string, '+')].join('\n');
  if (tool === 'Write' && typeof input?.content === 'string') return lines(input.content, '+').join('\n');
  return undefined;
}

type Todo = { content?: string; subject?: string; status?: string };
const line = (t: Todo) => `${t.status === 'completed' ? '✓' : t.status === 'in_progress' ? '→' : '○'} ${(t.content ?? t.subject ?? '').split('\n')[0]}`;
/** The agent's plan as a checklist the chat can draw: ✓ done, → doing now, ○ not started. */
const planned = (todos: Todo[]) => ({ verb: 'Planned', target: `${todos.filter(t => t.status === 'completed').length} of ${todos.length} done`, output: todos.map(line).join('\n') });

/** The plan an earlier turn of the conversation left, by the numbers Claude Code gave its tasks. */
export function planFrom(history: SessionEvent[]): Map<string, Todo> {
  const last = history.findLast(e => e.type === 'step' && e.verb === 'Planned') as { output?: string } | undefined;
  return new Map(
    (last?.output?.split('\n') ?? []).map((text, i) => [String(i + 1), { content: text.slice(2), status: text[0] === '✓' ? 'completed' : text[0] === '→' ? 'in_progress' : 'pending' }]),
  );
}

/** Turns Claude Code's stream-json lines into session events. */
export function createParser(workdir: string, emit: (event: RunnerEvent) => void, tasks = new Map<string, Todo>()) {
  const pending = new Map<string, { tool: string; input: any; agent?: string }>();
  const state: { resumeId?: string; error?: string; done?: boolean; usage?: Usage } = {};
  /** Which call each content block of the message being streamed belongs to. */
  const blocks = new Map<string, string>();
  const started = new Set<string>();
  let contextTokens: number | undefined;

  function finish(id: string, block: any) {
    const { tool, input, agent } = pending.get(id)!;
    pending.delete(id);
    const said = Array.isArray(block.content) ? block.content.map((c: any) => c.text ?? '').join('') : String(block.content ?? '');
    const failed = !!block.is_error;
    const pictures = Array.isArray(block.content) ? block.content.flatMap((c: any) => (c.type === 'image' && c.source?.type === 'base64' ? [{ name: '', type: c.source.media_type, data: c.source.data }] : [])) : [];
    const base = { type: 'step' as const, id, ...(pictures.length && { pictures }), ...(agent && { agent }), ...(failed && { call: { tool, failed } }) };
    if (!failed) {
      // Each change to its plan says the whole plan again. Older versions send it as one list, newer ones a task at a time.
      if (tool === 'TodoWrite' && Array.isArray(input?.todos)) return emit({ ...base, ...planned(input.todos) });
      if (tool === 'TaskCreate' || tool === 'TaskUpdate') {
        const number = tool === 'TaskUpdate' ? String(input?.taskId ?? '') : (/#(\d+)/.exec(said)?.[1] ?? String(tasks.size + 1));
        if (input?.status === 'deleted') tasks.delete(number);
        else tasks.set(number, { ...(tasks.get(number) ?? { subject: `Task ${number}` }), ...(input?.subject && { subject: input.subject, content: undefined }), ...(input?.status && { status: input.status }) });
        return emit({ ...base, ...planned([...tasks.values()]) });
      }
    }
    const [verb, key] = VERBS[tool] ?? [tool, 'description'];
    // A hook turned it down: it did not run, so do not say it did.
    const refused = failed && said.startsWith('PreToolUse:');
    const change = failed ? undefined : changeOf(tool, input);
    emit({ ...base, verb: refused ? 'Refused' : verb, target: String(input?.[key] ?? '').replace(`${workdir}/`, ''), output: (change ?? said).slice(0, 4000) });
  }

  const read = (raw: string) => {
    let message: any;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    const agent: string | undefined = message.parent_tool_use_id || undefined;
    const from = agent && { agent };
    if (message.session_id) state.resumeId = message.session_id;
    if (message.type === 'system' && message.subtype === 'compact_boundary') emit({ type: 'compacted' });
    if (message.type === 'result') {
      state.done = true;
      const used = message.usage;
      if (used) {
        const input = (used.input_tokens ?? 0) + (used.cache_read_input_tokens ?? 0) + (used.cache_creation_input_tokens ?? 0);
        const windows = Object.values((message.modelUsage ?? {}) as Record<string, { contextWindow?: number }>).flatMap(m => m.contextWindow ?? []);
        state.usage = { inputTokens: input, outputTokens: used.output_tokens, costUsd: message.total_cost_usd, ...(contextTokens && { contextTokens }), ...(windows.length && { contextWindow: Math.max(...windows) }) };
      }
    }
    if (message.type === 'result' && message.is_error) state.error = message.result || message.subtype;

    if (message.type === 'stream_event') {
      const event = message.event ?? {};
      const key = `${agent ?? ''}:${event.index}`;
      if (event.type === 'content_block_start' && event.content_block?.type === 'tool_use') {
        blocks.set(key, event.content_block.id);
        started.add(event.content_block.id);
        emit({ type: 'call', id: event.content_block.id, tool: event.content_block.name, ...from });
      } else if (event.type === 'content_block_start') blocks.delete(key);
      const delta = event.delta;
      if (delta?.type === 'text_delta') emit({ type: 'delta', text: delta.text, ...from });
      if (delta?.type === 'thinking_delta' && delta.thinking) emit({ type: 'thinking', text: delta.thinking, ...from });
      if (delta?.type === 'input_json_delta' && blocks.has(key)) emit({ type: 'call-args', id: blocks.get(key)!, text: delta.partial_json ?? '' });
    }

    const used = message.type === 'assistant' && !agent ? message.message?.usage : undefined;
    if (used) contextTokens = (used.input_tokens ?? 0) + (used.cache_read_input_tokens ?? 0) + (used.cache_creation_input_tokens ?? 0) + (used.output_tokens ?? 0) || contextTokens;
    const content = message.message?.content;
    if (!Array.isArray(content)) return;
    for (const block of content) {
      if (message.type === 'assistant' && block.type === 'thinking' && block.thinking?.trim()) emit({ type: 'thought', text: block.thinking.trim(), ...from });
      if (message.type === 'assistant' && block.type === 'text' && block.text.trim()) emit({ type: 'text', text: block.text, ...from, ...(block.citations?.length && { sources: block.citations.map((c: any) => ({ title: c.title ?? c.document_title ?? c.url ?? 'Source', url: c.url, quote: c.cited_text })) }) });
      if (message.type === 'assistant' && block.type === 'tool_use') {
        pending.set(block.id, { tool: block.name, input: block.input, agent });
        if (!started.has(block.id)) emit({ type: 'call', id: block.id, tool: block.name, ...from });
        // Said once the call is whole and before it runs; its result follows as a step.
        emit({ type: 'call-ready', id: block.id, input: block.input, ...(isDelegation(block.name) && { subagent: String(block.input?.subagent_type ?? 'Helper') }) });
      }
      if (message.type === 'user' && block.type === 'tool_result' && pending.has(block.tool_use_id)) finish(block.tool_use_id, block);
    }
  };
  return { line: read, state };
}
