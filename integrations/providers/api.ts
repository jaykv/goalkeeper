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
  /** The last connection test: passed, or why not. Absent: never tested as it is now. */
  check?: { ok: boolean; error?: string; at: number };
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
}

export const ProvidersService = defineService<Providers>('providers');
