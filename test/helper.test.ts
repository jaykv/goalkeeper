import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Session } from '@goalkeeper/sdk';
import type { RunRequest } from '../integrations/sessions/api.ts';
import type { Universes } from '../packages/server/src/universes.ts';
import { gitRepo, product, until, useTool } from './helpers.ts';

describe('the helper', () => {
  it('only proposes: nothing changes until you apply, and some things it may not ask for', async () => {
    const replies: { text: string; failed: boolean }[] = [];
    const p = await product(async ({ tools }: RunRequest) => {
      replies.push(await useTool(tools.app!, 'app_propose', { summary: 'no', changes: [{ kind: 'call', method: 'POST', path: '/secrets', body: {} }] }));
      replies.push(await useTool(tools.app!, 'app_propose', { summary: 'no', changes: [{ kind: 'call', method: 'POST', path: '/decisions/x', body: {} }] }));
      replies.push(await useTool(tools.app!, 'app_propose', { summary: 'Add a principle', changes: [{ kind: 'call', method: 'POST', path: '/principles', body: { kind: 'principle', text: 'Be clear' }, why: 'asked' }] }));
    });
    const session = await p.call<Session>('POST', '/helper/messages', { text: 'add a principle' });
    await until(async () => (await p.call<Session>('GET', `/sessions/${session.id}`)).status !== 'working');
    expect(replies.map(r => r.failed)).toEqual([true, true, false]);
    expect(await p.call('GET', '/sessions')).toEqual([]);
    expect(await p.call('GET', '/repos')).toEqual([]);
    expect(await p.call('GET', '/principles')).toEqual([]);
    const [proposal] = await p.call('GET', `/helper/proposals?session=${session.id}`);
    await p.call('POST', `/helper/proposals/${proposal.id}`, { apply: true });
    expect((await p.call('GET', '/principles'))[0].text).toBe('Be clear');
    await expect(p.call('POST', `/helper/proposals/${proposal.id}`, { apply: true })).rejects.toThrow('Already answered');
    await p.kernel.stop();
  });

  it('writes a new integration with a screen of its own, off until you read it and switch it on', async () => {
    const server = `export default ctx => {
  let count = 0;
  ctx.route('POST', '/tally/add', () => ({ count: ++count }));
  ctx.route('GET', '/tally/screens/count', () => ({
    root: 'card',
    elements: {
      card: { type: 'Card', props: { title: 'Tally' }, children: ['stat'] },
      stat: { type: 'Stat', props: { label: 'Count', value: String(count) } },
    },
  }));
  ctx.route('GET', '/tally/screens/broken', () => ({ root: 'x', elements: { x: { type: 'Script', props: {} } } }));
};`;
    const replies: { text: string; failed: boolean }[] = [];
    let guide = '';
    const p = await product(
      async ({ tools }: RunRequest) => {
        guide = (await useTool(tools.app!, 'app_help', {})).text;
        const propose = (screens: unknown, id = 'tally') => useTool(tools.app!, 'app_propose', { summary: 'A tally', changes: [{ kind: 'new-integration', id, name: 'Tally', description: 'Counts', server, screens, why: 'asked' }] });
        replies.push(await propose([{ id: 'Bad Id', label: 'x' }]));
        replies.push(await propose('not a list'));
        replies.push(await propose([{ id: 'count', label: 'Count' }, { id: 'broken', label: 'Broken' }]));
      },
      { universes: true },
    );
    const session = await p.call<Session>('POST', '/helper/messages', { text: 'make me a tally with a page' });
    await until(async () => (await p.call<Session>('GET', `/sessions/${session.id}`)).status !== 'working');
    // It is told how to draw a screen, and with what.
    expect(guide).toContain('/screens/<screen id>');
    expect(guide).toContain('Stat{label, value');
    expect(replies.map(r => r.failed)).toEqual([true, true, false]);

    const [proposal] = await p.call('GET', `/helper/proposals?session=${session.id}`);
    expect(proposal.changes[0].does).toContain('with 2 screens (Count, Broken), switched off');
    // Nothing is written before you apply.
    expect(await p.call('GET', '/screens')).toEqual([]);
    await p.call('POST', `/helper/proposals/${proposal.id}`, { apply: true });
    const applied = await until(async () => {
      const found = (await p.call('GET', `/helper/proposals?session=${session.id}`))[0];
      return !found.results.some((r: string) => r.startsWith('Applying')) && found;
    });
    expect(applied.results).toEqual([expect.stringMatching(/^Done: Write a new integration "Tally"/)]);

    const folder = join(p.data, 'integrations', 'tally');
    expect(JSON.parse(readFileSync(join(folder, 'integration.json'), 'utf8')).screens).toEqual([{ id: 'count', label: 'Count' }, { id: 'broken', label: 'Broken' }]);
    expect(readFileSync(join(folder, 'server.mjs'), 'utf8')).toBe(server);
    const catalogue = await (p.kernel as unknown as Universes).catalogue();
    expect(catalogue.find(i => i.id === 'tally')).toMatchObject({ enabled: false, active: false });
    // Off: its screens are not listed, and cannot be reached.
    expect(await p.call('GET', '/screens')).toEqual([]);
    await expect(p.call('GET', '/screens/tally/count')).rejects.toThrow('No such screen');

    await p.kernel.setEnabled('tally', true);
    expect(await p.call('GET', '/screens')).toEqual([
      { integration: 'tally', from: 'Tally', id: 'count', label: 'Count' },
      { integration: 'tally', from: 'Tally', id: 'broken', label: 'Broken' },
    ]);
    await p.call('POST', '/tally/add');
    const drawn = await p.call('GET', '/screens/tally/count');
    expect(drawn.spec.elements.stat.props).toEqual({ label: 'Count', value: '1' });
    // Anything outside Generative UI's components is refused, never drawn.
    await expect(p.call('GET', '/screens/tally/broken')).rejects.toThrow('cannot show: x: there is no component "Script"');
    await expect(p.call('GET', '/screens/tally/missing')).rejects.toThrow('No such screen');

    await p.kernel.stop();
  });

  it('drives the open window: knows the page, takes you places, points and fills, never types a secret', async () => {
    const replies: { text: string; failed: boolean }[] = [];
    let where = '';
    const p = await product(async ({ tools }: RunRequest) => {
      where = (await useTool(tools.app!, 'app_where', {})).text;
      replies.push(await useTool(tools.app!, 'app_go', { path: '/workflows', note: 'Your workflows' }));
      replies.push(await useTool(tools.app!, 'app_go', { path: 'https://example.com' }));
      replies.push(await useTool(tools.app!, 'app_point', { target: 'New workflow', note: 'Start here' }));
      replies.push(await useTool(tools.app!, 'app_fill', { fields: [{ label: 'Name', value: 'Nightly tests' }] }));
      replies.push(await useTool(tools.app!, 'app_fill', { fields: [{ label: 'API key', value: 'sk-123' }] }));
    });
    // A window says what it shows, then answers whatever Keeper leaves for it.
    await p.call('POST', '/helper/view', { path: '/overview', title: 'Overview', outline: ['heading: Overview', 'button: Show more'], pages: [{ to: '/workflows', label: 'Workflows' }] });
    const { seq: from } = await p.call('GET', '/helper/actions');
    let open = true;
    const window = (async () => {
      let after = from;
      while (open) {
        const { actions } = await p.call('GET', `/helper/actions?after=${after}`);
        for (const a of actions) {
          after = a.seq;
          await p.call('POST', `/helper/actions/${a.seq}`, { result: a.kind === 'go' ? `On ${a.path}` : a.kind === 'point' ? `Showing ${a.target}` : 'Filled Name' });
        }
        await new Promise(r => setTimeout(r, 50));
      }
    })();
    const session = await p.call<Session>('POST', '/helper/messages', { text: 'take me to workflows and start one' });
    await until(async () => (await p.call<Session>('GET', `/sessions/${session.id}`)).status !== 'working');
    open = false;
    await window;

    expect(JSON.parse(where)).toMatchObject({ path: '/overview', title: 'Overview', outline: ['heading: Overview', 'button: Show more'] });
    expect(replies.map(r => r.failed)).toEqual([false, true, false, false, true]);
    expect(replies[0]!.text).toBe('On /workflows');
    expect(replies[2]!.text).toBe('Showing New workflow');
    expect(replies[4]!.text).toContain('Never type a password');
    const trail = await p.call('GET', `/helper/trail?session=${session.id}`);
    expect(trail.map((a: { kind: string }) => a.kind)).toEqual(['go', 'point', 'fill']);
    await p.kernel.stop();
  });

  it('builds a workflow from conversation and takes you to it once applied', async () => {
    const repo = gitRepo();
    let repoId = '';
    const p = await product(async ({ tools }: RunRequest) => {
      await useTool(tools.app!, 'app_propose', {
        summary: 'A nightly test run',
        changes: [{ kind: 'call', method: 'POST', path: '/workflows', why: 'asked', body: { name: 'Nightly tests', repoId, trigger: { kind: 'schedule', everyMinutes: 1440 }, steps: [{ id: 'test', kind: 'check', title: 'Tests pass', command: 'true', onFail: 'stop' }] } }],
      });
    });
    repoId = (await p.call('POST', '/repos', { path: repo })).id;
    const session = await p.call<Session>('POST', '/helper/messages', { text: 'run our tests every night' });
    await until(async () => (await p.call<Session>('GET', `/sessions/${session.id}`)).status !== 'working');
    const { seq } = await p.call('GET', '/helper/actions');
    const [proposal] = await p.call('GET', `/helper/proposals?session=${session.id}`);
    const applied = await p.call('POST', `/helper/proposals/${proposal.id}`, { apply: true });
    const [workflow] = await p.call('GET', '/workflows');
    expect(workflow.name).toBe('Nightly tests');
    expect(applied.opens).toBe(`/workflows/${workflow.id}`);
    const { actions } = await p.call('GET', `/helper/actions?after=${seq}`);
    expect(actions).toEqual([expect.objectContaining({ kind: 'go', path: `/workflows/${workflow.id}` })]);
    await p.kernel.stop();
  });

  it('runs the window\'s commands and asks with a form whose answer comes straight back', async () => {
    const replies: { text: string; failed: boolean }[] = [];
    const p = await product(async ({ tools, prompt }: RunRequest) => {
      if (!prompt.includes('night')) return;
      replies.push(await useTool(tools.app!, 'app_run', { command: 'theme.toggle' }));
      replies.push(await useTool(tools.app!, 'app_run', { command: 'repo.delete' }));
      replies.push(await useTool(tools.app!, 'app_ask', { title: 'Your API key?', fields: [{ label: 'API key' }] }));
      replies.push(await useTool(tools.app!, 'app_ask', { title: 'When?', fields: [{ id: 'when', label: 'When should it run?', kind: 'choice', options: ['Every night', 'Every hour'] }, { id: 'tell', label: 'Tell you when it passes?', kind: 'yes-no' }] }));
    });
    await p.call('POST', '/helper/view', { path: '/', title: 'Home', outline: [], pages: [], commands: [{ id: 'theme.toggle', label: 'Switch light or dark' }] });
    const { seq: from } = await p.call('GET', '/helper/actions');
    let open = true;
    const window = (async () => {
      let after = from;
      while (open) {
        const { actions } = await p.call('GET', `/helper/actions?after=${after}`);
        for (const a of actions) {
          after = a.seq;
          await p.call('POST', `/helper/actions/${a.seq}`, { result: `Ran ${a.command}` });
        }
        await new Promise(r => setTimeout(r, 50));
      }
    })();
    const session = await p.call<Session>('POST', '/helper/messages', { text: 'test every night' });
    const question = await until(async () => (await p.call('GET', `/helper/questions?session=${session.id}`)).find((q: { status: string }) => q.status === 'open'));
    expect(question.fields).toEqual([
      { id: 'when', label: 'When should it run?', kind: 'choice', options: ['Every night', 'Every hour'] },
      { id: 'tell', label: 'Tell you when it passes?', kind: 'yes-no' },
    ]);
    await p.call('POST', `/helper/questions/${question.id}`, { answers: { when: 'Every night', tell: 'No' } });
    await until(async () => (await p.call<Session>('GET', `/sessions/${session.id}`)).status !== 'working');
    open = false;
    await window;
    expect(replies.map(r => r.failed)).toEqual([false, true, true, false]);
    expect(replies[0]!.text).toBe('Ran theme.toggle');
    expect(replies[3]!.text).toBe('The person answered "When?": {"when":"Every night","tell":"No"}');
    await expect(p.call('POST', `/helper/questions/${question.id}`, { answers: {} })).rejects.toThrow('Already answered');
    await p.kernel.stop();
  });

  it('stops waiting when the person writes instead of answering', async () => {
    let reply = '';
    const p = await product(async ({ tools, prompt }: RunRequest) => {
      if (prompt.includes('ask me')) reply = (await useTool(tools.app!, 'app_ask', { title: 'Which?', fields: [{ id: 'a', label: 'Pick', kind: 'yes-no' }] })).text;
    });
    const session = await p.call<Session>('POST', '/helper/messages', { text: 'ask me' });
    await until(async () => (await p.call('GET', `/helper/questions?session=${session.id}`)).length > 0);
    await p.call('POST', '/helper/messages', { text: 'never mind, just do it' });
    await until(async () => reply);
    expect(reply).toBe('The person wrote instead of answering; read their message.');
    expect((await p.call('GET', `/helper/questions?session=${session.id}`))[0].status).toBe('superseded');
    await p.kernel.stop();
  });

  it('pins a live panel onto a page, where it follows the panel and goes when unpinned', async () => {
    const replies: { text: string; failed: boolean }[] = [];
    const p = await product(async ({ tools, prompt }: RunRequest) => {
      const stat = (value: string) => ({ root: 's', elements: { s: { type: 'Stat', props: { label: 'Passing', value }, children: [] } } });
      if (prompt.includes('pin')) {
        replies.push(await useTool(tools.app!, 'app_pin', { panel: 'tests' }));
        await useTool(tools.ui!, 'ui_show', { panel: 'tests', spec: stat('12') });
        replies.push(await useTool(tools.app!, 'app_pin', { panel: 'tests', title: 'Tests' }));
        replies.push(await useTool(tools.app!, 'app_pin', { panel: 'tests', page: 'https://x' }));
        await useTool(tools.ui!, 'ui_patch', { panel: 'tests', patches: [{ op: 'replace', path: '/elements/s/props/value', value: '13' }] });
      } else replies.push(await useTool(tools.app!, 'app_unpin', { panel: 'tests' }));
    });
    await p.call('POST', '/helper/view', { path: '/overview', title: 'Overview', outline: [], pages: [], commands: [] });
    const session = await p.call<Session>('POST', '/helper/messages', { text: 'pin our tests here' });
    await until(async () => (await p.call<Session>('GET', `/sessions/${session.id}`)).status !== 'working');
    expect(replies.map(r => r.failed)).toEqual([true, false, true]);
    expect(replies[1]!.text).toBe('Pinned "tests" on /overview.');
    expect(await p.call('GET', '/helper/pins?page=/bots')).toEqual([]);
    const [pin] = await p.call('GET', '/helper/pins?page=/overview');
    expect(pin).toMatchObject({ title: 'Tests', page: '/overview' });
    expect(pin.spec.elements.s.props.value).toBe('13');
    await p.call('POST', '/helper/messages', { text: 'take it off' });
    await until(async () => (await p.call<Session>('GET', `/sessions/${session.id}`)).status !== 'working' && replies.length === 4);
    expect(replies[3]!.failed).toBe(false);
    expect(await p.call('GET', '/helper/pins')).toEqual([]);
    await p.kernel.stop();
  });
});
