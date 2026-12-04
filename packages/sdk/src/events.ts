/** The events the server itself raises. Each integration declares its own in its `api.ts`. */
import { defineHook } from './hooks.ts';

export interface ApiRequest {
  method: string;
  path: string;
  query: Record<string, string>;
  body: unknown;
}

export const ApiHook = defineHook<ApiRequest, ApiRequest & { result: unknown }>('api.request');
