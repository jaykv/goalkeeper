import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { describe, expect, it } from 'vitest';
import type { Session } from '@goalkeeper/sdk';
import { checked, guide, patched } from '../integrations/generative-ui/catalog.ts';
import type { RunRequest, ToolServer } from '../integrations/sessions/api.ts';
import { gitRepo, product, until } from './helpers.ts';

/** Speaks MCP to a tool server the way an agent would. */
async function useTool(server: ToolServer, name: string, args: object) {
  const child = spawn(server.command, server.args);
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })}\n`);
  const { result } = JSON.parse((await lines.next()).value);
  child.kill();
  return { text: result.content[0].text as string, failed: result.isError as boolean };
}

const spec = {
  root: 'card',
  elements: {
    card: { type: 'Card', props: { title: 'Run' }, children: ['bar'] },
    bar: { type: 'Progress', props: { label: 'Reading', percent: 10 }, children: [] },
  },
};

describe('artifacts and panels', () => {
  it('publish what an agent writes, as a page that cannot run anything', async () => {
    const replies: { text: string; failed: boolean }[] = [];
    const p = await product(async ({ tools }: RunRequest) => {
      replies.push(await useTool(tools.artifacts!, 'artifact_save', { title: 'Brief <1>', content: '# Findings\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n<script>alert(1)</script>' }));
      const id = /id (\w+)/.exec(replies[0]!.text)![1];
      replies.push(await useTool(tools.artifacts!, 'artifact_save', { id, title: 'Brief <1>', content: 'Second' }));
      replies.push(await useTool(tools.ui!, 'ui_show', { panel: 'run', spec }));
      replies.push(await useTool(tools.ui!, 'ui_patch', { panel: 'run', patches: [{ op: 'replace', path: '/elements/bar/props/percent', value: 80 }] }));
      replies.push(await useTool(tools.ui!, 'ui_show', { panel: 'bad', spec: { root: 'x', elements: { x: { type: 'Iframe', props: { src: 'https://evil.test' } } } } }));
    });
    const repo = await p.call('POST', '/repos', { path: gitRepo() });
    const { id } = await p.call<Session>('POST', '/sessions', { prompt: 'report', repoId: repo.id, runner: 'scripted' });
    await until(async () => (await p.call<Session>('GET', `/sessions/${id}`)).status !== 'working');

    expect(replies.map(r => r.failed)).toEqual([false, false, false, false, true]);
    expect(replies[4]!.text).toContain('no component "Iframe"');
    const [summary] = await p.call('GET', '/artifacts');
    expect(summary).toMatchObject({ title: 'Brief <1>', versions: 2, sessionId: id });
    const first = await p.call('GET', `/artifacts/${summary.id}?version=1`);
    expect(first.page).toContain('<table>');
    expect(first.page).toContain('<title>Brief &lt;1&gt;</title>');
    // Scripts in what was written stay inert: the page's own policy allows none.
    expect(first.page).toContain("default-src 'none'");
    expect((await p.call('GET', `/artifacts/${summary.id}`)).content).toBe('Second');
    const panels = await p.call('GET', `/sessions/${id}/panels`);
    expect(panels).toHaveLength(1);
    expect(panels[0].spec.elements.bar.props.percent).toBe(80);
    await p.kernel.stop();
  });

  it('refuse specs that would not draw', () => {
    expect(() => checked({ root: 'a', elements: { a: { type: 'Stack', props: {}, children: ['a'] } } })).toThrow('contains itself');
    expect(() => checked({ root: 'a', elements: { a: { type: 'Stack', props: {}, children: ['gone'] } } })).toThrow();
    expect(() => checked({ root: 'a', elements: { a: { type: 'Text', props: { text: 'x', onClick: 'y' } } } })).toThrow();
    expect(() => patched(checked(spec), [{ op: 'replace', path: '/elements/bar/props/percent', value: 400 }])).toThrow('percent');
    expect(guide()).toContain('Stat{label, value, note?, tone?}');
  });
});
