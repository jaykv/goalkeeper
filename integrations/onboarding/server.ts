import { HttpError, type ServerSetup } from '@goalkeeper/sdk/server';
import { BotsService } from '../bots/api.ts';
import { CodeHostsService, type HostStatus } from '../code-hosts/api.ts';
import { ReposService } from '../repos/api.ts';
import { SessionsService } from '../sessions/api.ts';
import { StoreService } from '../store/api.ts';
import { WorkflowsService } from '../workflows/api.ts';
import type { Onboarding, StepId, StepState } from './api.ts';

interface Saved {
  id: 'state';
  dismissed: boolean;
  skipped: StepId[];
}

const STEPS: StepId[] = ['host', 'repo', 'model', 'first'];
const STATUS_FOR_MS = 30_000;

const setup: ServerSetup = ctx => {
  const store = ctx.use(StoreService).collection<Saved>('onboarding');
  const hosts = ctx.use(CodeHostsService);
  const repos = ctx.use(ReposService);
  const sessions = ctx.use(SessionsService);
  const statuses = new Map<string, { at: number; status: Promise<HostStatus | undefined> }>();

  const saved = (): Saved => store.get('state') ?? { id: 'state', dismissed: false, skipped: [] };

  /** Asking gh or glab whether it is signed in takes a moment, so an answer is kept for a while. */
  const status = (id: string, probe: () => Promise<HostStatus>, fresh: boolean) => {
    const known = statuses.get(id);
    if (known && !fresh && Date.now() - known.at < STATUS_FOR_MS) return known.status;
    const status = probe().catch(() => undefined);
    statuses.set(id, { at: Date.now(), status });
    return status;
  };

  const host = async (fresh: boolean) => {
    const all = hosts.list();
    const found = await Promise.all(all.map(async h => ({ host: h, status: await status(h.id, () => h.status(), fresh) })));
    const ready = found.find(f => f.status?.signedIn);
    if (!ready) return { done: false };
    const account = ready.status!.account;
    return { done: true, detail: `Signed in to ${ready.host.name}${account ? ` as ${account}` : ''}` };
  };

  // The step list is narrow: one name, and how many more, says enough.
  const few = (names: string[]) => (names.length > 1 ? `${names[0]} and ${names.length - 1} more` : names[0]);

  const repo = () => {
    const list = repos.list();
    return { done: list.length > 0, detail: list.length ? few(list.map(r => r.name)) : undefined };
  };

  const model = () => {
    const ready = sessions.runners().filter(r => !r.unavailable());
    return { done: ready.length > 0, detail: ready.length ? `${ready.map(r => r.label).join(', ')} ready` : undefined };
  };

  const first = () => {
    const bots = ctx.optional(BotsService)?.list() ?? [];
    const workflows = ctx.optional(WorkflowsService)?.list() ?? [];
    const names = [...bots.map(b => b.name), ...workflows.map(w => w.name)];
    return { done: names.length > 0, detail: names.length ? few(names) : undefined };
  };

  const read = async (fresh = false): Promise<Onboarding> => {
    const state = saved();
    const found: Record<StepId, { done: boolean; detail?: string }> = { host: await host(fresh), repo: repo(), model: model(), first: first() };
    const steps: StepState[] = STEPS.map(id => ({ id, ...found[id], skipped: !found[id].done && state.skipped.includes(id) }));
    return {
      steps,
      complete: steps.every(s => s.done || s.skipped),
      dismissed: state.dismissed,
      fresh: !repos.list().length && !sessions.list().length,
    };
  };

  ctx.route('GET', '/onboarding', ({ query }) => read(query.fresh === '1'));
  ctx.route('POST', '/onboarding', ({ body }) => {
    const state = saved();
    const step = (value: unknown) => {
      if (!STEPS.includes(value as StepId)) throw new HttpError(400, `No step "${value}"`);
      return value as StepId;
    };
    let skipped = state.skipped;
    if (body?.skip !== undefined) skipped = [...new Set([...skipped, step(body.skip)])];
    if (body?.unskip !== undefined) skipped = skipped.filter(s => s !== step(body.unskip));
    store.put({ id: 'state', dismissed: typeof body?.dismissed === 'boolean' ? body.dismissed : state.dismissed, skipped });
    return read();
  });
};
export default setup;
