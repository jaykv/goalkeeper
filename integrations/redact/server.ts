import type { ServerSetup } from '@goalkeeper/sdk/server';
import { BoardPostHook } from '../board/api.ts';
import { MemoryHook } from '../dreams/api.ts';
import { DecisionHook } from '../needs-you/api.ts';
import { SecretsService } from '../secrets/api.ts';
import { TurnEventHook } from '../sessions/api.ts';
import { ShareHook } from '../universes/api.ts';

/** Shorter than this and a "secret" would blank out ordinary words. */
const SHORTEST = 8;

const setup: ServerSetup = ctx => {
  const secrets = ctx.use(SecretsService);
  // Integrations' own credentials (a code host's token, an embeddings key): they change only with a reload.
  const settings = ctx.secretSettings();
  const clean = (text: string) =>
    [...secrets.values(), ...settings]
      .filter(s => s.value.length >= SHORTEST)
      .reduce((out, s) => out.split(s.value).join(`[${s.name}]`), text);
  /** Every string in a value, however deeply it sits. */
  const scrub = <T>(value: T): T => {
    if (typeof value === 'string') return clean(value) as T;
    if (Array.isArray(value)) return value.map(scrub) as T;
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, scrub(v)])) as T;
    return value;
  };
  // Last, so that whatever another mod adds is cleaned too.
  const last = { priority: 100 };
  ctx.before(TurnEventHook, ({ session, event }) => ({ session, event: scrub(event) }), last);
  ctx.before(BoardPostHook, scrub, last);
  ctx.before(DecisionHook, scrub, last);
  ctx.before(MemoryHook, scrub, last);
  // A shared Bot or workflow leaves this machine as text anyone may read.
  ctx.before(ShareHook, scrub, last);
};
export default setup;
