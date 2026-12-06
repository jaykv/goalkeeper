import { HttpError, requireString, type ServerSetup } from '@goalkeeper/sdk/server';
import { StoreService } from '../store/api.ts';
import { FACT_NUMBERS, ProvidersService, type ModelFacts, type Provider, type PublicProvider } from './api.ts';

const asRecord = (value: unknown): Record<string, string> => {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'headers must be an object of strings');
  for (const [name, text] of Object.entries(value)) {
    if (!/^[A-Za-z0-9-]+$/.test(name) || typeof text !== 'string' || /[\r\n]/.test(text)) throw new HttpError(400, `Bad header "${name}"`);
  }
  return value as Record<string, string>;
};

function parseBaseUrl(input: string): string {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new HttpError(400, 'The base URL is the API root, for example https://api.example.com/v1');
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new HttpError(400, 'Use an http(s) address with no password or query in it');
  }
  return url.href.replace(/\/$/, '');
}

export const requestHeaders = (p: Pick<Provider, 'auth' | 'apiKey' | 'headers'>): Record<string, string> => ({
  ...p.headers,
  ...(p.apiKey ? (p.auth === 'bearer' ? { authorization: `Bearer ${p.apiKey}` } : { 'x-api-key': p.apiKey }) : {}),
});

async function call(provider: Provider, path: string, body?: unknown): Promise<any> {
  let response: Response;
  try {
    response = await fetch(`${provider.baseUrl}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { ...requestHeaders(provider), ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      // A redirect would carry the key to wherever the endpoint pointed.
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    throw new HttpError(502, `Could not reach ${provider.baseUrl}${path}: ${(error as Error).message}`);
  }
  const text = await response.text();
  if (!response.ok) throw new HttpError(502, `${provider.baseUrl}${path} answered ${response.status}: ${text.slice(0, 300)}`);
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(502, `${provider.baseUrl}${path} did not answer with JSON`);
  }
}

/** Facts for the listed models only: non-negative numbers and a yes/no for images. */
export function parseFacts(value: unknown, models: string[]): Record<string, ModelFacts> {
  if (value === undefined || value === null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'facts must be an object keyed by model id');
  const out: Record<string, ModelFacts> = {};
  for (const [model, given] of Object.entries(value as Record<string, any>)) {
    if (!models.includes(model)) throw new HttpError(400, `"${model}" is not one of this provider's models`);
    if (!given || typeof given !== 'object' || Array.isArray(given)) throw new HttpError(400, `facts for "${model}" must be an object`);
    const facts: ModelFacts = {};
    for (const key of FACT_NUMBERS) {
      if (given[key] === undefined || given[key] === null || given[key] === '') continue;
      const n = Number(given[key]);
      if (!Number.isFinite(n) || n < 0) throw new HttpError(400, `${key} for "${model}" must be a number of 0 or more`);
      facts[key] = n;
    }
    if (given.supportsImages !== undefined) facts.supportsImages = given.supportsImages === true;
    if (Object.keys(facts).length) out[model] = facts;
  }
  return out;
}

const PRICES = ['inputPrice', 'outputPrice', 'cachedPrice'];
const withLimits = (given: Record<string, ModelFacts>, kept: Record<string, ModelFacts>) => {
  const out: Record<string, ModelFacts> = {};
  for (const model of new Set([...Object.keys(given), ...Object.keys(kept)])) {
    const limits = Object.fromEntries(Object.entries(kept[model] ?? {}).filter(([k]) => !PRICES.includes(k)));
    const merged = { ...limits, ...given[model] };
    if (Object.keys(merged).length) out[model] = merged;
  }
  return out;
};

const listModels = async (provider: Provider): Promise<string[]> =>
  ((await call(provider, '/models')).data ?? []).map((m: { id: string }) => m.id).filter(Boolean);

const setup: ServerSetup = ctx => {
  const providers = ctx.use(StoreService).collection<Provider>('providers', { sealed: true });
  const get = (id: string) => {
    const provider = providers.get(id);
    if (!provider) throw new HttpError(404, 'No such provider');
    return provider;
  };
  const shown = ({ apiKey, headers, ...rest }: Provider): PublicProvider => ({ ...rest, hasKey: !!apiKey, headerNames: Object.keys(headers) });

  /** Builds a provider from a request, keeping saved secrets only while they go to the same server. */
  function draft(body: any): Provider {
    const id = requireString(body, 'name');
    if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(id)) throw new HttpError(400, 'Name it with lower-case letters, numbers and dashes');
    const baseUrl = parseBaseUrl(requireString(body, 'baseUrl'));
    const saved = providers.get(id);
    const kept = saved && new URL(saved.baseUrl).origin === new URL(baseUrl).origin ? saved : undefined;
    const headers = body.headers === undefined ? (kept?.headers ?? {}) : asRecord(body.headers);
    const models = body.models === undefined ? (saved?.models ?? []) : body.models;
    if (!Array.isArray(models) || models.some(m => typeof m !== 'string' || !m.trim())) throw new HttpError(400, 'models must be a list of model ids');
    const listed = models.map((m: string) => m.trim());
    const keptFacts = Object.fromEntries(Object.entries(saved?.facts ?? {}).filter(([m]) => listed.includes(m)));
    // The form sends prices only: limits brought in from a model list stay.
    const facts = body.facts === undefined ? keptFacts : withLimits(parseFacts(body.facts, listed), keptFacts);
    return {
      id,
      baseUrl,
      auth: body.auth === 'x-api-key' ? 'x-api-key' : 'bearer',
      apiKey: body.apiKey ? String(body.apiKey) : kept?.apiKey,
      headers,
      models: listed,
      ...(Object.keys(facts).length && { facts }),
    };
  }

  ctx.provide(ProvidersService, {
    models: () => providers.all().flatMap(p => p.models.map(m => ({ id: `${p.id}/${m}`, label: `${m} (${p.id})` }))),
    resolve(id) {
      const slash = id.indexOf('/');
      const provider = providers.get(id.slice(0, slash));
      const modelId = id.slice(slash + 1);
      if (!provider?.models.includes(modelId)) return undefined;
      // The key goes in headers ourselves, so that either auth scheme is sent as chosen.
      return { providerId: provider.id, modelId, url: provider.baseUrl, apiKey: provider.auth === 'bearer' ? provider.apiKey : undefined, headers: requestHeaders(provider) };
    },
    facts(id) {
      const slash = id.indexOf('/');
      return providers.get(id.slice(0, slash))?.facts?.[id.slice(slash + 1)];
    },
  });

  /**
   * Every model as a Standard Agents model definition: `provider` is a name, never a key or an
   * address, so the list is safe to hand around.
   */
  ctx.route('GET', '/providers/models', () => ({
    models: providers.all().flatMap(p => p.models.map(m => ({ name: `${p.id}/${m}`, provider: p.id, model: m, ...p.facts?.[m] }))),
  }));
  /** Takes prices and limits from such a list, for models already set up; reports the rest. */
  ctx.route('POST', '/providers/models', ({ body }) => {
    if (!Array.isArray(body?.models)) throw new HttpError(400, 'Send { models: [...] }, as GET /providers/models gives them');
    const skipped: string[] = [];
    const byProvider = new Map<string, Record<string, unknown>>();
    for (const entry of body.models) {
      const provider = typeof entry?.provider === 'string' ? providers.get(entry.provider) : undefined;
      if (!provider || !provider.models.includes(entry.model)) {
        skipped.push(String(entry?.name ?? entry?.model ?? '?'));
        continue;
      }
      byProvider.set(provider.id, { ...(byProvider.get(provider.id) ?? {}), [entry.model]: entry });
    }
    let updated = 0;
    for (const [id, given] of byProvider) {
      const provider = providers.get(id)!;
      const facts = { ...provider.facts, ...parseFacts(given, provider.models) };
      updated += Object.keys(given).length;
      providers.put({ ...provider, facts });
    }
    return { updated, skipped };
  });

  ctx.route('GET', '/providers', () => providers.all().map(shown));
  ctx.route('POST', '/providers/test', async ({ body }) => ({ models: await listModels(draft({ ...body, name: body.name || 'draft' })) }));
  /** Creates or replaces. Saved only if the endpoint answers, unless `force`. */
  ctx.route('POST', '/providers', async ({ body }) => {
    const provider = draft(body);
    if (!provider.models.length) throw new HttpError(400, 'List at least one model id');
    try {
      await listModels(provider);
      provider.check = { ok: true, at: Date.now() };
    } catch (error) {
      if (!body.force) throw error;
      provider.check = { ok: false, error: (error as Error).message, at: Date.now() };
    }
    return shown(providers.put(provider));
  });
  ctx.route('POST', '/providers/:id/message', async ({ params, body }) => {
    const provider = get(params.id!);
    const model = requireString(body, 'model');
    const answer = await call(provider, '/chat/completions', { model, messages: [{ role: 'user', content: 'Reply with the word ready.' }] });
    return { reply: String(answer.choices?.[0]?.message?.content ?? '').slice(0, 500) };
  });
  ctx.route('DELETE', '/providers/:id', ({ params }) => providers.delete(params.id!));
};
export default setup;
