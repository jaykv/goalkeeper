import { defineService } from '@goalkeeper/sdk/server';

export interface Provider {
  /** Also its name: models are chosen as `<id>/<model>`. */
  id: string;
  baseUrl: string;
  /** How the key is sent. */
  auth: 'bearer' | 'x-api-key';
  apiKey?: string;
  headers: Record<string, string>;
  models: string[];
  /** What is known about each model, by model id, in the Standard Agents spec's field names. */
  facts?: Record<string, ModelFacts>;
  /** The last connection test: passed, or why not. Absent: never tested as it is now. */
  check?: { ok: boolean; error?: string; at: number };
}

/**
 * Prices in USD per million tokens, and limits. Named as in the Standard Agents spec's model
 * definition (standardagentspec.org), so a list can move between the two.
 */
export interface ModelFacts {
  inputPrice?: number;
  outputPrice?: number;
  cachedPrice?: number;
  maxContextTokens?: number;
  maxOutputTokens?: number;
  supportsImages?: boolean;
}

export const FACT_NUMBERS = ['inputPrice', 'outputPrice', 'cachedPrice', 'maxContextTokens', 'maxOutputTokens'] as const;

/** What a turn cost, from its tokens and the model's prices; undefined without both. */
export function costOf(usage: { inputTokens?: number; outputTokens?: number; cachedInputTokens?: number }, facts?: ModelFacts): number | undefined {
  if (!facts || (facts.inputPrice === undefined && facts.outputPrice === undefined)) return undefined;
  if (usage.inputTokens === undefined && usage.outputTokens === undefined) return undefined;
  const cached = Math.min(usage.cachedInputTokens ?? 0, usage.inputTokens ?? 0);
  const fresh = (usage.inputTokens ?? 0) - cached;
  const price = (tokens: number, perMillion = 0) => (tokens * perMillion) / 1_000_000;
  return price(fresh, facts.inputPrice) + price(cached, facts.cachedPrice ?? facts.inputPrice) + price(usage.outputTokens ?? 0, facts.outputPrice);
}

/** What anyone but the server may see: no key, no header values. */
export type PublicProvider = Omit<Provider, 'apiKey' | 'headers'> & { hasKey: boolean; headerNames: string[] };

/** The shape Mastra takes for an OpenAI-compatible model. */
export interface ModelEndpoint {
  providerId: string;
  modelId: string;
  url: string;
  apiKey?: string;
  headers: Record<string, string>;
}

export interface Providers {
  models(): { id: string; label: string }[];
  resolve(id: string): ModelEndpoint | undefined;
  /** Prices and limits for a `<provider>/<model>` id, where someone gave them. */
  facts(id: string): ModelFacts | undefined;
}

export const ProvidersService = defineService<Providers>('providers');
