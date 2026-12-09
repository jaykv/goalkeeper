import { copyFileSync, mkdirSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Metric, Subject } from '../integrations/outcomes/api.ts';
import { call, called } from '../integrations/outcomes/tally.ts';
import { product, root, tmp } from './helpers.ts';

/** Starts the product on recorded collections: sessions, gate runs, checks, Needs you, forks, rules. */
async function recorded() {
  const data = tmp();
  const from = join(root, 'test/fixtures/outcomes');
  mkdirSync(join(data, 'data'), { recursive: true });
  for (const file of readdirSync(from)) copyFileSync(join(from, file), join(data, 'data', file));
  return product(() => {}, { data });
}

const metric = (s: Subject | undefined, id: Metric['id']) => s?.metrics.find(m => m.id === id);

describe('what changed after your rules', () => {
  it('reads recorded outcomes back per principle, taste line and Bot brief, counts only', async () => {
    const p = await recorded();
    const subjects = await p.call<Subject[]>('GET', '/outcomes');
    const find = (kind: Subject['kind'], id: string) => subjects.find(s => s.kind === kind && s.id === id);

    // Enforced rules decide on their own; only what agents are told is read back.
    expect(subjects.map(s => `${s.kind}:${s.id}`)).toEqual(['principle:p1', 'principle:p2', 'taste:t1', 'brief:b1']);

    // A principle for everything: changes from the day it was written against those before. The
    // eval's hidden session, which was turned down, is not counted.
    const p1 = find('principle', 'p1');
    expect(p1).toMatchObject({ changes: { after: 10, before: 5 }, to: '/principles' });
    expect(metric(p1, 'approved')).toMatchObject({ after: { k: 8, n: 10 }, before: { k: 1, n: 5 }, call: 'more' });
    // Sent back once, then passed, is not "the first time".
    expect(metric(p1, 'gates')).toMatchObject({ after: { k: 8, n: 10 }, before: { k: 4, n: 5 }, call: 'same' });
    // Two measured on each side is too few to say anything.
    expect(metric(p1, 'measure')).toMatchObject({ after: { k: 2, n: 2 }, before: { k: 1, n: 2 }, call: 'thin' });
    expect(metric(p1, 'lean')).toMatchObject({ after: { k: 6, n: 10 }, before: { k: 0, n: 0 }, call: 'thin' });

    // A project's goal counts only that project's changes.
    const p2 = find('principle', 'p2');
    expect(p2!.changes).toEqual({ after: 2, before: 0 });
    expect(p2!.metrics.every(m => m.call === 'thin')).toBe(true);

    // Taste: after it, the agents' own lean matched the person's pick far more often.
    const t1 = find('taste', 't1');
    expect(t1).toMatchObject({ changes: { after: 5, before: 10 }, to: '/taste' });
    expect(metric(t1, 'lean')).toMatchObject({ after: { k: 5, n: 5 }, before: { k: 1, n: 5 }, call: 'more' });
    expect(metric(t1, 'approved')).toMatchObject({ after: { k: 5, n: 5 }, before: { k: 4, n: 10 }, call: 'more' });

    // A Bot's brief: its own changes since the brief was last rewritten, against under the one before.
    const b1 = find('brief', 'b1');
    expect(b1).toMatchObject({ text: 'Speed Bot', to: '/bots/b1/edit', changes: { after: 8, before: 7 } });
    expect(metric(b1, 'approved')).toMatchObject({ after: { k: 6, n: 8 }, before: { k: 3, n: 7 }, call: 'more' });
    expect(metric(b1, 'gates')).toMatchObject({ after: { k: 6, n: 8 }, before: { k: 6, n: 7 }, call: 'same' });
    expect(metric(b1, 'lean')!.call).toBe('thin');

    // Overview names the clearest differences first.
    expect(called(subjects).map(r => `${r.s.id}:${r.m.id}`)).toEqual(['t1:lean', 'p1:approved', 't1:approved', 'b1:approved', 't1:gates']);

    // With principles off, nothing is told, so nothing is read back for them.
    await p.kernel.app.setEnabled('principles', false);
    expect((await p.call<Subject[]>('GET', '/outcomes')).map(s => s.kind)).toEqual(['taste', 'brief']);
    await p.kernel.stop();
  });

  it('names a difference only with enough changes on both sides and a clear gap', () => {
    expect(call({ k: 4, n: 4 }, { k: 0, n: 4 })).toBe('thin');
    expect(call({ k: 5, n: 5 }, { k: 0, n: 5 })).toBe('more');
    expect(call({ k: 1, n: 5 }, { k: 5, n: 5 })).toBe('less');
    expect(call({ k: 6, n: 10 }, { k: 5, n: 10 })).toBe('same');
  });
});
