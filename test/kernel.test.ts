import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createApp } from '../packages/server/src/app.ts';
import { discoverIntegrations, Kernel, loadOrder, type LoadedIntegration } from '../packages/server/src/kernel.ts';
import { collect } from '../packages/web/src/slots.ts';
import { root, tmp } from './helpers.ts';

const integration = (id: string, requires: string[] = [], extra: Partial<LoadedIntegration> = {}): LoadedIntegration => ({
  manifest: { id, name: id, description: '', requires },
  dir: '',
  hasWeb: false,
  setup: ctx => ctx.route('GET', `/${id}`, () => ({ id })),
  ...extra,
});

describe('integrations', () => {
  it('start after what they require, and reject a missing or circular requirement', () => {
    expect(loadOrder([integration('a', ['b']), integration('b')]).map(p => p.manifest.id)).toEqual(['b', 'a']);
    expect(() => loadOrder([integration('a', ['nope'])])).toThrow('not installed');
    expect(() => loadOrder([integration('a', ['b']), integration('b', ['a'])])).toThrow('circle');
  });

  it('take their routes, and those of dependants, with them when switched off', async () => {
    const kernel = new Kernel([integration('base'), integration('child', ['base'])], tmp());
    await kernel.start();
    await kernel.setEnabled('base', false);
    await expect(kernel.handle('GET', '/child', {}, undefined)).rejects.toThrow('No route');
    expect(kernel.list().find(p => p.id === 'child')).toMatchObject({ enabled: true, active: false });
    await kernel.setEnabled('base', true);
    expect(await kernel.handle('GET', '/child', {}, undefined)).toEqual({ id: 'child' });
  });

  it('cannot be reloaded while one says it is busy', async () => {
    const busy = integration('busy', [], { setup: ctx => ctx.holdReload(() => 'still working') });
    const kernel = new Kernel([busy, integration('other')], tmp());
    await kernel.start();
    await expect(kernel.setEnabled('other', false)).rejects.toThrow('still working');
  });

  it('every shipped integration starts, and essential ones stay on', async () => {
    const kernel = new Kernel(await discoverIntegrations([join(root, 'integrations')]), tmp());
    await kernel.start();
    // Everything starts except what is off by default, which starts once you turn it on.
    expect(kernel.list().filter(p => !p.active).map(p => p.id).sort()).toEqual(['browser-use', 'command-hooks', 'issue-triggers', 'jira', 'knowledge-vectors', 'linear', 'mcp-server', 'mcp-servers', 'ntfy', 'opentelemetry', 'runner-acp', 'second-opinion', 'slack', 'voice']);
    for (const id of ['browser-use', 'issue-triggers', 'second-opinion', 'voice']) await kernel.setEnabled(id, true);
    // What is left needs environment variables that are not set.
    expect(kernel.list().filter(p => !p.active && !p.missing.length)).toEqual([]);
    await expect(kernel.setEnabled('repos', false)).rejects.toThrow('essential');
    await expect(kernel.setEnabled('store', false)).rejects.toThrow('essential');
    await kernel.stop();
  });

  it('fill the interface only while they are on', () => {
    const web = { a: { composerModes: [{ id: 'ask', label: 'Ask' }] } };
    expect(collect(['a'], web).composerModes).toHaveLength(1);
    expect(collect([], web).composerModes).toHaveLength(0);
  });
});

describe('the API', () => {
  const call = async (headers: Record<string, string>) => {
    const kernel = new Kernel([integration('base')], tmp());
    await kernel.start();
    return createApp(kernel, 'secret').request('http://127.0.0.1:4300/api/base', { headers });
  };

  it('answers only with the token and a loopback host', async () => {
    expect((await call({})).status).toBe(401);
    expect((await call({ 'x-goalkeeper-token': 'wrong!' })).status).toBe(401);
    expect((await call({ 'x-goalkeeper-token': 'secret', host: 'evil.example' })).status).toBe(403);
    expect((await call({ 'x-goalkeeper-token': 'secret' })).status).toBe(200);
  });
});
