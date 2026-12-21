import { describe, expect, it } from 'vitest';
import { progressLabel } from '../integrations/sessions/api.ts';
import { createParser } from '../integrations/runner-claude-code/parse.ts';
import type { RunnerEvent } from '../integrations/sessions/api.ts';
import { gitRepo, product, until } from './helpers.ts';

describe('tool progress labels', () => {
  it('says what a tool is about to do in a few words', () => {
    expect(progressLabel('Write', { file_path: '/w/src/Share.tsx', content: '…' }, '/w')).toBe('Writing Share.tsx');
    expect(progressLabel('mastra_workspace_edit_file', { path: 'a/b.ts' })).toBe('Editing b.ts');
    expect(progressLabel('Bash', { command: 'pnpm test', description: 'Run the tests' })).toBe('Run the tests');
    expect(progressLabel('Bash', { command: 'pnpm test\necho done' })).toBe('Running pnpm test');
    expect(progressLabel('Grep', { pattern: 'TODO' })).toBe('Searching for TODO');
    expect(progressLabel('mcp__github__create_issue', { title: 'x' })).toBe('create issue');
    expect(progressLabel('label_issue', { description: 'Labelling issue 42' })).toBe('Labelling issue 42');
  });

  it('comes from Claude Code before the tool runs, then the step is kept', () => {
    const events: RunnerEvent[] = [];
    const { line } = createParser('/w', e => events.push(e));
    line(JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Write', input: { file_path: '/w/notes.md', content: 'x' } }] } }));
    expect(events).toEqual([
      { type: 'call', id: 't1', tool: 'Write' },
      { type: 'call-ready', id: 't1', input: { file_path: '/w/notes.md', content: 'x' } },
    ]);
    line(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] } }));
    expect(events.at(-1)).toMatchObject({ type: 'step', verb: 'Wrote', target: 'notes.md' });
  });

  it('shows as the session\'s activity while it works, and is not kept in the chat', async () => {
    let release!: () => void;
    const { call } = await product(async ({ emit }) => {
      emit({ type: 'progress', label: 'Writing index.html' });
      await new Promise<void>(r => (release = r));
      emit({ type: 'step', verb: 'Wrote', target: 'index.html' });
    });
    const { id: repoId } = await call('POST', '/repos', { path: gitRepo() });
    const { id } = await call('POST', '/sessions', { prompt: 'Make a page', repoId });
    const busy = await until(async () => {
      const s = await call('GET', `/sessions/${id}`);
      const session = s.session ?? s;
      return session.activity === 'Writing index.html' && s;
    });
    expect(busy).toBeTruthy();
    release();
    const done = await until(async () => {
      const s = await call('GET', `/sessions/${id}`);
      return (s.session ?? s).status !== 'working' && s;
    });
    expect(JSON.stringify(done.events)).not.toContain('progress');
  });
});
