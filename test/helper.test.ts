import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Session } from '@goalkeeper/sdk';
import type { RunRequest } from '../integrations/sessions/api.ts';
import type { Universes } from '../packages/server/src/universes.ts';
import { product, until, useTool } from './helpers.ts';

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
});
