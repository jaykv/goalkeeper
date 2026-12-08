import type { Session } from '@goalkeeper/sdk';
import { HttpError, requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { StoreService } from '../store/api.ts';
import { ModelAttemptHook, SessionsService, type ModelAttempt } from '../sessions/api.ts';
import { ChainHook, DEFAULT_CHAIN, KINDS, type Chain, type Fallback, type FailureKind, type Health, type Step } from './api.ts';
import { backoff, classify, retryAfter } from './classify.ts';

/** A provider that refused a key is left alone longer than one that was only busy. */
const COOL_MS: Record<FailureKind, number> = { 'rate-limit': 60_000, timeout: 30_000, server: 30_000, auth: 10 * 60_000, context: 0, content: 0, other: 0 };
/** A wait longer than this is better spent on the next model. */
const LONGEST_WAIT = 30_000;
const RECENT = 50;

const keyOf = (s: Step) => `${s.runner}:${s.model ?? ''}`;
const label = (s: Step) => s.model ?? s.runner;

/** How many of a chain's conditions a session meets, or -1 if it misses one. */
function fit(chain: Chain, session: Session): number {
  const have: Record<keyof Chain['when'], string | undefined> = { runner: session.runner, model: session.model, bot: session.botId, project: session.projectId, mode: session.mode, purpose: session.purpose };
  let n = 0;
  for (const [field, wanted] of Object.entries(chain.when) as [keyof Chain['when'], string | undefined][]) {
    if (!wanted) continue;
    if (have[field] !== wanted) return -1;
    n++;
  }
  return n;
}

const setup: ServerSetup = ctx => {
  const sessions = ctx.use(SessionsService);
  const chains = ctx.use(StoreService).collection<Chain>('fallback-chains');
  const health = new Map<string, Health>();
  const recent: Fallback[] = [];

  const all = (): Chain[] => [chains.get('default') ?? DEFAULT_CHAIN, ...chains.all().filter(c => c.id !== 'default').sort((a, b) => a.name.localeCompare(b.name))];
  const chainFor = (session: Session): Chain => {
    // Something that knows better, such as a workflow step, may name the chain.
    const named = ctx.hooks.filterSync(ChainHook, { session }).chain;
    const chosen = named ? all().find(c => c.id === named && c.enabled) : undefined;
    return chosen ?? matching(session);
  };
  const matching = (session: Session): Chain =>
    all()
      .filter(c => c.enabled)
      .map(c => ({ c, n: fit(c, session) }))
      .filter(({ n }) => n >= 0)
      .sort((a, b) => b.n - a.n)[0]?.c ?? DEFAULT_CHAIN;

  const healthOf = (s: Step): Health => {
    const key = keyOf(s);
    let h = health.get(key);
    if (!h) health.set(key, (h = { key, runner: s.runner, model: s.model, ok: 0, failed: 0 }));
    return h;
  };
  const cooling = (s: Step, now = Date.now()) => (health.get(keyOf(s))?.coolUntil ?? 0) > now;
  const usable = (s: Step) => {
    const runner = sessions.runners().find(r => r.id === s.runner);
    return !!runner && !runner.unavailable() && (!s.model || !runner.models || runner.models().some(m => m.id === s.model));
  };

  ctx.before(ModelAttemptHook, (plan: ModelAttempt): ModelAttempt | void => {
    const chain = chainFor(plan.session);
    const own: Step = { runner: plan.session.runner, model: plan.session.model };
    const steps = [own, ...chain.then.filter(s => keyOf(s) !== keyOf(own))];
    const firstResponseMs = chain.firstResponseSec > 0 ? chain.firstResponseSec * 1000 : undefined;

    if (plan.attempt === 0) {
      // Go round a model that has just failed, rather than wait to be told again.
      if (!cooling(own)) return { ...plan, firstResponseMs };
      const next = steps.find(s => !cooling(s) && usable(s));
      if (!next) return { ...plan, firstResponseMs };
      const h = health.get(keyOf(own))!;
      return { ...plan, ...next, firstResponseMs, reason: `${label(own)} is resting after "${KINDS.find(k => k.id === h.lastKind)?.label.toLowerCase() ?? 'a failure'}"` };
    }

    const last = plan.failed.at(-1)!;
    const kind = classify(last.error);
    if (!chain.on.includes(kind)) return;
    const transient = KINDS.find(k => k.id === kind)!.transient;
    const wait = retryAfter(last.error);
    const tries = plan.failed.filter(f => keyOf(f) === keyOf(last)).length;
    if (transient && tries <= chain.retries && (wait ?? 0) <= LONGEST_WAIT) {
      return { ...plan, runner: last.runner, model: last.model, retry: true, waitMs: wait ?? backoff(tries - 1), firstResponseMs, reason: `${kind}, try ${tries + 1} of ${chain.retries + 1}` };
    }
    const failedHere = new Set(plan.failed.map(keyOf));
    const ahead = steps.slice(steps.findIndex(s => keyOf(s) === keyOf(last)) + 1).filter(s => !failedHere.has(keyOf(s)) && usable(s));
    // A resting model is still better than giving up.
    const next = ahead.find(s => !cooling(s)) ?? ahead[0];
    if (!next) return;
    return { ...plan, ...next, retry: true, waitMs: undefined, firstResponseMs, reason: `${label(last)}: ${KINDS.find(k => k.id === kind)!.label.toLowerCase()}` };
  });

  ctx.after(ModelAttemptHook, outcome => {
    const h = healthOf(outcome);
    h.lastAt = Date.now();
    if (outcome.ok) {
      h.ok++;
      h.coolUntil = undefined;
    } else {
      const kind = classify(outcome.error ?? '');
      h.failed++;
      h.lastError = outcome.error?.slice(0, 300);
      h.lastKind = kind;
      const rest = Math.max(retryAfter(outcome.error ?? '') ?? 0, COOL_MS[kind]);
      if (rest) h.coolUntil = Date.now() + rest;
    }
    // An ordinary turn that worked first time is not worth listing.
    if (outcome.ok && outcome.attempt === 0 && !outcome.reason) return;
    const own = { runner: outcome.session.runner, model: outcome.session.model };
    const previous = outcome.failed.at(-1);
    recent.unshift({
      at: Date.now(),
      sessionId: outcome.session.id,
      title: outcome.session.title,
      from: label(previous ?? own),
      to: label(outcome),
      kind: outcome.ok ? (previous ? classify(previous.error) : undefined) : classify(outcome.error ?? ''),
      reason: outcome.ok ? outcome.reason : outcome.error?.slice(0, 200),
      ok: outcome.ok,
    });
    recent.length = Math.min(recent.length, RECENT);
  });

  /** Checks a chain from a request against the agents and models there are. */
  function parse(id: string, body: any): Chain {
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(id)) throw new HttpError(400, 'Name it with lower-case letters, numbers and dashes');
    const runners = sessions.runners();
    const then: Step[] = (Array.isArray(body.then) ? body.then : []).map((s: any) => {
      const runner = runners.find(r => r.id === s?.runner);
      if (!runner) throw new HttpError(400, `No agent "${s?.runner}"`);
      const model = typeof s.model === 'string' && s.model ? s.model : undefined;
      if (model && runner.models && !runner.models().some(m => m.id === model)) throw new HttpError(400, `${runner.label} has no model "${model}"`);
      return { runner: runner.id, ...(model && { model }) };
    });
    const on = (Array.isArray(body.on) ? body.on : DEFAULT_CHAIN.on).filter((k: string) => KINDS.some(kind => kind.id === k));
    const when = id === 'default' ? {} : Object.fromEntries(['runner', 'model', 'bot', 'project', 'mode', 'purpose'].flatMap(k => (typeof body.when?.[k] === 'string' && body.when[k] ? [[k, body.when[k]]] : [])));
    if (id !== 'default' && !Object.keys(when).length) throw new HttpError(400, 'Say which turns it covers: an agent, model, bot, project, mode or job');
    const number = (value: unknown, fallback: number, max: number) => Math.max(0, Math.min(max, Math.round(Number(value ?? fallback)) || 0));
    return {
      id,
      name: id === 'default' ? DEFAULT_CHAIN.name : requireString(body, 'name'),
      when,
      then,
      on,
      retries: number(body.retries, DEFAULT_CHAIN.retries, 5),
      firstResponseSec: number(body.firstResponseSec, 0, 3600),
      enabled: id === 'default' ? true : body.enabled !== false,
    };
  }

  ctx.route('GET', '/fallbacks', () => ({
    chains: all(),
    kinds: KINDS,
    runners: sessions.runners().map(r => ({ id: r.id, label: r.label, unavailable: r.unavailable() ?? null, models: r.models?.() ?? [] })),
    modes: sessions.modes().map(m => ({ id: m.id, label: m.label })),
    health: [...health.values()].sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0)),
    recent,
  }));
  /** Which chain a turn would use, and the order it would go in. */
  ctx.route('GET', '/fallbacks/for/:session', ({ params }) => {
    const session = sessions.get(params.session!);
    const chain = chainFor(session);
    return { chain: chain.id, steps: [{ runner: session.runner, model: session.model }, ...chain.then].map(s => ({ ...s, resting: cooling(s) })) };
  });
  ctx.route('POST', '/fallbacks/:id', ({ params, body }) => chains.put(parse(params.id!, body ?? {})));
  ctx.route('DELETE', '/fallbacks/:id', ({ params }) => {
    // The default chain goes back to how it started.
    chains.delete(params.id!);
  });
  ctx.route('POST', '/fallbacks/health/clear', () => {
    for (const h of health.values()) h.coolUntil = undefined;
  });
};
export default setup;
