/** The events the server itself raises. Each integration declares its own in its `api.ts`. */
import { defineHook } from './hooks.ts';

export interface ApiRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  body: unknown;
}

export const ApiHook = defineHook<ApiRequest, ApiRequest & { result: unknown }>('api.request');

/** A person switching an integration on or off, or changing its settings (names only). */
export interface IntegrationChange {
  id: string;
  enabled?: boolean;
  settings?: string[];
}

/** Runs before the change, on the integrations as they are, so that one can record its own removal. */
export const IntegrationHook = defineHook<IntegrationChange>('integration.change');
