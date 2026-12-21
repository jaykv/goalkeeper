import { every } from '../packages/sdk/src/primitives.ts';
import { payload as pushPayload } from '../integrations/web-push/server.ts';
import type { Decision } from '@goalkeeper/sdk';
import { message as ntfyMessage } from '../integrations/ntfy/server.ts';
import { describe, expect, it } from 'vitest';
import { parsePlan } from '../integrations/bots/plan.ts';
import { measure, verdict } from '../integrations/checks/measure.ts';
import { createParser } from '../integrations/runner-claude-code/parse.ts';
import { splitPages } from '../integrations/wiki/server.ts';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmp } from './helpers.ts';

describe('checks', () => {
  it('hold only when every run beats every earlier run', () => {
    expect(verdict([1, 1, 1], [2, 2, 2], 'up')).toBe('held');
    expect(verdict([5, 6, 5], [4, 4, 4], 'down')).toBe('held');
    expect(verdict([1, 3, 2], [4, 2, 5], 'up')).toBe('noisy');
    expect(verdict([2, 2, 2], [2, 2, 2], 'up')).toBe('not-held');
    expect(verdict([2], [3], 'up')).toBe('pending');
  });

  it('measure inside a sandbox that cannot write outside the copy', async () => {
    const work = tmp();
    const outside = join(process.env.HOME!, `.goalkeeper-test-${process.pid}`);
    expect(await measure('echo "took 42"', work)).toEqual([42, 42, 42]);
    await expect(measure(`echo x > ${outside} && echo 1`, work)).rejects.toThrow('measure failed');
    expect(existsSync(outside)).toBe(false);
  });
});

describe('a Bot plan', () => {
  it('is the last json block, capped at three delegations', () => {
    const item = { title: 't', task: 't', expectation: 'e' };
    const plan = parsePlan('```json\n{}\n```\n```json\n' + JSON.stringify({ delegate: [item, item, item, item] }) + '\n```');
    expect(plan.delegate).toHaveLength(3);
    expect(() => parsePlan('no plan')).toThrow('without a plan');
    expect(() => parsePlan('```json\n{"delegate":[{"title":"x"}]}\n```')).toThrow();
  });
});

describe('Claude Code output', () => {
  it('becomes text and steps', () => {
    const events: any[] = [];
    const live: any[] = [];
    const parser = createParser('/w', e => (['step', 'text', 'thought'].includes(e.type) ? events : live).push(e));
    parser.line('{"type":"system","subtype":"init","session_id":"abc"}');
    parser.line('{"type":"assistant","message":{"content":[{"type":"tool_use","id":"1","name":"Read","input":{"file_path":"/w/a.ts"}}]}}');
    parser.line('{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"1","content":"body"}]}}');
    parser.line('{"type":"assistant","message":{"content":[{"type":"thinking","thinking":" It reads fine. "},{"type":"thinking","thinking":""},{"type":"text","text":"Done"}]}}');
    parser.line('{"type":"stream_event","event":{"delta":{"type":"thinking_delta","thinking":"a"}}}');
    parser.line('{"type":"stream_event","event":{"delta":{"type":"thinking_delta","thinking":"b"}}}');
    parser.line('{"type":"assistant","message":{"content":[{"type":"tool_use","id":"2","name":"TodoWrite","input":{"todos":[{"content":"Read","status":"completed"},{"content":"Fix","status":"in_progress"},{"content":"Test","status":"pending"}]}}]}}');
    parser.line('{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"2","content":"Todos have been modified"}]}}');
    parser.line('{"type":"assistant","message":{"content":[{"type":"tool_use","id":"3","name":"Edit","input":{"file_path":"/w/a.ts","old_string":"a","new_string":"b\\nc"}}]}}');
    parser.line('{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"3","content":"updated"}]}}');
    parser.line('not json');
    expect(parser.state.resumeId).toBe('abc');
    expect(live.filter(e => e.type === 'thinking').map(e => e.text)).toEqual(['a', 'b']);
    expect(events).toEqual([
      { type: 'step', id: '1', verb: 'Read', target: 'a.ts', output: 'body' },
      { type: 'thought', text: 'It reads fine.' },
      { type: 'text', text: 'Done' },
      { type: 'step', id: '2', verb: 'Planned', target: '1 of 3 done', output: '✓ Read\n→ Fix\n○ Test' },
      { type: 'step', id: '3', verb: 'Edited', target: 'a.ts', output: '- a\n+ b\n+ c' },
    ]);
  });

  it('streams a call’s arguments, names helpers, and keeps the plan newer versions send a task at a time', () => {
    const events: any[] = [];
    const { line, state } = createParser('/w', e => events.push(e));
    const send = (m: object) => line(JSON.stringify(m));
    const tool = (id: string, name: string, input: object, parent?: string) => send({ type: 'assistant', parent_tool_use_id: parent, message: { content: [{ type: 'tool_use', id, name, input }] } });
    const result = (id: string, content: string, parent?: string) => send({ type: 'user', parent_tool_use_id: parent, message: { content: [{ type: 'tool_result', tool_use_id: id, content }] } });
    send({ type: 'stream_event', event: { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'c1', name: 'Bash' } } });
    send({ type: 'stream_event', event: { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"comm' } } });
    tool('c1', 'Bash', { command: 'ls' });
    expect(events).toEqual([{ type: 'call', id: 'c1', tool: 'Bash' }, { type: 'call-args', id: 'c1', text: '{"comm' }, { type: 'call-ready', id: 'c1', input: { command: 'ls' } }]);
    events.length = 0;
    tool('p1', 'TaskCreate', { subject: 'Read it' });
    result('p1', 'Task #1 created successfully: Read it');
    tool('p2', 'TaskCreate', { subject: 'Fix it' });
    result('p2', 'Task #2 created successfully: Fix it');
    tool('p3', 'TaskUpdate', { taskId: '1', status: 'completed' });
    result('p3', 'Updated task #1 status');
    expect(events.at(-1)).toMatchObject({ verb: 'Planned', target: '1 of 2 done', output: '✓ Read it\n○ Fix it' });
    tool('h1', 'Task', { description: 'Look around', subagent_type: 'Explore' });
    expect(events.at(-1)).toMatchObject({ type: 'call-ready', id: 'h1', subagent: 'Explore' });
    tool('h2', 'Read', { file_path: '/w/a' }, 'h1');
    result('h2', 'a', 'h1');
    expect(events.at(-1)).toMatchObject({ type: 'step', id: 'h2', agent: 'h1', verb: 'Read' });
    send({ type: 'assistant', message: { content: [], usage: { input_tokens: 10, cache_read_input_tokens: 90, output_tokens: 5 } } });
    send({ type: 'result', usage: { input_tokens: 1, output_tokens: 2 }, modelUsage: { m: { contextWindow: 200000 } } });
    expect(state.usage).toMatchObject({ contextTokens: 105, contextWindow: 200000 });
  });
});

it('splits a wiki into pages without splitting code', () => {
  expect(splitPages('# A\n```sh\n# not a page\n```\n# B\ntext').map(p => p.title)).toEqual(['A', 'B']);
});

describe('ntfy', () => {
  const decision: Decision = { id: 'd', kind: 'approve', title: 'Review: Add a health check', detail: 'Added it.\n\nAll   12 pass', evidence: [], status: 'open', createdAt: 0 };
  it('says what needs you, loudly when it blocks work, and opens Needs you', () => {
    expect(ntfyMessage({ ...decision }, 'topic', 'https://gk.example/')).toEqual({
      topic: 'topic',
      title: 'Needs you: Review: Add a health check',
      message: 'Added it. All 12 pass',
      priority: 4,
      tags: ['raising_hand'],
      click: 'https://gk.example/needs-you',
    });
    expect(ntfyMessage({ ...decision, kind: 'read' }, 'topic')).toMatchObject({ priority: 2, tags: ['memo'] });
    expect(ntfyMessage({ ...decision, kind: 'read' }, 'topic')).not.toHaveProperty('click');
  });
});

describe('web push', () => {
  it('shows what needs you and opens Needs you', () => {
    expect(pushPayload({ id: 'd1', kind: 'approve', title: 'Review: Add a health check', detail: 'Added it.\n\nAll 12 pass' })).toEqual({
      title: 'Needs you: Review: Add a health check',
      body: 'Added it. All 12 pass',
      tag: 'd1',
      url: '/needs-you',
    });
  });
});

describe('every', () => {
  it('says how often in plain words, never "168 h"', () => {
    expect([15, 60, 240, 90, 1440, 2880, 10_080, 20_160].map(every)).toEqual([
      'every 15 min', 'every hour', 'every 4 hours', 'every 90 min', 'every day', 'every 2 days', 'every week', 'every 2 weeks',
    ]);
  });
});
