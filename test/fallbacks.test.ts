import { describe, expect, it } from 'vitest';
import type { Session, SessionEvent } from '@goalkeeper/sdk';
import type { AgentRunner, Sessions } from '../integrations/sessions/api.ts';
import { backoff, classify, retryAfter } from '../integrations/fallbacks/classify.ts';
import { gitRepo, product, until } from './helpers.ts';

describe('telling failures apart', () => {
  it('reads the kind and the wait from the message', () => {
    expect(classify('openai answered 429: Too Many Requests')).toBe('rate-limit');
    expect(classify('Overloaded (529)')).toBe('rate-limit');
    expect(classify("This model's maximum context length is 128000 tokens")).toBe('context');
    expect(classify('The operation was aborted due to timeout')).toBe('timeout');
    expect(classify('401 invalid api key')).toBe('auth');
    expect(classify('Could not reach http://x/v1: fetch failed')).toBe('server');
    expect(classify('something odd')).toBe('other');
    expect(retryAfter('429, retry-after: 7')).toBe(7000);
    expect(retryAfter('Please try again in 1.5s')).toBe(1500);
    expect(retryAfter('try again in 2 minutes')).toBe(120_000);
    expect(retryAfter('no hint')).toBeUndefined();
    expect([0, 1, 2, 5].map(backoff)).toEqual([2000, 4000, 8000, 30_000]);
  });
});

/** The product with a scripted agent that fails as told, and a second agent to fall back on. */
async function setup(fail: (attempt: number, signal: AbortSignal) => Promise<void> | void) {
  let tries = 0;
  const p = await product(async ({ emit, signal }) => {
    await fail(tries++, signal);
    emit({ type: 'text', text: 'Done on scripted.' });
  });
  const backup: AgentRunner = {
    id: 'backup',
    label: 'Backup',
    unavailable: () => undefined,
    models: () => [{ id: 'local/small', label: 'small' }],
    run: async ({ emit, session }) => {
      emit({ type: 'text', text: `Done on ${session.model}.` });
      return {};
    },
  };
  ((p.kernel as any).services.get('sessions') as Sessions).registerRunner(backup);
  const { id: repoId } = await p.call('POST', '/repos', { path: gitRepo() });
  const run = async (prompt: string) => {
    const { id } = await p.call<Session>('POST', '/sessions', { prompt, repoId, runner: 'scripted' });
    const session = await until(async () => {
      const s = await p.call<Session & { events: SessionEvent[] }>('GET', `/sessions/${id}`);
      return s.status !== 'working' && s;
    });
    return { session, events: session.events };
  };
  return { ...p, run, tries: () => tries };
}

const said = (events: SessionEvent[]) => events.flatMap(e => (e.type === 'text' ? [e.text] : e.type === 'step' ? [`${e.verb}: ${e.target}`] : []));

describe('model fallbacks', () => {
  it('retries a busy model after the wait it asked for, with no chain set', async () => {
    const p = await setup(n => {
      if (n === 0) throw new Error('429 Too Many Requests, retry after 0.01s');
    });
    const { session, events } = await p.run('Do it');
    expect(session.status).toBe('complete');
    expect(said(events)).toEqual(['Retried: scripted: rate-limit, try 2 of 3', 'Done on scripted.']);
  });

  it('does not send the work to another model unless a chain says so', async () => {
    const p = await setup(() => {
      throw new Error('503 service unavailable, retry after 0.01s');
    });
    const { session, events } = await p.run('Do it');
    expect(session.status).toBe('failed');
    expect(p.tries()).toBe(3);
    expect(said(events).some(t => t.includes('backup'))).toBe(false);
  });

  it('falls back along a chain, records it, and rests the failing model for the next turn', async () => {
    const p = await setup(() => {
      throw new Error('503 service unavailable');
    });
    await p.call('POST', '/fallbacks/scripted-chain', { name: 'Scripted to local', when: { runner: 'scripted' }, then: [{ runner: 'backup', model: 'local/small' }], retries: 0 });
    await expect(p.call('POST', '/fallbacks/bad', { name: 'Bad', when: { runner: 'scripted' }, then: [{ runner: 'backup', model: 'nope' }] })).rejects.toThrow('no model "nope"');

    const first = await p.run('Do it');
    expect(first.session.status).toBe('complete');
    expect(said(first.events)).toEqual(['Fell back: scripted → local/small: scripted: server or network error', 'Done on local/small.']);
    expect(p.tries()).toBe(1);

    // Still resting: the next turn goes straight to the backup.
    const second = await p.run('Again');
    expect(p.tries()).toBe(1);
    expect(said(second.events)[0]).toContain('scripted is resting');

    const state = await p.call('GET', '/fallbacks');
    expect(state.health.find((h: any) => h.runner === 'scripted')).toMatchObject({ failed: 1, lastKind: 'server' });
    expect(state.recent[0]).toMatchObject({ to: 'local/small', ok: true });
    const record = await p.call<{ type: string; data: any }[]>('GET', `/provenance?session=${first.session.id}`);
    expect(record.filter(e => e.type.startsWith('model.')).map(e => [e.type, e.data.model ?? e.data.runner])).toEqual([
      ['model.failed', 'scripted'],
      ['model.used', 'local/small'],
    ]);

    await p.call('POST', '/fallbacks/health/clear');
    await p.run('Once more');
    expect(p.tries()).toBe(2);
  });

  it('leaves alone a failure the chain is not for', async () => {
    const p = await setup(() => {
      throw new Error('401 invalid api key');
    });
    await p.call('POST', '/fallbacks/scripted-chain', { name: 'Scripted to local', when: { runner: 'scripted' }, then: [{ runner: 'backup', model: 'local/small' }] });
    const { session } = await p.run('Do it');
    expect(session.status).toBe('failed');
    expect(p.tries()).toBe(1);
  });

  it('gives up on a model that says nothing in time', async () => {
    const p = await setup(
      (n, signal) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    await p.call('POST', '/fallbacks/default', { then: [{ runner: 'backup', model: 'local/small' }], firstResponseSec: 1, retries: 0 });
    const { session, events } = await p.run('Do it');
    expect(session.status).toBe('complete');
    expect(said(events)[0]).toContain('timed out');
  });
});
