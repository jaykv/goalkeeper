import { describe, expect, it } from 'vitest';
import type { Session } from '@goalkeeper/sdk';
import type { RunRequest } from '../integrations/sessions/api.ts';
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
});
