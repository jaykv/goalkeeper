import { randomUUID } from 'node:crypto';
import type { Check } from '@goalkeeper/sdk';
import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import { hiddenFrom } from '../repos/sandbox.ts';
import { StoreService, type Store } from '../store/api.ts';
import { ChecksService, type Checks } from './api.ts';
import { measure as sandboxed, verdict } from './measure.ts';

export function createChecks(store: Store, measure = sandboxed): Checks {
  const checks = store.collection<Check>('checks');
  return {
    list: () => checks.all().sort((a, b) => b.createdAt - a.createdAt),
    baseline: measure,
    expect: input => checks.put({ ...input, id: randomUUID(), samples: [], verdict: 'pending', createdAt: Date.now() }),
    async finish(checkId, workdir) {
      const check = checks.get(checkId);
      if (!check) throw new HttpError(404, 'No such check');
      const samples = await measure(check.command, workdir);
      return checks.put({ ...check, samples, verdict: verdict(check.baseline, samples, check.direction) });
    },
  };
}

const setup: ServerSetup = ctx => {
  const hidden = hiddenFrom(ctx.privatePaths);
  const checks = createChecks(ctx.use(StoreService), (command, workdir) => sandboxed(command, workdir, hidden));
  ctx.provide(ChecksService, checks);
  ctx.route('GET', '/checks', () => checks.list());
};
export default setup;
