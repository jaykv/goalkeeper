import { describe, expect, it } from 'vitest';
import type { Decision, Session } from '@goalkeeper/sdk';
import { unreviewed } from '../integrations/unmerged-work/find.ts';

const now = 10 * 60 * 60_000;
const s = (over: Partial<Session> = {}): Session =>
  ({ id: 's1', title: 'Fix it', repoId: 'r', runner: 'x', mode: 'normal', status: 'complete', activity: '', createdAt: 0, updatedAt: now - 31 * 60_000, workdir: '/w1', branch: 'b', baseSha: 'a', hasChanges: true, ...over }) as Session;
const opts = { now, afterMs: 30 * 60_000, ownedElsewhere: () => false, mergedHead: () => undefined, head: () => 'h2' };

describe('unmerged work', () => {
  it('raises a session you started that sat 30 minutes with unmerged changes', () => {
    expect(unreviewed([s()], [], opts).map(x => x.id)).toEqual(['s1']);
  });
  it('leaves out work too fresh, Bots, delegated, workflow-owned, merged or unchanged', () => {
    expect(unreviewed([s({ updatedAt: now - 5 * 60_000 })], [], opts)).toEqual([]);
    expect(unreviewed([s({ botId: 'b' }), s({ parentId: 'p' }), s({ hasChanges: false }), s({ status: 'working' })], [], opts)).toEqual([]);
    expect(unreviewed([s()], [], { ...opts, ownedElsewhere: () => true })).toEqual([]);
    expect(unreviewed([s()], [], { ...opts, mergedHead: () => 'h2' })).toEqual([]);
  });
  it('raises once per piece of work: not while a card is open or after it was answered, again after a newer turn', () => {
    const card = (over: Partial<Decision>) => ({ id: 'd', kind: 'approve', sessionId: 's1', status: 'open', ...over }) as Decision;
    expect(unreviewed([s()], [card({})], opts)).toEqual([]);
    expect(unreviewed([s()], [card({ status: 'resolved', resolvedAt: now - 10 * 60_000 })], opts)).toEqual([]);
    expect(unreviewed([s()], [card({ status: 'resolved', resolvedAt: now - 60 * 60_000 })], opts).length).toBe(1);
  });
});
