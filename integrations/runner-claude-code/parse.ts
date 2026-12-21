import type { Usage } from '@goalkeeper/sdk';
import { progressLabel, type RunnerEvent } from '../sessions/api.ts';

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

/** What an edit or a new file changed, as -/+ lines the chat tints. Long ones are cut. */
function changeOf(tool: string, input: any): string | undefined {
  const lines = (text: unknown, mark: string) => String(text ?? '').split('\n').slice(0, 40).map(l => `${mark} ${l}`);
  if (tool === 'Edit' && typeof input?.new_string === 'string') return [...lines(input.old_string, '-'), ...lines(input.new_string, '+')].join('\n');
  if (tool === 'Write' && typeof input?.content === 'string') return lines(input.content, '+').join('\n');
  return undefined;
}

/** Turns Claude Code's stream-json lines into session events. */
export function createParser(workdir: string, emit: (event: RunnerEvent) => void) {
  const pending = new Map<string, { verb: string; target: string; plan?: string }>();
  const state: { resumeId?: string; error?: string; done?: boolean; usage?: Usage } = {};
  let thinking = false;
  const line = (raw: string) => {
    let message: any;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (message.session_id) state.resumeId = message.session_id;
    if (message.type === 'system' && message.subtype === 'compact_boundary') emit({ type: 'compacted' });
    if (message.type === 'result') {
      state.done = true;
      const used = message.usage;
      if (used) {
        const input = (used.input_tokens ?? 0) + (used.cache_read_input_tokens ?? 0) + (used.cache_creation_input_tokens ?? 0);
        state.usage = { inputTokens: input, outputTokens: used.output_tokens, costUsd: message.total_cost_usd };
      }
    }
    if (message.type === 'result' && message.is_error) state.error = message.result || message.subtype;
    const delta = message.type === 'stream_event' && !message.parent_tool_use_id ? message.event?.delta : undefined;
    if (delta?.type === 'text_delta') (thinking = false), emit({ type: 'delta', text: delta.text });
    // Said once as it starts reasoning, so the wait reads as thinking rather than nothing.
    if (delta?.type === 'thinking_delta' && !thinking) (thinking = true), emit({ type: 'progress', label: 'Thinking' });
    const content = message.message?.content;
    if (!Array.isArray(content)) return;
    for (const block of content) {
      if (message.type === 'assistant' && block.type === 'thinking' && block.thinking?.trim()) {
        emit({ type: 'thought', text: block.thinking.trim() });
      }
      if (message.type === 'assistant' && block.type === 'text' && block.text.trim()) {
        emit({ type: 'text', text: block.text });
      }
      if (message.type === 'assistant' && block.type === 'tool_use') {
        thinking = false;
        const [verb, key] = VERBS[block.name] ?? [block.name, 'description'];
        const todos: { content?: string; status?: string }[] | undefined = block.name === 'TodoWrite' && Array.isArray(block.input?.todos) ? block.input.todos : undefined;
        if (todos) {
          // Its plan, as a checklist the chat can draw: ✓ done, → doing now, ○ not started.
          const plan = todos.map(t => `${t.status === 'completed' ? '✓' : t.status === 'in_progress' ? '→' : '○'} ${t.content ?? ''}`).join('\n');
          pending.set(block.id, { verb: 'Planned', target: `${todos.filter(t => t.status === 'completed').length} of ${todos.length} done`, plan });
        } else pending.set(block.id, { verb, target: String(block.input?.[key] ?? '').replace(`${workdir}/`, ''), plan: changeOf(block.name, block.input) });
        // Said once the call is whole and before it runs; its result follows as a step.
        emit({ type: 'progress', label: progressLabel(block.name, block.input, workdir) });
      }
      if (message.type === 'user' && block.type === 'tool_result') {
        const found = pending.get(block.tool_use_id);
        if (!found) continue;
        pending.delete(block.tool_use_id);
        const { plan, ...step } = found;
        // A plan, or what an edit changed, says more than the tool's "file updated"; a failure keeps its own words.
        if (plan !== undefined && !block.is_error) {
          emit({ type: 'step', ...step, output: plan });
          continue;
        }
        const output = Array.isArray(block.content) ? block.content.map((c: any) => c.text ?? '').join('') : String(block.content ?? '');
        // A hook turned it down: it did not run, so do not say it did.
        const refused = block.is_error && output.startsWith('PreToolUse:');
        emit({ type: 'step', ...step, ...(refused && { verb: 'Refused' }), output: output.slice(0, 4000) });
      }
    }
  };
  return { line, state };
}
